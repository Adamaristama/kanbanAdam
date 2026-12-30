package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"kanbanboard/internal/auth"
	"kanbanboard/internal/config"
)

func TestHealthAndSecurityHeaders(t *testing.T) {
	e := newTestEnv(t)

	rec := e.do(http.MethodGet, "/healthz", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("healthz status=%d", rec.Code)
	}
	payload := decodeBody[map[string]string](t, rec)
	if payload["status"] != "ok" {
		t.Errorf("body=%v", payload)
	}
	assertSecurityHeaders(t, rec)

	// Header keamanan juga wajib pada respons error/404.
	rec404 := e.do(http.MethodGet, "/tidak-ada.js", "", "", "")
	if rec404.Code != http.StatusNotFound {
		t.Fatalf("404 status=%d", rec404.Code)
	}
	assertSecurityHeaders(t, rec404)

	rec401 := e.do(http.MethodGet, "/api/tasks", "", "", "")
	assertErrorResponse(t, rec401, http.StatusUnauthorized)
	assertSecurityHeaders(t, rec401)
	if got := rec401.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control /api/=%q want=no-store", got)
	}
}

func assertSecurityHeaders(t *testing.T, rec interface{ Result() *http.Response }) {
	t.Helper()
	h := rec.Result().Header
	if h.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("X-Content-Type-Options=%q", h.Get("X-Content-Type-Options"))
	}
	if h.Get("X-Frame-Options") != "DENY" {
		t.Errorf("X-Frame-Options=%q", h.Get("X-Frame-Options"))
	}
	if h.Get("Referrer-Policy") != "same-origin" {
		t.Errorf("Referrer-Policy=%q", h.Get("Referrer-Policy"))
	}
	csp := h.Get("Content-Security-Policy")
	for _, part := range []string{"default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"} {
		if !strings.Contains(csp, part) {
			t.Errorf("CSP tidak memuat %q: %q", part, csp)
		}
	}
}

func TestLoginSuccessSessionAndLogout(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()

	token, cookie := e.login()
	if len(token) != 43 {
		t.Errorf("panjang token=%d", len(token))
	}
	if !cookie.HttpOnly || cookie.Path != "/" || cookie.SameSite != http.SameSiteLaxMode || cookie.Secure {
		t.Errorf("atribut cookie salah: %+v", cookie)
	}
	if cookie.MaxAge != 168*3600 {
		t.Errorf("MaxAge=%d", cookie.MaxAge)
	}

	var storedHash []byte
	var expires time.Time
	if err := testPool.QueryRow(ctx, "SELECT token_hash, expires_at FROM sessions").Scan(&storedHash, &expires); err != nil {
		t.Fatalf("baca sessions: %v", err)
	}
	if string(storedHash) == token {
		t.Error("token mentah tidak boleh disimpan di DB")
	}
	if string(storedHash) != string(auth.HashToken(token)) {
		t.Error("DB harus menyimpan SHA-256 token")
	}
	if d := time.Until(expires); d < 167*time.Hour || d > 169*time.Hour {
		t.Errorf("expires_at di luar perkiraan: %v", expires)
	}

	me := e.do(http.MethodGet, "/api/auth/me", "", token, "")
	if me.Code != http.StatusOK {
		t.Fatalf("/me status=%d", me.Code)
	}
	if got := me.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control /me=%q want=no-store", got)
	}
	meBody := decodeBody[authResponse](t, me)
	if !meBody.Authenticated || meBody.Username != testUsername {
		t.Errorf("me=%+v", meBody)
	}

	// Logout tanpa cookie ditolak.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/logout", "", "", testOrigin), http.StatusUnauthorized)
	// Logout tanpa Origin ditolak CSRF.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/logout", "", token, ""), http.StatusForbidden)

	out := e.do(http.MethodPost, "/api/auth/logout", "", token, testOrigin)
	if out.Code != http.StatusNoContent {
		t.Fatalf("logout status=%d body=%s", out.Code, out.Body.String())
	}
	if out.Body.Len() != 0 {
		t.Errorf("logout 204 harus tanpa body: %q", out.Body.String())
	}
	cleared := false
	for _, c := range out.Result().Cookies() {
		if c.Name == auth.SessionCookieName && c.Value == "" && c.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Errorf("cookie sesi tidak dibersihkan: %v", out.Result().Header.Values("Set-Cookie"))
	}
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("sessions setelah logout=%d", n)
	}
	assertErrorResponse(t, e.do(http.MethodGet, "/api/auth/me", "", token, ""), http.StatusUnauthorized)
}

func TestCookieSecureAndTTLBoundary(t *testing.T) {
	e := newTestEnvWith(t, func(c *config.Config) {
		c.CookieSecure = true
		c.SessionTTLHours = 1
	})
	_, cookie := e.login()
	if !cookie.Secure {
		t.Error("COOKIE_SECURE=true harus menghasilkan Secure")
	}
	if cookie.MaxAge != 3600 {
		t.Errorf("MaxAge=%d", cookie.MaxAge)
	}
}

func TestLoginFailuresAndCSRF(t *testing.T) {
	e := newTestEnv(t)

	validBody := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)

	// CSRF: Origin hilang/salah/ganda -> 403.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", testOrigin, func(r *http.Request) {
		r.Header.Add("Origin", testOrigin)
	}), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", "https://jahat.example"), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", "http://127.0.0.1:9999"), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", "null"), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", validBody, "", "", withHeader("Referer", "https://jahat.example/x")), http.StatusForbidden)

	// JSON ketat.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", `{"username":`, "", testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", `{"username":"a","password":"b","extra":1}`, "", testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", `{"username":"a","password":"b"}{"x":1}`, "", testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", `{"username":"a"}`, "", testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", ``, "", testOrigin), http.StatusBadRequest)

	// Kredensial salah -> 401, tanpa sesi.
	wrongPass := fmt.Sprintf(`{"username":%q,"password":"sandi-salah"}`, testUsername)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongPass, "", testOrigin), http.StatusUnauthorized)
	wrongUser := fmt.Sprintf(`{"username":"pengguna-lain","password":%q}`, testPassword)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongUser, "", testOrigin), http.StatusUnauthorized)
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("login gagal tidak boleh membuat sesi, sessions=%d", n)
	}

	// Referer valid diterima sebagai fallback.
	rec := e.do(http.MethodPost, "/api/auth/login", validBody, "", "", withHeader("Referer", testOrigin+"/login"))
	if rec.Code != http.StatusOK {
		t.Fatalf("login via Referer status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Cookie asing/tidak dikenal -> 401.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/auth/me", "", "token-palsu", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/auth/me", "", "", ""), http.StatusUnauthorized)
}

func TestPublicOriginAllowed(t *testing.T) {
	e := newTestEnvWith(t, func(c *config.Config) {
		c.PublicOrigin = "https://contoh.example"
	})
	body := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)
	rec := e.do(http.MethodPost, "/api/auth/login", body, "", "https://contoh.example")
	if rec.Code != http.StatusOK {
		t.Fatalf("origin publik ditolak: %d %s", rec.Code, rec.Body.String())
	}
	rec2 := e.do(http.MethodPost, "/api/auth/login", body, "", testOrigin)
	if rec2.Code != http.StatusOK {
		t.Fatalf("origin lokal ditolak saat PUBLIC_ORIGIN diset: %d", rec2.Code)
	}
}

func TestRateLimitLogin(t *testing.T) {
	e := newTestEnv(t)
	wrongBody := fmt.Sprintf(`{"username":%q,"password":"sandi-salah"}`, testUsername)
	rightBody := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)

	for i := 0; i < 5; i++ {
		rec := e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin)
		assertErrorResponse(t, rec, http.StatusUnauthorized)
	}
	// Percobaan ke-6 (walau kredensial benar) kena 429.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin), http.StatusTooManyRequests)
	// Spoof X-Forwarded-For tidak boleh melewati batas (kunci tetap RemoteAddr host).
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, withHeader("X-Forwarded-For", "198.51.100.77")), http.StatusTooManyRequests)
	// Host lain tetap boleh.
	other := e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, withRemote("127.0.0.2:55555"))
	if other.Code != http.StatusOK {
		t.Fatalf("host lain terblokir: %d %s", other.Code, other.Body.String())
	}
}

func TestRateLimitConcurrentBurst(t *testing.T) {
	e := newTestEnv(t)
	wrongBody := fmt.Sprintf(`{"username":%q,"password":"sandi-salah"}`, testUsername)

	const total = 20
	var unauthorized, tooMany, other atomic.Int64
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < total; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			rec := e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin)
			switch rec.Code {
			case http.StatusUnauthorized:
				unauthorized.Add(1)
			case http.StatusTooManyRequests:
				tooMany.Add(1)
			default:
				other.Add(1)
			}
		}()
	}
	close(start)
	wg.Wait()

	if unauthorized.Load() != 5 {
		t.Errorf("percobaan yang dijalankan=%d want=5", unauthorized.Load())
	}
	if tooMany.Load() != total-5 {
		t.Errorf("respons 429=%d want=%d", tooMany.Load(), total-5)
	}
	if other.Load() != 0 {
		t.Errorf("status tak terduga=%d", other.Load())
	}
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("sessions=%d want=0", n)
	}
}

func TestClientHostTrustCloudflareProxy(t *testing.T) {
	cases := []struct {
		name   string
		trust  bool
		remote string
		header string
		want   string
	}{
		{"flag false loopback", false, "127.0.0.1:40000", "198.51.100.1", "127.0.0.1"},
		{"flag true loopback ipv4", true, "127.0.0.1:40000", "198.51.100.1", "198.51.100.1"},
		{"flag true loopback ipv6", true, "[::1]:40000", "2001:db8::1", "2001:db8::"},
		{"flag true ipv6 prefix64 low", true, "127.0.0.1:40000", "2001:db8:abcd:12::1", "2001:db8:abcd:12::"},
		{"flag true ipv6 prefix64 high", true, "127.0.0.1:40000", "2001:db8:abcd:12:ffff::9", "2001:db8:abcd:12::"},
		{"flag true ipv4-mapped ipv6", true, "127.0.0.1:40000", "::ffff:198.51.100.10", "198.51.100.10"},
		{"flag true non-loopback", true, "203.0.113.5:40000", "198.51.100.1", "203.0.113.5"},
		{"flag true other loopback range", true, "127.0.0.2:40000", "198.51.100.1", "127.0.0.2"},
		{"flag true invalid header", true, "127.0.0.1:40000", "bukan-ip", "127.0.0.1"},
		{"flag true empty header", true, "127.0.0.1:40000", "", "127.0.0.1"},
		{"flag true header list", true, "127.0.0.1:40000", "198.51.100.1, 10.0.0.1", "127.0.0.1"},
		{"flag true header with port", true, "127.0.0.1:40000", "198.51.100.1:443", "127.0.0.1"},
		{"flag true loopback ipv6 invalid", true, "[::1]:40000", "", "::1"},
	}
	for _, tc := range cases {
		srv := &Server{cfg: config.Config{TrustCloudflareProxy: tc.trust}}
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080/api/auth/login", nil)
		req.RemoteAddr = tc.remote
		if tc.header != "" {
			req.Header.Set("CF-Connecting-IP", tc.header)
		}
		if got := srv.clientHost(req); got != tc.want {
			t.Errorf("%s: clientHost=%q want=%q", tc.name, got, tc.want)
		}
	}

	// Multi-header CF-Connecting-IP harus diabaikan (fallback ke RemoteAddr).
	srv := &Server{cfg: config.Config{TrustCloudflareProxy: true}}
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:40000"
	req.Header.Add("CF-Connecting-IP", "198.51.100.1")
	req.Header.Add("CF-Connecting-IP", "198.51.100.2")
	if got := srv.clientHost(req); got != "127.0.0.1" {
		t.Errorf("multi-header: clientHost=%q want=127.0.0.1", got)
	}
}

func TestRateLimitTrustCloudflareProxy(t *testing.T) {
	wrongBody := fmt.Sprintf(`{"username":%q,"password":"sandi-salah"}`, testUsername)
	rightBody := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)
	cf := func(ip string) reqOpt { return withHeader("CF-Connecting-IP", ip) }

	// (a) Flag false: header diabaikan, semua percobaan loopback berbagi batas.
	e := newTestEnvWith(t, func(c *config.Config) { c.TrustCloudflareProxy = false })
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin, cf("198.51.100.1")), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("198.51.100.2")), http.StatusTooManyRequests)

	// (b) Flag true + loopback: tiap IP CF punya kuota terpisah (IPv4 & IPv6).
	e = newTestEnvWith(t, func(c *config.Config) { c.TrustCloudflareProxy = true })
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin, cf("198.51.100.10")), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("198.51.100.10")), http.StatusTooManyRequests)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("::ffff:198.51.100.10")), http.StatusTooManyRequests)
	if rec := e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("198.51.100.11")); rec.Code != http.StatusOK {
		t.Fatalf("IP CF lain terblokir: %d %s", rec.Code, rec.Body.String())
	}
	ipv6 := withRemote("[::1]:40000")
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin, ipv6, cf("2001:db8::1")), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, ipv6, cf("2001:db8::1")), http.StatusTooManyRequests)
	// Rotasi alamat IPv6 dalam /64 yang sama berbagi kuota.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, ipv6, cf("2001:db8::dead:beef")), http.StatusTooManyRequests)
	if rec := e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, ipv6, cf("2001:db8:1::2")); rec.Code != http.StatusOK {
		t.Fatalf("IP CF IPv6 /64 lain terblokir: %d %s", rec.Code, rec.Body.String())
	}

	// (c) Flag true + non-loopback: header diabaikan (anti-spoof).
	e = newTestEnvWith(t, func(c *config.Config) { c.TrustCloudflareProxy = true })
	remote := withRemote("203.0.113.5:40000")
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin, remote, cf("198.51.100.20")), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, remote, cf("198.51.100.21")), http.StatusTooManyRequests)
	if rec := e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, withRemote("203.0.113.6:40000"), cf("198.51.100.20")); rec.Code != http.StatusOK {
		t.Fatalf("peer non-loopback lain terblokir: %d %s", rec.Code, rec.Body.String())
	}

	// (d) Flag true + loopback + header invalid/kosong: fallback ke loopback.
	e = newTestEnvWith(t, func(c *config.Config) { c.TrustCloudflareProxy = true })
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin, cf("bukan-ip")), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("")), http.StatusTooManyRequests)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin, cf("198.51.100.1, 198.51.100.2")), http.StatusTooManyRequests)
}

func TestRateLimitResetOnSuccess(t *testing.T) {
	e := newTestEnv(t)
	wrongBody := fmt.Sprintf(`{"username":%q,"password":"sandi-salah"}`, testUsername)
	rightBody := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)

	for i := 0; i < 4; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin), http.StatusUnauthorized)
	}
	if rec := e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("login sukses setelah 4 gagal status=%d", rec.Code)
	}
	for i := 0; i < 5; i++ {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", wrongBody, "", testOrigin), http.StatusUnauthorized)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/auth/login", rightBody, "", testOrigin), http.StatusTooManyRequests)
}

func TestExpiredSessionRejectedAndCleaned(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()

	token, _ := e.login()

	// Batas: sesi masih berlaku 1 menit ke depan -> 200.
	if _, err := testPool.Exec(ctx, "UPDATE sessions SET expires_at = now() + interval '1 minute'"); err != nil {
		t.Fatal(err)
	}
	if rec := e.do(http.MethodGet, "/api/auth/me", "", token, ""); rec.Code != http.StatusOK {
		t.Fatalf("sesi valid 1 menit ditolak: %d", rec.Code)
	}

	// Sesi kadaluarsa -> 401 + dibersihkan dari DB.
	if _, err := testPool.Exec(ctx, "UPDATE sessions SET expires_at = now() - interval '1 second'"); err != nil {
		t.Fatal(err)
	}
	rec := e.do(http.MethodGet, "/api/auth/me", "", token, "")
	assertErrorResponse(t, rec, http.StatusUnauthorized)
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("sesi kadaluarsa tidak dibersihkan: sessions=%d", n)
	}
	cleared := false
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.SessionCookieName && c.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Error("cookie sesi kadaluarsa seharusnya dibersihkan")
	}

	// Token tak dikenal -> 401 tanpa cleanup (hindari write-amplification).
	oldHash := auth.HashToken("token-kadaluarsa-lain")
	if _, err := testPool.Exec(ctx, "INSERT INTO sessions (token_hash, expires_at) VALUES ($1, now() - interval '5 minutes')", oldHash); err != nil {
		t.Fatal(err)
	}
	assertErrorResponse(t, e.do(http.MethodGet, "/api/auth/me", "", "token-tak-dikenal", ""), http.StatusUnauthorized)
	if n := countRows(t, "sessions"); n != 1 {
		t.Errorf("ErrNoRows tidak boleh cleanup: sessions=%d want=1", n)
	}

	// Login sukses menjalankan cleanup sesi kadaluarsa.
	e.login()
	var oldLeft int
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM sessions WHERE token_hash = $1", oldHash).Scan(&oldLeft); err != nil {
		t.Fatal(err)
	}
	if oldLeft != 0 {
		t.Errorf("sesi kadaluarsa tidak dibersihkan saat login: %d", oldLeft)
	}
	if n := countRows(t, "sessions"); n != 1 {
		t.Errorf("sessions setelah login=%d want=1", n)
	}
}
