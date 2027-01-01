package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/config"
	"kanbanboard/internal/db"
	tg "kanbanboard/internal/telegram"
)

func locOf(cfg config.Config) *time.Location {
	if cfg.Location != nil {
		return cfg.Location
	}
	return time.UTC
}

func (s *Server) telegramClient() *tg.Client {
	base := s.telegramBaseURL
	if base == "" {
		base = "https://api.telegram.org"
	}
	return tg.NewClient(s.cfg.TelegramBotToken, s.cfg.TelegramTargets, base)
}

type digestRunResponse struct {
	Kind         string  `json:"kind"`
	Status       string  `json:"status"`
	OverdueCount int32   `json:"overdue_count"`
	TodayCount   int32   `json:"today_count"`
	SentCount    int32   `json:"sent_count"`
	FailedCount  int32   `json:"failed_count"`
	ErrorMessage string  `json:"error_message"`
	SentAt       *string `json:"sent_at"`
}

func runToResponse(r db.TelegramDigestRun) digestRunResponse {
	return digestRunResponse{
		Kind: r.Kind, Status: r.Status, OverdueCount: r.OverdueCount, TodayCount: r.TodayCount,
		SentCount: r.SentCount, FailedCount: r.FailedCount,
		ErrorMessage: r.ErrorMessage, SentAt: formatTimestamp(r.SentAt),
	}
}

func (s *Server) latestRun(ctx context.Context) *digestRunResponse {
	row, err := s.queries.GetLatestDigestRun(ctx)
	if err != nil {
		return nil
	}
	v := runToResponse(row)
	return &v
}

func (s *Server) handleTelegramStatus(w http.ResponseWriter, r *http.Request) {
	resp := map[string]any{
		"configured":    s.cfg.TelegramConfigured(),
		"enabled":       s.cfg.TelegramDigestEnabled,
		"active":        s.cfg.TelegramDigestActive(),
		"target_count":  len(s.cfg.TelegramTargets),
		"schedule_time": s.cfg.TelegramDigestTime,
		"timezone":      s.cfg.AppTimezone,
		"last_run":      s.latestRun(r.Context()),
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleTelegramTest(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.TelegramConfigured() {
		writeError(w, http.StatusBadRequest, "telegram belum dikonfigurasi di .env")
		return
	}
	client := s.telegramClient()
	sched := &tg.Scheduler{Cfg: s.cfg, Q: s.queries, Client: client}
	now := time.Now()
	overdue, dueToday, counts, err := sched.Collect(r.Context(), now)
	if err != nil {
		s.logDBError("telegram_test_collect", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	local := now.In(locOf(s.cfg))
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, locOf(s.cfg))
	text := tg.FormatDigest(overdue, dueToday, today)
	sendCtx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	sum := client.SendAll(sendCtx, text)
	oc := int32(counts.Overdue)
	tc := int32(counts.DueToday)
	errMsg := tg.TruncateError(s.cfg.Redact(sum.SafeError), 300)
	run, err := s.queries.CreateDigestRun(r.Context(), db.CreateDigestRunParams{
		DigestDate:   pgtype.Date{Time: today, Valid: true},
		Kind:         "manual",
		Status:       sum.Status,
		OverdueCount: oc,
		TodayCount:   tc,
		SentCount:    int32(sum.Sent),
		FailedCount:  int32(sum.Failed),
		ErrorMessage: errMsg,
	})
	if err != nil {
		s.logDBError("create_digest_run_manual", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	last := runToResponse(run)
	totalTargets := len(s.cfg.TelegramTargets)
	if sum.Sent > 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"sent":          true,
			"status":        sum.Status,
			"overdue_count": oc,
			"today_count":   tc,
			"sent_count":    sum.Sent,
			"failed_count":  sum.Failed,
			"total_targets": totalTargets,
			"sent_at":       formatTimestamp(run.SentAt),
			"last_run":      last,
		})
		return
	}
	writeJSON(w, http.StatusBadGateway, map[string]any{
		"error":         errMsg,
		"sent":          false,
		"status":        "failed",
		"overdue_count": oc,
		"today_count":   tc,
		"sent_count":    0,
		"failed_count":  sum.Failed,
		"total_targets": totalTargets,
		"sent_at":       formatTimestamp(run.SentAt),
		"last_run":      last,
	})
}
