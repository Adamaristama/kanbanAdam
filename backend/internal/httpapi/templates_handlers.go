package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type workspaceTemplateColumn struct {
	Name   string `json:"name"`
	IsDone bool   `json:"is_done"`
}

type cardTemplateResponse struct {
	ID             int64    `json:"id"`
	Name           string   `json:"name"`
	DefaultTitle   string   `json:"default_title"`
	Description    string   `json:"description"`
	Priority       string   `json:"priority"`
	ChecklistItems []string `json:"checklist_items"`
}

type workspaceTemplateCustomField struct {
	Name       string   `json:"name"`
	FieldType  string   `json:"field_type"`
	Prefix     string   `json:"prefix"`
	Options    []string `json:"options"`
	ShowOnCard bool     `json:"show_on_card"`
}

type workspaceTemplateResponse struct {
	ID           int64                          `json:"id"`
	Name         string                         `json:"name"`
	IsBuiltin    bool                           `json:"is_builtin"`
	Columns      []workspaceTemplateColumn      `json:"columns"`
	CustomFields []workspaceTemplateCustomField `json:"custom_fields"`
}

type cardTemplateCreateRequest struct {
	Name           string           `json:"name"`
	DefaultTitle   string           `json:"default_title"`
	Description    string           `json:"description"`
	Priority       optional[string] `json:"priority"`
	ChecklistItems []string         `json:"checklist_items"`
}

type cardTemplatePatchRequest struct {
	Name           optional[string]   `json:"name"`
	DefaultTitle   optional[string]   `json:"default_title"`
	Description    optional[string]   `json:"description"`
	Priority       optional[string]   `json:"priority"`
	ChecklistItems optional[[]string] `json:"checklist_items"`
}

type workspaceTemplateCreateRequest struct {
	Name         string                         `json:"name"`
	Columns      []workspaceTemplateColumn      `json:"columns"`
	CustomFields []workspaceTemplateCustomField `json:"custom_fields"`
}

type workspaceTemplatePatchRequest struct {
	Name         optional[string]                         `json:"name"`
	Columns      optional[[]workspaceTemplateColumn]      `json:"columns"`
	CustomFields optional[[]workspaceTemplateCustomField] `json:"custom_fields"`
}

func parseTemplateColumns(raw []byte) ([]workspaceTemplateColumn, error) {
	cols := []workspaceTemplateColumn{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &cols); err != nil {
			return nil, err
		}
		if cols == nil {
			cols = []workspaceTemplateColumn{}
		}
	}
	return cols, nil
}

func parseTemplateCustomFields(raw []byte) ([]workspaceTemplateCustomField, error) {
	fields := []workspaceTemplateCustomField{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &fields); err != nil {
			return nil, err
		}
		if fields == nil {
			fields = []workspaceTemplateCustomField{}
		}
	}
	for i := range fields {
		if fields[i].Options == nil {
			fields[i].Options = []string{}
		}
	}
	return fields, nil
}

func validateTemplateCustomFields(raw []workspaceTemplateCustomField) ([]workspaceTemplateCustomField, error) {
	if raw == nil {
		raw = []workspaceTemplateCustomField{}
	}
	defs := make([]customFieldDef, 0, len(raw))
	for _, f := range raw {
		defs = append(defs, customFieldDef{
			Name:       f.Name,
			FieldType:  f.FieldType,
			Prefix:     f.Prefix,
			Options:    f.Options,
			ShowOnCard: f.ShowOnCard,
		})
	}
	validated, err := validateCustomFieldDefs(defs)
	if err != nil {
		return nil, err
	}
	out := make([]workspaceTemplateCustomField, 0, len(validated))
	for _, d := range validated {
		out = append(out, workspaceTemplateCustomField{
			Name:       d.Name,
			FieldType:  d.FieldType,
			Prefix:     d.Prefix,
			Options:    d.Options,
			ShowOnCard: d.ShowOnCard,
		})
	}
	return out, nil
}

func validateTemplateColumns(raw []workspaceTemplateColumn) ([]workspaceTemplateColumn, error) {
	if len(raw) < 1 || len(raw) > maxTemplateColumns {
		return nil, fmt.Errorf("columns wajib 1-%d kolom", maxTemplateColumns)
	}
	cols := make([]workspaceTemplateColumn, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, c := range raw {
		name, err := validateColumnName(c.Name)
		if err != nil {
			return nil, err
		}
		key := strings.ToLower(name)
		if seen[key] {
			return nil, errors.New("nama kolom dalam template tidak boleh duplikat")
		}
		seen[key] = true
		cols = append(cols, workspaceTemplateColumn{Name: name, IsDone: c.IsDone})
	}
	return cols, nil
}

func toCardTemplateResponse(t db.CardTemplate) (cardTemplateResponse, error) {
	items := []string{}
	if len(t.ChecklistItems) > 0 {
		if err := json.Unmarshal(t.ChecklistItems, &items); err != nil {
			return cardTemplateResponse{}, err
		}
		if items == nil {
			items = []string{}
		}
	}
	return cardTemplateResponse{
		ID:             t.ID,
		Name:           t.Name,
		DefaultTitle:   t.DefaultTitle,
		Description:    t.Description,
		Priority:       t.Priority,
		ChecklistItems: items,
	}, nil
}

func toWorkspaceTemplateResponse(t db.WorkspaceTemplate) (workspaceTemplateResponse, error) {
	cols, err := parseTemplateColumns(t.ColumnsJson)
	if err != nil {
		return workspaceTemplateResponse{}, err
	}
	fields, err := parseTemplateCustomFields(t.CustomFieldsJson)
	if err != nil {
		return workspaceTemplateResponse{}, err
	}
	return workspaceTemplateResponse{
		ID:           t.ID,
		Name:         t.Name,
		IsBuiltin:    t.IsBuiltin,
		Columns:      cols,
		CustomFields: fields,
	}, nil
}

func workspaceTemplateFromListRow(r db.ListWorkspaceTemplatesRow) db.WorkspaceTemplate {
	return db.WorkspaceTemplate{
		ID:               r.ID,
		Name:             r.Name,
		IsBuiltin:        r.IsBuiltin,
		ColumnsJson:      r.ColumnsJson,
		CustomFieldsJson: r.CustomFieldsJson,
		CreatedAt:        r.CreatedAt,
		UpdatedAt:        r.UpdatedAt,
	}
}

func workspaceTemplateFromCreateRow(r db.CreateWorkspaceTemplateRow) db.WorkspaceTemplate {
	return db.WorkspaceTemplate{
		ID:               r.ID,
		Name:             r.Name,
		IsBuiltin:        r.IsBuiltin,
		ColumnsJson:      r.ColumnsJson,
		CustomFieldsJson: r.CustomFieldsJson,
		CreatedAt:        r.CreatedAt,
		UpdatedAt:        r.UpdatedAt,
	}
}

func workspaceTemplateFromUpdateRow(r db.UpdateWorkspaceTemplateRow) db.WorkspaceTemplate {
	return db.WorkspaceTemplate{
		ID:               r.ID,
		Name:             r.Name,
		IsBuiltin:        r.IsBuiltin,
		ColumnsJson:      r.ColumnsJson,
		CustomFieldsJson: r.CustomFieldsJson,
		CreatedAt:        r.CreatedAt,
		UpdatedAt:        r.UpdatedAt,
	}
}

func (s *Server) handleListCardTemplates(w http.ResponseWriter, r *http.Request) {
	rows, err := s.queries.ListCardTemplates(r.Context())
	if err != nil {
		s.logDBError("list_card_templates", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]cardTemplateResponse, 0, len(rows))
	for _, row := range rows {
		item, err := toCardTemplateResponse(row)
		if err != nil {
			s.logDBError("decode_card_template", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		items = append(items, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateCardTemplate(w http.ResponseWriter, r *http.Request) {
	var req cardTemplateCreateRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateTemplateName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	defaultTitle, err := validateDefaultTitle(req.DefaultTitle)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := validateDescription(req.Description); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	priority := "sedang"
	if req.Priority.Set {
		if req.Priority.Null || !validPriority(req.Priority.Value) {
			writeError(w, http.StatusBadRequest, "priority tidak valid")
			return
		}
		priority = req.Priority.Value
	}
	items, err := validateChecklistItems(req.ChecklistItems)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	checklist, err := json.Marshal(items)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	created, err := s.queries.CreateCardTemplate(r.Context(), db.CreateCardTemplateParams{
		Name:           name,
		DefaultTitle:   defaultTitle,
		Description:    req.Description,
		Priority:       priority,
		ChecklistItems: checklist,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama template sudah dipakai")
			return
		}
		s.logDBError("create_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toCardTemplateResponse(created)
	if err != nil {
		s.logDBError("decode_created_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": item})
}

func (s *Server) handlePatchCardTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req cardTemplatePatchRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if !req.Name.Set && !req.DefaultTitle.Set && !req.Description.Set && !req.Priority.Set && !req.ChecklistItems.Set {
		writeError(w, http.StatusBadRequest, "minimal satu field harus diisi")
		return
	}
	var name, defaultTitle string
	if req.Name.Set {
		if req.Name.Null {
			writeError(w, http.StatusBadRequest, "name tidak valid")
			return
		}
		name, err = validateTemplateName(req.Name.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.DefaultTitle.Set {
		if req.DefaultTitle.Null {
			writeError(w, http.StatusBadRequest, "default_title tidak valid")
			return
		}
		defaultTitle, err = validateDefaultTitle(req.DefaultTitle.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.Description.Set {
		if req.Description.Null {
			writeError(w, http.StatusBadRequest, "description tidak boleh null")
			return
		}
		if err := validateDescription(req.Description.Value); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.Priority.Set {
		if req.Priority.Null || !validPriority(req.Priority.Value) {
			writeError(w, http.StatusBadRequest, "priority tidak valid")
			return
		}
	}
	var items []string
	if req.ChecklistItems.Set {
		if req.ChecklistItems.Null {
			writeError(w, http.StatusBadRequest, "checklist_items tidak boleh null")
			return
		}
		items, err = validateChecklistItems(req.ChecklistItems.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	existing, err := s.queries.GetCardTemplate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template kartu tidak ditemukan")
			return
		}
		s.logDBError("get_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if req.Name.Set {
		existing.Name = name
	}
	if req.DefaultTitle.Set {
		existing.DefaultTitle = defaultTitle
	}
	if req.Description.Set {
		existing.Description = req.Description.Value
	}
	if req.Priority.Set {
		existing.Priority = req.Priority.Value
	}
	checklist := existing.ChecklistItems
	if req.ChecklistItems.Set {
		checklist, err = json.Marshal(items)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	updated, err := s.queries.UpdateCardTemplate(r.Context(), db.UpdateCardTemplateParams{
		ID:             id,
		Name:           existing.Name,
		DefaultTitle:   existing.DefaultTitle,
		Description:    existing.Description,
		Priority:       existing.Priority,
		ChecklistItems: checklist,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template kartu tidak ditemukan")
			return
		}
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama template sudah dipakai")
			return
		}
		s.logDBError("update_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toCardTemplateResponse(updated)
	if err != nil {
		s.logDBError("decode_updated_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (s *Server) handleDeleteCardTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteCardTemplate(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template kartu tidak ditemukan")
			return
		}
		s.logDBError("delete_card_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListWorkspaceTemplates(w http.ResponseWriter, r *http.Request) {
	rows, err := s.queries.ListWorkspaceTemplates(r.Context())
	if err != nil {
		s.logDBError("list_workspace_templates", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]workspaceTemplateResponse, 0, len(rows))
	for _, row := range rows {
		item, err := toWorkspaceTemplateResponse(workspaceTemplateFromListRow(row))
		if err != nil {
			s.logDBError("decode_workspace_template", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		items = append(items, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateWorkspaceTemplate(w http.ResponseWriter, r *http.Request) {
	var req workspaceTemplateCreateRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateTemplateName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cols, err := validateTemplateColumns(req.Columns)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	customFields, err := validateTemplateCustomFields(req.CustomFields)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	columnsJSON, err := json.Marshal(cols)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	customFieldsJSON, err := json.Marshal(customFields)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	created, err := s.queries.CreateWorkspaceTemplate(r.Context(), db.CreateWorkspaceTemplateParams{
		Name:             name,
		ColumnsJson:      columnsJSON,
		CustomFieldsJson: customFieldsJSON,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama template sudah dipakai")
			return
		}
		s.logDBError("create_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toWorkspaceTemplateResponse(workspaceTemplateFromCreateRow(created))
	if err != nil {
		s.logDBError("decode_created_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": item})
}

func (s *Server) handlePatchWorkspaceTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req workspaceTemplatePatchRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	existing, err := s.queries.GetWorkspaceTemplate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template workspace tidak ditemukan")
			return
		}
		s.logDBError("get_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if existing.IsBuiltin {
		writeError(w, http.StatusForbidden, "template bawaan tidak dapat diubah")
		return
	}
	if !req.Name.Set && !req.Columns.Set && !req.CustomFields.Set {
		writeError(w, http.StatusBadRequest, "minimal satu field harus diisi")
		return
	}
	var name string
	if req.Name.Set {
		if req.Name.Null {
			writeError(w, http.StatusBadRequest, "name tidak valid")
			return
		}
		name, err = validateTemplateName(req.Name.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		existing.Name = name
	}
	if req.Columns.Set {
		if req.Columns.Null {
			writeError(w, http.StatusBadRequest, "columns tidak valid")
			return
		}
		cols, err := validateTemplateColumns(req.Columns.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		columnsJSON, err := json.Marshal(cols)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		existing.ColumnsJson = columnsJSON
	}
	if req.CustomFields.Set {
		if req.CustomFields.Null {
			writeError(w, http.StatusBadRequest, "custom_fields tidak valid")
			return
		}
		fields, err := validateTemplateCustomFields(req.CustomFields.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		fieldsJSON, err := json.Marshal(fields)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		existing.CustomFieldsJson = fieldsJSON
	}
	updated, err := s.queries.UpdateWorkspaceTemplate(r.Context(), db.UpdateWorkspaceTemplateParams{
		ID:               id,
		Name:             existing.Name,
		ColumnsJson:      existing.ColumnsJson,
		CustomFieldsJson: existing.CustomFieldsJson,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template workspace tidak ditemukan")
			return
		}
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama template sudah dipakai")
			return
		}
		s.logDBError("update_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := toWorkspaceTemplateResponse(workspaceTemplateFromUpdateRow(updated))
	if err != nil {
		s.logDBError("decode_updated_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (s *Server) handleDeleteWorkspaceTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	existing, err := s.queries.GetWorkspaceTemplate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template workspace tidak ditemukan")
			return
		}
		s.logDBError("get_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if existing.IsBuiltin {
		writeError(w, http.StatusForbidden, "template bawaan tidak dapat dihapus")
		return
	}
	if _, err := s.queries.DeleteWorkspaceTemplate(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "template workspace tidak ditemukan")
			return
		}
		s.logDBError("delete_workspace_template", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
