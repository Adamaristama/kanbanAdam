package auth

import (
	"errors"
	"net/http"
	"net/url"
	"strings"
)

// OriginChecker validates mutation requests against allowed origins.
type OriginChecker struct {
	allowed map[string]struct{}
}

// NewOriginChecker builds a checker from the local origin and optional public origin.
func NewOriginChecker(localOrigin, publicOrigin string) (*OriginChecker, error) {
	oc := &OriginChecker{allowed: make(map[string]struct{})}
	local, err := normalizeOrigin(localOrigin)
	if err != nil {
		return nil, err
	}
	oc.allowed[local] = struct{}{}
	if strings.TrimSpace(publicOrigin) != "" {
		pub, err := normalizeOrigin(publicOrigin)
		if err != nil {
			return nil, err
		}
		oc.allowed[pub] = struct{}{}
	}
	return oc, nil
}

// Allowed reports whether the request Origin (or Referer fallback) matches.
func (oc *OriginChecker) Allowed(r *http.Request) bool {
	origins := r.Header.Values("Origin")
	if len(origins) > 1 {
		return false
	}
	if len(origins) == 1 {
		if origin := strings.TrimSpace(origins[0]); origin != "" {
			norm, ok := normalizeOriginStrict(origin)
			if !ok {
				return false
			}
			_, found := oc.allowed[norm]
			return found
		}
	}
	referers := r.Header.Values("Referer")
	if len(referers) > 1 {
		return false
	}
	if len(referers) == 0 {
		return false
	}
	referer := strings.TrimSpace(referers[0])
	if referer == "" {
		return false
	}
	u, err := url.Parse(referer)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	norm, ok := normalizeOriginStrict(u.Scheme + "://" + u.Host)
	if !ok {
		return false
	}
	_, found := oc.allowed[norm]
	return found
}

func normalizeOrigin(raw string) (string, error) {
	norm, ok := normalizeOriginStrict(raw)
	if !ok {
		return "", errors.New("origin tidak valid")
	}
	return norm, nil
}

func normalizeOriginStrict(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.EqualFold(raw, "null") {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", false
	}
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Host)
	if (scheme != "http" && scheme != "https") || host == "" {
		return "", false
	}
	if u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	return scheme + "://" + host, true
}
