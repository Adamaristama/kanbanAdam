package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
)

func testStaticAssets() fstest.MapFS {
	return fstest.MapFS{
		"index.html":           {Data: []byte("<!doctype html><div id=root></div>")},
		"sw.js":                {Data: []byte("// service worker")},
		"manifest.webmanifest": {Data: []byte(`{"name":"uji"}`)},
		"assets/app-abc123.js": {Data: []byte("console.log('ok')")},
		".gitkeep":             {Data: []byte("")},
	}
}

func TestStaticSPAAndCacheHeaders(t *testing.T) {
	e := newTestEnv(t)
	e.srv.assets = testStaticAssets()

	cases := []struct {
		name       string
		path       string
		wantStatus int
		wantBody   string
		wantCache  string
	}{
		{"root index", "/", http.StatusOK, "<div id=root>", "no-cache"},
		{"index.html", "/index.html", http.StatusOK, "<div id=root>", "no-cache"},
		{"spa login", "/login", http.StatusOK, "<div id=root>", "no-cache"},
		{"spa nested", "/papan/123", http.StatusOK, "<div id=root>", "no-cache"},
		{"service worker", "/sw.js", http.StatusOK, "service worker", "no-cache"},
		{"hashed asset", "/assets/app-abc123.js", http.StatusOK, "console.log", "public, max-age=31536000, immutable"},
		{"manifest", "/manifest.webmanifest", http.StatusOK, `"name":"uji"`, "no-cache"},
	}
	for _, tc := range cases {
		rec := e.do(http.MethodGet, tc.path, "", "", "")
		if rec.Code != tc.wantStatus {
			t.Errorf("%s: status=%d want=%d", tc.name, rec.Code, tc.wantStatus)
			continue
		}
		if !strings.Contains(rec.Body.String(), tc.wantBody) {
			t.Errorf("%s: body=%q tidak memuat %q", tc.name, rec.Body.String(), tc.wantBody)
		}
		if got := rec.Header().Get("Cache-Control"); got != tc.wantCache {
			t.Errorf("%s: Cache-Control=%q want=%q", tc.name, got, tc.wantCache)
		}
		assertSecurityHeaders(t, rec)
	}

	head := e.do(http.MethodHead, "/", "", "", "")
	if head.Code != http.StatusOK {
		t.Errorf("HEAD / status=%d", head.Code)
	}
	if head.Body.Len() != 0 {
		t.Errorf("HEAD / harus tanpa body: %q", head.Body.String())
	}
}

func TestStaticNotFoundAndMethodRules(t *testing.T) {
	e := newTestEnv(t)
	e.srv.assets = testStaticAssets()

	for _, p := range []string{"/.gitkeep", "/assets/.hidden", "/assets/tidak-ada.js", "/tidak-ada.js", "/assets/tidak-ada"} {
		rec := e.do(http.MethodGet, p, "", "", "")
		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s status=%d want=404", p, rec.Code)
		}
		assertSecurityHeaders(t, rec)
	}

	// /api dan /api/* tak terdaftar tetap JSON 404, bukan index.html, dengan no-store.
	for _, p := range []string{"/api", "/api/tidak-ada"} {
		recAPI := e.do(http.MethodGet, p, "", "", "")
		assertErrorResponse(t, recAPI, http.StatusNotFound)
		if got := recAPI.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("Cache-Control %s=%q want=no-store", p, got)
		}
		assertSecurityHeaders(t, recAPI)
	}

	// Method non-GET/HEAD pada handler static/SPA -> 405.
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		rec := e.do(method, "/login", "", "", testOrigin)
		if rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("%s /login status=%d want=405", method, rec.Code)
		}
		if allow := rec.Header().Get("Allow"); allow != "GET, HEAD" {
			t.Errorf("%s /login Allow=%q", method, allow)
		}
		assertSecurityHeaders(t, rec)
	}
}

func TestStaticHandlerWithoutBuiltAssets(t *testing.T) {
	e := newTestEnv(t)
	e.srv.assets = fstest.MapFS{".gitkeep": {Data: []byte("")}}

	rec := e.do(http.MethodGet, "/", "", "", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("tanpa index.html status=%d want=404", rec.Code)
	}
	assertSecurityHeaders(t, rec)

	recAPI := e.do(http.MethodGet, "/api/tidak-ada", "", "", "")
	var payload map[string]string
	if err := json.Unmarshal(recAPI.Body.Bytes(), &payload); err != nil {
		t.Fatalf("JSON 404 tidak valid: %v body=%s", err, recAPI.Body.String())
	}
	if recAPI.Code != http.StatusNotFound || payload["error"] == "" {
		t.Errorf("/api/tidak-ada status=%d body=%s", recAPI.Code, recAPI.Body.String())
	}
}
