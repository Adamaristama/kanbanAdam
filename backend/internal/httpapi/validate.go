package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxTitleRunes             = 160
	maxDescriptionRunes       = 10000
	maxWorkspaceNameRunes     = 60
	maxColumnNameRunes        = 40
	maxLabelNameRunes         = 40
	maxChecklistTitleRunes    = 200
	maxAttachmentTitleRunes   = 160
	maxAttachmentURLRunes     = 2048
	maxActivityBodyRunes      = 2000
	maxTemplateNameRunes      = 60
	maxDefaultTitleRunes      = 200
	maxTemplateChecklist      = 50
	maxTemplateColumns        = 20
	maxCustomFields           = 30
	maxCustomFieldNameRunes   = 40
	maxCustomFieldPrefixRunes = 12
	maxCustomFieldOptions     = 30
	maxCustomFieldOptionRunes = 40
	maxCustomFieldTextRunes   = 500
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

func validFieldType(s string) bool {
	switch s {
	case "teks", "angka", "tanggal", "pilihan", "checkbox":
		return true
	}
	return false
}

func validateCustomFieldName(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("name mengandung karakter tidak valid")
	}
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > maxCustomFieldNameRunes {
		return "", fmt.Errorf("name wajib 1-%d karakter", maxCustomFieldNameRunes)
	}
	return name, nil
}

func validateCustomFieldPrefix(raw string) (string, error) {
	if !validText(raw) {
		return "", errors.New("prefix mengandung karakter tidak valid")
	}
	prefix := strings.TrimSpace(raw)
	if utf8.RuneCountInString(prefix) > maxCustomFieldPrefixRunes {
		return "", fmt.Errorf("prefix maksimal %d karakter", maxCustomFieldPrefixRunes)
	}
	return prefix, nil
}

func validateCustomFieldOptions(raw []string) ([]string, error) {
	if len(raw) < 1 || len(raw) > maxCustomFieldOptions {
		return nil, fmt.Errorf("options wajib 1-%d item", maxCustomFieldOptions)
	}
	options := make([]string, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, item := range raw {
		if !validText(item) {
			return nil, errors.New("options mengandung karakter tidak valid")
		}
		trimmed := strings.TrimSpace(item)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > maxCustomFieldOptionRunes {
			return nil, fmt.Errorf("options item wajib 1-%d karakter", maxCustomFieldOptionRunes)
		}
		key := strings.ToLower(trimmed)
		if seen[key] {
			return nil, errors.New("options tidak boleh duplikat")
		}
		seen[key] = true
		options = append(options, trimmed)
	}
	return options, nil
}

// normalizeCustomFieldDef applies the per-type coercions of §6.4: prefix only
// applies to angka, options only apply to pilihan.
func normalizeCustomFieldDef(fieldType, prefix string, options []string) (string, []string, error) {
	if fieldType == "angka" {
		p, err := validateCustomFieldPrefix(prefix)
		if err != nil {
			return "", nil, err
		}
		return p, []string{}, nil
	}
	if fieldType == "pilihan" {
		opts, err := validateCustomFieldOptions(options)
		if err != nil {
			return "", nil, err
		}
		return "", opts, nil
	}
	return "", []string{}, nil
}

type customFieldDef struct {
	Name       string
	FieldType  string
	Prefix     string
	Options    []string
	ShowOnCard bool
}

func validateCustomFieldDefs(raw []customFieldDef) ([]customFieldDef, error) {
	if len(raw) > maxCustomFields {
		return nil, fmt.Errorf("custom_fields maksimal %d field", maxCustomFields)
	}
	defs := make([]customFieldDef, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, d := range raw {
		name, err := validateCustomFieldName(d.Name)
		if err != nil {
			return nil, err
		}
		if !validFieldType(d.FieldType) {
			return nil, errors.New("field_type tidak valid")
		}
		key := strings.ToLower(name)
		if seen[key] {
			return nil, errors.New("nama custom field tidak boleh duplikat")
		}
		seen[key] = true
		prefix, options, err := normalizeCustomFieldDef(d.FieldType, d.Prefix, d.Options)
		if err != nil {
			return nil, err
		}
		defs = append(defs, customFieldDef{
			Name:       name,
			FieldType:  d.FieldType,
			Prefix:     prefix,
			Options:    options,
			ShowOnCard: d.ShowOnCard,
		})
	}
	return defs, nil
}

var canonicalNumberRe = regexp.MustCompile(`^-?\d+(\.\d+)?$`)

// canonicalizeAngka validates a decimal value per §6.4 and returns its
// canonical string form (no leading zeros except "0", no trailing decimal zeros).
// An empty (after trim) raw value returns "" so callers clear the stored value.
func canonicalizeAngka(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	// Reject exponent notation and other non-plain-decimal forms.
	if !canonicalNumberRe.MatchString(s) {
		return "", errors.New("Masukkan angka yang valid.")
	}
	neg := strings.HasPrefix(s, "-")
	body := strings.TrimPrefix(s, "-")
	intPart := body
	fracPart := ""
	if i := strings.IndexByte(body, '.'); i >= 0 {
		intPart = body[:i]
		fracPart = body[i+1:]
	}
	if len(fracPart) > 6 {
		return "", errors.New("Masukkan angka yang valid.")
	}
	intPart = strings.TrimLeft(intPart, "0")
	if intPart == "" {
		intPart = "0"
	}
	// Exact bound |v| <= 1e15 checked on digits: float64 cannot distinguish
	// 1000000000000000.000001 from 1e15. The integer part may have at most 16
	// digits, and a 16-digit integer part is only allowed as exactly
	// "1000000000000000" with an all-zero fraction.
	if len(intPart) > 16 {
		return "", errors.New("Masukkan angka yang valid.")
	}
	if len(intPart) == 16 {
		if intPart != "1000000000000000" {
			return "", errors.New("Masukkan angka yang valid.")
		}
		for i := 0; i < len(fracPart); i++ {
			if fracPart[i] != '0' {
				return "", errors.New("Masukkan angka yang valid.")
			}
		}
	}
	fracPart = strings.TrimRight(fracPart, "0")
	out := intPart
	if fracPart != "" {
		out += "." + fracPart
	}
	if neg && out != "0" {
		out = "-" + out
	}
	return out, nil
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
