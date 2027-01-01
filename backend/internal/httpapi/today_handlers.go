package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"kanbanboard/internal/db"
)

type todayTaskResponse struct {
	taskResponse
	WorkspaceName string `json:"workspace_name"`
	DoneColumnID  *int64 `json:"done_column_id"`
}

type todayCountsFullResponse struct {
	Overdue  int64 `json:"overdue"`
	DueToday int64 `json:"due_today"`
	Total    int64 `json:"total"`
	Semua    int64 `json:"semua"`
	Tinggi   int64 `json:"tinggi"`
	Sedang   int64 `json:"sedang"`
	Rendah   int64 `json:"rendah"`
}

type todayResponse struct {
	Today    string                  `json:"today"`
	Timezone string                  `json:"timezone"`
	Overdue  []todayTaskResponse     `json:"overdue"`
	DueToday []todayTaskResponse     `json:"due_today"`
	Counts   todayCountsFullResponse `json:"counts"`
}

func (s *Server) todayDate() time.Time {
	loc := s.cfg.Location
	if loc == nil {
		loc = time.UTC
	}
	now := time.Now().In(loc)
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
}

func (s *Server) handleListTodayTasks(w http.ResponseWriter, r *http.Request) {
	qStr := r.URL.Query().Get("q")
	priority := r.URL.Query().Get("priority")
	if !validText(qStr) {
		writeError(w, http.StatusBadRequest, "q mengandung karakter tidak valid")
		return
	}
	if priority != "" && !validPriority(priority) {
		writeError(w, http.StatusBadRequest, "priority tidak valid")
		return
	}
	var wsParam pgtype.Int8
	if raw := r.URL.Query().Get("workspace_id"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			writeError(w, http.StatusBadRequest, "workspace_id tidak valid")
			return
		}
		if _, err := s.queries.GetWorkspace(r.Context(), id); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "workspace tidak ditemukan")
				return
			}
			s.logDBError("get_workspace_today", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		wsParam = pgtype.Int8{Int64: id, Valid: true}
	}
	var qParam pgtype.Text
	if qStr != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(qStr)
		qParam = pgtype.Text{String: escaped, Valid: true}
	}
	var prioParam pgtype.Text
	if priority != "" {
		prioParam = pgtype.Text{String: priority, Valid: true}
	}
	today := s.todayDate()
	todayPg := pgtype.Date{Time: today, Valid: true}

	rows, err := s.queries.ListTodayTasks(r.Context(), db.ListTodayTasksParams{
		Today: todayPg, WorkspaceID: wsParam, Q: qParam, Priority: prioParam,
	})
	if err != nil {
		s.logDBError("list_today_tasks", err)
		writeError(w, http.StatusInternalServerError, "kesalahan internal")
		return
	}
	counts, err := s.queries.TodayCounts(r.Context(), db.TodayCountsParams{
		Today: todayPg, WorkspaceID: wsParam, Q: qParam,
	})
	if err != nil {
		s.logDBError("today_counts", err)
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
			s.logDBError("list_today_labels", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, lr := range labelRows {
			labelMap[lr.TaskID] = append(labelMap[lr.TaskID], labelResponse{ID: lr.ID, WorkspaceID: lr.WorkspaceID, Name: lr.Name, ColorToken: lr.ColorToken})
		}
		cfRows, err := s.queries.ListTaskCustomFieldValuesByTaskIDs(r.Context(), taskIDs)
		if err != nil {
			s.logDBError("list_today_cf", err)
			writeError(w, http.StatusInternalServerError, "kesalahan internal")
			return
		}
		for _, cr := range cfRows {
			cfMap[cr.TaskID] = append(cfMap[cr.TaskID], taskCustomFieldValueResponse{FieldID: cr.FieldID, Value: cr.ValueText})
		}
	}

	overdue := make([]todayTaskResponse, 0)
	dueToday := make([]todayTaskResponse, 0)
	for _, row := range rows {
		base := taskResponse{
			ID: row.ID, WorkspaceID: row.WorkspaceID, Title: row.Title, Description: row.Description,
			ColumnID: row.ColumnID, ColumnName: row.ColumnName, ColumnIsDone: row.ColumnIsDone,
			Priority: row.Priority, StartDate: formatDate(row.StartDate), DueDate: formatDate(row.DueDate),
			ArchivedAt: formatTimestamp(row.ArchivedAt), Position: row.Position,
			Labels: labelMap[row.ID], CustomFieldValues: cfMap[row.ID],
			ChecklistDone: row.ChecklistDone, ChecklistTotal: row.ChecklistTotal,
			AttachmentCount: row.AttachmentCount, CommentCount: row.CommentCount,
		}
		if base.Labels == nil {
			base.Labels = []labelResponse{}
		}
		if base.CustomFieldValues == nil {
			base.CustomFieldValues = []taskCustomFieldValueResponse{}
		}
		var doneID *int64
		if row.DoneColumnID != 0 {
			v := row.DoneColumnID
			doneID = &v
		}
		item := todayTaskResponse{taskResponse: base, WorkspaceName: row.WorkspaceName, DoneColumnID: doneID}
		if row.DueDate.Valid && row.DueDate.Time.Format("2006-01-02") < today.Format("2006-01-02") {
			overdue = append(overdue, item)
		} else {
			dueToday = append(dueToday, item)
		}
	}

	writeJSON(w, http.StatusOK, todayResponse{
		Today:    today.Format("2006-01-02"),
		Timezone: s.cfg.AppTimezone,
		Overdue:  overdue,
		DueToday: dueToday,
		Counts: todayCountsFullResponse{
			// overdue/due_today/total follow the priority-filtered lists;
			// semua/tinggi/sedang/rendah stay pre-priority-filter (D-12).
			Overdue: int64(len(overdue)), DueToday: int64(len(dueToday)), Total: int64(len(overdue) + len(dueToday)),
			Semua: counts.Semua, Tinggi: counts.Tinggi, Sedang: counts.Sedang, Rendah: counts.Rendah,
		},
	})
}
