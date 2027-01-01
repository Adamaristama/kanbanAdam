package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kanbanboard/internal/config"
	tg "kanbanboard/internal/telegram"
)

const fakeToken = "999999:TOKENUJItelegramsintetis"
const fakeChat = "-1001234567890"

func truncateDigestRuns(t *testing.T) {
	t.Helper()
	if _, err := testPool.Exec(t.Context(), "TRUNCATE telegram_digest_runs RESTART IDENTITY"); err != nil {
		t.Fatalf("truncate digest runs: %v", err)
	}
}

func configuredEnv(t *testing.T, upstreamURL string) *testEnv {
	t.Helper()
	e := newTestEnvWith(t, func(c *config.Config) {
		c.TelegramBotToken = fakeToken
		c.TelegramChatID = fakeChat
		c.TelegramDigestEnabled = true
		c.TelegramDigestTime = "07:00"
		if loc, err := time.LoadLocation("Asia/Jakarta"); err == nil {
			c.Location = loc
			c.AppTimezone = "Asia/Jakarta"
		}
	})
	e.srv.telegramBaseURL = upstreamURL
	return e
}

func TestTelegramStatusUnconfigured(t *testing.T) {
	e := newTestEnv(t)
	cookie, _ := e.login()
	rec := e.do(http.MethodGet, "/api/notifications/telegram/status", "", cookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), fakeToken) || strings.Contains(rec.Body.String(), fakeChat) {
		t.Fatalf("status membocorkan rahasia: %s", rec.Body.String())
	}
	var st struct {
		Configured bool `json:"configured"`
		Active     bool `json:"active"`
	}
	decodeBodyInto(t, rec, &st)
	if st.Configured || st.Active {
		t.Errorf("configured/active harus false: %+v", st)
	}
	rec = e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusBadRequest)
}

func TestTelegramTestConfiguredOK(t *testing.T) {
	var gotPath string
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mock.Close()
	e := configuredEnv(t, mock.URL)
	cookie, _ := e.login()
	rec := e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("test status=%d body=%s", rec.Code, rec.Body.String())
	}
	if gotPath != "/bot"+fakeToken+"/sendMessage" {
		t.Errorf("upstream path=%q", gotPath)
	}
	if strings.Contains(rec.Body.String(), fakeToken) || strings.Contains(rec.Body.String(), fakeChat) {
		t.Fatalf("respons test membocorkan rahasia: %s", rec.Body.String())
	}
	var out struct {
		Sent bool `json:"sent"`
	}
	decodeBodyInto(t, rec, &out)
	if !out.Sent {
		t.Errorf("sent harus true")
	}
	if n := countRows(t, "telegram_digest_runs"); n != 1 {
		t.Errorf("digest runs=%d want 1", n)
	}
	// status sekarang aktif + last_run manual
	rec = e.do(http.MethodGet, "/api/notifications/telegram/status", "", cookie, "")
	var st struct {
		Configured bool `json:"configured"`
		Active     bool `json:"active"`
		LastRun    *struct {
			Kind   string `json:"kind"`
			Status string `json:"status"`
		} `json:"last_run"`
	}
	decodeBodyInto(t, rec, &st)
	if !st.Configured || !st.Active || st.LastRun == nil || st.LastRun.Kind != "manual" {
		t.Errorf("status aktif salah: %+v", st)
	}
}

func TestTelegramTestUpstream502Redacted(t *testing.T) {
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// echo token seperti error upstream sungguhan agar redaksi teruji
		http.Error(w, "bot"+fakeToken+" gagal chat "+fakeChat, http.StatusBadGateway)
	}))
	defer mock.Close()
	e := configuredEnv(t, mock.URL)
	cookie, _ := e.login()
	rec := e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), fakeToken) || strings.Contains(rec.Body.String(), fakeChat) {
		t.Fatalf("502 membocorkan rahasia: %s", rec.Body.String())
	}
	if n := countRows(t, "telegram_digest_runs"); n != 1 {
		t.Errorf("digest runs=%d want 1 (failed tercatat)", n)
	}
}

func TestSchedulerSkippedAndSentIdempotent(t *testing.T) {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Skipf("tz tidak tersedia: %v", err)
	}
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mock.Close()

	// --- skipped: 0 tugas ---
	e := configuredEnv(t, mock.URL)
	ctx := context.Background()
	nowWIB := time.Date(2026, 3, 4, 8, 0, 0, 0, loc) // != hari ini untuk tugas; digest pakai tanggal ini
	sched := &tg.Scheduler{Cfg: e.cfg, Q: e.srv.queries, Client: tg.NewClient(fakeToken, fakeChat, mock.URL)}
	ran, err := sched.RunOnce(ctx, nowWIB)
	if err != nil || !ran {
		t.Fatalf("RunOnce skipped: ran=%v err=%v", ran, err)
	}
	var status string
	var dcnt int
	if err := testPool.QueryRow(ctx, "SELECT status, count(*) FROM telegram_digest_runs GROUP BY status").Scan(&status, &dcnt); err != nil {
		t.Fatalf("query runs: %v", err)
	}
	// count(*) dengan GROUP BY mengembalikan baris pertama; verifikasi via query terpisah lebih aman:
	var skipped int
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM telegram_digest_runs WHERE status='skipped' AND digest_date=$1", nowWIB.Format("2006-01-02")).Scan(&skipped); err != nil {
		t.Fatal(err)
	}
	if skipped != 1 {
		t.Fatalf("skipped=%d want 1 (status=%s total=%d)", skipped, status, dcnt)
	}
	// idempoten: panggilan kedua tidak menambah baris
	if _, err := sched.RunOnce(ctx, nowWIB); err != nil {
		t.Fatalf("RunOnce kedua: %v", err)
	}
	if n := countRows(t, "telegram_digest_runs"); n != 1 {
		t.Errorf("runs setelah idempoten=%d want 1", n)
	}

	// --- sent: >=1 tugas due hari WIB (nowWIB) ---
	e2 := configuredEnv(t, mock.URL)
	cookie, _ := e2.login()
	_, _, col1, _, _ := seedTwoWorkspaces(t, e2)
	yesterday := nowWIB.AddDate(0, 0, -1).Format("2006-01-02")
	wsID := mustWsID(t, e2)
	mustCreateTask(t, e2, cookie, wsID, col1, "Tugas Digest Uji", "tinggi", yesterday)
	sched2 := &tg.Scheduler{Cfg: e2.cfg, Q: e2.srv.queries, Client: tg.NewClient(fakeToken, fakeChat, mock.URL)}
	if _, err := sched2.RunOnce(ctx, nowWIB); err != nil {
		t.Fatalf("RunOnce sent: %v", err)
	}
	var sent int
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM telegram_digest_runs WHERE status='sent' AND digest_date=$1", nowWIB.Format("2006-01-02")).Scan(&sent); err != nil {
		t.Fatal(err)
	}
	if sent != 1 {
		t.Errorf("sent=%d want 1", sent)
	}
}

func mustWsID(t *testing.T, e *testEnv) int64 {
	t.Helper()
	id, err := e.srv.queries.GetDefaultWorkspace(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return id
}
