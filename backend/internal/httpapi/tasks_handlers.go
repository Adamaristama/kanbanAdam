package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/db"
)

type createTaskRequest struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Status      string  `json:"status"`
	Priority    string  `json:"priority"`
	DueDate     *string `json:"due_date"`
}

type patchTaskRequest struct {
	Title       optional[string] `json:"title"`
	Description optional[string] `json:"description"`
	Status      optional[string] `json:"status"`
	Priority    optional[string] `json:"priority"`
	DueDate     optional[string] `json:"due_date"`
	Position    optional[int64]  `json:"position"`
}

type taskResponse struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Status      string  `json:"status"`
	Priority    string  `json:"priority"`
	DueDate     *string `json:"due_date"`
	Position    int32   `json:"position"`
}

func toTaskResponse(t db.Task) taskResponse {
	var due *string
	if t.DueDate.Valid {
		s := t.DueDate.Time.Format("2006-01-02")
		due = &s
	}
	return taskResponse{
		ID:          t.ID,
		Title:       t.Title,
		Description: t.Description,
		Status:      t.Status,
		Priority:    t.Priority,
		DueDate:     due,
		Position:    t.Position,
	}
}

func (s *Server) handleListTasks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	priority := r.URL.Query().Get("priority")
	if !validText(q) {
		writeError(w, http.StatusBadRequest, "q mengandung karakter tidak valid")
		return
	}
	if priority != "" && !validPriority(priority) {
		writeError(w, http.StatusBadRequest, "priority tidak valid")
		return
	}

	params := db.ListTasksParams{}
	if q != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
		params.Q = pgtype.Text{String: escaped, Valid: true}
	}
	if priority != "" {
		params.Priority = pgtype.Text{String: priority, Valid: true}
	}
	rows, err := s.queries.ListTasks(r.Context(), params)
	if err != nil {
		s.logDBError("list_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	items := make([]taskResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, toTaskResponse(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateTask(w http.ResponseWriter, r *http.Request) {
	var req createTaskRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}

	title, err := validateTitle(req.Title)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := validateDescription(req.Description); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !validStatus(req.Status) {
		writeError(w, http.StatusBadRequest, "status tidak valid")
		return
	}
	if !validPriority(req.Priority) {
		writeError(w, http.StatusBadRequest, "priority tidak valid")
		return
	}
	var due pgtype.Date
	if req.DueDate != nil {
		due, err = parseDueDate(*req.DueDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	task, err := s.queries.CreateTask(r.Context(), db.CreateTaskParams{
		Title:       title,
		Description: req.Description,
		Status:      req.Status,
		Priority:    req.Priority,
		DueDate:     due,
		Position:    0,
	})
	if err != nil {
		s.logDBError("create_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": toTaskResponse(task)})
}

func (s *Server) handlePatchTask(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req patchTaskRequest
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
		title, err = validateTitle(req.Title.Value)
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
	if req.Status.Set {
		if req.Status.Null || !validStatus(req.Status.Value) {
			writeError(w, http.StatusBadRequest, "status tidak valid")
			return
		}
	}
	if req.Priority.Set {
		if req.Priority.Null || !validPriority(req.Priority.Value) {
			writeError(w, http.StatusBadRequest, "priority tidak valid")
			return
		}
	}
	var position int32
	if req.Position.Set {
		if req.Position.Null {
			writeError(w, http.StatusBadRequest, "position tidak valid")
			return
		}
		position, err = validatePosition(req.Position.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	var due pgtype.Date
	if req.DueDate.Set && !req.DueDate.Null {
		due, err = parseDueDate(req.DueDate.Value)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_patch_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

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

	if req.Title.Set {
		task.Title = title
	}
	if req.Description.Set {
		task.Description = req.Description.Value
	}
	if req.Status.Set {
		task.Status = req.Status.Value
	}
	if req.Priority.Set {
		task.Priority = req.Priority.Value
	}
	if req.DueDate.Set {
		if req.DueDate.Null {
			task.DueDate = pgtype.Date{}
		} else {
			task.DueDate = due
		}
	}
	if req.Position.Set {
		task.Position = position
	}

	updated, err := qtx.UpdateTask(r.Context(), db.UpdateTaskParams{
		ID:          task.ID,
		Title:       task.Title,
		Description: task.Description,
		Status:      task.Status,
		Priority:    task.Priority,
		DueDate:     task.DueDate,
		Position:    task.Position,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("update_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": toTaskResponse(updated)})
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	if _, err := s.queries.DeleteTask(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("delete_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
