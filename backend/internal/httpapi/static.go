package httpapi

import (
	"bytes"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"
)

const (
	cacheNoCache   = "no-cache"
	cacheImmutable = "public, max-age=31536000, immutable"
)

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if p == "/api" || strings.HasPrefix(p, "/api/") {
		writeError(w, http.StatusNotFound, "tidak ditemukan")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "metode tidak diizinkan")
		return
	}
	if hasDotSegment(p) {
		http.NotFound(w, r)
		return
	}

	name := strings.TrimPrefix(p, "/")
	if name == "" {
		name = "index.html"
	}
	if data, ok := readAsset(s.assets, name); ok {
		if strings.HasPrefix(p, "/assets/") {
			w.Header().Set("Cache-Control", cacheImmutable)
		} else {
			w.Header().Set("Cache-Control", cacheNoCache)
		}
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
		return
	}

	// Missing static files never fall back to the SPA shell.
	if strings.HasPrefix(p, "/assets/") || path.Ext(name) != "" {
		http.NotFound(w, r)
		return
	}
	if data, ok := readAsset(s.assets, "index.html"); ok {
		w.Header().Set("Cache-Control", cacheNoCache)
		http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(data))
		return
	}
	http.NotFound(w, r)
}

func readAsset(fsys fs.FS, name string) ([]byte, bool) {
	if fsys == nil {
		return nil, false
	}
	data, err := fs.ReadFile(fsys, name)
	if err != nil {
		return nil, false
	}
	return data, true
}

func hasDotSegment(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return false
}
