package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kanbanboard/internal/config"
	tg "kanbanboard/internal/telegram"
	"kanbanboard/migrations"
)

const fakeToken = "999999:TOKENUJItelegramsintetis"
const fakeChat = "-1001234567890"
const fakeChat2 = "-1009876543210"
const fakeTopicID int64 = 238

var fakeTargets = []config.TelegramTarget{
	{ChatID: fakeChat},
	{ChatID: fakeChat2, MessageThreadID: fakeTopicID},
}

var fakeChats = []string{fakeChat, fakeChat2}

func truncateDigestRuns(t *testing.T) {
	t.Helper()
	if _, err := testPool.Exec(t.Context(), "TRUNCATE telegram_digest_runs RESTART IDENTITY"); err != nil {
		t.Fatalf("truncate digest runs: %v", err)
	}
}

func configuredEnv(t *testing.T, upstreamURL string) *testEnv {
	t.Helper()
	return configuredEnvTargets(t, upstreamURL, fakeTargets)
}

func configuredEnvChats(t *testing.T, upstreamURL string, chats []string) *testEnv {
	t.Helper()
	targets := make([]config.TelegramTarget, len(chats))
	for i, ch := range chats {
		targets[i] = config.TelegramTarget{ChatID: ch}
	}
	return configuredEnvTargets(t, upstreamURL, targets)
}

func configuredEnvTargets(t *testing.T, upstreamURL string, targets []config.TelegramTarget) *testEnv {
	t.Helper()
	e := newTestEnvWith(t, func(c *config.Config) {
		c.TelegramBotToken = fakeToken
		c.TelegramTargets = append([]config.TelegramTarget(nil), targets...)
		if len(targets) > 0 {
			c.TelegramChatID = targets[0].ChatID
		}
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

// chatGateMock: sukses utk chat selain failIDs; gagal (502 multi-error body berisi token/chat) utk failIDs.
func chatGateMock(t *testing.T, failIDs map[string]bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req map[string]string
		_ = json.Unmarshal(body, &req)
		w.Header().Set("Content-Type", "application/json")
		if failIDs[req["chat_id"]] {
			http.Error(w, "bot"+fakeToken+" gagal chat "+req["chat_id"], http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func assertNoTelegramLeak(t *testing.T, body string, chats []string) {
	t.Helper()
	if strings.Contains(body, fakeToken) {
		t.Errorf("respons membocorkan token: %s", body)
	}
	for _, ch := range chats {
		if strings.Contains(body, ch) {
			t.Errorf("respons membocorkan chat %s: %s", ch, body)
		}
	}
	if strings.Contains(body, "238") {
		t.Errorf("respons membocorkan topic ID: %s", body)
	}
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
		Configured  bool `json:"configured"`
		Active      bool `json:"active"`
		TargetCount int  `json:"target_count"`
	}
	decodeBodyInto(t, rec, &st)
	if st.Configured || st.Active {
		t.Errorf("configured/active harus false: %+v", st)
	}
	if st.TargetCount != 0 {
		t.Errorf("target_count=%d want 0 saat tak terkonfigurasi", st.TargetCount)
	}
	rec = e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusBadRequest)
}

func TestTelegramTestConfiguredOK(t *testing.T) {
	var gotPath atomic.Value // string; paralel multi-chat menulis dari banyak goroutine
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath.Store(r.URL.Path)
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
	if gp, _ := gotPath.Load().(string); gp != "/bot"+fakeToken+"/sendMessage" {
		t.Errorf("upstream path=%q", gp)
	}
	if strings.Contains(rec.Body.String(), fakeToken) || strings.Contains(rec.Body.String(), fakeChat) {
		t.Fatalf("respons test membocorkan rahasia: %s", rec.Body.String())
	}
	var out struct {
		Sent         bool   `json:"sent"`
		Status       string `json:"status"`
		SentCount    int    `json:"sent_count"`
		FailedCount  int    `json:"failed_count"`
		TotalTargets int    `json:"total_targets"`
		OverdueCount int32  `json:"overdue_count"`
		TodayCount   int32  `json:"today_count"`
	}
	decodeBodyInto(t, rec, &out)
	if !out.Sent || out.Status != "sent" || out.SentCount != 2 || out.FailedCount != 0 || out.TotalTargets != 2 {
		t.Errorf("respons test salah: %+v", out)
	}
	if n := countRows(t, "telegram_digest_runs"); n != 1 {
		t.Errorf("digest runs=%d want 1", n)
	}
	// status sekarang aktif + last_run manual
	rec = e.do(http.MethodGet, "/api/notifications/telegram/status", "", cookie, "")
	var st struct {
		Configured  bool `json:"configured"`
		Active      bool `json:"active"`
		TargetCount int  `json:"target_count"`
		LastRun     *struct {
			Kind        string `json:"kind"`
			Status      string `json:"status"`
			SentCount   int32  `json:"sent_count"`
			FailedCount int32  `json:"failed_count"`
		} `json:"last_run"`
	}
	decodeBodyInto(t, rec, &st)
	if !st.Configured || !st.Active || st.TargetCount != 2 || st.LastRun == nil || st.LastRun.Kind != "manual" {
		t.Errorf("status aktif salah: %+v", st)
	}
	if st.LastRun.SentCount != 2 || st.LastRun.FailedCount != 0 {
		t.Errorf("last_run count salah: %+v", st.LastRun)
	}
	assertNoTelegramLeak(t, rec.Body.String(), fakeChats)
}

func TestTelegramTestUpstream502Redacted(t *testing.T) {
	mock := chatGateMock(t, map[string]bool{fakeChat: true, fakeChat2: true})
	e := configuredEnv(t, mock.URL)
	cookie, _ := e.login()
	rec := e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	assertNoTelegramLeak(t, rec.Body.String(), fakeChats)
	var out struct {
		Error        string `json:"error"`
		Sent         bool   `json:"sent"`
		Status       string `json:"status"`
		SentCount    int    `json:"sent_count"`
		FailedCount  int    `json:"failed_count"`
		TotalTargets int    `json:"total_targets"`
	}
	decodeBodyInto(t, rec, &out)
	if out.Sent || out.Status != "failed" || out.SentCount != 0 || out.FailedCount != 2 || out.TotalTargets != 2 {
		t.Errorf("502 body salah: %+v", out)
	}
	if !strings.Contains(out.Error, "0 berhasil, 2 gagal") {
		t.Errorf("error harus menyebut angka: %q", out.Error)
	}
	if n := countRows(t, "telegram_digest_runs"); n != 1 {
		t.Errorf("digest runs=%d want 1 (failed tercatat)", n)
	}
	var st string
	var sc, fc int32
	if err := testPool.QueryRow(t.Context(), "SELECT status, sent_count, failed_count FROM telegram_digest_runs ORDER BY id DESC LIMIT 1").Scan(&st, &sc, &fc); err != nil {
		t.Fatal(err)
	}
	if st != "failed" || sc != 0 || fc != 2 {
		t.Errorf("run DB: status=%s sent=%d failed=%d", st, sc, fc)
	}
}

func TestTelegramTestPartial200(t *testing.T) {
	mock := chatGateMock(t, map[string]bool{fakeChat2: true})
	e := configuredEnv(t, mock.URL)
	cookie, _ := e.login()
	rec := e.do(http.MethodPost, "/api/notifications/telegram/test", "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	assertNoTelegramLeak(t, rec.Body.String(), fakeChats)
	var out struct {
		Sent         bool   `json:"sent"`
		Status       string `json:"status"`
		SentCount    int    `json:"sent_count"`
		FailedCount  int    `json:"failed_count"`
		TotalTargets int    `json:"total_targets"`
		LastRun      *struct {
			Status      string `json:"status"`
			SentCount   int32  `json:"sent_count"`
			FailedCount int32  `json:"failed_count"`
			ErrorMsg    string `json:"error_message"`
		} `json:"last_run"`
	}
	decodeBodyInto(t, rec, &out)
	if !out.Sent || out.Status != "partial" || out.SentCount != 1 || out.FailedCount != 1 || out.TotalTargets != 2 {
		t.Errorf("parsial body salah: %+v", out)
	}
	if out.LastRun == nil || out.LastRun.Status != "partial" || out.LastRun.SentCount != 1 || out.LastRun.FailedCount != 1 {
		t.Errorf("last_run parsial salah: %+v", out.LastRun)
	}
	if !strings.Contains(out.LastRun.ErrorMsg, "1 berhasil, 1 gagal") {
		t.Errorf("error_message parsial: %q", out.LastRun.ErrorMsg)
	}
	assertNoTelegramLeak(t, out.LastRun.ErrorMsg, fakeChats)
	var st string
	if err := testPool.QueryRow(t.Context(), "SELECT status FROM telegram_digest_runs ORDER BY id DESC LIMIT 1").Scan(&st); err != nil {
		t.Fatal(err)
	}
	if st != "partial" {
		t.Errorf("run DB status=%q want partial", st)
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
	sched := &tg.Scheduler{Cfg: e.cfg, Q: e.srv.queries, Client: tg.NewClient(fakeToken, fakeTargets, mock.URL)}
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
	var skSent, skFailed int32
	if err := testPool.QueryRow(ctx, "SELECT sent_count, failed_count FROM telegram_digest_runs WHERE digest_date=$1", nowWIB.Format("2006-01-02")).Scan(&skSent, &skFailed); err != nil {
		t.Fatal(err)
	}
	if skSent != 0 || skFailed != 0 {
		t.Errorf("skipped count sent=%d failed=%d want 0/0", skSent, skFailed)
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
	sched2 := &tg.Scheduler{Cfg: e2.cfg, Q: e2.srv.queries, Client: tg.NewClient(fakeToken, fakeTargets, mock.URL)}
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
	var sentCount, failedCount int32
	if err := testPool.QueryRow(ctx, "SELECT sent_count, failed_count FROM telegram_digest_runs WHERE status='sent' AND digest_date=$1", nowWIB.Format("2006-01-02")).Scan(&sentCount, &failedCount); err != nil {
		t.Fatal(err)
	}
	if sentCount != 2 || failedCount != 0 {
		t.Errorf("sent run count sent=%d failed=%d want 2/0", sentCount, failedCount)
	}
}

func TestSchedulerPartialIdempotent(t *testing.T) {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Skipf("tz tidak tersedia: %v", err)
	}
	mock := chatGateMock(t, map[string]bool{fakeChat2: true})
	e := configuredEnv(t, mock.URL)
	ctx := context.Background()
	nowWIB := time.Date(2026, 3, 5, 8, 0, 0, 0, loc)
	cookie, _ := e.login()
	_, _, col1, _, _ := seedTwoWorkspaces(t, e)
	yesterday := nowWIB.AddDate(0, 0, -1).Format("2006-01-02")
	wsID := mustWsID(t, e)
	mustCreateTask(t, e, cookie, wsID, col1, "Tugas Parsial Uji", "tinggi", yesterday)
	sched := &tg.Scheduler{Cfg: e.cfg, Q: e.srv.queries, Client: tg.NewClient(fakeToken, fakeTargets, mock.URL)}
	if _, err := sched.RunOnce(ctx, nowWIB); err != nil {
		t.Fatalf("RunOnce partial: %v", err)
	}
	var status string
	var sc, fc int32
	var errMsg string
	if err := testPool.QueryRow(ctx, "SELECT status, sent_count, failed_count, error_message FROM telegram_digest_runs WHERE digest_date=$1", nowWIB.Format("2006-01-02")).Scan(&status, &sc, &fc, &errMsg); err != nil {
		t.Fatal(err)
	}
	if status != "partial" || sc != 1 || fc != 1 {
		t.Fatalf("partial run: status=%s sent=%d failed=%d", status, sc, fc)
	}
	assertNoTelegramLeak(t, errMsg, fakeChats)
	if !strings.Contains(errMsg, "1 berhasil, 1 gagal") {
		t.Errorf("error_message partial=%q", errMsg)
	}
	// idempoten: panggilan kedua tidak menambah baris & tidak kirim ulang
	before := countRows(t, "telegram_digest_runs")
	if _, err := sched.RunOnce(ctx, nowWIB); err != nil {
		t.Fatalf("RunOnce kedua: %v", err)
	}
	if after := countRows(t, "telegram_digest_runs"); after != before {
		t.Errorf("runs bertambah %d -> %d", before, after)
	}
}

func TestMigration008IdempotentAndPartial(t *testing.T) {
	_ = newTestEnv(t) // reset + migrasi penuh (termasuk 008)
	ctx := t.Context()
	raw, err := migrations.FS.ReadFile("008_telegram_multi_chat.sql")
	if err != nil {
		t.Fatalf("baca 008: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, err := testPool.Exec(ctx, string(raw)); err != nil {
			t.Fatalf("exec 008 ke-%d: %v", i+1, err)
		}
	}
	// kolom sent_count/failed_count ada + status 'partial' diterima
	if _, err := testPool.Exec(ctx, "INSERT INTO telegram_digest_runs (digest_date, kind, status, overdue_count, today_count, sent_count, failed_count, error_message) VALUES ('2026-03-06','manual','partial',1,0,1,2,'uji')"); err != nil {
		t.Fatalf("insert partial: %v", err)
	}
	var sc, fc int32
	if err := testPool.QueryRow(ctx, "SELECT sent_count, failed_count FROM telegram_digest_runs WHERE digest_date='2026-03-06'").Scan(&sc, &fc); err != nil {
		t.Fatal(err)
	}
	if sc != 1 || fc != 2 {
		t.Errorf("count partial sent=%d failed=%d", sc, fc)
	}
	// status di luar daftar ditolak constraint
	if _, err := testPool.Exec(ctx, "INSERT INTO telegram_digest_runs (digest_date, kind, status) VALUES ('2026-03-07','manual','tidakvalid')"); err == nil {
		t.Error("status tidakvalid seharusnya ditolak constraint")
	}
	truncateDigestRuns(t)
}

func mustWsID(t *testing.T, e *testEnv) int64 {
	t.Helper()
	id, err := e.srv.queries.GetDefaultWorkspace(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return id
}
