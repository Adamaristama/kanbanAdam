package httpapi

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type checklistCreateRequest struct {
	Title string `json:"title"`
}

type checklistPatchRequest struct {
	Title  optional[string] `json:"title"`
	IsDone optional[bool]   `json:"is_done"`
}

func (s *Server) taskExists(r *http.Request, id int64) (bool, int, string) {
	if _, err := s.queries.GetTask(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, http.StatusNotFound, "tugas tidak ditemukan"
		}
		s.logDBError("get_task", err)
		return false, http.StatusInternalServerError, "kesalahan internal"
	}
	return true, 0, ""
}

func (s *Server) handleCreateChecklistItem(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req checklistCreateRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	title, err := validateChecklistTitle(req.Title)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if ok, status, msg := s.taskExists(r, taskID); !ok {
		writeError(w, status, msg)
		return
	}
	item, err := s.queries.CreateChecklistItem(r.Context(), db.CreateChecklistItemParams{
		TaskID: taskID,
		Title:  title,
	})
	if err != nil {
		if isFKViolation(err) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("create_checklist_item", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": toChecklistResponse(item)})
}

func (s *Server) handlePatchChecklistItem(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	itemID, err := parseID(r.PathValue("itemId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req checklistPatchRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	var title string
	if req.Title.Set {
		if req.Title.Null {
			writeError(w, http.StatusBadRequest, "title tidak boleh null")
			return
		}
		title, err = validateChecklistTitle(req.Title.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.IsDone.Set && req.IsDone.Null {
		writeError(w, http.StatusBadRequest, "is_done tidak boleh null")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_patch_checklist_item", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	item, err := qtx.GetChecklistItemForUpdate(r.Context(), db.GetChecklistItemForUpdateParams{ID: itemID, TaskID: taskID})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "item checklist tidak ditemukan")
			return
		}
		s.logDBError("get_checklist_item_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if req.Title.Set {
		item.Title = title
	}
	if req.IsDone.Set {
		item.IsDone = req.IsDone.Value
	}
	updated, err := qtx.UpdateChecklistItem(r.Context(), db.UpdateChecklistItemParams{
		ID:     item.ID,
		TaskID: taskID,
		Title:  item.Title,
		IsDone: item.IsDone,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "item checklist tidak ditemukan")
			return
		}
		s.logDBError("update_checklist_item", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_checklist_item", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": toChecklistResponse(updated)})
}

func (s *Server) handleDeleteChecklistItem(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	itemID, err := parseID(r.PathValue("itemId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteChecklistItem(r.Context(), db.DeleteChecklistItemParams{ID: itemID, TaskID: taskID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "item checklist tidak ditemukan")
			return
		}
		s.logDBError("delete_checklist_item", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
