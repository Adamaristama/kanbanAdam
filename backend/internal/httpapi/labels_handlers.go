package httpapi

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type labelRequest struct {
	Name       string `json:"name"`
	ColorToken string `json:"color_token"`
}

func (s *Server) handleListLabels(w http.ResponseWriter, r *http.Request) {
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
	rows, err := s.queries.ListLabelsByWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("list_labels", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]labelResponse, 0, len(rows))
	for _, l := range rows {
		items = append(items, toLabelResponse(l))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateLabel(w http.ResponseWriter, r *http.Request) {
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
	var req labelRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateLabelName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !validColorToken(req.ColorToken) {
		writeError(w, http.StatusBadRequest, "color_token tidak valid")
		return
	}
	label, err := s.queries.CreateLabel(r.Context(), db.CreateLabelParams{
		WorkspaceID: workspaceID,
		Name:        name,
		ColorToken:  req.ColorToken,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama label sudah dipakai")
			return
		}
		s.logDBError("create_label", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": toLabelResponse(label)})
}

func (s *Server) handlePatchLabel(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req labelRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	name, err := validateLabelName(req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !validColorToken(req.ColorToken) {
		writeError(w, http.StatusBadRequest, "color_token tidak valid")
		return
	}
	label, err := s.queries.UpdateLabel(r.Context(), db.UpdateLabelParams{
		ID:         id,
		Name:       name,
		ColorToken: req.ColorToken,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "label tidak ditemukan")
			return
		}
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "nama label sudah dipakai")
			return
		}
		s.logDBError("update_label", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": toLabelResponse(label)})
}

func (s *Server) handleDeleteLabel(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteLabel(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "label tidak ditemukan")
			return
		}
		s.logDBError("delete_label", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
