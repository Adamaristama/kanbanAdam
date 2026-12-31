package httpapi

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type columnCreateRequest struct {
	Name   string         `json:"name"`
	IsDone optional[bool] `json:"is_done"`
}

type columnPatchRequest struct {
	Name   optional[string] `json:"name"`
	IsDone optional[bool]   `json:"is_done"`
}

type columnReorderRequest struct {
	ColumnIDs []int64 `json:"column_ids"`
}

type columnResponse struct {
	ID            int64  `json:"id"`
	WorkspaceID   int64  `json:"workspace_id"`
	Name          string `json:"name"`
	Position      int32  `json:"position"`
	IsDone        bool   `json:"is_done"`
	TaskCount     int64  `json:"task_count"`
	ArchivedCount int64  `json:"archived_count"`
}

func toColumnResponse(id, workspaceID int64, name string, position int32, isDone bool, taskCount, archivedCount int64) columnResponse {
	return columnResponse{
		ID:            id,
		WorkspaceID:   workspaceID,
		Name:          name,
		Position:      position,
		IsDone:        isDone,
		TaskCount:     taskCount,
		ArchivedCount: archivedCount,
	}
}

func listColumnRowToResponse(r db.ListColumnsByWorkspaceRow) columnResponse {
	return toColumnResponse(r.ID, r.WorkspaceID, r.Name, r.Position, r.IsDone, r.TaskCount, r.ArchivedCount)
}

func getColumnRowToResponse(r db.GetColumnRow) columnResponse {
	return toColumnResponse(r.ID, r.WorkspaceID, r.Name, r.Position, r.IsDone, r.TaskCount, r.ArchivedCount)
}

func (s *Server) handleListColumns(w http.ResponseWriter, r *http.Request) {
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
	rows, err := s.queries.ListColumnsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("list_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]columnResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, listColumnRowToResponse(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateColumn(w http.ResponseWriter, r *http.Request) {
	workspaceID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req columnCreateRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateColumnName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	isDone := false
	if req.IsDone.Set {
		if req.IsDone.Null {
			writeError(w, http.StatusBadRequest, "is_done tidak valid")
			return
		}
		isDone = req.IsDone.Value
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_create_column", err)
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
	created, err := qtx.CreateColumn(r.Context(), db.CreateColumnParams{
		WorkspaceID: workspaceID,
		Name:        name,
		IsDone:      isDone,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama kolom sudah dipakai")
			return
		}
		s.logDBError("create_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_create_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"item": toColumnResponse(created.ID, created.WorkspaceID, created.Name, created.Position, created.IsDone, 0, 0),
	})
}

func (s *Server) handlePatchColumn(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req columnPatchRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if !req.Name.Set && !req.IsDone.Set {
		writeError(w, http.StatusBadRequest, "minimal satu field harus diisi")
		return
	}
	var name string
	if req.Name.Set {
		if req.Name.Null {
			writeError(w, http.StatusBadRequest, "name tidak valid")
			return
		}
		name, err = validateColumnName(req.Name.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.IsDone.Set && req.IsDone.Null {
		writeError(w, http.StatusBadRequest, "is_done tidak valid")
		return
	}

	existing, err := s.queries.GetColumnBasic(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("get_column_basic", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_patch_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), existing.WorkspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	col, err := qtx.GetColumnForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("get_column_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if req.Name.Set {
		col.Name = name
	}
	if req.IsDone.Set {
		col.IsDone = req.IsDone.Value
	}
	if _, err := qtx.UpdateColumn(r.Context(), db.UpdateColumnParams{
		ID:     col.ID,
		Name:   col.Name,
		IsDone: col.IsDone,
	}); err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama kolom sudah dipakai")
			return
		}
		s.logDBError("update_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	updated, err := s.queries.GetColumn(r.Context(), id)
	if err != nil {
		s.logDBError("get_column_after_patch", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": getColumnRowToResponse(updated)})
}

func (s *Server) handleDeleteColumn(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	existing, err := s.queries.GetColumnBasic(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("get_column_basic", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_delete_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.LockWorkspace(r.Context(), existing.WorkspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("lock_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	columns, err := qtx.LockColumnsByWorkspace(r.Context(), existing.WorkspaceID)
	if err != nil {
		s.logDBError("lock_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	found := false
	for _, c := range columns {
		if c.ID == id {
			found = true
			break
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
		return
	}
	counts, err := qtx.CountTasksByColumn(r.Context(), id)
	if err != nil {
		s.logDBError("count_tasks_by_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if counts.ActiveCount > 0 || counts.ArchivedCount > 0 {
		writeError(w, http.StatusConflict, "kolom masih memiliki tugas")
		return
	}
	if len(columns) <= 1 {
		writeError(w, http.StatusConflict, "kolom terakhir tidak dapat dihapus")
		return
	}
	if _, err := qtx.DeleteColumn(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		if isFKViolation(err) {
			writeError(w, http.StatusConflict, "kolom masih memiliki tugas")
			return
		}
		s.logDBError("delete_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_delete_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleReorderColumns(w http.ResponseWriter, r *http.Request) {
	workspaceID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req columnReorderRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if req.ColumnIDs == nil {
		writeError(w, http.StatusBadRequest, "column_ids wajib diisi")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_reorder_columns", err)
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
	columns, err := qtx.LockColumnsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("lock_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if len(req.ColumnIDs) != len(columns) {
		writeError(w, http.StatusBadRequest, "column_ids harus permutasi lengkap kolom workspace")
		return
	}
	valid := make(map[int64]bool, len(columns))
	for _, c := range columns {
		valid[c.ID] = true
	}
	seen := make(map[int64]bool, len(req.ColumnIDs))
	for _, id := range req.ColumnIDs {
		if !valid[id] || seen[id] {
			writeError(w, http.StatusBadRequest, "column_ids harus permutasi lengkap kolom workspace")
			return
		}
		seen[id] = true
	}
	for i, id := range req.ColumnIDs {
		if err := qtx.UpdateColumnPosition(r.Context(), db.UpdateColumnPositionParams{
			ID:       id,
			Position: int32((i + 1) * 10),
		}); err != nil {
			s.logDBError("update_column_position", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_reorder_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	rows, err := s.queries.ListColumnsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("list_columns_after_reorder", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]columnResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, listColumnRowToResponse(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
