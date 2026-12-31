package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxTitleRunes           = 160
	maxDescriptionRunes     = 10000
	maxWorkspaceNameRunes   = 60
	maxColumnNameRunes      = 40
	maxLabelNameRunes       = 40
	maxChecklistTitleRunes  = 200
	maxAttachmentTitleRunes = 160
	maxAttachmentURLRunes   = 2048
	maxActivityBodyRunes    = 2000
	maxTemplateNameRunes    = 60
	maxDefaultTitleRunes    = 200
	maxTemplateChecklist    = 50
	maxTemplateColumns      = 20
)

func validPriority(s string) bool {
	return s == "rendah" || s == "sedang" || s == "tinggi"
}

func validColorToken(s string) bool {
	switch s {
	case "blue", "teal", "green", "amber", "orange", "red", "purple", "slate":
		return true
	}
	return false
}

func validText(s string) bool {
	return utf8.ValidString(s) && !strings.ContainsRune(s, 0)
}

func validateTitle(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("title mengandung karakter tidak valid")
	}
	title := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(title)
	if n < 1 || n > maxTitleRunes {
		return "", fmt.Errorf("title wajib 1-%d karakter", maxTitleRunes)
	}
	return title, nil
}

func validateWorkspaceName(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("name mengandung karakter tidak valid")
	}
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > maxWorkspaceNameRunes {
		return "", fmt.Errorf("name wajib 1-%d karakter", maxWorkspaceNameRunes)
	}
	return name, nil
}

func validateTemplateName(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("name mengandung karakter tidak valid")
	}
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > maxTemplateNameRunes {
		return "", fmt.Errorf("name wajib 1-%d karakter", maxTemplateNameRunes)
	}
	return name, nil
}

func validateDefaultTitle(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("default_title mengandung karakter tidak valid")
	}
	title := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(title)
	if n < 1 || n > maxDefaultTitleRunes {
		return "", fmt.Errorf("default_title wajib 1-%d karakter", maxDefaultTitleRunes)
	}
	return title, nil
}

func validateChecklistItems(raw []string) ([]string, error) {
	if len(raw) > maxTemplateChecklist {
		return nil, fmt.Errorf("checklist_items maksimal %d item", maxTemplateChecklist)
	}
	items := make([]string, 0, len(raw))
	for _, item := range raw {
		if !validText(item) {
			return nil, errors.New("checklist_items mengandung karakter tidak valid")
		}
		trimmed := strings.TrimSpace(item)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > maxChecklistTitleRunes {
			return nil, fmt.Errorf("checklist_items item wajib 1-%d karakter", maxChecklistTitleRunes)
		}
		items = append(items, trimmed)
	}
	return items, nil
}

func validateColumnName(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("name mengandung karakter tidak valid")
	}
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > maxColumnNameRunes {
		return "", fmt.Errorf("name wajib 1-%d karakter", maxColumnNameRunes)
	}
	return name, nil
}

func validateLabelName(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("name mengandung karakter tidak valid")
	}
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > maxLabelNameRunes {
		return "", fmt.Errorf("name wajib 1-%d karakter", maxLabelNameRunes)
	}
	return name, nil
}

func validateDescription(s string) error {
	if !validText(s) {
		return errors.New("description mengandung karakter tidak valid")
	}
	if utf8.RuneCountInString(s) > maxDescriptionRunes {
		return fmt.Errorf("description maksimal %d karakter", maxDescriptionRunes)
	}
	return nil
}

func parseDueDate(s string) (pgtype.Date, error) {
	if !validText(s) || len(s) != 10 {
		return pgtype.Date{}, errors.New("due_date harus berformat YYYY-MM-DD")
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil || t.Format("2006-01-02") != s {
		return pgtype.Date{}, errors.New("due_date harus berformat YYYY-MM-DD")
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

func parseStartDate(s string) (pgtype.Date, error) {
	if !validText(s) || len(s) != 10 {
		return pgtype.Date{}, errors.New("start_date harus berformat YYYY-MM-DD")
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil || t.Format("2006-01-02") != s {
		return pgtype.Date{}, errors.New("start_date harus berformat YYYY-MM-DD")
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

func validateDateRange(start, due pgtype.Date) error {
	if start.Valid && due.Valid && start.Time.After(due.Time) {
		return errors.New("start_date tidak boleh setelah due_date")
	}
	return nil
}

func validateChecklistTitle(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("title mengandung karakter tidak valid")
	}
	title := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(title)
	if n < 1 || n > maxChecklistTitleRunes {
		return "", fmt.Errorf("title wajib 1-%d karakter", maxChecklistTitleRunes)
	}
	return title, nil
}

func validateAttachmentTitle(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("title mengandung karakter tidak valid")
	}
	title := strings.TrimSpace(raw)
	if utf8.RuneCountInString(title) > maxAttachmentTitleRunes {
		return "", fmt.Errorf("title maksimal %d karakter", maxAttachmentTitleRunes)
	}
	return title, nil
}

func validateAttachmentURL(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("url mengandung karakter tidak valid")
	}
	if utf8.RuneCountInString(raw) > maxAttachmentURLRunes {
		return "", fmt.Errorf("url maksimal %d karakter", maxAttachmentURLRunes)
	}
	for _, r := range raw {
		if unicode.IsSpace(r) {
			return "", errors.New("url tidak valid")
		}
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.Hostname() == "" {
		return "", errors.New("url tidak valid")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", errors.New("url wajib berskema http atau https")
	}
	return raw, nil
}

func validateActivityBody(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("body mengandung karakter tidak valid")
	}
	body := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(body)
	if n < 1 || n > maxActivityBodyRunes {
		return "", fmt.Errorf("body wajib 1-%d karakter", maxActivityBodyRunes)
	}
	return body, nil
}

func validatePosition(v int64) (int32, error) {
	if v < 0 || v > math.MaxInt32 {
		return 0, errors.New("position harus bilangan bulat >= 0")
	}
	return int32(v), nil
}

// optional distinguishes absent fields, explicit null, and values in PATCH bodies.
type optional[T any] struct {
	Set   bool
	Null  bool
	Value T
}

func (o *optional[T]) UnmarshalJSON(data []byte) error {
	o.Set = true
	if string(data) == "null" {
		o.Null = true
		return nil
	}
	o.Null = false
	return json.Unmarshal(data, &o.Value)
}
