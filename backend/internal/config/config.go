package config

import (
	"bufio"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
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
	TelegramChatIDs       []string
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

	chatIDs, err := parseTelegramChatIDs(cfg.TelegramChatID)
	if err != nil {
		return Config{}, err
	}
	cfg.TelegramChatIDs = chatIDs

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
	return c.TelegramBotToken != "" && len(c.TelegramChatIDs) > 0
}

// parseTelegramChatIDs splits a comma-separated raw value, trims each element,
// skips empties, and dedupes keeping first occurrence. Errors never echo values.
func parseTelegramChatIDs(raw string) ([]string, error) {
	var out []string
	seen := make(map[string]bool)
	for _, part := range strings.Split(raw, ",") {
		id := strings.TrimSpace(part)
		if id == "" {
			continue
		}
		if strings.IndexFunc(id, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
			return nil, errors.New("TELEGRAM_CHAT_ID tidak valid")
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	if len(out) > 20 {
		return nil, errors.New("TELEGRAM_CHAT_ID melebihi maksimal 20 chat ID")
	}
	return out, nil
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
	for _, id := range c.TelegramChatIDs {
		if id != "" {
			secrets = append(secrets, id, url.QueryEscape(id), url.PathEscape(id))
		}
	}
	sort.SliceStable(secrets, func(i, j int) bool { return len(secrets[i]) > len(secrets[j]) })
	for _, secret := range secrets {
		if secret != "" {
			msg = strings.ReplaceAll(msg, secret, RedactedValue)
		}
	}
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
