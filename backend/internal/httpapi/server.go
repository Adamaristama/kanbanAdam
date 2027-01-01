package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"kanbanboard/internal/auth"
	"kanbanboard/internal/config"
	"kanbanboard/internal/db"
	"kanbanboard/internal/webui"
)

const (
	securityCSP  = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
	maxLoginBody = 4 << 10
	maxTaskBody  = 64 << 10
	loginMaxFail = 5
	loginWindow  = 15 * time.Minute
)

type ctxKey int

const tokenCtxKey ctxKey = iota

// Server wires the HTTP routes to config, database, and security helpers.
type Server struct {
	cfg             config.Config
	pool            *pgxpool.Pool
	queries         *db.Queries
	origin          *auth.OriginChecker
	limiter         *auth.RateLimiter
	mux             *http.ServeMux
	assets          fs.FS
	telegramBaseURL string
}

// New constructs a Server with routes registered.
func New(cfg config.Config, pool *pgxpool.Pool) (*Server, error) {
	origin, err := auth.NewOriginChecker(cfg.LocalOrigin(), cfg.PublicOrigin)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg:     cfg,
		pool:    pool,
		queries: db.New(pool),
		origin:  origin,
		limiter: auth.NewRateLimiter(loginMaxFail, loginWindow),
		mux:     http.NewServeMux(),
		assets:  webui.Assets(),
	}
	s.routes()
	return s, nil
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealth)
	s.mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	s.mux.HandleFunc("POST /api/auth/logout", s.requireAuth(s.handleLogout))
	s.mux.HandleFunc("GET /api/auth/me", s.requireAuth(s.handleMe))
	s.mux.HandleFunc("GET /api/card-templates", s.requireAuth(s.handleListCardTemplates))
	s.mux.HandleFunc("POST /api/card-templates", s.requireAuth(s.handleCreateCardTemplate))
	s.mux.HandleFunc("PATCH /api/card-templates/{id}", s.requireAuth(s.handlePatchCardTemplate))
	s.mux.HandleFunc("DELETE /api/card-templates/{id}", s.requireAuth(s.handleDeleteCardTemplate))
	s.mux.HandleFunc("GET /api/workspace-templates", s.requireAuth(s.handleListWorkspaceTemplates))
	s.mux.HandleFunc("POST /api/workspace-templates", s.requireAuth(s.handleCreateWorkspaceTemplate))
	s.mux.HandleFunc("PATCH /api/workspace-templates/{id}", s.requireAuth(s.handlePatchWorkspaceTemplate))
	s.mux.HandleFunc("DELETE /api/workspace-templates/{id}", s.requireAuth(s.handleDeleteWorkspaceTemplate))
	s.mux.HandleFunc("GET /api/workspaces", s.requireAuth(s.handleListWorkspaces))
	s.mux.HandleFunc("POST /api/workspaces", s.requireAuth(s.handleCreateWorkspace))
	s.mux.HandleFunc("PATCH /api/workspaces/{id}", s.requireAuth(s.handlePatchWorkspace))
	s.mux.HandleFunc("DELETE /api/workspaces/{id}", s.requireAuth(s.handleDeleteWorkspace))
	s.mux.HandleFunc("GET /api/workspaces/{id}/columns", s.requireAuth(s.handleListColumns))
	s.mux.HandleFunc("POST /api/workspaces/{id}/columns", s.requireAuth(s.handleCreateColumn))
	s.mux.HandleFunc("POST /api/workspaces/{id}/columns/reorder", s.requireAuth(s.handleReorderColumns))
	s.mux.HandleFunc("PATCH /api/columns/{id}", s.requireAuth(s.handlePatchColumn))
	s.mux.HandleFunc("DELETE /api/columns/{id}", s.requireAuth(s.handleDeleteColumn))
	s.mux.HandleFunc("GET /api/workspaces/{id}/custom-fields", s.requireAuth(s.handleListCustomFields))
	s.mux.HandleFunc("POST /api/workspaces/{id}/custom-fields", s.requireAuth(s.handleCreateCustomField))
	s.mux.HandleFunc("POST /api/workspaces/{id}/custom-fields/reorder", s.requireAuth(s.handleReorderCustomFields))
	s.mux.HandleFunc("PATCH /api/custom-fields/{id}", s.requireAuth(s.handlePatchCustomField))
	s.mux.HandleFunc("DELETE /api/custom-fields/{id}", s.requireAuth(s.handleDeleteCustomField))
	s.mux.HandleFunc("PATCH /api/tasks/{id}/custom-fields", s.requireAuth(s.handlePatchTaskCustomFields))
	s.mux.HandleFunc("GET /api/workspaces/{id}/labels", s.requireAuth(s.handleListLabels))
	s.mux.HandleFunc("POST /api/workspaces/{id}/labels", s.requireAuth(s.handleCreateLabel))
	s.mux.HandleFunc("PATCH /api/labels/{id}", s.requireAuth(s.handlePatchLabel))
	s.mux.HandleFunc("DELETE /api/labels/{id}", s.requireAuth(s.handleDeleteLabel))
	s.mux.HandleFunc("GET /api/tasks/today", s.requireAuth(s.handleListTodayTasks))
	s.mux.HandleFunc("GET /api/notifications/telegram/status", s.requireAuth(s.handleTelegramStatus))
	s.mux.HandleFunc("POST /api/notifications/telegram/test", s.requireAuth(s.handleTelegramTest))
	s.mux.HandleFunc("POST /api/columns/{id}/archive-tasks", s.requireAuth(s.handleArchiveColumnTasks))
	s.mux.HandleFunc("POST /api/tasks/{id}/duplicate", s.requireAuth(s.handleDuplicateTask))
	s.mux.HandleFunc("POST /api/tasks/{id}/transfer", s.requireAuth(s.handleTransferTask))
	s.mux.HandleFunc("GET /api/tasks", s.requireAuth(s.handleListTasks))
	s.mux.HandleFunc("POST /api/tasks", s.requireAuth(s.handleCreateTask))
	s.mux.HandleFunc("GET /api/tasks/{id}", s.requireAuth(s.handleGetTask))
	s.mux.HandleFunc("PATCH /api/tasks/{id}", s.requireAuth(s.handlePatchTask))
	s.mux.HandleFunc("DELETE /api/tasks/{id}", s.requireAuth(s.handleDeleteTask))
	s.mux.HandleFunc("POST /api/tasks/{id}/move", s.requireAuth(s.handleMoveTask))
	s.mux.HandleFunc("POST /api/tasks/{id}/archive", s.requireAuth(s.handleArchiveTask))
	s.mux.HandleFunc("POST /api/tasks/{id}/restore", s.requireAuth(s.handleRestoreTask))
	s.mux.HandleFunc("POST /api/tasks/{id}/checklist", s.requireAuth(s.handleCreateChecklistItem))
	s.mux.HandleFunc("PATCH /api/tasks/{id}/checklist/{itemId}", s.requireAuth(s.handlePatchChecklistItem))
	s.mux.HandleFunc("DELETE /api/tasks/{id}/checklist/{itemId}", s.requireAuth(s.handleDeleteChecklistItem))
	s.mux.HandleFunc("POST /api/tasks/{id}/attachments", s.requireAuth(s.handleCreateAttachment))
	s.mux.HandleFunc("DELETE /api/tasks/{id}/attachments/{attachmentId}", s.requireAuth(s.handleDeleteAttachment))
	s.mux.HandleFunc("POST /api/tasks/{id}/activities", s.requireAuth(s.handleCreateActivity))
	s.mux.HandleFunc("DELETE /api/tasks/{id}/activities/{activityId}", s.requireAuth(s.handleDeleteActivity))
	s.mux.HandleFunc("/", s.handleStatic)
}

// Handler returns the middleware-wrapped HTTP handler.
func (s *Server) Handler() http.Handler {
	return s.securityHeaders(s.csrfCheck(s.mux))
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", securityCSP)
		if p := r.URL.Path; p == "/api" || strings.HasPrefix(p, "/api/") {
			h.Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) csrfCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPost, http.MethodPatch, http.MethodDelete:
			if !s.origin.Allowed(r) {
				writeError(w, http.StatusForbidden, "origin tidak diizinkan")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, ok := auth.SessionTokenFromRequest(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "sesi tidak valid")
			return
		}
		row, err := s.queries.GetSession(r.Context(), auth.HashToken(token))
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				s.expireCookie(w)
				writeError(w, http.StatusUnauthorized, "sesi tidak valid")
				return
			}
			s.logDBError("get_session", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		if !row.ExpiresAt.Valid || !time.Now().Before(row.ExpiresAt.Time) {
			if err := s.queries.DeleteSession(r.Context(), auth.HashToken(token)); err != nil {
				s.logDBError("delete_expired_session", err)
			}
			s.cleanupExpiredSessions(r.Context())
			s.expireCookie(w)
			writeError(w, http.StatusUnauthorized, "sesi kadaluarsa")
			return
		}
		ctx := context.WithValue(r.Context(), tokenCtxKey, token)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) cleanupExpiredSessions(ctx context.Context) {
	if err := s.queries.DeleteExpiredSessions(ctx); err != nil {
		s.logDBError("delete_expired_sessions", err)
	}
}

func (s *Server) expireCookie(w http.ResponseWriter) {
	http.SetCookie(w, auth.ClearSessionCookie(s.cfg.CookieSecure))
}

func (s *Server) logDBError(op string, err error) {
	slog.Error("database error", "op", op, "detail", s.cfg.Redact(err.Error()))
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any, maxBytes int64) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("data JSON tambahan tidak diizinkan")
	}
	return nil
}

func decodeStatus(w http.ResponseWriter, err error) int {
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		return http.StatusRequestEntityTooLarge
	}
	return http.StatusBadRequest
}
