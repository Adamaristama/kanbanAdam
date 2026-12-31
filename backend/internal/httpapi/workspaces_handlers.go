package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"kanbanboard/internal/db"
)

type workspaceRequest struct {
	Name string `json:"name"`
}

type createWorkspaceRequest struct {
	Name       string `json:"name"`
	TemplateID *int64 `json:"template_id"`
}

type workspaceResponse struct {
	ID            int64  `json:"id"`
	Name          string `json:"name"`
	TaskCount     int64  `json:"task_count"`
	ArchivedCount int64  `json:"archived_count"`
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func isFKViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}

func parseID(raw string) (int64, error) {
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 {
		return 0, errors.New("id tidak valid")
	}
	return id, nil
}

func (s *Server) handleListWorkspaces(w http.ResponseWriter, r *http.Request) {
	rows, err := s.queries.ListWorkspaces(r.Context())
	if err != nil {
		s.logDBError("list_workspaces", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]workspaceResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, workspaceResponse{ID: row.ID, Name: row.Name, TaskCount: row.TaskCount, ArchivedCount: row.ArchivedCount})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	var req createWorkspaceRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateWorkspaceName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.TemplateID != nil && *req.TemplateID <= 0 {
		writeError(w, http.StatusBadRequest, "template_id tidak valid")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_create_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	var templateCols []workspaceTemplateColumn
	var templateFields []workspaceTemplateCustomField
	if req.TemplateID != nil {
		tpl, err := qtx.GetWorkspaceTemplate(r.Context(), *req.TemplateID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "template workspace tidak ditemukan")
				return
			}
			s.logDBError("get_workspace_template", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		templateCols, err = parseTemplateColumns(tpl.ColumnsJson)
		if err != nil {
			s.logDBError("decode_workspace_template_columns", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		templateFields, err = parseTemplateCustomFields(tpl.CustomFieldsJson)
		if err != nil {
			s.logDBError("decode_workspace_template_custom_fields", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}

	ws, err := qtx.CreateWorkspace(r.Context(), name)
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama workspace sudah dipakai")
			return
		}
		s.logDBError("create_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if req.TemplateID == nil {
		if err := qtx.CreateDefaultColumnsForWorkspace(r.Context(), ws.ID); err != nil {
			s.logDBError("create_default_columns", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	} else {
		for i, c := range templateCols {
			if err := qtx.CreateColumnAtPosition(r.Context(), db.CreateColumnAtPositionParams{
				WorkspaceID: ws.ID,
				Name:        c.Name,
				Position:    int32((i + 1) * 10),
				IsDone:      c.IsDone,
			}); err != nil {
				s.logDBError("create_template_columns", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		}
		for i, f := range templateFields {
			options := f.Options
			if options == nil {
				options = []string{}
			}
			optionsJSON, err := json.Marshal(options)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
			if err := qtx.CreateCustomFieldAtPosition(r.Context(), db.CreateCustomFieldAtPositionParams{
				WorkspaceID: ws.ID,
				Name:        f.Name,
				FieldType:   f.FieldType,
				Prefix:      f.Prefix,
				OptionsJson: optionsJSON,
				Position:    int32((i + 1) * 10),
				ShowOnCard:  f.ShowOnCard,
			}); err != nil {
				s.logDBError("create_template_custom_fields", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_create_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"item": workspaceResponse{ID: ws.ID, Name: ws.Name, TaskCount: 0, ArchivedCount: 0},
	})
}

func (s *Server) handlePatchWorkspace(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req workspaceRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateWorkspaceName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ws, err := s.queries.UpdateWorkspace(r.Context(), db.UpdateWorkspaceParams{ID: id, Name: name})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
			return
		}
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama workspace sudah dipakai")
			return
		}
		s.logDBError("update_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	activeCount, err := s.queries.CountWorkspaceTasks(r.Context(), id)
	if err != nil {
		s.logDBError("count_workspace_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	archivedCount, err := s.queries.CountWorkspaceArchivedTasks(r.Context(), id)
	if err != nil {
		s.logDBError("count_workspace_archived_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"item": workspaceResponse{ID: ws.ID, Name: ws.Name, TaskCount: activeCount, ArchivedCount: archivedCount},
	})
}

func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_delete_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspaces(r.Context()); err != nil {
		s.logDBError("lock_workspaces", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if _, err := qtx.GetWorkspace(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
			return
		}
		s.logDBError("get_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	activeCount, err := qtx.CountWorkspaceTasks(r.Context(), id)
	if err != nil {
		s.logDBError("count_workspace_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	archivedCount, err := qtx.CountWorkspaceArchivedTasks(r.Context(), id)
	if err != nil {
		s.logDBError("count_workspace_archived_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if activeCount > 0 || archivedCount > 0 {
		writeError(w, http.StatusConflict, "workspace masih memiliki tugas")
		return
	}
	total, err := qtx.CountWorkspaces(r.Context())
	if err != nil {
		s.logDBError("count_workspaces", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if total <= 1 {
		writeError(w, http.StatusConflict, "workspace terakhir tidak dapat dihapus")
		return
	}
	if err := qtx.DeleteWorkspace(r.Context(), id); err != nil {
		if isFKViolation(err) {
			writeError(w, http.StatusConflict, "workspace masih memiliki tugas")
			return
		}
		s.logDBError("delete_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_delete_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
