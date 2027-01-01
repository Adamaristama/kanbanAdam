package telegram

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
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

	c := NewClient("TOKENUJI", "-1001", srv.URL)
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
	c := NewClient("TOKENUJI", "-1001", srv.URL)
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
	c := NewClient("TOKENUJI", "-1001", srv.URL)
	if err := c.Send(context.Background(), "halo"); err == nil {
		t.Fatal("HTTP 200 non-JSON harus ditolak")
	}
}
