package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/db"
)

type createTaskRequest struct {
	WorkspaceID    *int64   `json:"workspace_id"`
	Title          string   `json:"title"`
	Description    string   `json:"description"`
	ColumnID       *int64   `json:"column_id"`
	Priority       string   `json:"priority"`
	StartDate      *string  `json:"start_date"`
	DueDate        *string  `json:"due_date"`
	LabelIDs       []int64  `json:"label_ids"`
	ChecklistItems []string `json:"checklist_items"`
}

type patchTaskRequest struct {
	Title       optional[string]  `json:"title"`
	Description optional[string]  `json:"description"`
	ColumnID    optional[int64]   `json:"column_id"`
	Priority    optional[string]  `json:"priority"`
	StartDate   optional[string]  `json:"start_date"`
	DueDate     optional[string]  `json:"due_date"`
	Position    optional[int64]   `json:"position"`
	LabelIDs    optional[[]int64] `json:"label_ids"`
}

type moveTaskRequest struct {
	ColumnID    *int64 `json:"column_id"`
	TargetIndex *int   `json:"target_index"`
}

type labelResponse struct {
	ID          int64  `json:"id"`
	WorkspaceID int64  `json:"workspace_id"`
	Name        string `json:"name"`
	ColorToken  string `json:"color_token"`
}

type taskResponse struct {
	ID                int64                          `json:"id"`
	WorkspaceID       int64                          `json:"workspace_id"`
	Title             string                         `json:"title"`
	Description       string                         `json:"description"`
	ColumnID          int64                          `json:"column_id"`
	ColumnName        string                         `json:"column_name"`
	ColumnIsDone      bool                           `json:"column_is_done"`
	Priority          string                         `json:"priority"`
	StartDate         *string                        `json:"start_date"`
	DueDate           *string                        `json:"due_date"`
	ArchivedAt        *string                        `json:"archived_at"`
	Position          int32                          `json:"position"`
	Labels            []labelResponse                `json:"labels"`
	CustomFieldValues []taskCustomFieldValueResponse `json:"custom_field_values"`
	ChecklistDone     int64                          `json:"checklist_done"`
	ChecklistTotal    int64                          `json:"checklist_total"`
	AttachmentCount   int64                          `json:"attachment_count"`
	CommentCount      int64                          `json:"comment_count"`
}

type checklistResponse struct {
	ID        int64  `json:"id"`
	TaskID    int64  `json:"task_id"`
	Title     string `json:"title"`
	IsDone    bool   `json:"is_done"`
	Position  int32  `json:"position"`
	CreatedAt string `json:"created_at"`
}

type attachmentResponse struct {
	ID        int64  `json:"id"`
	TaskID    int64  `json:"task_id"`
	Title     string `json:"title"`
	URL       string `json:"url"`
	CreatedAt string `json:"created_at"`
}

type activityResponse struct {
	ID        int64  `json:"id"`
	TaskID    int64  `json:"task_id"`
	Kind      string `json:"kind"`
	Body      string `json:"body"`
	CreatedAt string `json:"created_at"`
}

type taskDetailResponse struct {
	taskResponse
	Checklist   []checklistResponse  `json:"checklist"`
	Attachments []attachmentResponse `json:"attachments"`
	Activities  []activityResponse   `json:"activities"`
}

type taskCountsResponse struct {
	Semua  int64 `json:"semua"`
	Tinggi int64 `json:"tinggi"`
	Sedang int64 `json:"sedang"`
	Rendah int64 `json:"rendah"`
}

func formatDate(d pgtype.Date) *string {
	if !d.Valid {
		return nil
	}
	s := d.Time.Format("2006-01-02")
	return &s
}

func formatTimestamp(ts pgtype.Timestamptz) *string {
	if !ts.Valid {
		return nil
	}
	s := ts.Time.Format(time.RFC3339)
	return &s
}

func toLabelResponse(l db.Label) labelResponse {
	return labelResponse{ID: l.ID, WorkspaceID: l.WorkspaceID, Name: l.Name, ColorToken: l.ColorToken}
}

func taskRowLabels(rows []db.ListTaskLabelsRow) []labelResponse {
	out := make([]labelResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, labelResponse{ID: r.ID, WorkspaceID: r.WorkspaceID, Name: r.Name, ColorToken: r.ColorToken})
	}
	return out
}

func toTaskResponse(t db.Task, columnName string, columnIsDone bool, labels []labelResponse, customFieldValues []taskCustomFieldValueResponse, done, total, attachments, comments int64) taskResponse {
	if labels == nil {
		labels = []labelResponse{}
	}
	if customFieldValues == nil {
		customFieldValues = []taskCustomFieldValueResponse{}
	}
	return taskResponse{
		ID:                t.ID,
		WorkspaceID:       t.WorkspaceID,
		Title:             t.Title,
		Description:       t.Description,
		ColumnID:          t.ColumnID,
		ColumnName:        columnName,
		ColumnIsDone:      columnIsDone,
		Priority:          t.Priority,
		StartDate:         formatDate(t.StartDate),
		DueDate:           formatDate(t.DueDate),
		ArchivedAt:        formatTimestamp(t.ArchivedAt),
		Position:          t.Position,
		Labels:            labels,
		CustomFieldValues: customFieldValues,
		ChecklistDone:     done,
		ChecklistTotal:    total,
		AttachmentCount:   attachments,
		CommentCount:      comments,
	}
}

func listRowToResponse(row db.ListTasksRow, labels []labelResponse, customFieldValues []taskCustomFieldValueResponse) taskResponse {
	if labels == nil {
		labels = []labelResponse{}
	}
	if customFieldValues == nil {
		customFieldValues = []taskCustomFieldValueResponse{}
	}
	return taskResponse{
		ID:                row.ID,
		WorkspaceID:       row.WorkspaceID,
		Title:             row.Title,
		Description:       row.Description,
		ColumnID:          row.ColumnID,
		ColumnName:        row.ColumnName,
		ColumnIsDone:      row.ColumnIsDone,
		Priority:          row.Priority,
		StartDate:         formatDate(row.StartDate),
		DueDate:           formatDate(row.DueDate),
		ArchivedAt:        formatTimestamp(row.ArchivedAt),
		Position:          row.Position,
		Labels:            labels,
		CustomFieldValues: customFieldValues,
		ChecklistDone:     row.ChecklistDone,
		ChecklistTotal:    row.ChecklistTotal,
		AttachmentCount:   row.AttachmentCount,
		CommentCount:      row.CommentCount,
	}
}

func toChecklistResponse(c db.TaskChecklistItem) checklistResponse {
	return checklistResponse{
		ID:        c.ID,
		TaskID:    c.TaskID,
		Title:     c.Title,
		IsDone:    c.IsDone,
		Position:  c.Position,
		CreatedAt: c.CreatedAt.Time.Format(time.RFC3339),
	}
}

func toAttachmentResponse(a db.TaskAttachment) attachmentResponse {
	return attachmentResponse{
		ID:        a.ID,
		TaskID:    a.TaskID,
		Title:     a.Title,
		URL:       a.Url,
		CreatedAt: a.CreatedAt.Time.Format(time.RFC3339),
	}
}

func toActivityResponse(a db.TaskActivity) activityResponse {
	return activityResponse{
		ID:        a.ID,
		TaskID:    a.TaskID,
		Kind:      a.Kind,
		Body:      a.Body,
		CreatedAt: a.CreatedAt.Time.Format(time.RFC3339),
	}
}

func (s *Server) taskItem(ctx context.Context, q *db.Queries, t db.Task) (taskResponse, error) {
	agg, err := q.TaskAggregates(ctx, t.ID)
	if err != nil {
		return taskResponse{}, err
	}
	labelRows, err := q.ListTaskLabels(ctx, t.ID)
	if err != nil {
		return taskResponse{}, err
	}
	col, err := q.GetColumnBasic(ctx, t.ColumnID)
	if err != nil {
		return taskResponse{}, err
	}
	cfRows, err := q.ListTaskCustomFieldValues(ctx, t.ID)
	if err != nil {
		return taskResponse{}, err
	}
	return toTaskResponse(t, col.Name, col.IsDone, taskRowLabels(labelRows), customFieldValuesToResponse(cfRows), agg.ChecklistDone, agg.ChecklistTotal, agg.AttachmentCount, agg.CommentCount), nil
}

type labelValidationError struct{ msg string }

func (e labelValidationError) Error() string { return e.msg }

func validateTaskLabels(ctx context.Context, q *db.Queries, workspaceID int64, rawIDs []int64) ([]int64, error) {
	ids := make([]int64, 0, len(rawIDs))
	seen := make(map[int64]bool, len(rawIDs))
	for _, id := range rawIDs {
		if id <= 0 {
			return nil, labelValidationError{msg: "label_ids tidak valid"}
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return ids, nil
	}
	rows, err := q.GetLabelsByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	found := make(map[int64]int64, len(rows))
	for _, l := range rows {
		found[l.ID] = l.WorkspaceID
	}
	for _, id := range ids {
		ws, ok := found[id]
		if !ok {
			return nil, labelValidationError{msg: "label tidak ditemukan"}
		}
		if ws != workspaceID {
			return nil, labelValidationError{msg: "label bukan milik workspace tugas"}
		}
	}
	return ids, nil
}

// resolveWorkspace returns the requested positive workspace id (404 when
// missing) or falls back to the first workspace when raw is empty.
func (s *Server) resolveWorkspace(r *http.Request, raw string) (int64, int, string) {
	if raw == "" {
		id, err := s.queries.GetDefaultWorkspace(r.Context())
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, http.StatusNotFound, "workspace tidak ditemukan"
			}
			s.logDBError("get_default_workspace", err)
			return 0, http.StatusInternalServerError, "kesalahan internal"
		}
		return id, 0, ""
	}
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 {
		return 0, http.StatusBadRequest, "workspace_id tidak valid"
	}
	if _, err := s.queries.GetWorkspace(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, http.StatusNotFound, "workspace tidak ditemukan"
		}
		s.logDBError("get_workspace", err)
		return 0, http.StatusInternalServerError, "kesalahan internal"
	}
	return id, 0, ""
}

func parseArchivedParam(raw string) (bool, bool) {
	switch raw {
	case "", "false":
		return false, true
	case "true":
		return true, true
	}
	return false, false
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
	archived, ok := parseArchivedParam(r.URL.Query().Get("archived"))
	if !ok {
		writeError(w, http.StatusBadRequest, "archived tidak valid")
		return
	}
	var labelID pgtype.Int8
	if rawLabel := r.URL.Query().Get("label_id"); rawLabel != "" {
		parsed, err := strconv.ParseInt(rawLabel, 10, 64)
		if err != nil || parsed <= 0 {
			writeError(w, http.StatusBadRequest, "label_id tidak valid")
			return
		}
		labelID = pgtype.Int8{Int64: parsed, Valid: true}
	}

	workspaceID, status, msg := s.resolveWorkspace(r, r.URL.Query().Get("workspace_id"))
	if status != 0 {
		writeError(w, status, msg)
		return
	}

	params := db.ListTasksParams{
		WorkspaceID: workspaceID,
		Archived:    archived,
		LabelID:     labelID,
	}
	var qParam pgtype.Text
	if q != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
		qParam = pgtype.Text{String: escaped, Valid: true}
		params.Q = qParam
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
	counts, err := s.queries.TaskCounts(r.Context(), db.TaskCountsParams{
		WorkspaceID: workspaceID,
		Q:           qParam,
		LabelID:     labelID,
	})
	if err != nil {
		s.logDBError("task_counts", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	archivedCount, err := s.queries.CountArchivedTasks(r.Context(), workspaceID)
	if err != nil {
		s.logDBError("count_archived_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	taskIDs := make([]int64, 0, len(rows))
	for _, row := range rows {
		taskIDs = append(taskIDs, row.ID)
	}
	labelMap := make(map[int64][]labelResponse)
	cfMap := make(map[int64][]taskCustomFieldValueResponse)
	if len(taskIDs) > 0 {
		labelRows, err := s.queries.ListTaskLabelsByTaskIDs(r.Context(), taskIDs)
		if err != nil {
			s.logDBError("list_task_labels_by_task_ids", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, lr := range labelRows {
			labelMap[lr.TaskID] = append(labelMap[lr.TaskID], labelResponse{
				ID: lr.ID, WorkspaceID: lr.WorkspaceID, Name: lr.Name, ColorToken: lr.ColorToken,
			})
		}
		cfRows, err := s.queries.ListTaskCustomFieldValuesByTaskIDs(r.Context(), taskIDs)
		if err != nil {
			s.logDBError("list_task_custom_field_values_by_task_ids", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, cr := range cfRows {
			cfMap[cr.TaskID] = append(cfMap[cr.TaskID], taskCustomFieldValueResponse{FieldID: cr.FieldID, Value: cr.ValueText})
		}
	}
	items := make([]taskResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, listRowToResponse(row, labelMap[row.ID], cfMap[row.ID]))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"counts": taskCountsResponse{
			Semua:  counts.Semua,
			Tinggi: counts.Tinggi,
			Sedang: counts.Sedang,
			Rendah: counts.Rendah,
		},
		"archived_count": archivedCount,
	})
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
	if !validPriority(req.Priority) {
		writeError(w, http.StatusBadRequest, "priority tidak valid")
		return
	}
	if req.ColumnID == nil || *req.ColumnID <= 0 {
		writeError(w, http.StatusBadRequest, "column_id tidak valid")
		return
	}
	var startDate pgtype.Date
	if req.StartDate != nil {
		startDate, err = parseStartDate(*req.StartDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	var due pgtype.Date
	if req.DueDate != nil {
		due, err = parseDueDate(*req.DueDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if err := validateDateRange(startDate, due); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	checklistItems, err := validateChecklistItems(req.ChecklistItems)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawWorkspace := ""
	if req.WorkspaceID != nil {
		if *req.WorkspaceID <= 0 {
			writeError(w, http.StatusBadRequest, "workspace_id tidak valid")
			return
		}
		rawWorkspace = strconv.FormatInt(*req.WorkspaceID, 10)
	}
	workspaceID, status, msg := s.resolveWorkspace(r, rawWorkspace)
	if status != 0 {
		writeError(w, status, msg)
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_create_task", err)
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
	col, err := qtx.GetColumnForUpdate(r.Context(), *req.ColumnID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusBadRequest, "column_id tidak valid")
			return
		}
		s.logDBError("get_column_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if col.WorkspaceID != workspaceID {
		writeError(w, http.StatusBadRequest, "kolom bukan milik workspace")
		return
	}

	labelIDs, err := validateTaskLabels(r.Context(), qtx, workspaceID, req.LabelIDs)
	if err != nil {
		var ve labelValidationError
		if errors.As(err, &ve) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		s.logDBError("validate_task_labels", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	position, err := qtx.NextTaskPosition(r.Context(), col.ID)
	if err != nil {
		s.logDBError("next_task_position", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	task, err := qtx.CreateTask(r.Context(), db.CreateTaskParams{
		WorkspaceID: workspaceID,
		Title:       title,
		Description: req.Description,
		ColumnID:    col.ID,
		Priority:    req.Priority,
		StartDate:   startDate,
		DueDate:     due,
		Position:    position,
	})
	if err != nil {
		if isFKViolation(err) {
			writeError(w, http.StatusConflict, "workspace tidak tersedia")
			return
		}
		s.logDBError("create_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for _, labelID := range labelIDs {
		if err := qtx.AddTaskLabel(r.Context(), db.AddTaskLabelParams{TaskID: task.ID, LabelID: labelID}); err != nil {
			s.logDBError("add_task_label", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	for _, title := range checklistItems {
		if _, err := qtx.CreateChecklistItem(r.Context(), db.CreateChecklistItemParams{TaskID: task.ID, Title: title}); err != nil {
			s.logDBError("create_initial_checklist_item", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_create_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := s.taskItem(r.Context(), s.queries, task)
	if err != nil {
		s.logDBError("task_item_after_create", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": item})
}

func (s *Server) handlePatchTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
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
	if req.ColumnID.Set {
		if req.ColumnID.Null || req.ColumnID.Value <= 0 {
			writeError(w, http.StatusBadRequest, "column_id tidak valid")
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
	var startDate pgtype.Date
	if req.StartDate.Set && !req.StartDate.Null {
		startDate, err = parseStartDate(req.StartDate.Value)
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
	if req.LabelIDs.Set && req.LabelIDs.Null {
		writeError(w, http.StatusBadRequest, "label_ids tidak boleh null")
		return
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
		s.logDBError("begin_patch_task", err)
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
	cols, err := qtx.LockColumnsByWorkspace(r.Context(), existing.WorkspaceID)
	if err != nil {
		s.logDBError("lock_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	colNames := make(map[int64]string, len(cols))
	for _, c := range cols {
		colNames[c.ID] = c.Name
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

	oldColumnID := task.ColumnID
	oldColumnName := colNames[oldColumnID]
	columnChanged := false
	if req.ColumnID.Set {
		newColumnID := req.ColumnID.Value
		if _, ok := colNames[newColumnID]; !ok {
			writeError(w, http.StatusBadRequest, "column_id tidak valid atau lintas workspace")
			return
		}
		if newColumnID != task.ColumnID {
			task.ColumnID = newColumnID
			columnChanged = true
			if !req.Position.Set {
				nextPos, err := qtx.NextTaskPosition(r.Context(), newColumnID)
				if err != nil {
					s.logDBError("next_task_position", err)
					writeError(w, http.StatusInternalServerError, "kesalahan internal")
					return
				}
				task.Position = nextPos
			}
		}
	}
	if req.Title.Set {
		task.Title = title
	}
	if req.Description.Set {
		task.Description = req.Description.Value
	}
	if req.Priority.Set {
		task.Priority = req.Priority.Value
	}
	if req.StartDate.Set {
		if req.StartDate.Null {
			task.StartDate = pgtype.Date{}
		} else {
			task.StartDate = startDate
		}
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
	if err := validateDateRange(task.StartDate, task.DueDate); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	var labelIDs []int64
	if req.LabelIDs.Set {
		labelIDs, err = validateTaskLabels(r.Context(), qtx, task.WorkspaceID, req.LabelIDs.Value)
		if err != nil {
			var ve labelValidationError
			if errors.As(err, &ve) {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			s.logDBError("validate_task_labels", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}

	updated, err := qtx.UpdateTask(r.Context(), db.UpdateTaskParams{
		ID:          task.ID,
		Title:       task.Title,
		Description: task.Description,
		ColumnID:    task.ColumnID,
		Priority:    task.Priority,
		StartDate:   task.StartDate,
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
	if columnChanged {
		newColumnName := colNames[task.ColumnID]
		if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
			TaskID: task.ID,
			Kind:   "system",
			Body:   fmt.Sprintf("Kolom diubah dari %s ke %s", oldColumnName, newColumnName),
		}); err != nil {
			s.logDBError("create_column_activity", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if req.LabelIDs.Set {
		if err := qtx.DeleteTaskLabelsByTask(r.Context(), task.ID); err != nil {
			s.logDBError("delete_task_labels", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, labelID := range labelIDs {
			if err := qtx.AddTaskLabel(r.Context(), db.AddTaskLabelParams{TaskID: task.ID, LabelID: labelID}); err != nil {
				s.logDBError("add_task_label", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_patch_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := s.taskItem(r.Context(), s.queries, updated)
	if err != nil {
		s.logDBError("task_item_after_patch", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (s *Server) handleMoveTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req moveTaskRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if req.ColumnID == nil || *req.ColumnID <= 0 {
		writeError(w, http.StatusBadRequest, "column_id tidak valid")
		return
	}
	if req.TargetIndex != nil && *req.TargetIndex < 0 {
		writeError(w, http.StatusBadRequest, "target_index harus >= 0")
		return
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
		s.logDBError("begin_move_task", err)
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
	columns, err := qtx.LockColumnsByWorkspace(r.Context(), existing.WorkspaceID)
	if err != nil {
		s.logDBError("lock_columns", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	colNames := make(map[int64]string, len(columns))
	for _, c := range columns {
		colNames[c.ID] = c.Name
	}
	targetColumnID := *req.ColumnID
	if _, ok := colNames[targetColumnID]; !ok {
		writeError(w, http.StatusBadRequest, "column_id tidak valid atau lintas workspace")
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
	if task.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "tugas terarsip tidak dapat dipindah")
		return
	}

	sourceColumnID := task.ColumnID
	targetRows, err := qtx.ListActiveTasksByColumnForUpdate(r.Context(), targetColumnID)
	if err != nil {
		s.logDBError("list_target_column_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	targetIDs := make([]int64, 0, len(targetRows)+1)
	for _, row := range targetRows {
		if row.ID != task.ID {
			targetIDs = append(targetIDs, row.ID)
		}
	}
	insertAt := len(targetIDs)
	if req.TargetIndex != nil && *req.TargetIndex < insertAt {
		insertAt = *req.TargetIndex
	}
	targetIDs = append(targetIDs, 0)
	copy(targetIDs[insertAt+1:], targetIDs[insertAt:])
	targetIDs[insertAt] = task.ID

	if sourceColumnID != targetColumnID {
		sourceRows, err := qtx.ListActiveTasksByColumnForUpdate(r.Context(), sourceColumnID)
		if err != nil {
			s.logDBError("list_source_column_tasks", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		i := 0
		for _, row := range sourceRows {
			if row.ID == task.ID {
				continue
			}
			i++
			if err := qtx.UpdateTaskPosition(r.Context(), db.UpdateTaskPositionParams{
				ID:       row.ID,
				Position: int32(i * 10),
			}); err != nil {
				s.logDBError("update_source_task_position", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		}
	}

	var movedTask db.Task
	for i, taskID := range targetIDs {
		newPos := int32((i + 1) * 10)
		if taskID == task.ID {
			movedTask, err = qtx.UpdateTaskColumnAndPosition(r.Context(), db.UpdateTaskColumnAndPositionParams{
				ID:       task.ID,
				ColumnID: targetColumnID,
				Position: newPos,
			})
			if err != nil {
				s.logDBError("move_task_column", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
			continue
		}
		if err := qtx.UpdateTaskPosition(r.Context(), db.UpdateTaskPositionParams{
			ID:       taskID,
			Position: newPos,
		}); err != nil {
			s.logDBError("update_target_task_position", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if sourceColumnID != targetColumnID {
		if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
			TaskID: task.ID,
			Kind:   "system",
			Body:   fmt.Sprintf("Kolom diubah dari %s ke %s", colNames[sourceColumnID], colNames[targetColumnID]),
		}); err != nil {
			s.logDBError("create_move_activity", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_move_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := s.taskItem(r.Context(), s.queries, movedTask)
	if err != nil {
		s.logDBError("task_item_after_move", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (s *Server) handleGetTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	task, err := s.queries.GetTask(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := s.taskItem(r.Context(), s.queries, task)
	if err != nil {
		s.logDBError("task_item_detail", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	checklistRows, err := s.queries.ListChecklistByTask(r.Context(), id)
	if err != nil {
		s.logDBError("list_checklist", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	checklist := make([]checklistResponse, 0, len(checklistRows))
	for _, c := range checklistRows {
		checklist = append(checklist, toChecklistResponse(c))
	}
	attachmentRows, err := s.queries.ListAttachmentsByTask(r.Context(), id)
	if err != nil {
		s.logDBError("list_attachments", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	attachments := make([]attachmentResponse, 0, len(attachmentRows))
	for _, a := range attachmentRows {
		attachments = append(attachments, toAttachmentResponse(a))
	}
	activityRows, err := s.queries.ListActivitiesByTask(r.Context(), id)
	if err != nil {
		s.logDBError("list_activities", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	activities := make([]activityResponse, 0, len(activityRows))
	for _, a := range activityRows {
		activities = append(activities, toActivityResponse(a))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"item": taskDetailResponse{
			taskResponse: item,
			Checklist:    checklist,
			Attachments:  attachments,
			Activities:   activities,
		},
	})
}

func (s *Server) handleArchiveTask(w http.ResponseWriter, r *http.Request) {
	s.setTaskArchived(w, r, true)
}

func (s *Server) handleRestoreTask(w http.ResponseWriter, r *http.Request) {
	s.setTaskArchived(w, r, false)
}

func (s *Server) setTaskArchived(w http.ResponseWriter, r *http.Request, archive bool) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_archive_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	existing, err := qtx.GetTaskForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if (archive && existing.ArchivedAt.Valid) || (!archive && !existing.ArchivedAt.Valid) {
		item, err := s.taskItem(r.Context(), qtx, existing)
		if err != nil {
			s.logDBError("task_item_archive_noop", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"item": item})
		return
	}
	var task db.Task
	var body string
	if archive {
		task, err = qtx.ArchiveTask(r.Context(), id)
		body = "Tugas diarsipkan"
	} else {
		task, err = qtx.RestoreTask(r.Context(), id)
		body = "Tugas dipulihkan"
	}
	if err != nil {
		s.logDBError("set_task_archived", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
		TaskID: id,
		Kind:   "system",
		Body:   body,
	}); err != nil {
		s.logDBError("create_archive_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_archive_task", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	item, err := s.taskItem(r.Context(), s.queries, task)
	if err != nil {
		s.logDBError("task_item_after_archive", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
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
