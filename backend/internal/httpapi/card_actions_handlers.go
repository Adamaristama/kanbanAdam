package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"kanbanboard/internal/db"
)

type transferTaskRequest struct {
	TargetWorkspaceID *int64 `json:"target_workspace_id"`
	TargetColumnID    *int64 `json:"target_column_id"`
}

func (s *Server) handleArchiveColumnTasks(w http.ResponseWriter, r *http.Request) {
	colID, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_archive_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	col, err := qtx.GetColumnForUpdate(r.Context(), colID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tidak ditemukan")
			return
		}
		s.logDBError("get_column_for_update", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if !col.IsDone {
		writeError(w, http.StatusConflict, "hanya kolom selesai yang dapat diarsipkan massal")
		return
	}
	rows, err := qtx.ListActiveTasksByColumnForUpdate(r.Context(), colID)
	if err != nil {
		s.logDBError("list_column_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if len(rows) > 0 {
		if _, err := qtx.ArchiveActiveTasksByColumn(r.Context(), colID); err != nil {
			s.logDBError("archive_column_tasks", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, row := range rows {
			if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
				TaskID: row.ID, Kind: "system",
				Body: "Tugas diarsipkan (arsip massal kolom selesai)",
			}); err != nil {
				s.logDBError("create_archive_column_activity", err)
				writeError(w, http.StatusInternalServerError, "kesalahan internal")
				return
			}
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_archive_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"archived_count": len(rows), "column_id": colID})
}

const duplicateSuffix = " (Salinan)"

func duplicateTitle(title string) string {
	suffixRunes := utf8.RuneCountInString(duplicateSuffix)
	base := []rune(title)
	if len(base) > maxTitleRunes-suffixRunes {
		base = base[:maxTitleRunes-suffixRunes]
	}
	return string(base) + duplicateSuffix
}

func (s *Server) taskDetailWith(ctx context.Context, q *db.Queries, t db.Task) (taskDetailResponse, error) {
	item, err := s.taskItem(ctx, q, t)
	if err != nil {
		return taskDetailResponse{}, err
	}
	checklistRows, err := q.ListChecklistByTask(ctx, t.ID)
	if err != nil {
		return taskDetailResponse{}, err
	}
	checklist := make([]checklistResponse, 0, len(checklistRows))
	for _, c := range checklistRows {
		checklist = append(checklist, toChecklistResponse(c))
	}
	attachmentRows, err := q.ListAttachmentsByTask(ctx, t.ID)
	if err != nil {
		return taskDetailResponse{}, err
	}
	attachments := make([]attachmentResponse, 0, len(attachmentRows))
	for _, a := range attachmentRows {
		attachments = append(attachments, toAttachmentResponse(a))
	}
	activityRows, err := q.ListActivitiesByTask(ctx, t.ID)
	if err != nil {
		return taskDetailResponse{}, err
	}
	activities := make([]activityResponse, 0, len(activityRows))
	for _, a := range activityRows {
		activities = append(activities, toActivityResponse(a))
	}
	return taskDetailResponse{taskResponse: item, Checklist: checklist, Attachments: attachments, Activities: activities}, nil
}

func (s *Server) handleDuplicateTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	src, err := s.queries.GetTask(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if src.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "tugas terarsip tidak dapat diduplikasi")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.GetColumnForUpdate(r.Context(), src.ColumnID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("lock_column_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	task, err := qtx.GetTaskForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_for_update_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if task.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "tugas terarsip tidak dapat diduplikasi")
		return
	}
	pos, err := qtx.NextTaskPosition(r.Context(), task.ColumnID)
	if err != nil {
		s.logDBError("next_position_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	newTask, err := qtx.CreateTask(r.Context(), db.CreateTaskParams{
		WorkspaceID: task.WorkspaceID, Title: duplicateTitle(task.Title), Description: task.Description,
		ColumnID: task.ColumnID, Priority: task.Priority, StartDate: task.StartDate, DueDate: task.DueDate, Position: pos,
	})
	if err != nil {
		s.logDBError("create_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	// labels
	labelRows, err := qtx.ListTaskLabels(r.Context(), id)
	if err != nil {
		s.logDBError("list_labels_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for _, lr := range labelRows {
		if err := qtx.AddTaskLabel(r.Context(), db.AddTaskLabelParams{TaskID: newTask.ID, LabelID: lr.ID}); err != nil {
			s.logDBError("copy_label_duplicate", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	// checklist (all not done)
	checkRows, err := qtx.ListChecklistByTask(r.Context(), id)
	if err != nil {
		s.logDBError("list_checklist_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for _, c := range checkRows {
		if _, err := qtx.CreateChecklistItemAtPosition(r.Context(), db.CreateChecklistItemAtPositionParams{
			TaskID: newTask.ID, Title: c.Title, IsDone: false, Position: c.Position,
		}); err != nil {
			s.logDBError("copy_checklist_duplicate", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	// attachments
	attRows, err := qtx.ListAttachmentsByTask(r.Context(), id)
	if err != nil {
		s.logDBError("list_attachments_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for _, a := range attRows {
		if _, err := qtx.CreateAttachment(r.Context(), db.CreateAttachmentParams{
			TaskID: newTask.ID, Title: a.Title, Url: a.Url,
		}); err != nil {
			s.logDBError("copy_attachment_duplicate", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	// custom field values
	cfRows, err := qtx.ListTaskCustomFieldValues(r.Context(), id)
	if err != nil {
		s.logDBError("list_cf_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for _, v := range cfRows {
		if err := qtx.CopyTaskCustomFieldValue(r.Context(), db.CopyTaskCustomFieldValueParams{
			TaskID: newTask.ID, WorkspaceID: v.WorkspaceID, FieldID: v.FieldID, ValueText: v.ValueText,
		}); err != nil {
			s.logDBError("copy_cf_duplicate", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
		TaskID: newTask.ID, Kind: "system", Body: fmt.Sprintf("Diduplikasi dari kartu #%d", id),
	}); err != nil {
		s.logDBError("create_duplicate_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	detail, err := s.taskDetailWith(r.Context(), s.queries, newTask)
	if err != nil {
		s.logDBError("task_detail_duplicate", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"item": detail})
}

func (s *Server) handleTransferTask(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "id tidak valid")
		return
	}
	var req transferTaskRequest
	if err := decodeJSON(w, r, &req, maxTaskBody); err != nil {
		writeError(w, decodeStatus(w, err), "payload tidak valid")
		return
	}
	if req.TargetWorkspaceID == nil || req.TargetColumnID == nil || *req.TargetWorkspaceID <= 0 || *req.TargetColumnID <= 0 {
		writeError(w, http.StatusBadRequest, "target_workspace_id/target_column_id tidak valid")
		return
	}
	existing, err := s.queries.GetTask(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if existing.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "tugas terarsip tidak dapat dipindah")
		return
	}
	if *req.TargetWorkspaceID == existing.WorkspaceID {
		writeError(w, http.StatusBadRequest, "workspace tujuan sama dengan asal")
		return
	}
	if _, err := s.queries.GetWorkspace(r.Context(), *req.TargetWorkspaceID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tujuan tidak ditemukan")
			return
		}
		s.logDBError("get_target_workspace", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	// column exists? (404) and belongs to target ws? (400) — check before tx for clear codes; tx re-validates under lock.
	tcol, err := s.queries.GetColumnBasic(r.Context(), *req.TargetColumnID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "kolom tujuan tidak ditemukan")
			return
		}
		s.logDBError("get_target_column", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if tcol.WorkspaceID != *req.TargetWorkspaceID {
		writeError(w, http.StatusBadRequest, "kolom tujuan bukan milik workspace tujuan")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.logDBError("begin_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.queries.WithTx(tx)

	// Lock order (anti-deadlock, consistent with move/patch/create):
	// workspaces (id ASC) -> workspace_columns (id ASC) -> tasks.
	// All columns of both workspaces are locked up-front, so a source-column
	// change detected at re-check never requires locking a new column while
	// holding target+task.
	targetColID := *req.TargetColumnID
	wsOrder := []int64{existing.WorkspaceID, *req.TargetWorkspaceID}
	if wsOrder[1] < wsOrder[0] {
		wsOrder[0], wsOrder[1] = wsOrder[1], wsOrder[0]
	}
	for _, wsID := range wsOrder {
		if _, err := qtx.LockWorkspace(r.Context(), wsID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
				return
			}
			s.logDBError("lock_workspace_transfer", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	colLocks := map[int64]db.WorkspaceColumn{}
	for _, wsID := range wsOrder {
		cols, err := qtx.LockColumnsByWorkspace(r.Context(), wsID)
		if err != nil {
			s.logDBError("lock_columns_transfer", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, c := range cols {
			colLocks[c.ID] = c
		}
	}
	dstCol, ok := colLocks[targetColID]
	if !ok {
		// Column exists (pre-tx checked) but is not in target workspace under lock.
		writeError(w, http.StatusBadRequest, "kolom tujuan bukan milik workspace tujuan")
		return
	}
	if dstCol.WorkspaceID != *req.TargetWorkspaceID {
		writeError(w, http.StatusBadRequest, "kolom tujuan bukan milik workspace tujuan")
		return
	}

	task, err := qtx.GetTaskForUpdate(r.Context(), id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "tugas tidak ditemukan")
			return
		}
		s.logDBError("get_task_for_update_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if task.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "tugas terarsip tidak dapat dipindah")
		return
	}
	if *req.TargetWorkspaceID == task.WorkspaceID {
		writeError(w, http.StatusBadRequest, "workspace tujuan sama dengan asal")
		return
	}
	// Source column is already locked (all columns of both workspaces above);
	// a changed ColumnID is safe here without any new lock acquisition.
	sourceColID := task.ColumnID
	srcColLock, locked := colLocks[sourceColID]
	if !locked {
		s.logDBError("source_column_not_locked_transfer", errors.New("kolom asal tidak terkunci"))
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	_ = srcColLock
	srcCol, err := qtx.GetColumnBasic(r.Context(), sourceColID)
	if err != nil {
		s.logDBError("get_source_column_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	oldWS, err := qtx.GetWorkspace(r.Context(), task.WorkspaceID)
	if err != nil {
		s.logDBError("get_source_workspace_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	newWS, err := qtx.GetWorkspace(r.Context(), *req.TargetWorkspaceID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace tujuan tidak ditemukan")
			return
		}
		s.logDBError("get_target_workspace_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}

	clearedLabels, err := qtx.CountTaskLabels(r.Context(), id)
	if err != nil {
		s.logDBError("count_labels_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	clearedCF, err := qtx.DeleteTaskCustomFieldValuesByTask(r.Context(), id)
	if err != nil {
		s.logDBError("delete_cf_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := qtx.DeleteTaskLabelsByTask(r.Context(), id); err != nil {
		s.logDBError("delete_labels_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	pos, err := qtx.NextTaskPosition(r.Context(), targetColID)
	if err != nil {
		s.logDBError("next_position_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	moved, err := qtx.UpdateTaskWorkspaceAndColumn(r.Context(), db.UpdateTaskWorkspaceAndColumnParams{
		ID: id, WorkspaceID: *req.TargetWorkspaceID, ColumnID: targetColID, Position: pos,
	})
	if err != nil {
		s.logDBError("update_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	// Re-index source column (excluding moved task, now in target column).
	srcRows, err := qtx.ListActiveTasksByColumnForUpdate(r.Context(), sourceColID)
	if err != nil {
		s.logDBError("list_source_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	for i, row := range srcRows {
		if err := qtx.UpdateTaskPosition(r.Context(), db.UpdateTaskPositionParams{
			ID: row.ID, Position: int32((i + 1) * 10),
		}); err != nil {
			s.logDBError("reindex_source_transfer", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
	}
	body := fmt.Sprintf("Dipindahkan dari workspace %s (%s) ke %s (%s). Label dan custom field asal dilepas.", oldWS.Name, srcCol.Name, newWS.Name, dstCol.Name)
	if _, err := qtx.CreateActivity(r.Context(), db.CreateActivityParams{
		TaskID: id, Kind: "system", Body: body,
	}); err != nil {
		s.logDBError("create_transfer_activity", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.logDBError("commit_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	detail, err := s.taskDetailWith(r.Context(), s.queries, moved)
	if err != nil {
		s.logDBError("task_detail_transfer", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"item":                  detail,
		"cleared_labels":        clearedLabels,
		"cleared_custom_fields": clearedCF,
	})
}
