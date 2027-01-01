package config

import (
	"bytes"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const (
	testUsername = "pengguna-uji"
	testDBURL    = "postgres://dummy_user:dummy_pass@127.0.0.1:5432/db_uji?sslmode=disable"
)

func testHash(t *testing.T) string {
	t.Helper()
	h, err := bcrypt.GenerateFromPassword([]byte("sandi-uji-sintetis"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("generate hash: %v", err)
	}
	return string(h)
}

func baseEnv(t *testing.T) map[string]string {
	t.Helper()
	return map[string]string{
		"DATABASE_URL":       testDBURL,
		"AUTH_USERNAME":      testUsername,
		"AUTH_PASSWORD_HASH": testHash(t),
	}
}

func lookup(env map[string]string) func(string) string {
	return func(k string) string { return env[k] }
}

func TestLoadValidDefaults(t *testing.T) {
	cfg, err := LoadFrom(lookup(baseEnv(t)))
	if err != nil {
		t.Fatalf("LoadFrom valid: %v", err)
	}
	if cfg.BindAddr != "127.0.0.1:8080" {
		t.Errorf("BindAddr=%q", cfg.BindAddr)
	}
	if cfg.AppTimezone != "Asia/Jakarta" || cfg.Location == nil {
		t.Errorf("AppTimezone=%q", cfg.AppTimezone)
	}
	if cfg.SessionTTLHours != 168 || cfg.SessionTTL() != 168*time.Hour {
		t.Errorf("SessionTTLHours=%d", cfg.SessionTTLHours)
	}
	if cfg.CookieSecure {
		t.Error("CookieSecure default harus false")
	}
	if cfg.TrustCloudflareProxy {
		t.Error("TrustCloudflareProxy default harus false")
	}
	if cfg.LocalOrigin() != "http://127.0.0.1:8080" {
		t.Errorf("LocalOrigin=%q", cfg.LocalOrigin())
	}
}

func TestLoadExplicitValid(t *testing.T) {
	env := baseEnv(t)
	env["APP_ENV"] = "production"
	env["APP_TIMEZONE"] = "UTC"
	env["BIND_ADDR"] = "127.0.0.2:18080"
	env["PUBLIC_ORIGIN"] = "https://contoh.example/"
	env["COOKIE_SECURE"] = "true"
	env["TRUST_CLOUDFLARE_PROXY"] = "true"
	env["SESSION_TTL_HOURS"] = "1"

	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom explicit: %v", err)
	}
	if cfg.BindAddr != "127.0.0.2:18080" || cfg.PublicOrigin != "https://contoh.example" {
		t.Errorf("bind=%q public=%q", cfg.BindAddr, cfg.PublicOrigin)
	}
	if !cfg.CookieSecure || !cfg.TrustCloudflareProxy || cfg.SessionTTLHours != 1 {
		t.Errorf("cookieSecure=%v trustProxy=%v ttl=%d", cfg.CookieSecure, cfg.TrustCloudflareProxy, cfg.SessionTTLHours)
	}
	if !strings.Contains(cfg.String(), "TrustCloudflareProxy:true") {
		t.Errorf("String() tidak memuat TrustCloudflareProxy: %s", cfg.String())
	}
	if !strings.Contains(fmt.Sprintf("%s", cfg.LogValue()), "trust_cloudflare_proxy=true") {
		t.Errorf("LogValue() tidak memuat trust_cloudflare_proxy: %s", cfg.LogValue())
	}
	if cfg.Location.String() != "UTC" {
		t.Errorf("location=%q", cfg.Location.String())
	}
}

func TestLoadLoopbackHostsBoundary(t *testing.T) {
	cases := []string{"localhost:8080", "[::1]:8080", "127.0.0.1:1", "127.0.0.1:65535"}
	for _, bind := range cases {
		env := baseEnv(t)
		env["BIND_ADDR"] = bind
		if _, err := LoadFrom(lookup(env)); err != nil {
			t.Errorf("bind %q seharusnya diterima: %v", bind, err)
		}
	}
}

func TestLoadRejectsNonLoopbackBind(t *testing.T) {
	cases := []string{"0.0.0.0:8080", "203.0.113.10:8080", ":8080", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1", "[::]:8080"}
	for _, bind := range cases {
		env := baseEnv(t)
		env["BIND_ADDR"] = bind
		if _, err := LoadFrom(lookup(env)); err == nil {
			t.Errorf("bind %q seharusnya ditolak", bind)
		}
	}
}

func TestLoadRejectsMissingRequired(t *testing.T) {
	for _, key := range []string{"DATABASE_URL", "AUTH_USERNAME", "AUTH_PASSWORD_HASH"} {
		env := baseEnv(t)
		delete(env, key)
		if _, err := LoadFrom(lookup(env)); err == nil {
			t.Errorf("tanpa %s seharusnya gagal", key)
		}
	}
}

func TestSessionTTLBoundaryAndUsernameTrim(t *testing.T) {
	env := baseEnv(t)
	env["SESSION_TTL_HOURS"] = "8760"
	env["AUTH_USERNAME"] = "  pengguna-uji  "
	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("TTL 8760 / username spasi seharusnya valid: %v", err)
	}
	if cfg.SessionTTLHours != 8760 || cfg.AuthUsername != "pengguna-uji" {
		t.Errorf("ttl=%d username=%q", cfg.SessionTTLHours, cfg.AuthUsername)
	}

	over := baseEnv(t)
	over["SESSION_TTL_HOURS"] = "8761"
	if _, err := LoadFrom(lookup(over)); err == nil {
		t.Error("TTL 8761 seharusnya ditolak")
	}

	blankUser := baseEnv(t)
	blankUser["AUTH_USERNAME"] = "   "
	if _, err := LoadFrom(lookup(blankUser)); err == nil {
		t.Error("AUTH_USERNAME spasi saja seharusnya ditolak")
	}
}

func TestRedactDatabasePasswordAndUserinfo(t *testing.T) {
	env := baseEnv(t)
	env["DATABASE_URL"] = "postgres://dummy_user:p%40ss%3Arahasia@127.0.0.1:5432/db_uji?sslmode=disable"
	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}
	msg := "gagal konek " + cfg.DatabaseURL + " userinfo=dummy_user:p%40ss%3Arahasia pass=p@ss:rahasia hash=" + cfg.AuthPasswordHash
	out := cfg.Redact(msg)
	for _, leaked := range []string{cfg.DatabaseURL, "dummy_user:p%40ss%3Arahasia", "p@ss:rahasia", cfg.AuthPasswordHash} {
		if strings.Contains(out, leaked) {
			t.Errorf("Redact membocorkan %q: %s", leaked, out)
		}
	}
	if !strings.Contains(out, RedactedValue) {
		t.Errorf("Redact tanpa penanda: %s", out)
	}
}

func TestLoadRejectsInvalidValues(t *testing.T) {
	cases := []struct {
		key string
		val string
	}{
		{"SESSION_TTL_HOURS", "0"},
		{"SESSION_TTL_HOURS", "-5"},
		{"SESSION_TTL_HOURS", "abc"},
		{"COOKIE_SECURE", "mungkin"},
		{"TRUST_CLOUDFLARE_PROXY", "mungkin"},
		{"APP_TIMEZONE", "Mars/Olympus"},
		{"PUBLIC_ORIGIN", "ftp://contoh.example"},
		{"PUBLIC_ORIGIN", "https://contoh.example/path"},
		{"AUTH_PASSWORD_HASH", "bukan-hash-bcrypt"},
	}
	for _, tc := range cases {
		env := baseEnv(t)
		env[tc.key] = tc.val
		if _, err := LoadFrom(lookup(env)); err == nil {
			t.Errorf("%s=%q seharusnya ditolak", tc.key, tc.val)
		}
	}
}

func TestRedactionInStringGoStringLogAndErrors(t *testing.T) {
	env := baseEnv(t)
	hash := env["AUTH_PASSWORD_HASH"]
	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}

	forms := []string{
		cfg.String(),
		fmt.Sprintf("%v", cfg),
		fmt.Sprintf("%+v", cfg),
		fmt.Sprintf("%#v", cfg),
		fmt.Sprintf("%s", cfg.LogValue()),
	}
	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, nil))
	logger.Info("config", "cfg", cfg)
	forms = append(forms, buf.String())

	for i, form := range forms {
		if strings.Contains(form, testDBURL) || strings.Contains(form, "dummy_pass") {
			t.Errorf("bentuk %d membocorkan DATABASE_URL: %s", i, form)
		}
		if strings.Contains(form, hash) {
			t.Errorf("bentuk %d membocorkan AUTH_PASSWORD_HASH", i)
		}
		if !strings.Contains(form, RedactedValue) {
			t.Errorf("bentuk %d tidak memuat penanda redaksi: %s", i, form)
		}
	}

	bad := baseEnv(t)
	bad["SESSION_TTL_HOURS"] = "0"
	_, err = LoadFrom(lookup(bad))
	if err == nil {
		t.Fatal("seharusnya error")
	}
	if strings.Contains(err.Error(), testDBURL) || strings.Contains(err.Error(), hash) {
		t.Errorf("error membocorkan rahasia: %v", err)
	}
}

func TestLoadDotEnvOptional(t *testing.T) {
	dir := t.TempDir()
	orig, _ := os.Getwd()
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.Chdir(orig) }()

	if err := loadDotEnv(".env"); err != nil {
		t.Fatalf("file .env tidak ada seharusnya diabaikan: %v", err)
	}
	const key = "KANBAN_TEST_DOTENV_ONLY"
	_ = os.Unsetenv(key)
	defer os.Unsetenv(key)
	if err := os.WriteFile(".env", []byte("# komentar\n"+key+"=\"nilai-uji\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := loadDotEnv(".env"); err != nil {
		t.Fatalf("loadDotEnv: %v", err)
	}
	if got := os.Getenv(key); got != "nilai-uji" {
		t.Errorf("nilai dotenv=%q", got)
	}
}

func TestTelegramConfigParseAndInactiveDefault(t *testing.T) {
	cfg, err := LoadFrom(lookup(baseEnv(t)))
	if err != nil {
		t.Fatalf("LoadFrom default: %v", err)
	}
	if cfg.TelegramDigestEnabled || cfg.TelegramDigestTime != "07:00" || cfg.TelegramConfigured() || cfg.TelegramDigestActive() {
		t.Errorf("default telegram salah: enabled=%v time=%q configured=%v active=%v", cfg.TelegramDigestEnabled, cfg.TelegramDigestTime, cfg.TelegramConfigured(), cfg.TelegramDigestActive())
	}
	env := baseEnv(t)
	env["TELEGRAM_DIGEST_ENABLED"] = "true"
	env["TELEGRAM_DIGEST_TIME"] = "06:30"
	env["TELEGRAM_BOT_TOKEN"] = "123:abc-DEF_uji"
	env["TELEGRAM_CHAT_ID"] = "-100999"
	cfg2, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom telegram: %v", err)
	}
	if !cfg2.TelegramDigestEnabled || cfg2.TelegramDigestTime != "06:30" || !cfg2.TelegramConfigured() || !cfg2.TelegramDigestActive() {
		t.Errorf("telegram aktif salah")
	}
	// enabled tanpa token/chat tetap sukses startup
	env3 := baseEnv(t)
	env3["TELEGRAM_DIGEST_ENABLED"] = "true"
	cfg3, err := LoadFrom(lookup(env3))
	if err != nil {
		t.Fatalf("enabled tanpa kredensial seharusnya sukses: %v", err)
	}
	if cfg3.TelegramConfigured() || cfg3.TelegramDigestActive() {
		t.Errorf("configured/active harus false tanpa token/chat")
	}
	for _, bad := range []string{"24:00", "7:00", "07:60", "ab:cd", "0700", "07:0", "-01:00"} {
		e := baseEnv(t)
		e["TELEGRAM_DIGEST_TIME"] = bad
		if _, err := LoadFrom(lookup(e)); err == nil {
			t.Errorf("TELEGRAM_DIGEST_TIME=%q seharusnya ditolak", bad)
		}
	}
}

func TestTelegramChatIDsParsing(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want []string
	}{
		{"kosong", "", nil},
		{"hanya koma", ",,,", nil},
		{"single", "-100999", []string{"-100999"}},
		{"multi", "-1001,-1002,-1003", []string{"-1001", "-1002", "-1003"}},
		{"trim spasi", "  -1001 ,  -1002  ", []string{"-1001", "-1002"}},
		{"trailing comma", "-1001,", []string{"-1001"}},
		{"entri kosong tengah", "-1001,,-1002", []string{"-1001", "-1002"}},
		{"dedup urutan pertama", "-1002,-1001,-1002,-1001", []string{"-1002", "-1001"}},
		{"nama grup", "@grupuji,12345", []string{"@grupuji", "12345"}},
	}
	for _, tc := range cases {
		env := baseEnv(t)
		env["TELEGRAM_CHAT_ID"] = tc.raw
		env["TELEGRAM_BOT_TOKEN"] = "123:abc"
		cfg, err := LoadFrom(lookup(env))
		if err != nil {
			t.Fatalf("%s: LoadFrom(%q): %v", tc.name, tc.raw, err)
		}
		if len(cfg.TelegramChatIDs) != len(tc.want) {
			t.Fatalf("%s: got %v want %v", tc.name, cfg.TelegramChatIDs, tc.want)
		}
		for i := range tc.want {
			if cfg.TelegramChatIDs[i] != tc.want[i] {
				t.Errorf("%s[%d]=%q want %q", tc.name, i, cfg.TelegramChatIDs[i], tc.want[i])
			}
		}
		wantConfigured := len(tc.want) > 0
		if cfg.TelegramConfigured() != wantConfigured {
			t.Errorf("%s: configured=%v want %v", tc.name, cfg.TelegramConfigured(), wantConfigured)
		}
	}

	// tepat 20 unik diterima; 21 unik ditolak tanpa nilai di pesan error
	var ids20 []string
	for i := 1; i <= 20; i++ {
		ids20 = append(ids20, fmt.Sprintf("-%d", 1000+i))
	}
	env := baseEnv(t)
	env["TELEGRAM_BOT_TOKEN"] = "123:abc"
	env["TELEGRAM_CHAT_ID"] = strings.Join(ids20, ",")
	if _, err := LoadFrom(lookup(env)); err != nil {
		t.Fatalf("20 unik seharusnya diterima: %v", err)
	}
	env["TELEGRAM_CHAT_ID"] = strings.Join(ids20, ",") + ",-9999rahasia"
	_, err := LoadFrom(lookup(env))
	if err == nil {
		t.Fatal("21 unik seharusnya ditolak")
	}
	if strings.Contains(err.Error(), "9999rahasia") || strings.Contains(err.Error(), "-1020") {
		t.Errorf("error membocorkan nilai chat: %v", err)
	}

	for _, bad := range []string{"-1001 -1002", "-1001\t-1002", "-1001\x00x", "a b", "-1001,dua kata"} {
		e := baseEnv(t)
		e["TELEGRAM_BOT_TOKEN"] = "123:abc"
		e["TELEGRAM_CHAT_ID"] = bad
		_, err := LoadFrom(lookup(e))
		if err == nil {
			t.Errorf("TELEGRAM_CHAT_ID=%q seharusnya ditolak", bad)
			continue
		}
		if strings.Contains(err.Error(), bad) {
			t.Errorf("error membocorkan nilai %q: %v", bad, err)
		}
	}
	// tanpa token, configured tetap false walau chat ada
	e := baseEnv(t)
	e["TELEGRAM_CHAT_ID"] = "-1001"
	cfg, err := LoadFrom(lookup(e))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.TelegramConfigured() {
		t.Error("tanpa token configured harus false")
	}
}

func TestTelegramRedactMultiChat(t *testing.T) {
	env := baseEnv(t)
	env["TELEGRAM_BOT_TOKEN"] = "123:Rahasia_+XYZ"
	env["TELEGRAM_CHAT_ID"] = "-100555777, @grup+uji , -100555777"
	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}
	if len(cfg.TelegramChatIDs) != 2 {
		t.Fatalf("chatIDs=%v want 2 (dedup)", cfg.TelegramChatIDs)
	}
	var leaks []string
	leaks = append(leaks, cfg.TelegramBotToken, url.QueryEscape(cfg.TelegramBotToken), url.PathEscape(cfg.TelegramBotToken), "bot"+cfg.TelegramBotToken)
	leaks = append(leaks, cfg.TelegramChatID, url.QueryEscape(cfg.TelegramChatID), url.PathEscape(cfg.TelegramChatID))
	for _, id := range cfg.TelegramChatIDs {
		leaks = append(leaks, id, url.QueryEscape(id), url.PathEscape(id))
	}
	msg := "gagal bot" + cfg.TelegramBotToken + "/sendMessage chat=-100555777 grup=@grup+uji raw=" + cfg.TelegramChatID +
		" esc=" + url.QueryEscape(cfg.TelegramBotToken) + " escid=" + url.QueryEscape("@grup+uji") + " pathid=" + url.PathEscape("@grup+uji")
	out := cfg.Redact(msg)
	for _, l := range leaks {
		if l != "" && strings.Contains(out, l) {
			t.Errorf("Redact membocorkan %q: %s", l, out)
		}
	}
	if strings.Contains(out, "-100555777") || strings.Contains(out, "@grup") {
		t.Errorf("Redact masih memuat chat ID: %s", out)
	}
	for _, form := range []string{cfg.String(), fmt.Sprintf("%#v", cfg), fmt.Sprintf("%s", cfg.LogValue())} {
		for _, l := range leaks {
			if l != "" && strings.Contains(form, l) {
				t.Errorf("bentuk membocorkan %q: %s", l, form)
			}
		}
		for _, id := range cfg.TelegramChatIDs {
			if strings.Contains(form, id) {
				t.Errorf("bentuk membocorkan chat ID %q: %s", id, form)
			}
		}
	}
}

func TestTelegramRedaction(t *testing.T) {
	env := baseEnv(t)
	env["TELEGRAM_BOT_TOKEN"] = "123:Rahasia_+XYZ"
	env["TELEGRAM_CHAT_ID"] = "-100555777"
	cfg, err := LoadFrom(lookup(env))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}
	leaks := []string{cfg.TelegramBotToken, cfg.TelegramChatID, url.QueryEscape(cfg.TelegramBotToken), url.QueryEscape(cfg.TelegramChatID), "bot" + cfg.TelegramBotToken}
	msg := "gagal POST https://api.telegram.org/bot" + cfg.TelegramBotToken + "/sendMessage chat=" + cfg.TelegramChatID + " esc=" + url.QueryEscape(cfg.TelegramBotToken)
	out := cfg.Redact(msg)
	for _, l := range leaks {
		if l != "" && contains(out, l) {
			t.Errorf("Redact membocorkan %q: %s", l, out)
		}
	}
	for _, form := range []string{cfg.String(), fmt.Sprintf("%#v", cfg), fmt.Sprintf("%s", cfg.LogValue())} {
		for _, l := range leaks {
			if l != "" && contains(form, l) {
				t.Errorf("bentuk membocorkan %q: %s", l, form)
			}
		}
	}
}

func contains(s, sub string) bool {
	return len(sub) == 0 || (len(s) >= len(sub) && indexOf(s, sub) >= 0)
}
func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}
