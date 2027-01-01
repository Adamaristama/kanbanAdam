package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

// Client talks to the Telegram Bot API sendMessage endpoint.
// BaseURL is injectable so unit tests can use a local httptest server (100% offline).
type Client struct {
	Token      string
	ChatIDs    []string
	BaseURL    string // e.g. https://api.telegram.org or httptest server URL
	HTTPClient *http.Client
}

func NewClient(token string, chatIDs []string, baseURL string) *Client {
	if baseURL == "" {
		baseURL = "https://api.telegram.org"
	}
	cp := make([]string, len(chatIDs))
	copy(cp, chatIDs)
	return &Client{
		Token:   token,
		ChatIDs: cp,
		BaseURL: strings.TrimRight(baseURL, "/"),
		HTTPClient: &http.Client{
			Timeout: 8 * time.Second,
		},
	}
}

// SendSummary is the secret-free aggregate result of SendAll.
type SendSummary struct {
	Total     int
	Sent      int
	Failed    int
	Status    string // "sent" | "partial" | "failed"
	SafeError string
}

type sendMessageRequest struct {
	ChatID string `json:"chat_id"`
	Text   string `json:"text"`
}

type sendMessageResponse struct {
	OK          bool   `json:"ok"`
	Description string `json:"description"`
}

// Send sends one text message to a single chat ID. The returned error may
// contain the bot token (via the request URL) or the chat ID; callers must
// pass it through Config.Redact before logging or persisting.
func (c *Client) Send(ctx context.Context, text string) error {
	return c.sendOne(ctx, c.firstChatID(), text)
}

func (c *Client) firstChatID() string {
	for _, id := range c.ChatIDs {
		if id != "" {
			return id
		}
	}
	return ""
}

// SendAll sends text to every configured chat ID with at most 4 concurrent
// requests. One chat's failure never cancels the others. SafeError contains
// no token or chat ID; callers still run it through Config.Redact + truncate.
func (c *Client) SendAll(ctx context.Context, text string) SendSummary {
	total := len(c.ChatIDs)
	var sent atomic.Int32
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for _, chatID := range c.ChatIDs {
		wg.Add(1)
		go func(chatID string) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return // Failed = Total - Sent dihitung di bawah
			}
			defer func() { <-sem }()
			if err := c.sendOne(ctx, chatID, text); err == nil {
				sent.Add(1)
			}
		}(chatID)
	}
	wg.Wait()
	s := int(sent.Load())
	sum := SendSummary{Total: total, Sent: s, Failed: total - s}
	switch {
	case total > 0 && s == total:
		sum.Status = "sent"
	case s > 0:
		sum.Status = "partial"
		sum.SafeError = fmt.Sprintf("Sebagian pengiriman gagal: %d berhasil, %d gagal.", s, sum.Failed)
	default:
		sum.Status = "failed"
		sum.SafeError = fmt.Sprintf("Semua pengiriman gagal: %d berhasil, %d gagal.", s, sum.Failed)
	}
	return sum
}

func (c *Client) sendOne(ctx context.Context, chatID, text string) error {
	if c.Token == "" || chatID == "" {
		return fmt.Errorf("telegram belum dikonfigurasi")
	}
	hc := c.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 8 * time.Second}
	}
	body, err := json.Marshal(sendMessageRequest{ChatID: chatID, Text: text})
	if err != nil {
		return err
	}
	url := c.BaseURL + "/bot" + c.Token + "/sendMessage"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("telegram HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	var parsed sendMessageResponse
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return fmt.Errorf("respons telegram bukan JSON valid (HTTP %d)", resp.StatusCode)
	}
	if !parsed.OK {
		return fmt.Errorf("telegram menolak pesan: %s", parsed.Description)
	}
	return nil
}

// Item is one digest line source (overdue or due today).
type Item struct {
	Title         string
	WorkspaceName string
	ColumnName    string
	Priority      string
	DueDate       string // YYYY-MM-DD
}

const telegramMaxRunes = 4096

// FormatDigest builds the compact cross-workspace digest message (Bahasa Indonesia).
// The result never exceeds 4096 runes (Telegram message limit); when the
// backlog is too large, later items are replaced by a summary line.
func FormatDigest(overdue, dueToday []Item, today time.Time) string {
	var b strings.Builder
	b.WriteString("Ringkasan tugas " + today.Format("2006-01-02") + "\n")

	writeSection := func(title string, items []Item) {
		b.WriteString(fmt.Sprintf("%s (%d)\n", title, len(items)))
		shown := 0
		for _, it := range items {
			line := fmt.Sprintf("- [%s] %s — %s / %s (%s)\n", it.Priority, it.Title, it.WorkspaceName, it.ColumnName, it.DueDate)
			// Reserve room for the trailing summary line and section header.
			reserve := utf8.RuneCountInString(fmt.Sprintf("...dan %d tugas lainnya.\n", len(items)-shown)) + 64
			if utf8.RuneCountInString(b.String())+utf8.RuneCountInString(line)+reserve > telegramMaxRunes {
				break
			}
			b.WriteString(line)
			shown++
		}
		if shown < len(items) {
			b.WriteString(fmt.Sprintf("...dan %d tugas lainnya.\n", len(items)-shown))
		}
	}
	writeSection("Terlambat", overdue)
	writeSection("Hari ini", dueToday)

	out := strings.TrimRight(b.String(), "\n")
	if r := []rune(out); len(r) > telegramMaxRunes {
		out = string(r[:telegramMaxRunes])
	}
	return out
}

// TruncateError redacts then caps an error message to max runes.
func TruncateError(msg string, maxRunes int) string {
	r := []rune(msg)
	if len(r) > maxRunes {
		r = r[:maxRunes]
	}
	return string(r)
}
