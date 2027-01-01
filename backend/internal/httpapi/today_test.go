package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func seedTwoWorkspaces(t *testing.T, e *testEnv) (ws1, ws2 int64, col1Belum, col1Selesai, col2Belum int64) {
	t.Helper()
	ctx := t.Context()
	// EnsureDefaults already created Pribadi+Pekerjaan via resetDB? resetDB calls EnsureDefaults.
	wsRows, err := e.srv.queries.ListWorkspaces(ctx)
	if err != nil {
		t.Fatalf("list workspaces: %v", err)
	}
	if len(wsRows) < 2 {
		t.Fatalf("workspaces=%d", len(wsRows))
	}
	ws1, ws2 = wsRows[0].ID, wsRows[1].ID
	cols1, err := e.srv.queries.ListColumnsByWorkspace(ctx, ws1)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range cols1 {
		if c.IsDone {
			col1Selesai = c.ID
		} else if col1Belum == 0 {
			col1Belum = c.ID
		}
	}
	cols2, err := e.srv.queries.ListColumnsByWorkspace(ctx, ws2)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range cols2 {
		if !c.IsDone {
			col2Belum = c.ID
			break
		}
	}
	return ws1, ws2, col1Belum, col1Selesai, col2Belum
}

func mustCreateTask(t *testing.T, e *testEnv, cookie string, wsID, colID int64, title, prio, due string) int64 {
	t.Helper()
	body := fmt.Sprintf(`{"workspace_id":%d,"title":%q,"description":"","column_id":%d,"priority":%q,"due_date":%q}`,
		wsID, title, colID, prio, due)
	rec := e.do(http.MethodPost, "/api/tasks", body, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("create task %q: status=%d body=%s", title, rec.Code, rec.Body.String())
	}
	var out struct {
		Item struct {
			ID int64 `json:"id"`
		} `json:"item"`
	}
	decodeBodyInto(t, rec, &out)
	if out.Item.ID == 0 {
		// fallback: maybe nested differently; fail loudly
		t.Fatalf("create task tanpa id: %s", rec.Body.String())
	}
	return out.Item.ID
}

func decodeBodyInto(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
}

func TestTodayTasksFiltersAndDoneColumn(t *testing.T) {
	e := newTestEnv(t)
	cookie, _ := e.login()
	ws1, ws2, col1, col1Done, col2 := seedTwoWorkspaces(t, e)
	today := time.Now().In(e.cfg.Location).Format("2006-01-02")
	yesterday := time.Now().In(e.cfg.Location).AddDate(0, 0, -1).Format("2006-01-02")

	idOver := mustCreateTask(t, e, cookie, ws1, col1, "Tugas Terlambat Uji", "tinggi", yesterday)
	idToday := mustCreateTask(t, e, cookie, ws2, col2, "Tugas Hari Ini Uji", "sedang", today)
	// done-column task harus diabaikan
	mustCreateTask(t, e, cookie, ws1, col1Done, "Tugas Selesai Uji", "tinggi", yesterday)
	// future task diabaikan
	tomorrow := time.Now().In(e.cfg.Location).AddDate(0, 0, 1).Format("2006-01-02")
	mustCreateTask(t, e, cookie, ws1, col1, "Tugas Besok Uji", "tinggi", tomorrow)

	rec := e.do(http.MethodGet, "/api/tasks/today", "", cookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("today status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Today    string `json:"today"`
		Timezone string `json:"timezone"`
		Overdue  []struct {
			ID            int64  `json:"id"`
			Title         string `json:"title"`
			WorkspaceName string `json:"workspace_name"`
			DoneColumnID  *int64 `json:"done_column_id"`
		} `json:"overdue"`
		DueToday []struct {
			ID            int64  `json:"id"`
			WorkspaceName string `json:"workspace_name"`
			DoneColumnID  *int64 `json:"done_column_id"`
		} `json:"due_today"`
		Counts struct {
			Overdue int64 `json:"overdue"`
			Total   int64 `json:"total"`
			Tinggi  int64 `json:"tinggi"`
		} `json:"counts"`
	}
	decodeBodyInto(t, rec, &out)
	if out.Today != today {
		t.Errorf("today=%q want %q", out.Today, today)
	}
	foundOver, foundToday := false, false
	for _, it := range out.Overdue {
		if it.ID == idOver {
			foundOver = true
			if it.WorkspaceName != "Pribadi" {
				t.Errorf("workspace_name overdue=%q", it.WorkspaceName)
			}
			if it.DoneColumnID == nil || *it.DoneColumnID != col1Done {
				t.Errorf("done_column_id overdue=%v want %d", it.DoneColumnID, col1Done)
			}
		}
	}
	for _, it := range out.DueToday {
		if it.ID == idToday {
			foundToday = true
		}
	}
	if !foundOver || !foundToday {
		t.Fatalf("overdue=%v today=%v body=%s", foundOver, foundToday, rec.Body.String())
	}
	if out.Counts.Overdue < 1 || out.Counts.Total < 2 {
		t.Errorf("counts=%+v", out.Counts)
	}

	// priority filter: counts tetap sebelum filter priority (tinggi tetap terhitung)
	rec2 := e.do(http.MethodGet, "/api/tasks/today?priority=sedang", "", cookie, "")
	if rec2.Code != http.StatusOK {
		t.Fatalf("today priority status=%d", rec2.Code)
	}
	var out2 struct {
		Counts struct {
			Overdue  int64 `json:"overdue"`
			DueToday int64 `json:"due_today"`
			Total    int64 `json:"total"`
			Tinggi   int64 `json:"tinggi"`
		} `json:"counts"`
		Overdue []struct {
			Priority string `json:"priority"`
		} `json:"overdue"`
		DueToday []struct {
			Priority string `json:"priority"`
		} `json:"due_today"`
	}
	decodeBodyInto(t, rec2, &out2)
	if out2.Counts.Tinggi < 1 {
		t.Errorf("counts.tinggi sebelum filter priority harus >=1, got %d", out2.Counts.Tinggi)
	}
	// overdue/due_today/total HARUS mengikuti filter priority=sedang (poin 3)
	if out2.Counts.Overdue != int64(len(out2.Overdue)) || out2.Counts.DueToday != int64(len(out2.DueToday)) || out2.Counts.Total != int64(len(out2.Overdue)+len(out2.DueToday)) {
		t.Errorf("counts terfilter salah: %+v overdue_len=%d today_len=%d", out2.Counts, len(out2.Overdue), len(out2.DueToday))
	}
	for _, it := range out2.Overdue {
		if it.Priority == "tinggi" {
			t.Errorf("filter priority sedang masih memuat tinggi")
		}
	}
	for _, it := range out2.DueToday {
		if it.Priority != "sedang" {
			t.Errorf("due_today terfilter harus sedang, got %q", it.Priority)
		}
	}

	// archived diabaikan: tugas terarsip tidak muncul di today
	archID := mustCreateTask(t, e, cookie, ws1, col1, "Tugas Arsip Hari Ini", "tinggi", yesterday)
	recA := e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/archive", archID), "", cookie, testOrigin)
	if recA.Code != http.StatusOK {
		t.Fatalf("archive status=%d body=%s", recA.Code, recA.Body.String())
	}
	rec3 := e.do(http.MethodGet, "/api/tasks/today", "", cookie, "")
	var out3 struct {
		Overdue []struct {
			ID int64 `json:"id"`
		} `json:"overdue"`
	}
	decodeBodyInto(t, rec3, &out3)
	for _, it := range out3.Overdue {
		if it.ID == archID {
			t.Errorf("tugas terarsip masuk today")
		}
	}

	// filter q
	rec4 := e.do(http.MethodGet, "/api/tasks/today?q=Terlambat", "", cookie, "")
	var out4 struct {
		Overdue []struct {
			Title string `json:"title"`
		} `json:"overdue"`
		DueToday []struct {
			Title string `json:"title"`
		} `json:"due_today"`
		Counts struct {
			Total int64 `json:"total"`
		} `json:"counts"`
	}
	decodeBodyInto(t, rec4, &out4)
	if out4.Counts.Total != int64(len(out4.Overdue)+len(out4.DueToday)) || len(out4.Overdue) < 1 {
		t.Errorf("filter q salah: total=%d overdue=%d", out4.Counts.Total, len(out4.Overdue))
	}
	for _, it := range out4.Overdue {
		if !strings.Contains(it.Title, "Terlambat") {
			t.Errorf("q=Terlambat memuat %q", it.Title)
		}
	}

	// filter workspace_id
	rec5 := e.do(http.MethodGet, fmt.Sprintf("/api/tasks/today?workspace_id=%d", ws2), "", cookie, "")
	var out5 struct {
		Overdue []struct {
			WorkspaceID int64 `json:"workspace_id"`
		} `json:"overdue"`
		DueToday []struct {
			WorkspaceID int64 `json:"workspace_id"`
		} `json:"due_today"`
	}
	decodeBodyInto(t, rec5, &out5)
	for _, it := range append(out5.Overdue, out5.DueToday...) {
		if it.WorkspaceID != ws2 {
			t.Errorf("filter workspace_id memuat ws=%d want %d", it.WorkspaceID, ws2)
		}
	}
	if len(out5.DueToday) < 1 {
		t.Errorf("workspace_id=%d harus memuat tugas hari ini ws2", ws2)
	}
	_ = strings.TrimSpace
}
