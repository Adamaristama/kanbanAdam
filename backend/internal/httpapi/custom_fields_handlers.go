package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type customFieldResponse struct {
	ID          int64    `json:"id"`
	WorkspaceID int64    `json:"workspace_id"`
	Name        string   `json:"name"`
	FieldType   string   `json:"field_type"`
	Prefix      string   `json:"prefix"`
	Options     []string `json:"options"`
	Position    int32    `json:"position"`
	ShowOnCard  bool     `json:"show_on_card"`
}

type taskCustomFieldValueResponse struct {
	FieldID int64  `json:"field_id"`
	Value   string `json:"value"`
}

type customFieldCreateRequest struct {
	Name       string             `json:"name"`
	FieldType  string             `json:"field_type"`
	Prefix     optional[string]   `json:"prefix"`
	Options    optional[[]string] `json:"options"`
	ShowOnCard optional[bool]     `json:"show_on_card"`
}

type customFieldPatchRequest struct {
	Name       optional[string]   `json:"name"`
	FieldType  optional[string]   `json:"field_type"`
	Prefix     optional[string]   `json:"prefix"`
	Options    optional[[]string] `json:"options"`
	ShowOnCard optional[bool]     `json:"show_on_card"`
}

type customFieldReorderRequest struct {
	FieldIDs []int64 `json:"field_ids"`
}

type patchTaskCustomFieldsRequest struct {
	Values []taskCustomFieldValueInput `json:"values"`
}

type taskCustomFieldValueInput struct {
	FieldID int64           `json:"field_id"`
	Value   json.RawMessage `json:"value"`
}

func parseCustomFieldOptions(raw []byte) ([]string, error) {
	options := []string{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &options); err != nil {
			return nil, err
		}
		if options == nil {
			options = []string{}
		}
	}
	return options, nil
}

func toCustomFieldResponse(f db.WorkspaceCustomField) (customFieldResponse, error) {
	options, err := parseCustomFieldOptions(f.OptionsJson)
	if err != nil {
		return customFieldResponse{}, err
	}
	return customFieldResponse{
		ID:          f.ID,
		WorkspaceID: f.WorkspaceID,
		Name:        f.Name,
		FieldType:   f.FieldType,
		Prefix:      f.Prefix,
		Options:     options,
		Position:    f.Position,
		ShowOnCard:  f.ShowOnCard,
	}, nil
}

func customFieldValuesToResponse(rows []db.TaskCustomFieldValue) []taskCustomFieldValueResponse {
	out := make([]taskCustomFieldValueResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, taskCustomFieldValueResponse{FieldID: r.FieldID, Value: r.ValueText})
	}
	return out
}

func (s *Server) taskCustomFieldValues(ctx context.Context, q *db.Queries, taskID int64) ([]taskCustomFieldValueResponse, error) {
	rows, err := q.ListTaskCustomFieldValues(ctx, taskID)
	if err != nil {
		return nil, err
	}
	return customFieldValuesToResponse(rows), nil
}

func (s *Server) handleListCustomFields(w http.ResponseWriter, r *http.Request) {
	workspaceID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.GetWorkspace(r.Context(), workspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
			return
		}
		s.logDBError("get_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	rows, err := s.queries.ListCustomFieldsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("list_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]customFieldResponse, 0, len(rows))
	for _, row := range rows {
		item, err := toCustomFieldResponse(row)
		if err != nil {
			s.logDBError("decode_custom_field", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		items = append(items, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateCustomField(w http.ResponseWriter, r *http.Request) {
	workspaceID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req customFieldCreateRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateCustomFieldName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !validFieldType(req.FieldType) {
		writeError(w, http.StatusBadRequest, "field_type tidak valid")
		return
	}
	prefixRaw := ""
	if req.Prefix.Set && !req.Prefix.Null {
		prefixRaw = req.Prefix.Value
	}
	var optionsRaw []string
	if req.Options.Set && !req.Options.Null {
		optionsRaw = req.Options.Value
	}
	prefix, options, err := normalizeCustomFieldDef(req.FieldType, prefixRaw, optionsRaw)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	showOnCard := false
	if req.ShowOnCard.Set {
		if req.ShowOnCard.Null {
			writeError(w, http.StatusBadRequest, "show_on_card tidak valid")
			return
		}
		showOnCard = req.ShowOnCard.Value
	}
	optionsJSON, err := json.Marshal(options)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_create_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), workspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	count, err := qtx.CountCustomFieldsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("count_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if count >= maxCustomFields {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("maksimal %d custom field per workspace", maxCustomFields))
		return
	}
	created, err := qtx.CreateCustomField(r.Context(), db.CreateCustomFieldParams{
		WorkspaceID: workspaceID,
		Name:        name,
		FieldType:   req.FieldType,
		Prefix:      prefix,
		OptionsJson: optionsJSON,
		ShowOnCard:  showOnCard,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama custom field sudah dipakai")
			return
		}
		s.logDBError("create_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_create_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toCustomFieldResponse(created)
	if err != nil {
		s.logDBError("decode_created_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": item})
}

func (s *Server) handlePatchCustomField(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req customFieldPatchRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if req.FieldType.Set {
		writeError(w, http.StatusBadRequest, "field_type tidak dapat diubah")
		return
	}
	if !req.Name.Set && !req.Prefix.Set && !req.Options.Set && !req.ShowOnCard.Set {
		writeError(w, http.StatusBadRequest, "minimal satu field harus diisi")
		return
	}
	var name string
	if req.Name.Set {
		if req.Name.Null {
			writeError(w, http.StatusBadRequest, "name tidak valid")
			return
		}
		name, err = validateCustomFieldName(req.Name.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	// Prefix/options are validated after loading the field because their
	// meaning depends on the (immutable) field_type: prefix only applies to
	// angka, options only apply to pilihan; other types coerce to empty.
	var prefix string
	var options []string
	if req.Prefix.Set && !req.Prefix.Null {
		prefix = req.Prefix.Value
	}
	if req.Options.Set && !req.Options.Null {
		options = req.Options.Value
	}
	if req.ShowOnCard.Set && req.ShowOnCard.Null {
		writeError(w, http.StatusBadRequest, "show_on_card tidak valid")
		return
	}

	existing, err := s.queries.GetCustomField(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "custom field tidak ditemukan")
			return
		}
		s.logDBError("get_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_patch_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), existing.WorkspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "custom field tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	field, err := qtx.GetCustomFieldForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "custom field tidak ditemukan")
			return
		}
		s.logDBError("get_custom_field_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	currentOptions, err := parseCustomFieldOptions(field.OptionsJson)
	if err != nil {
		s.logDBError("decode_custom_field_options", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	changedOptions := false
	if req.Name.Set {
		field.Name = name
	}
	if req.Prefix.Set {
		if req.Prefix.Null {
			writeError(w, http.StatusBadRequest, "prefix tidak valid")
			return
		}
		if field.FieldType == "angka" {
			validatedPrefix, err := validateCustomFieldPrefix(prefix)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			field.Prefix = validatedPrefix
		} else {
			field.Prefix = ""
		}
	}
	if req.Options.Set {
		if req.Options.Null {
			writeError(w, http.StatusBadRequest, "options tidak valid")
			return
		}
		if field.FieldType == "pilihan" {
			validatedOptions, err := validateCustomFieldOptions(options)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			options = validatedOptions
			changedOptions = !equalStringSlices(currentOptions, options)
			field.OptionsJson, err = json.Marshal(options)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		} else {
			field.OptionsJson = []byte("[]")
		}
	}
	if req.ShowOnCard.Set {
		field.ShowOnCard = req.ShowOnCard.Value
	}
	updated, err := qtx.UpdateCustomField(r.Context(), db.UpdateCustomFieldParams{
		ID:          field.ID,
		Name:        field.Name,
		Prefix:      field.Prefix,
		OptionsJson: field.OptionsJson,
		ShowOnCard:  field.ShowOnCard,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama custom field sudah dipakai")
			return
		}
		s.logDBError("update_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if changedOptions {
		if err := qtx.DeleteStalePilihanValues(r.Context(), db.DeleteStalePilihanValuesParams{
			FieldID: field.ID,
			Options: options,
		}); err != nil {
			s.logDBError("delete_stale_pilihan_values", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toCustomFieldResponse(updated)
	if err != nil {
		s.logDBError("decode_updated_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func equalStringSlices(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func (s *Server) handleReorderCustomFields(w http.ResponseWriter, r *http.Request) {
	workspaceID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req customFieldReorderRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if req.FieldIDs == nil {
		writeError(w, http.StatusBadRequest, "field_ids wajib diisi")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_reorder_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), workspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	fields, err := qtx.LockCustomFieldsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("lock_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if len(req.FieldIDs) != len(fields) {
		writeError(w, http.StatusBadRequest, "field_ids harus permutasi lengkap custom field workspace")
		return
	}
	valid := make(map[int64]bool, len(fields))
	for _, f := range fields {
		valid[f.ID] = true
	}
	seen := make(map[int64]bool, len(req.FieldIDs))
	for _, fid := range req.FieldIDs {
		if !valid[fid] || seen[fid] {
			writeError(w, http.StatusBadRequest, "field_ids harus permutasi lengkap custom field workspace")
			return
		}
		seen[fid] = true
	}
	for i, fid := range req.FieldIDs {
		if err := qtx.UpdateCustomFieldPosition(r.Context(), db.UpdateCustomFieldPositionParams{
			ID:       fid,
			Position: int32((i + 1) * 10),
		}); err != nil {
			s.logDBError("update_custom_field_position", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_reorder_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	rows, err := s.queries.ListCustomFieldsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("list_custom_fields_after_reorder", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]customFieldResponse, 0, len(rows))
	for _, row := range rows {
		item, err := toCustomFieldResponse(row)
		if err != nil {
			s.logDBError("decode_custom_field", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		items = append(items, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDeleteCustomField(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteCustomField(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "custom field tidak ditemukan")
			return
		}
		s.logDBError("delete_custom_field", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// validateTaskCustomFieldValue validates one input value against its field
// definition and returns the canonical stored string ("" means clear/delete).
func validateTaskCustomFieldValue(field db.WorkspaceCustomField, raw json.RawMessage) (string, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return "", nil
	}
	switch field.FieldType {
	case "teks":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return "", errors.New("value harus teks")
		}
		if !validText(s) {
			return "", errors.New("value mengandung karakter tidak valid")
		}
		s = strings.TrimSpace(s)
		if utf8.RuneCountInString(s) > maxCustomFieldTextRunes {
			return "", fmt.Errorf("value maksimal %d karakter", maxCustomFieldTextRunes)
		}
		return s, nil
	case "angka":
		if string(raw) == "null" {
			return "", nil
		}
		// JSON number or numeric string.
		var num json.Number
		dec := json.NewDecoder(strings.NewReader(string(raw)))
		dec.UseNumber()
		var v any
		if err := dec.Decode(&v); err != nil {
			return "", errors.New("Masukkan angka yang valid.")
		}
		switch t := v.(type) {
		case json.Number:
			num = t
			return canonicalizeAngka(num.String())
		case string:
			return canonicalizeAngka(t)
		default:
			return "", errors.New("Masukkan angka yang valid.")
		}
	case "tanggal":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return "", errors.New("value harus berupa tanggal YYYY-MM-DD")
		}
		s = strings.TrimSpace(s)
		if s == "" {
			return "", nil
		}
		if len(s) != 10 || !validText(s) {
			return "", errors.New("value harus berupa tanggal YYYY-MM-DD")
		}
		tm, err := time.Parse("2006-01-02", s)
		if err != nil || tm.Format("2006-01-02") != s {
			return "", errors.New("value harus berupa tanggal YYYY-MM-DD")
		}
		return s, nil
	case "pilihan":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return "", errors.New("value harus berupa salah satu opsi")
		}
		s = strings.TrimSpace(s)
		if s == "" {
			return "", nil
		}
		options, err := parseCustomFieldOptions(field.OptionsJson)
		if err != nil {
			return "", err
		}
		for _, opt := range options {
			if opt == s {
				return s, nil
			}
		}
		return "", errors.New("value harus berupa salah satu opsi")
	case "checkbox":
		var b bool
		if err := json.Unmarshal(raw, &b); err == nil {
			if b {
				return "true", nil
			}
			return "", nil
		}
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return "", errors.New("value checkbox tidak valid")
		}
		s = strings.TrimSpace(s)
		if s == "true" {
			return "true", nil
		}
		if s == "false" || s == "" {
			return "", nil
		}
		return "", errors.New("value checkbox tidak valid")
	}
	return "", errors.New("field_type tidak valid")
}

func (s *Server) handlePatchTaskCustomFields(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req patchTaskCustomFieldsRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if len(req.Values) < 1 || len(req.Values) > maxCustomFields {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("values wajib 1-%d item", maxCustomFields))
		return
	}
	seen := make(map[int64]bool, len(req.Values))
	for _, v := range req.Values {
		if v.FieldID <= 0 {
			writeError(w, http.StatusBadRequest, "field_id tidak valid")
			return
		}
		if seen[v.FieldID] {
			writeError(w, http.StatusBadRequest, "field_id duplikat")
			return
		}
		seen[v.FieldID] = true
	}

	existing, err := s.queries.GetTask(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_patch_task_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), existing.WorkspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	task, err := qtx.GetTaskForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	fields, err := qtx.LockCustomFieldsByWorkspace(r.Context(), task.WorkspaceID)
	if err != nil {
		s.logDBError("lock_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	fieldByID := make(map[int64]db.WorkspaceCustomField, len(fields))
	for _, f := range fields {
		fieldByID[f.ID] = f
	}
	type validatedValue struct {
		fieldID int64
		value   string
	}
	validated := make([]validatedValue, 0, len(req.Values))
	for _, v := range req.Values {
		field, ok := fieldByID[v.FieldID]
		if !ok {
			writeError(w, http.StatusBadRequest, "custom field bukan milik workspace tugas")
			return
		}
		canonical, err := validateTaskCustomFieldValue(field, v.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		validated = append(validated, validatedValue{fieldID: v.FieldID, value: canonical})
	}
	for _, v := range validated {
		if v.value == "" {
			if err := qtx.DeleteTaskCustomFieldValue(r.Context(), db.DeleteTaskCustomFieldValueParams{
				TaskID: task.ID, FieldID: v.fieldID,
			}); err != nil {
				s.logDBError("delete_task_custom_field_value", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
			continue
		}
		if err := qtx.UpsertTaskCustomFieldValue(r.Context(), db.UpsertTaskCustomFieldValueParams{
			TaskID:      task.ID,
			WorkspaceID: task.WorkspaceID,
			FieldID:     v.fieldID,
			ValueText:   v.value,
		}); err != nil {
			s.logDBError("upsert_task_custom_field_value", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_task_custom_fields", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items, err := s.taskCustomFieldValues(r.Context(), s.queries, task.ID)
	if err != nil {
		s.logDBError("list_task_custom_field_values", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
