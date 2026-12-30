package httpapi

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/auth"
	"kanbanboard/internal/db"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type authResponse struct {
	Authenticated bool   `json:"authenticated"`
	Username      string `json:"username"`
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := decodeJSON(w, r, &req, maxLoginBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload login tidak valid")
		return
	}
	if req.Username == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "username dan password wajib diisi")
		return
	}

	host := s.clientHost(r)
	if !s.limiter.Reserve(host) {
		writeError(w, http.StatusTooManyRequests, "terlalu banyak percobaan login")
		return
	}

	if !auth.VerifyCredentials(req.Username, req.Password, s.cfg.AuthUsername, s.cfg.AuthPasswordHash) {
		writeError(w, http.StatusUnauthorized, "kredensial tidak valid")
		return
	}
	s.limiter.Reset(host)
	s.cleanupExpiredSessions(r.Context())

	token, hash, err := auth.GenerateSessionToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	ttl := s.cfg.SessionTTL()
	expires := time.Now().Add(ttl)
	if err := s.queries.CreateSession(r.Context(), db.CreateSessionParams{
		TokenHash: hash,
		ExpiresAt: pgtype.Timestamptz{Time: expires, Valid: true},
	}); err != nil {
		s.logDBError("create_session", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	http.SetCookie(w, auth.NewSessionCookie(token, s.cfg.CookieSecure, ttl))
	writeJSON(w, http.StatusOK, authResponse{Authenticated: true, Username: s.cfg.AuthUsername})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	token, _ := r.Context().Value(tokenCtxKey).(string)
	if token != "" {
		if err := s.queries.DeleteSession(r.Context(), auth.HashToken(token)); err != nil {
			s.logDBError("delete_session", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	s.expireCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, authResponse{Authenticated: true, Username: s.cfg.AuthUsername})
}

func (s *Server) clientHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	if s.cfg.TrustCloudflareProxy {
		peer, err := netip.ParseAddr(host)
		if err == nil {
			peer = peer.Unmap()
			if peer == netip.AddrFrom4([4]byte{127, 0, 0, 1}) || peer == netip.IPv6Loopback() {
				vals := r.Header.Values("CF-Connecting-IP")
				if len(vals) == 1 {
					if cf, err := netip.ParseAddr(strings.TrimSpace(vals[0])); err == nil && cf.Zone() == "" {
						cf = cf.Unmap()
						if cf.Is6() {
							return netip.PrefixFrom(cf, 64).Masked().Addr().String()
						}
						return cf.String()
					}
				}
			}
		}
	}
	return host
}
