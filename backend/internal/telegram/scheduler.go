package telegram

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/config"
	"kanbanboard/internal/db"
)

const maxErrorRunes = 300

// Scheduler collects today's digest items and records each scheduled run.
// q is the sqlc Queries (works with pool or tx via WithTx if needed).
type Scheduler struct {
	Cfg    config.Config
	Q      *db.Queries
	Client *Client
	// Now overrides the clock for tests; nil means time.Now.
	Now func() time.Time
}

func (s *Scheduler) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Scheduler) location() *time.Location {
	if s.Cfg.Location != nil {
		return s.Cfg.Location
	}
	return time.UTC
}

// TodayParts returns WIB date (midnight in location) and "HH:MM" prefix.
// dueTime checks whether the local time has reached TelegramDigestTime.
func (s *Scheduler) dueTime(now time.Time) bool {
	local := now.In(s.location())
	cur := local.Format("15:04")
	return cur >= s.Cfg.TelegramDigestTime
}

// Collect fetches overdue + due-today items for the WIB date of now.
func (s *Scheduler) Collect(ctx context.Context, now time.Time) (overdue, dueToday []Item, counts db.TodayCountsRow, err error) {
	local := now.In(s.location())
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, s.location())
	todayPg := pgtype.Date{Time: today, Valid: true}
	rows, err := s.Q.ListTodayTasks(ctx, db.ListTodayTasksParams{Today: todayPg})
	if err != nil {
		return nil, nil, db.TodayCountsRow{}, err
	}
	c, err := s.Q.TodayCounts(ctx, db.TodayCountsParams{Today: todayPg})
	if err != nil {
		return nil, nil, db.TodayCountsRow{}, err
	}
	for _, r := range rows {
		it := Item{
			Title:         r.Title,
			WorkspaceName: r.WorkspaceName,
			ColumnName:    r.ColumnName,
			Priority:      r.Priority,
			DueDate:       r.DueDate.Time.Format("2006-01-02"),
		}
		if r.DueDate.Time.Format("2006-01-02") < today.Format("2006-01-02") {
			overdue = append(overdue, it)
		} else {
			dueToday = append(dueToday, it)
		}
	}
	return overdue, dueToday, c, nil
}

func (s *Scheduler) redactMsg(msg string) string {
	return TruncateError(s.Cfg.Redact(msg), maxErrorRunes)
}

// RunOnce executes at most one scheduled run for now's WIB date.
// It atomically claims the day slot (INSERT ... ON CONFLICT DO NOTHING)
// before sending, then updates the claimed row with the final result —
// concurrent callers on the same WIB date cannot double-send.
// Returns true when a scheduled row already existed or was created this call.
func (s *Scheduler) RunOnce(ctx context.Context, now time.Time) (bool, error) {
	local := now.In(s.location())
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, s.location())
	todayPg := pgtype.Date{Time: today, Valid: true}

	claimed, err := s.Q.ClaimScheduledDigestRun(ctx, todayPg)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return true, nil // slot already claimed by another caller
		}
		return false, err
	}

	overdue, dueToday, counts, err := s.Collect(ctx, now)
	if err != nil {
		// Never leave the claimed slot stuck as a silent 'skipped'.
		_, uerr := s.Q.UpdateDigestRunResult(ctx, db.UpdateDigestRunResultParams{
			ID: claimed.ID, Status: "failed", OverdueCount: 0, TodayCount: 0, SentCount: 0, FailedCount: 0,
			ErrorMessage: s.redactMsg(err.Error()),
		})
		if uerr != nil {
			return false, uerr
		}
		return false, err
	}
	oc := int32(counts.Overdue)
	tc := int32(counts.DueToday)
	if len(overdue)+len(dueToday) == 0 {
		_, err := s.Q.UpdateDigestRunResult(ctx, db.UpdateDigestRunResultParams{
			ID: claimed.ID, Status: "skipped", OverdueCount: oc, TodayCount: tc, SentCount: 0, FailedCount: 0, ErrorMessage: "",
		})
		return err == nil, err
	}

	text := FormatDigest(overdue, dueToday, today)
	sum := s.Client.SendAll(ctx, text)
	errMsg := s.redactMsg(sum.SafeError)
	if _, err := s.Q.UpdateDigestRunResult(ctx, db.UpdateDigestRunResultParams{
		ID: claimed.ID, Status: sum.Status, OverdueCount: oc, TodayCount: tc,
		SentCount: int32(sum.Sent), FailedCount: int32(sum.Failed), ErrorMessage: errMsg,
	}); err != nil {
		return false, err
	}
	if sum.Status != "sent" {
		slog.Warn("telegram digest tidak terkirim penuh",
			"status", sum.Status, "sent_count", sum.Sent, "failed_count", sum.Failed,
			"overdue_count", oc, "today_count", tc, "error_message", s.Cfg.Redact(errMsg))
	}
	return true, nil
}

// Run ticks every 30s until ctx is done. No-op when digest is not active.
func (s *Scheduler) Run(ctx context.Context) {
	if !s.Cfg.TelegramDigestActive() {
		return
	}
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	// Run once immediately (covers restart after schedule time).
	s.tick(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			_ = now
			s.tick(ctx)
		}
	}
}

func (s *Scheduler) tick(ctx context.Context) {
	now := s.now()
	if !s.dueTime(now) {
		return
	}
	if _, err := s.RunOnce(ctx, now); err != nil {
		slog.Error("telegram digest gagal", "err", s.Cfg.Redact(err.Error()))
	}
}
