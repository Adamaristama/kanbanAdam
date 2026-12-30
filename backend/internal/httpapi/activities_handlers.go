package httpapi

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type activityRequest struct {
	Body string `json:"body"`
}

func (s *Server) handleCreateActivity(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req activityRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	body, err := validateActivityBody(req.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if ok, status, msg := s.taskExists(r, taskID); !ok {
		writeError(w, status, msg)
		return
	}
	item, err := s.queries.CreateActivity(r.Context(), db.CreateActivityParams{
		TaskID: taskID,
		Kind:   "comment",
		Body:   body,
	})
	if err != nil {
		if isFKViolation(err) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("create_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": toActivityResponse(item)})
}

func (s *Server) handleDeleteActivity(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	activityID, err := parseID(r.PathValue("activityId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	activity, err := s.queries.GetActivity(r.Context(), db.GetActivityParams{ID: activityID, TaskID: taskID})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "aktivitas tidak ditemukan")
			return
		}
		s.logDBError("get_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if activity.Kind != "comment" {
		writeError(w, http.StatusBadRequest, "aktivitas sistem tidak dapat dihapus")
		return
	}
	if _, err := s.queries.DeleteActivityComment(r.Context(), db.DeleteActivityCommentParams{ID: activityID, TaskID: taskID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "aktivitas tidak ditemukan")
			return
		}
		s.logDBError("delete_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
