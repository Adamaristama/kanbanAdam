package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func TestVerifyCredentials(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("sandi-uji-sintetis"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	const user = "pengguna-uji"
	h := string(hash)

	cases := []struct {
		name     string
		user     string
		password string
		want     bool
	}{
		{"benar", user, "sandi-uji-sintetis", true},
		{"password salah", user, "sandi-salah", false},
		{"username salah", "pengguna-lain", "sandi-uji-sintetis", false},
		{"keduanya salah", "pengguna-lain", "sandi-salah", false},
		{"username beda kapital", "Pengguna-Uji", "sandi-uji-sintetis", false},
		{"password kosong", user, "", false},
		{"username kosong", "", "sandi-uji-sintetis", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := VerifyCredentials(tc.user, tc.password, user, h); got != tc.want {
				t.Errorf("got=%v want=%v", got, tc.want)
			}
		})
	}
}

func TestGenerateSessionToken(t *testing.T) {
	token, hash, err := GenerateSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	if len(token) != 43 {
		t.Errorf("panjang token=%d", len(token))
	}
	if strings.ContainsAny(token, "+/=") {
		t.Errorf("token bukan base64url raw: %q", token)
	}
	if len(hash) != 32 {
		t.Errorf("panjang hash=%d", len(hash))
	}
	if string(hash) == token {
		t.Error("hash tidak boleh sama dengan token mentah")
	}
	if string(HashToken(token)) != string(hash) {
		t.Error("HashToken tidak cocok")
	}
	token2, _, err := GenerateSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	if token == token2 {
		t.Error("token harus unik")
	}
}

func TestCookieAttributes(t *testing.T) {
	c := NewSessionCookie("token-uji", true, 2*time.Hour)
	if c.Name != SessionCookieName || c.Value != "token-uji" {
		t.Errorf("cookie=%+v", c)
	}
	if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" {
		t.Errorf("atribut cookie salah: %+v", c)
	}
	if c.MaxAge != 7200 {
		t.Errorf("MaxAge=%d", c.MaxAge)
	}
	clear := ClearSessionCookie(false)
	if clear.MaxAge >= 0 || clear.Value != "" || !clear.HttpOnly || clear.Path != "/" {
		t.Errorf("clear cookie salah: %+v", clear)
	}
}

func TestOriginChecker(t *testing.T) {
	oc, err := NewOriginChecker("http://127.0.0.1:8080", "https://contoh.example")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name    string
		origin  string
		referer string
		want    bool
	}{
		{"origin lokal", "http://127.0.0.1:8080", "", true},
		{"origin publik", "https://contoh.example", "", true},
		{"origin kapital", "HTTP://127.0.0.1:8080", "", true},
		{"referer lokal", "", "http://127.0.0.1:8080/board?x=1", true},
		{"referer publik", "", "https://contoh.example/tasks/1", true},
		{"origin kosong referer kosong", "", "", false},
		{"origin port salah", "http://127.0.0.1:9999", "", false},
		{"origin asing", "https://jahat.example", "", false},
		{"origin null", "null", "", false},
		{"origin dengan path", "http://127.0.0.1:8080/evil", "", false},
		{"referer asing", "", "https://jahat.example/x", false},
		{"referer bukan url", "", "::bukan-url::", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/tasks", nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if tc.referer != "" {
				req.Header.Set("Referer", tc.referer)
			}
			if got := oc.Allowed(req); got != tc.want {
				t.Errorf("Allowed=%v want=%v", got, tc.want)
			}
		})
	}
	if _, err := NewOriginChecker("bukan-origin", ""); err == nil {
		t.Error("origin lokal invalid seharusnya error")
	}

	dupOrigin := httptest.NewRequest(http.MethodPost, "/api/tasks", nil)
	dupOrigin.Header.Add("Origin", "http://127.0.0.1:8080")
	dupOrigin.Header.Add("Origin", "http://127.0.0.1:8080")
	if oc.Allowed(dupOrigin) {
		t.Error("Origin ganda seharusnya ditolak")
	}
	dupReferer := httptest.NewRequest(http.MethodPost, "/api/tasks", nil)
	dupReferer.Header.Add("Referer", "http://127.0.0.1:8080/a")
	dupReferer.Header.Add("Referer", "http://127.0.0.1:8080/b")
	if oc.Allowed(dupReferer) {
		t.Error("Referer ganda seharusnya ditolak")
	}
}

func TestRateLimiter(t *testing.T) {
	now := time.Unix(1000, 0)
	l := NewRateLimiter(3, time.Minute)
	l.now = func() time.Time { return now }

	for i := 0; i < 3; i++ {
		if !l.Reserve("a") {
			t.Fatalf("percobaan ke-%d seharusnya diizinkan", i+1)
		}
	}
	if l.Reserve("a") {
		t.Fatal("percobaan ke-4 harus ditolak")
	}
	if !l.Reserve("b") {
		t.Fatal("host lain tidak boleh ikut terblokir")
	}

	l.Reset("a")
	if !l.Reserve("a") {
		t.Fatal("reset harus membuka blokir")
	}

	for i := 0; i < 2; i++ {
		l.Reserve("c")
	}
	if !l.Reserve("c") {
		t.Fatal("percobaan ke-3 c harus diizinkan")
	}
	if l.Reserve("c") {
		t.Fatal("c harus terblokir setelah 3 percobaan")
	}
	now = now.Add(time.Minute + time.Second)
	if !l.Reserve("c") {
		t.Fatal("blokir harus kedaluwarsa setelah window")
	}
}

func TestRateLimiterConcurrentReserve(t *testing.T) {
	const max = 5
	l := NewRateLimiter(max, time.Minute)
	var allowed atomic.Int64
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			if l.Reserve("a") {
				allowed.Add(1)
			}
		}()
	}
	close(start)
	wg.Wait()
	if got := allowed.Load(); got != max {
		t.Fatalf("yang diizinkan=%d want=%d", got, max)
	}
}
