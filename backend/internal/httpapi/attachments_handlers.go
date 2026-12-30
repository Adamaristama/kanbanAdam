package httpapi

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type attachmentRequest struct {
	Title string `json:"title"`
	URL   string `json:"url"`
}

func (s *Server) handleCreateAttachment(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req attachmentRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	title, err := validateAttachmentTitle(req.Title)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	link, err := validateAttachmentURL(req.URL)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if ok, status, msg := s.taskExists(r, taskID); !ok {
		writeError(w, status, msg)
		return
	}
	item, err := s.queries.CreateAttachment(r.Context(), db.CreateAttachmentParams{
		TaskID: taskID,
		Title:  title,
		Url:    link,
	})
	if err != nil {
		if isFKViolation(err) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("create_attachment", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": toAttachmentResponse(item)})
}

func (s *Server) handleDeleteAttachment(w http.ResponseWriter, r *http.Request) {
	taskID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	attachmentID, err := parseID(r.PathValue("attachmentId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteAttachment(r.Context(), db.DeleteAttachmentParams{ID: attachmentID, TaskID: taskID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "attachment tidak ditemukan")
			return
		}
		s.logDBError("delete_attachment", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
