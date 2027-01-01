package telegram

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"kanbanboard/internal/config"
)

func TestClientSendSuccessOffline(t *testing.T) {
	var gotPath, gotChat string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		body, _ := io.ReadAll(r.Body)
		var req map[string]string
		_ = json.Unmarshal(body, &req)
		gotChat = req["chat_id"]
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}}, srv.URL)
	if err := c.Send(context.Background(), "halo"); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if gotPath != "/botTOKENUJI/sendMessage" {
		t.Errorf("path=%q", gotPath)
	}
	if gotChat != "-1001" {
		t.Errorf("chat_id=%q", gotChat)
	}
}

func TestClientSendFailureAndFormat(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "gagal botTOKENUJI", http.StatusInternalServerError)
	}))
	defer srv.Close()
	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}}, srv.URL)
	err := c.Send(context.Background(), "halo")
	if err == nil {
		t.Fatal("seharusnya error saat HTTP 500")
	}
	if !strings.Contains(err.Error(), "500") {
		t.Errorf("error=%q", err.Error())
	}

	text := FormatDigest(
		[]Item{{Title: "Tugas A", WorkspaceName: "Pribadi", ColumnName: "Belum", Priority: "tinggi", DueDate: "2026-01-01"}},
		nil,
		time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC),
	)
	if !strings.Contains(text, "Terlambat (1)") || !strings.Contains(text, "Hari ini (0)") || !strings.Contains(text, "Tugas A") {
		t.Errorf("format=%q", text)
	}
	if got := TruncateError(strings.Repeat("a", 400), 300); len([]rune(got)) != 300 {
		t.Errorf("truncate len=%d", len([]rune(got)))
	}
}

func TestFormatDigest4096CapLargeBacklog(t *testing.T) {
	longTitle := strings.Repeat("a", 160)
	var overdue, due []Item
	for i := 0; i < 50; i++ {
		overdue = append(overdue, Item{Title: longTitle, WorkspaceName: "Pekerjaan", ColumnName: "Berjalan", Priority: "tinggi", DueDate: "2026-01-01"})
	}
	for i := 0; i < 40; i++ {
		due = append(due, Item{Title: longTitle, WorkspaceName: "Pribadi", ColumnName: "Belum", Priority: "sedang", DueDate: "2026-01-02"})
	}
	text := FormatDigest(overdue, due, time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC))
	if n := utf8.RuneCountInString(text); n > 4096 {
		t.Fatalf("FormatDigest runes=%d melebihi 4096", n)
	}
	if !strings.Contains(text, "...dan ") || !strings.Contains(text, "tugas lainnya.") {
		t.Errorf("harus ada ringkasan tugas lainnya: %.200q...", text)
	}
}

func TestClientRejects200NonJSON(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>proxy</html>"))
	}))
	defer srv.Close()
	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}}, srv.URL)
	if err := c.Send(context.Background(), "halo"); err == nil {
		t.Fatal("HTTP 200 non-JSON harus ditolak")
	}
}

// --- SendAll multi-chat (Task 6) ---

func chatMockSrv(t *testing.T, failIDs map[string]bool, delay time.Duration) (*httptest.Server, *atomic.Int32, *atomic.Int32) {
	t.Helper()
	var cur, maxCur atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := cur.Add(1)
		for {
			m := maxCur.Load()
			if n <= m || maxCur.CompareAndSwap(m, n) {
				break
			}
		}
		defer cur.Add(-1)
		if delay > 0 {
			time.Sleep(delay)
		}
		body, _ := io.ReadAll(r.Body)
		var req map[string]string
		_ = json.Unmarshal(body, &req)
		w.Header().Set("Content-Type", "application/json")
		if failIDs[req["chat_id"]] {
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte(`{"ok":false,"description":"gagal"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	return srv, &cur, &maxCur
}

func TestSendAllAllSuccess(t *testing.T) {
	srv, _, _ := chatMockSrv(t, nil, 0)
	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}, {ChatID: "-1002"}, {ChatID: "-1003"}}, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Total != 3 || sum.Sent != 3 || sum.Failed != 0 || sum.Status != "sent" || sum.SafeError != "" {
		t.Fatalf("sum=%+v", sum)
	}
}

func TestSendAllPartialIsolation(t *testing.T) {
	srv, _, _ := chatMockSrv(t, map[string]bool{"-1002": true}, 80*time.Millisecond)
	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}, {ChatID: "-1002"}, {ChatID: "-1003"}}, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Total != 3 || sum.Sent != 2 || sum.Failed != 1 || sum.Status != "partial" {
		t.Fatalf("sum=%+v", sum)
	}
	if sum.SafeError != "Sebagian pengiriman gagal: 2 berhasil, 1 gagal." {
		t.Errorf("SafeError=%q", sum.SafeError)
	}
	if strings.Contains(sum.SafeError, "-100") || strings.Contains(sum.SafeError, "TOKENUJI") {
		t.Errorf("SafeError membocorkan rahasia: %q", sum.SafeError)
	}
}

func TestSendAllAllFail(t *testing.T) {
	srv, _, _ := chatMockSrv(t, map[string]bool{"-1001": true, "-1002": true}, 0)
	c := NewClient("TOKENUJI", []config.TelegramTarget{{ChatID: "-1001"}, {ChatID: "-1002"}}, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Total != 2 || sum.Sent != 0 || sum.Failed != 2 || sum.Status != "failed" {
		t.Fatalf("sum=%+v", sum)
	}
	if sum.SafeError != "Semua pengiriman gagal: 0 berhasil, 2 gagal." {
		t.Errorf("SafeError=%q", sum.SafeError)
	}
}

func TestSendAllConcurrencyCappedAt4(t *testing.T) {
	srv, _, maxCur := chatMockSrv(t, nil, 150*time.Millisecond)
	var ids []string
	for i := 0; i < 10; i++ {
		ids = append(ids, "-1000"+strings.Repeat("0", i%3)+string(rune('1'+i)))
	}
	// pastikan unik
	uniq := map[string]bool{}
	var uids []config.TelegramTarget
	for _, id := range ids {
		if !uniq[id] {
			uniq[id] = true
			uids = append(uids, config.TelegramTarget{ChatID: id})
		}
	}
	c := NewClient("TOKENUJI", uids, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Sent != len(uids) {
		t.Fatalf("sent=%d want %d", sum.Sent, len(uids))
	}
	if m := maxCur.Load(); m > 4 {
		t.Fatalf("konkurensi maks=%d melebihi 4", m)
	} else if m < 2 {
		t.Errorf("konkurensi maks=%d; pengiriman seharusnya paralel", m)
	}
	if c.HTTPClient.Timeout != 8*time.Second {
		t.Errorf("timeout=%v want 8s", c.HTTPClient.Timeout)
	}
}

func TestNewClientCopiesTargets(t *testing.T) {
	ids := []config.TelegramTarget{{ChatID: "-1001"}, {ChatID: "-1002", MessageThreadID: 238}}
	c := NewClient("TOKENUJI", ids, "http://contoh.example/")
	ids[0].ChatID = "berubah"
	ids[1].MessageThreadID = 999
	if c.Targets[0].ChatID != "-1001" || c.Targets[1].MessageThreadID != 238 {
		t.Errorf("Targets tidak disalin: %v", c.Targets)
	}
	if c.BaseURL != "http://contoh.example" {
		t.Errorf("BaseURL=%q", c.BaseURL)
	}
}

// --- Topic message_thread_id (Task 7) ---

type capturedReq struct {
	ChatID          string `json:"chat_id"`
	MessageThreadID *int64 `json:"message_thread_id"`
}

func topicMockSrv(t *testing.T, failTopic bool) (*httptest.Server, *[]capturedReq) {
	t.Helper()
	var captured []capturedReq
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req capturedReq
		_ = json.Unmarshal(body, &req)
		mu.Lock()
		captured = append(captured, req)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if failTopic && req.MessageThreadID != nil {
			// respons gagal sengaja memuat token+chat+topic agar terbukti tidak bocor ke SafeError
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte(`{"ok":false,"description":"gagal botTOKENUJI chat -100123 topic 238"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	return srv, &captured
}

func TestSendAllTopicPayloadKeys(t *testing.T) {
	srv, captured := topicMockSrv(t, false)
	c := NewClient("TOKENUJI", []config.TelegramTarget{
		{ChatID: "-1001"},
		{ChatID: "-100123", MessageThreadID: 238},
	}, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Total != 2 || sum.Sent != 2 || sum.Status != "sent" {
		t.Fatalf("sum=%+v captured=%+v", sum, *captured)
	}
	foundPlain, foundTopic := false, false
	for _, req := range *captured {
		switch req.ChatID {
		case "-1001":
			foundPlain = true
			if req.MessageThreadID != nil {
				t.Errorf("chat tanpa topic harus tanpa key message_thread_id, dapat %d", *req.MessageThreadID)
			}
		case "-100123":
			foundTopic = true
			if req.MessageThreadID == nil || *req.MessageThreadID != 238 {
				t.Errorf("chat bertopic harus memuat message_thread_id=238, dapat %v", req.MessageThreadID)
			}
		}
	}
	if !foundPlain || !foundTopic {
		t.Fatalf("captured tidak lengkap: %+v", *captured)
	}
}

func TestSendOneErrorsCarryNoSecrets(t *testing.T) {
	target := config.TelegramTarget{ChatID: "-100123", MessageThreadID: 238}
	forbidden := []string{"TOKENUJI", "-100123", "238", "/botTOKENUJI/"}
	assertSafe := func(name string, err error) {
		t.Helper()
		if err == nil {
			t.Fatalf("%s: seharusnya error", name)
		}
		for _, f := range forbidden {
			if strings.Contains(err.Error(), f) {
				t.Errorf("%s: error membocorkan %q: %q", name, f, err.Error())
			}
		}
	}
	// HTTP non-200: body respons yang memuat rahasia tidak boleh ikut.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "gagal botTOKENUJI chat -100123 topic 238", http.StatusBadGateway)
	}))
	defer srv.Close()
	c := NewClient("TOKENUJI", []config.TelegramTarget{target}, srv.URL)
	assertSafe("http502", c.Send(context.Background(), "halo"))
	if err := c.Send(context.Background(), "halo"); err == nil || !strings.Contains(err.Error(), "502") {
		t.Errorf("error HTTP harus tetap menyebut kode: %v", err)
	}
	// Jaringan gagal (server sudah ditutup): *url.Error tidak boleh lolos.
	closed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	closedURL := closed.URL
	closed.Close()
	c2 := NewClient("TOKENUJI", []config.TelegramTarget{target}, closedURL)
	assertSafe("network", c2.Send(context.Background(), "halo"))
	// Konteks dibatalkan: hanya pesan aman + context.Canceled ter-wrap.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := c.Send(ctx, "halo")
	assertSafe("canceled", err)
	if !errors.Is(err, context.Canceled) {
		t.Errorf("error canceled harus wrap context.Canceled: %v", err)
	}
}

func TestSendAllTopicPartialIsolation(t *testing.T) {
	srv, captured := topicMockSrv(t, true)
	c := NewClient("TOKENUJI", []config.TelegramTarget{
		{ChatID: "-1001"},
		{ChatID: "-100123", MessageThreadID: 238},
	}, srv.URL)
	sum := c.SendAll(context.Background(), "halo")
	if sum.Total != 2 || sum.Sent != 1 || sum.Failed != 1 || sum.Status != "partial" {
		t.Fatalf("sum=%+v", sum)
	}
	if sum.SafeError != "Sebagian pengiriman gagal: 1 berhasil, 1 gagal." {
		t.Errorf("SafeError=%q", sum.SafeError)
	}
	for _, leaked := range []string{"TOKENUJI", "-100123", "238", "-1001"} {
		if strings.Contains(sum.SafeError, leaked) {
			t.Errorf("SafeError membocorkan %q: %q", leaked, sum.SafeError)
		}
	}
	_ = captured
}
