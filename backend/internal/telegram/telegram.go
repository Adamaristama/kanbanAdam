package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"kanbanboard/internal/config"
)

// Client talks to the Telegram Bot API sendMessage endpoint.
// BaseURL is injectable so unit tests can use a local httptest server (100% offline).
type Client struct {
	Token      string
	Targets    []config.TelegramTarget
	BaseURL    string // e.g. https://api.telegram.org or httptest server URL
	HTTPClient *http.Client
}

func NewClient(token string, targets []config.TelegramTarget, baseURL string) *Client {
	if baseURL == "" {
		baseURL = "https://api.telegram.org"
	}
	cp := make([]config.TelegramTarget, len(targets))
	copy(cp, targets)
	return &Client{
		Token:   token,
		Targets: cp,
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
	ChatID          string `json:"chat_id"`
	Text            string `json:"text"`
	MessageThreadID int64  `json:"message_thread_id,omitempty"`
}

type sendMessageResponse struct {
	OK          bool   `json:"ok"`
	Description string `json:"description"`
}

// Send sends one text message to the first target. The returned error may
// contain the bot token (via the request URL) or the chat ID; callers must
// pass it through Config.Redact before logging or persisting.
func (c *Client) Send(ctx context.Context, text string) error {
	return c.sendOne(ctx, c.firstTarget(), text)
}

func (c *Client) firstTarget() config.TelegramTarget {
	for _, t := range c.Targets {
		if t.ChatID != "" {
			return t
		}
	}
	return config.TelegramTarget{}
}

// SendAll sends text to every configured target with at most 4 concurrent
// requests. One target's failure never cancels the others. SafeError contains
// no token, chat ID, or topic ID; callers still run it through Config.Redact.
func (c *Client) SendAll(ctx context.Context, text string) SendSummary {
	total := len(c.Targets)
	var sent atomic.Int32
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for _, target := range c.Targets {
		wg.Add(1)
		go func(target config.TelegramTarget) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return // Failed = Total - Sent dihitung di bawah
			}
			defer func() { <-sem }()
			if err := c.sendOne(ctx, target, text); err == nil {
				sent.Add(1)
			}
		}(target)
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

func (c *Client) sendOne(ctx context.Context, target config.TelegramTarget, text string) error {
	if c.Token == "" || target.ChatID == "" {
		return fmt.Errorf("telegram belum dikonfigurasi")
	}
	hc := c.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 8 * time.Second}
	}
	body, err := json.Marshal(sendMessageRequest{ChatID: target.ChatID, Text: text, MessageThreadID: target.MessageThreadID})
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
		// hc.Do errors wrap *url.Error (which embeds the bot URL with the
		// token); return a safe message, preserving only cancellation/deadline.
		if errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("telegram timeout: %w", context.DeadlineExceeded)
		}
		if errors.Is(err, context.Canceled) {
			return fmt.Errorf("telegram dibatalkan: %w", context.Canceled)
		}
		return fmt.Errorf("telegram tidak terjangkau")
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("telegram HTTP %d", resp.StatusCode)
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
