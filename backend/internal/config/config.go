package config

import (
	"bufio"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/crypto/bcrypt"
)

const (
	DefaultBindAddr           = "127.0.0.1:8080"
	DefaultAppEnv             = "development"
	DefaultAppTimezone        = "Asia/Jakarta"
	DefaultSessionTTLHours    = 168
	MaxSessionTTLHours        = 8760
	DefaultTelegramDigestTime = "07:00"
	RedactedValue             = "[REDACTED]"
)

// Config holds runtime configuration. String, GoString, and LogValue redact
// DATABASE_URL and AUTH_PASSWORD_HASH so the struct can be logged safely.
// TelegramTarget is one digest destination. MessageThreadID 0 means no topic.
type TelegramTarget struct {
	ChatID          string
	MessageThreadID int64
}

func (t TelegramTarget) String() string   { return RedactedValue }
func (t TelegramTarget) GoString() string { return RedactedValue }
func (t TelegramTarget) LogValue() slog.Value {
	return slog.StringValue(RedactedValue)
}

type Config struct {
	AppEnv                string
	AppTimezone           string
	BindAddr              string
	PublicOrigin          string
	CookieSecure          bool
	TrustCloudflareProxy  bool
	DatabaseURL           string
	AuthUsername          string
	AuthPasswordHash      string
	SessionTTLHours       int
	Location              *time.Location
	TelegramDigestEnabled bool
	TelegramDigestTime    string
	TelegramBotToken      string
	TelegramChatID        string
	TelegramTargets       []TelegramTarget
}

// Load reads environment variables, optionally filling unset values from a
// local .env file when present, then validates the result.
func Load() (Config, error) {
	if err := loadDotEnv(".env"); err != nil {
		return Config{}, err
	}
	return LoadFrom(os.Getenv)
}

// LoadFrom builds and validates Config from the given lookup function.
func LoadFrom(getenv func(string) string) (Config, error) {
	cfg := Config{
		AppEnv:           valueOr(getenv("APP_ENV"), DefaultAppEnv),
		AppTimezone:      valueOr(getenv("APP_TIMEZONE"), DefaultAppTimezone),
		BindAddr:         valueOr(getenv("BIND_ADDR"), DefaultBindAddr),
		PublicOrigin:     strings.TrimSpace(getenv("PUBLIC_ORIGIN")),
		DatabaseURL:      strings.TrimSpace(getenv("DATABASE_URL")),
		AuthUsername:     strings.TrimSpace(getenv("AUTH_USERNAME")),
		AuthPasswordHash: strings.TrimSpace(getenv("AUTH_PASSWORD_HASH")),
		TelegramBotToken: strings.TrimSpace(getenv("TELEGRAM_BOT_TOKEN")),
		TelegramChatID:   strings.TrimSpace(getenv("TELEGRAM_CHAT_ID")),
	}

	if err := validateBindAddr(cfg.BindAddr); err != nil {
		return Config{}, err
	}

	loc, err := time.LoadLocation(cfg.AppTimezone)
	if err != nil {
		return Config{}, fmt.Errorf("APP_TIMEZONE tidak valid: %q", cfg.AppTimezone)
	}
	cfg.Location = loc

	if cfg.PublicOrigin != "" {
		normalized, err := normalizeOrigin(cfg.PublicOrigin)
		if err != nil {
			return Config{}, fmt.Errorf("PUBLIC_ORIGIN tidak valid: %q", cfg.PublicOrigin)
		}
		cfg.PublicOrigin = normalized
	}

	secureRaw := strings.TrimSpace(getenv("COOKIE_SECURE"))
	if secureRaw != "" {
		v, err := strconv.ParseBool(secureRaw)
		if err != nil {
			return Config{}, errors.New("COOKIE_SECURE harus bernilai boolean")
		}
		cfg.CookieSecure = v
	}

	trustProxyRaw := strings.TrimSpace(getenv("TRUST_CLOUDFLARE_PROXY"))
	if trustProxyRaw != "" {
		v, err := strconv.ParseBool(trustProxyRaw)
		if err != nil {
			return Config{}, errors.New("TRUST_CLOUDFLARE_PROXY harus bernilai boolean")
		}
		cfg.TrustCloudflareProxy = v
	}

	digestEnabledRaw := strings.TrimSpace(getenv("TELEGRAM_DIGEST_ENABLED"))
	if digestEnabledRaw != "" {
		v, err := strconv.ParseBool(digestEnabledRaw)
		if err != nil {
			return Config{}, errors.New("TELEGRAM_DIGEST_ENABLED harus bernilai boolean")
		}
		cfg.TelegramDigestEnabled = v
	}

	cfg.TelegramDigestTime = valueOr(getenv("TELEGRAM_DIGEST_TIME"), DefaultTelegramDigestTime)
	if !validDigestTime(cfg.TelegramDigestTime) {
		return Config{}, errors.New("TELEGRAM_DIGEST_TIME harus format HH:MM 00:00-23:59")
	}

	targets, err := parseTelegramTargets(cfg.TelegramChatID)
	if err != nil {
		return Config{}, err
	}
	cfg.TelegramTargets = targets

	ttlRaw := strings.TrimSpace(getenv("SESSION_TTL_HOURS"))
	if ttlRaw == "" {
		cfg.SessionTTLHours = DefaultSessionTTLHours
	} else {
		ttl, err := strconv.Atoi(ttlRaw)
		if err != nil || ttl <= 0 || ttl > MaxSessionTTLHours {
			return Config{}, fmt.Errorf("SESSION_TTL_HOURS harus bilangan bulat 1-%d", MaxSessionTTLHours)
		}
		cfg.SessionTTLHours = ttl
	}

	if cfg.DatabaseURL == "" {
		return Config{}, errors.New("DATABASE_URL wajib diisi")
	}
	if cfg.AuthUsername == "" {
		return Config{}, errors.New("AUTH_USERNAME wajib diisi")
	}
	if cfg.AuthPasswordHash == "" {
		return Config{}, errors.New("AUTH_PASSWORD_HASH wajib diisi")
	}
	if _, err := bcrypt.Cost([]byte(cfg.AuthPasswordHash)); err != nil {
		return Config{}, errors.New("AUTH_PASSWORD_HASH harus berupa hash bcrypt yang valid")
	}

	return cfg, nil
}

// LocalOrigin returns the origin matching BindAddr over plain HTTP.
func (c Config) LocalOrigin() string {
	return "http://" + c.BindAddr
}

// SessionTTL returns the session lifetime derived from SESSION_TTL_HOURS.
func (c Config) SessionTTL() time.Duration {
	return time.Duration(c.SessionTTLHours) * time.Hour
}

func (c Config) TelegramConfigured() bool {
	return c.TelegramBotToken != "" && len(c.TelegramTargets) > 0
}

var errInvalidTelegramTarget = errors.New("TELEGRAM_CHAT_ID tidak valid")

// parseTelegramTargets splits a comma-separated raw value of chat_id or
// chat_id:topic_id entries, trims each, skips empties, and dedupes by
// (ChatID, MessageThreadID) keeping first occurrence. Errors never echo values.
func parseTelegramTargets(raw string) ([]TelegramTarget, error) {
	var out []TelegramTarget
	seen := make(map[TelegramTarget]bool)
	for _, part := range strings.Split(raw, ",") {
		entry := strings.TrimSpace(part)
		if entry == "" {
			continue
		}
		if strings.IndexFunc(entry, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
			return nil, errInvalidTelegramTarget
		}
		if strings.Count(entry, ":") > 1 {
			return nil, errInvalidTelegramTarget
		}
		chatPart, topicPart, hasTopic := strings.Cut(entry, ":")
		chatID, ok := parseStrictChatID(chatPart)
		if !ok {
			return nil, errInvalidTelegramTarget
		}
		var topicID int64
		if hasTopic {
			tid, ok := parseStrictTopicID(topicPart)
			if !ok {
				return nil, errInvalidTelegramTarget
			}
			topicID = tid
		}
		target := TelegramTarget{ChatID: chatID, MessageThreadID: topicID}
		if seen[target] {
			continue
		}
		seen[target] = true
		out = append(out, target)
	}
	if len(out) > 20 {
		return nil, errors.New("TELEGRAM_CHAT_ID melebihi maksimal 20 tujuan")
	}
	return out, nil
}

// parseStrictChatID accepts an optional '-' followed by 1-9 then digits, or a
// bare 1-9 then digits; value must parse as int64 and be non-zero. No '+',
// no leading zeros. Returns the canonical string form.
func parseStrictChatID(s string) (string, bool) {
	if s == "" {
		return "", false
	}
	digits := s
	if strings.HasPrefix(digits, "-") {
		digits = digits[1:]
	}
	if !validStrictDigits(digits) {
		return "", false
	}
	v, err := strconv.ParseInt(s, 10, 64)
	if err != nil || v == 0 {
		return "", false
	}
	return strconv.FormatInt(v, 10), true
}

// parseStrictTopicID accepts 1-9 then digits; value must parse as int64 > 0.
func parseStrictTopicID(s string) (int64, bool) {
	if !validStrictDigits(s) {
		return 0, false
	}
	v, err := strconv.ParseInt(s, 10, 64)
	if err != nil || v <= 0 {
		return 0, false
	}
	return v, true
}

func validStrictDigits(s string) bool {
	if s == "" || s[0] < '1' || s[0] > '9' {
		return false
	}
	for i := 1; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func (c Config) TelegramDigestActive() bool {
	return c.TelegramDigestEnabled && c.TelegramConfigured()
}

func validDigestTime(s string) bool {
	if len(s) != 5 || s[2] != ':' {
		return false
	}
	h, err1 := strconv.Atoi(s[:2])
	m, err2 := strconv.Atoi(s[3:])
	if err1 != nil || err2 != nil {
		return false
	}
	// Atoi accepts leading +/- and spaces fail; also require pure digits.
	for _, ch := range s {
		if ch != ':' && (ch < '0' || ch > '9') {
			return false
		}
	}
	return h >= 0 && h <= 23 && m >= 0 && m <= 59
}

// topicIDLabelPattern redacts a standalone topic/thread id only when it
// appears behind a label, so short ids (1, 2) never corrupt count messages
// like "1 berhasil, 2 gagal.". Handles quoted/URL-escaped labels and separators.
var topicIDLabelPattern = regexp.MustCompile(`(?i)(?:message_thread_id|thread[_ ]?id|topic[_ ]?id)(?:%22|")?\s*(?:=|%3D|:|%3A|\s+)\s*-?\d+`)

// Redact replaces known secrets (including DATABASE_URL password and raw
// userinfo) in a message before it is logged or returned.
func (c Config) Redact(msg string) string {
	secrets := []string{c.DatabaseURL}
	if u, err := url.Parse(c.DatabaseURL); err == nil && u.User != nil {
		secrets = append(secrets, u.User.String())
		if pw, ok := u.User.Password(); ok {
			secrets = append(secrets, pw)
		}
	}
	secrets = append(secrets, c.AuthPasswordHash)
	secrets = append(secrets, c.TelegramBotToken, c.TelegramChatID)
	if c.TelegramBotToken != "" {
		secrets = append(secrets, url.QueryEscape(c.TelegramBotToken), url.PathEscape(c.TelegramBotToken), "bot"+c.TelegramBotToken)
	}
	if c.TelegramChatID != "" {
		secrets = append(secrets, url.QueryEscape(c.TelegramChatID), url.PathEscape(c.TelegramChatID))
	}
	for _, target := range c.TelegramTargets {
		if target.ChatID == "" {
			continue
		}
		secrets = append(secrets, target.ChatID, url.QueryEscape(target.ChatID), url.PathEscape(target.ChatID))
		if target.MessageThreadID > 0 {
			full := target.ChatID + ":" + strconv.FormatInt(target.MessageThreadID, 10)
			secrets = append(secrets, full, url.QueryEscape(full), url.PathEscape(full))
		}
	}
	sort.SliceStable(secrets, func(i, j int) bool { return len(secrets[i]) > len(secrets[j]) })
	for _, secret := range secrets {
		if secret != "" {
			msg = strings.ReplaceAll(msg, secret, RedactedValue)
		}
	}
	msg = topicIDLabelPattern.ReplaceAllStringFunc(msg, func(m string) string {
		i := len(m)
		for i > 0 && m[i-1] >= '0' && m[i-1] <= '9' {
			i--
		}
		if i > 0 && m[i-1] == '-' {
			i--
		}
		return m[:i] + RedactedValue
	})
	return msg
}

// String redacts secrets.
func (c Config) String() string {
	return fmt.Sprintf(
		"{AppEnv:%s AppTimezone:%s BindAddr:%s PublicOrigin:%s CookieSecure:%t TrustCloudflareProxy:%t DatabaseURL:%s AuthUsername:%s AuthPasswordHash:%s SessionTTLHours:%d TelegramDigestEnabled:%t TelegramDigestTime:%s TelegramBotToken:%s TelegramChatID:%s}",
		c.AppEnv, c.AppTimezone, c.BindAddr, c.PublicOrigin, c.CookieSecure, c.TrustCloudflareProxy,
		RedactedValue, c.AuthUsername, RedactedValue, c.SessionTTLHours,
		c.TelegramDigestEnabled, c.TelegramDigestTime, RedactedValue, RedactedValue,
	)
}

// GoString redacts secrets for %#v formatting.
func (c Config) GoString() string {
	return c.String()
}

// LogValue redacts secrets for slog.
func (c Config) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("app_env", c.AppEnv),
		slog.String("app_timezone", c.AppTimezone),
		slog.String("bind_addr", c.BindAddr),
		slog.String("public_origin", c.PublicOrigin),
		slog.Bool("cookie_secure", c.CookieSecure),
		slog.Bool("trust_cloudflare_proxy", c.TrustCloudflareProxy),
		slog.String("database_url", RedactedValue),
		slog.String("auth_username", c.AuthUsername),
		slog.String("auth_password_hash", RedactedValue),
		slog.Int("session_ttl_hours", c.SessionTTLHours),
		slog.Bool("telegram_digest_enabled", c.TelegramDigestEnabled),
		slog.String("telegram_digest_time", c.TelegramDigestTime),
		slog.String("telegram_bot_token", RedactedValue),
		slog.String("telegram_chat_id", RedactedValue),
	)
}

func valueOr(v, fallback string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return fallback
	}
	return v
}

func validateBindAddr(addr string) error {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("BIND_ADDR tidak valid: %q", addr)
	}
	if host == "" {
		return errors.New("BIND_ADDR wajib memiliki host loopback eksplisit")
	}
	if host != "localhost" {
		ip := net.ParseIP(host)
		if ip == nil || !ip.IsLoopback() {
			return fmt.Errorf("BIND_ADDR harus loopback, bukan %q", host)
		}
	}
	p, err := strconv.Atoi(port)
	if err != nil || p < 1 || p > 65535 {
		return fmt.Errorf("BIND_ADDR port tidak valid: %q", port)
	}
	return nil
}

func normalizeOrigin(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Host)
	if (scheme != "http" && scheme != "https") || host == "" {
		return "", errors.New("origin harus http(s)://host[:port]")
	}
	if u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("origin tidak boleh memuat path, query, atau kredensial")
	}
	return scheme + "://" + host, nil
}

func loadDotEnv(path string) error {
	f, err := os.Open(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("gagal membaca %s: %w", path, err)
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, val, ok := strings.Cut(line, "=")
		if !ok {
			return fmt.Errorf("format %s tidak valid", path)
		}
		key = strings.TrimSpace(key)
		val = strings.TrimSpace(val)
		val = strings.Trim(val, `"'`)
		if key == "" {
			return fmt.Errorf("format %s tidak valid", path)
		}
		if _, exists := os.LookupEnv(key); !exists {
			if err := os.Setenv(key, val); err != nil {
				return fmt.Errorf("gagal mengatur env %s: %w", key, err)
			}
		}
	}
	return sc.Err()
}
