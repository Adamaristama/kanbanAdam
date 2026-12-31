package httpapi

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"kanbanboard/internal/db"
	"kanbanboard/migrations"
)

func (e *testEnv) createLabel(token string, workspaceID int64, name, color string) labelResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/workspaces/"+strconv.FormatInt(workspaceID, 10)+"/labels",
		mustJSON(e.t, map[string]any{"name": name, "color_token": color}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create label status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item labelResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) listLabels(token string, workspaceID int64) []labelResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/workspaces/"+strconv.FormatInt(workspaceID, 10)+"/labels", "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list labels status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []labelResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items label harus array, bukan null")
	}
	return out.Items
}

func (e *testEnv) createChecklist(token string, taskID int64, title string) checklistResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(taskID, 10)+"/checklist",
		mustJSON(e.t, map[string]any{"title": title}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create checklist status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item checklistResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) createAttachment(token string, taskID int64, title, link string) attachmentResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(taskID, 10)+"/attachments",
		mustJSON(e.t, map[string]any{"title": title, "url": link}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create attachment status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item attachmentResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) createComment(token string, taskID int64, body string) activityResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(taskID, 10)+"/activities",
		mustJSON(e.t, map[string]any{"body": body}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create comment status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item activityResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) taskDetail(token string, id int64) taskDetailResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/tasks/"+strconv.FormatInt(id, 10), "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("task detail status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](e.t, rec).Item
}

type taskListPayload struct {
	Items         []taskResponse     `json:"items"`
	Counts        taskCountsResponse `json:"counts"`
	ArchivedCount int64              `json:"archived_count"`
}

func (e *testEnv) taskList(token, query string) taskListPayload {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/tasks"+query, "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list task status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[taskListPayload](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items harus array, bukan null")
	}
	return out
}

func TestMigration003IdempotentSchema(t *testing.T) {
	_ = newTestEnv(t)
	ctx := context.Background()
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
			t.Fatalf("migrasi ulang %d: %v", i+1, err)
		}
	}
	for _, table := range []string{"labels", "task_labels", "task_checklist_items", "task_attachments", "task_activities"} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name=$1", table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("tabel %s tidak ada", table)
		}
	}
	for _, col := range []string{"start_date", "archived_at"} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM information_schema.columns WHERE table_name='tasks' AND column_name=$1", col).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("kolom tasks.%s tidak ada", col)
		}
	}
	for _, idx := range []string{
		"tasks_workspace_archived_column_position_id_idx",
		"tasks_workspace_archived_priority_idx",
		"workspace_columns_workspace_lower_name_uidx",
		"workspace_columns_workspace_position_id_idx",
		"labels_workspace_lower_name_uidx",
		"task_checklist_items_task_position_id_idx",
		"task_attachments_task_id_idx",
		"task_activities_task_id_idx",
		"task_labels_label_id_idx",
	} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname=$1", idx).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("index %s tidak ada", idx)
		}
	}
}

func TestTaskDatesAndDescriptionBoundaries(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	base := func(overrides map[string]any) map[string]any {
		m := map[string]any{"title": "Tanggal", "column_id": belum, "priority": "sedang"}
		for k, v := range overrides {
			m[k] = v
		}
		return m
	}
	postCode := func(v any) int {
		return e.do(http.MethodPost, "/api/tasks", mustJSON(t, v), token, testOrigin).Code
	}

	// Positif, negatif, dan batas start_date == due_date.
	if code := postCode(base(map[string]any{"start_date": "2027-01-01", "due_date": "2027-01-05"})); code != http.StatusCreated {
		t.Errorf("start < due = %d", code)
	}
	if code := postCode(base(map[string]any{"start_date": "2027-01-05", "due_date": "2027-01-05"})); code != http.StatusCreated {
		t.Errorf("start == due = %d", code)
	}
	if code := postCode(base(map[string]any{"start_date": "2027-01-06", "due_date": "2027-01-05"})); code != http.StatusBadRequest {
		t.Errorf("start > due = %d", code)
	}
	if code := postCode(base(map[string]any{"start_date": "2027-1-1", "due_date": "2027-01-05"})); code != http.StatusBadRequest {
		t.Errorf("start_date format salah = %d", code)
	}

	created := e.createTask(token, mustJSON(t, base(map[string]any{"start_date": "2027-01-01", "due_date": "2027-01-05"})))
	if created.StartDate == nil || *created.StartDate != "2027-01-01" || created.DueDate == nil || *created.DueDate != "2027-01-05" {
		t.Errorf("start/due response=%+v", created)
	}
	path := "/api/tasks/" + strconv.FormatInt(created.ID, 10)
	// PATCH parsial dibandingkan dengan nilai tersimpan.
	assertErrorResponse(t, e.do(http.MethodPatch, path, `{"start_date":"2027-01-06"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, path, `{"due_date":"2026-12-31"}`, token, testOrigin), http.StatusBadRequest)
	if rec := e.do(http.MethodPatch, path, `{"due_date":"2027-01-05"}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("patch due == start = %d body=%s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodPatch, path, `{"start_date":null}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("patch start null = %d", rec.Code)
	}
	if rec := e.do(http.MethodPatch, path, `{"due_date":"2026-12-31"}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("patch due setelah start null = %d", rec.Code)
	}
	if rec := e.do(http.MethodPatch, path, `{"start_date":"2026-12-31"}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("patch start == due tersimpan = %d", rec.Code)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, path, `{"start_date":"2027-01-01"}`, token, testOrigin), http.StatusBadRequest)

	// Batas deskripsi 10.000 vs 10.001 karakter.
	desc10000 := strings.Repeat("é", 10000)
	if code := postCode(base(map[string]any{"description": desc10000})); code != http.StatusCreated {
		t.Errorf("description 10000 = %d", code)
	}
	if code := postCode(base(map[string]any{"description": desc10000 + "x"})); code != http.StatusBadRequest {
		t.Errorf("description 10001 = %d", code)
	}
	if rec := e.do(http.MethodPatch, path, mustJSON(t, map[string]any{"description": desc10000}), token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("patch description 10000 = %d", rec.Code)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, path, mustJSON(t, map[string]any{"description": desc10000 + "x"}), token, testOrigin), http.StatusBadRequest)
}

func TestLabelCRUDAndIsolation(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")

	colors := []string{"blue", "teal", "green", "amber", "orange", "red", "purple", "slate"}
	labels := make([]labelResponse, 0, len(colors))
	for i, color := range colors {
		l := e.createLabel(token, 1, "Label "+color, color)
		if l.ColorToken != color || l.WorkspaceID != 1 || l.Name != "Label "+color {
			t.Errorf("label[%d]=%+v", i, l)
		}
		labels = append(labels, l)
	}
	if got := e.listLabels(token, 1); len(got) != 8 {
		t.Errorf("jumlah label workspace 1=%d want=8", len(got))
	}
	if got := e.listLabels(token, 2); len(got) != 0 {
		t.Errorf("label workspace 2 harus kosong: %+v", got)
	}

	// Validasi nama & color_token.
	for _, body := range []string{
		`{"name":"","color_token":"blue"}`,
		`{"name":"   ","color_token":"blue"}`,
		`{"name":"` + strings.Repeat("é", 41) + `","color_token":"blue"}`,
		`{"name":"X","color_token":"pink"}`,
		`{"name":"X","color_token":"#ff0000"}`,
		`{"name":null,"color_token":"blue"}`,
	} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/labels", body, token, testOrigin), http.StatusBadRequest)
	}
	// 40 rune valid.
	if rec := e.do(http.MethodPost, "/api/workspaces/1/labels",
		mustJSON(t, map[string]any{"name": strings.Repeat("é", 40), "color_token": "green"}), token, testOrigin); rec.Code != http.StatusCreated {
		t.Errorf("label 40 rune=%d body=%s", rec.Code, rec.Body.String())
	}
	// Duplikat case-insensitive -> 409.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/labels", `{"name":"label BLUE","color_token":"red"}`, token, testOrigin), http.StatusConflict)
	// Nama sama di workspace lain boleh.
	other := e.createLabel(token, 2, "Label blue", "red")
	if other.WorkspaceID != 2 {
		t.Errorf("label workspace 2=%+v", other)
	}

	// PATCH label.
	first := labels[0]
	patch := e.do(http.MethodPatch, "/api/labels/"+strconv.FormatInt(first.ID, 10), `{"name":"  Backend  ","color_token":"purple"}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch label=%d body=%s", patch.Code, patch.Body.String())
	}
	patched := decodeBody[struct {
		Item labelResponse `json:"item"`
	}](t, patch).Item
	if patched.Name != "Backend" || patched.ColorToken != "purple" {
		t.Errorf("patched label=%+v", patched)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/labels/"+strconv.FormatInt(first.ID, 10), `{"name":"label teal","color_token":"blue"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/labels/99999", `{"name":"X","color_token":"blue"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/labels/"+strconv.FormatInt(first.ID, 10), `{"name":"X","color_token":"nope"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces/99999/labels", "", token, ""), http.StatusNotFound)

	// Isolasi label lintas workspace saat dipasang ke task.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", mustJSON(t, map[string]any{
		"title": "Tugas isolasi", "column_id": belum, "priority": "sedang", "label_ids": []int64{other.ID},
	}), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", mustJSON(t, map[string]any{
		"title": "Tugas label hilang", "column_id": belum, "priority": "sedang", "label_ids": []int64{99999},
	}), token, testOrigin), http.StatusBadRequest)
	if n := countRows(t, "tasks"); n != 0 {
		t.Errorf("task gagal label seharusnya rollback: %d", n)
	}

	task := e.createTask(token, mustJSON(t, map[string]any{
		"title": "Tugas label", "column_id": belum, "priority": "sedang", "label_ids": []int64{first.ID},
	}))
	if len(task.Labels) != 1 || task.Labels[0].ID != first.ID {
		t.Errorf("labels task=%+v", task.Labels)
	}
	path := "/api/tasks/" + strconv.FormatInt(task.ID, 10)
	// PATCH ganti label, lalu kosongkan.
	if rec := e.do(http.MethodPatch, path, mustJSON(t, map[string]any{"label_ids": []int64{labels[1].ID}}), token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("patch label_ids=%d body=%s", rec.Code, rec.Body.String())
	} else if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.Labels) != 1 || got.Labels[0].ID != labels[1].ID {
		t.Errorf("label setelah patch=%+v", got.Labels)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, path, mustJSON(t, map[string]any{"label_ids": []int64{other.ID}}), token, testOrigin), http.StatusBadRequest)
	if rec := e.do(http.MethodPatch, path, `{"label_ids":[]}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Errorf("kosongkan label=%d", rec.Code)
	} else if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.Labels) != 0 {
		t.Errorf("label setelah dikosongkan=%+v", got.Labels)
	}

	// DELETE label melepas dari task via cascade.
	if rec := e.do(http.MethodPatch, path, mustJSON(t, map[string]any{"label_ids": []int64{first.ID}}), token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("pasang label lagi=%d", rec.Code)
	}
	del := e.do(http.MethodDelete, "/api/labels/"+strconv.FormatInt(first.ID, 10), "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete label=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/labels/"+strconv.FormatInt(first.ID, 10), "", token, testOrigin), http.StatusNotFound)
	if detail := e.taskDetail(token, task.ID); len(detail.Labels) != 0 {
		t.Errorf("label masih menempel setelah delete=%+v", detail.Labels)
	}
}

func TestTaskListLabelFilterCountsAndArchive(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	la := e.createLabel(token, 1, "Alpha", "blue")
	lb := e.createLabel(token, 1, "Beta", "teal")
	belum := e.defaultColumnID(token, 1, "Belum")
	belumKerja := e.defaultColumnID(token, 2, "Belum")
	mk := func(title, priority string, labels []int64) taskResponse {
		return e.createTask(token, mustJSON(t, map[string]any{
			"workspace_id": 1, "title": title, "column_id": belum, "priority": priority, "label_ids": labels,
		}))
	}
	t1 := mk("Satu", "tinggi", []int64{la.ID})
	t2 := mk("Dua", "rendah", []int64{la.ID})
	_ = mk("Tiga", "sedang", []int64{lb.ID})
	t4 := mk("Empat", "tinggi", []int64{la.ID})

	// Archive t4.
	rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(t4.ID, 10)+"/archive", "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive status=%d body=%s", rec.Code, rec.Body.String())
	}
	archivedItem := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if archivedItem.ArchivedAt == nil {
		t.Errorf("archived_at harus terisi: %+v", archivedItem)
	}
	// Panggilan archive ulang idempoten: 200 tanpa menambah auto-log.
	rec = e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(t4.ID, 10)+"/archive", "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Errorf("archive ulang=%d body=%s", rec.Code, rec.Body.String())
	}

	// Filter label: counts sebelum filter priority, arsip tidak dihitung.
	got := e.taskList(token, "?workspace_id=1&label_id="+strconv.FormatInt(la.ID, 10))
	if len(got.Items) != 2 || got.Items[0].ID != t1.ID || got.Items[1].ID != t2.ID {
		t.Errorf("filter label items=%+v", got.Items)
	}
	if got.Counts != (taskCountsResponse{Semua: 2, Tinggi: 1, Rendah: 1}) {
		t.Errorf("counts filter label=%+v", got.Counts)
	}
	if got.ArchivedCount != 1 {
		t.Errorf("archived_count=%d want=1", got.ArchivedCount)
	}
	got = e.taskList(token, "?workspace_id=1&label_id="+strconv.FormatInt(la.ID, 10)+"&priority=rendah")
	if len(got.Items) != 1 || got.Items[0].ID != t2.ID {
		t.Errorf("label+priority items=%+v", got.Items)
	}
	if got.Counts != (taskCountsResponse{Semua: 2, Tinggi: 1, Rendah: 1}) {
		t.Errorf("counts label+priority=%+v", got.Counts)
	}
	// Default archived=false menyembunyikan arsip.
	all := e.taskList(token, "?workspace_id=1")
	if len(all.Items) != 3 || all.Counts != (taskCountsResponse{Semua: 3, Tinggi: 1, Sedang: 1, Rendah: 1}) || all.ArchivedCount != 1 {
		t.Errorf("default list items=%d counts=%+v archived=%d", len(all.Items), all.Counts, all.ArchivedCount)
	}
	for _, it := range all.Items {
		if it.ArchivedAt != nil {
			t.Errorf("item aktif punya archived_at: %+v", it)
		}
	}
	// archived=true menampilkan arsip, counts tetap tugas aktif.
	arch := e.taskList(token, "?workspace_id=1&archived=true")
	if len(arch.Items) != 1 || arch.Items[0].ID != t4.ID || arch.Items[0].ArchivedAt == nil {
		t.Errorf("archived=true items=%+v", arch.Items)
	}
	if arch.Counts != (taskCountsResponse{Semua: 3, Tinggi: 1, Sedang: 1, Rendah: 1}) {
		t.Errorf("counts archived=true=%+v", arch.Counts)
	}
	// Filter label saat archived=true.
	archLabel := e.taskList(token, "?workspace_id=1&archived=true&label_id="+strconv.FormatInt(la.ID, 10))
	if len(archLabel.Items) != 1 || archLabel.Items[0].ID != t4.ID {
		t.Errorf("archived+label items=%+v", archLabel.Items)
	}
	// Parameter invalid.
	for _, q := range []string{"?archived=ya", "?label_id=abc", "?label_id=0", "?label_id=-1"} {
		assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks"+q, "", token, ""), http.StatusBadRequest)
	}

	// Restore t4.
	rec = e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(t4.ID, 10)+"/restore", "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore status=%d body=%s", rec.Code, rec.Body.String())
	}
	restored := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if restored.ArchivedAt != nil {
		t.Errorf("archived_at harus null setelah restore: %+v", restored)
	}
	// Panggilan restore ulang idempoten: 200 tanpa menambah auto-log.
	rec = e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(t4.ID, 10)+"/restore", "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Errorf("restore ulang=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := e.taskList(token, "?workspace_id=1"); len(got.Items) != 4 || got.ArchivedCount != 0 {
		t.Errorf("setelah restore items=%d archived=%d", len(got.Items), got.ArchivedCount)
	}
	if got := e.taskList(token, "?workspace_id=1&archived=true"); len(got.Items) != 0 {
		t.Errorf("arsip harus kosong setelah restore: %+v", got.Items)
	}

	// Workspace dengan tugas terarsip tidak boleh dihapus (409).
	wsTask := e.createTask(token, mustJSON(t, map[string]any{"workspace_id": 2, "title": "Kerja arsip", "column_id": belumKerja, "priority": "rendah"}))
	if rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(wsTask.ID, 10)+"/archive", "", token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("archive tugas pekerjaan=%d", rec.Code)
	}
	patchWs := e.do(http.MethodPatch, "/api/workspaces/2", `{"name":"Pekerjaan"}`, token, testOrigin)
	if patchWs.Code != http.StatusOK {
		t.Fatalf("patch workspace=%d", patchWs.Code)
	}
	wsResp := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, patchWs).Item
	if wsResp.TaskCount != 0 || wsResp.ArchivedCount != 1 {
		t.Errorf("workspace dengan arsip=%+v", wsResp)
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/2", "", token, testOrigin), http.StatusConflict)
	if rec := e.do(http.MethodDelete, "/api/tasks/"+strconv.FormatInt(wsTask.ID, 10), "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Fatalf("hapus permanen tugas arsip=%d", rec.Code)
	}
	if rec := e.do(http.MethodDelete, "/api/workspaces/2", "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Errorf("hapus workspace kosong=%d", rec.Code)
	}

	// Auto-log system archive/restore tercatat di detail.
	detail := e.taskDetail(token, t4.ID)
	systemBodies := make([]string, 0)
	for _, a := range detail.Activities {
		if a.Kind == "system" {
			systemBodies = append(systemBodies, a.Body)
		}
	}
	joined := strings.Join(systemBodies, "|")
	if strings.Count(joined, "diarsipkan") != 1 || strings.Count(joined, "dipulihkan") != 1 {
		t.Errorf("auto-log arsip/pulihkan harus masing-masing 1: %v", systemBodies)
	}
}

func TestChecklistCRUDAndAggregates(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	task := e.createTask(token, mustJSON(t, map[string]any{"title": "Checklist", "column_id": belum, "priority": "sedang"}))
	taskPath := "/api/tasks/" + strconv.FormatInt(task.ID, 10)

	item1 := e.createChecklist(token, task.ID, "  Pertama  ")
	item2 := e.createChecklist(token, task.ID, "Kedua")
	item3 := e.createChecklist(token, task.ID, "Ketiga")
	if item1.Title != "Pertama" || item1.IsDone || item1.Position >= item2.Position || item2.Position >= item3.Position {
		t.Errorf("urutan checklist salah: %+v %+v %+v", item1, item2, item3)
	}

	// PATCH parsial is_done dan title+is_done.
	patch1 := e.do(http.MethodPatch, taskPath+"/checklist/"+strconv.FormatInt(item1.ID, 10), `{"is_done":true}`, token, testOrigin)
	if patch1.Code != http.StatusOK {
		t.Fatalf("patch is_done=%d body=%s", patch1.Code, patch1.Body.String())
	}
	patch2 := e.do(http.MethodPatch, taskPath+"/checklist/"+strconv.FormatInt(item2.ID, 10), `{"title":"Kedua baru","is_done":true}`, token, testOrigin)
	if patch2.Code != http.StatusOK {
		t.Fatalf("patch title+is_done=%d body=%s", patch2.Code, patch2.Body.String())
	}
	got2 := decodeBody[struct {
		Item checklistResponse `json:"item"`
	}](t, patch2).Item
	if got2.Title != "Kedua baru" || !got2.IsDone {
		t.Errorf("item2 setelah patch=%+v", got2)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, taskPath+"/checklist/"+strconv.FormatInt(item1.ID, 10), `{"title":"  "}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, taskPath+"/checklist/99999", `{"is_done":true}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/99999/checklist/"+strconv.FormatInt(item1.ID, 10), `{"is_done":true}`, token, testOrigin), http.StatusNotFound)

	// Agregat di list & detail.
	listed := e.taskList(token, "?workspace_id=1")
	if len(listed.Items) != 1 || listed.Items[0].ChecklistDone != 2 || listed.Items[0].ChecklistTotal != 3 {
		t.Errorf("agregat checklist list=%+v", listed.Items)
	}
	detail := e.taskDetail(token, task.ID)
	if len(detail.Checklist) != 3 || !detail.Checklist[0].IsDone || !detail.Checklist[1].IsDone || detail.Checklist[2].IsDone {
		t.Errorf("detail checklist=%+v", detail.Checklist)
	}

	// Batas judul checklist 200/201 rune.
	title200 := strings.Repeat("é", 200)
	if code := e.do(http.MethodPost, taskPath+"/checklist", mustJSON(t, map[string]any{"title": title200}), token, testOrigin).Code; code != http.StatusCreated {
		t.Errorf("checklist 200 rune=%d", code)
	}
	if code := e.do(http.MethodPost, taskPath+"/checklist", mustJSON(t, map[string]any{"title": title200 + "x"}), token, testOrigin).Code; code != http.StatusBadRequest {
		t.Errorf("checklist 201 rune=%d", code)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks/99999/checklist", `{"title":"X"}`, token, testOrigin), http.StatusNotFound)

	// DELETE scoped task.
	del := e.do(http.MethodDelete, taskPath+"/checklist/"+strconv.FormatInt(item3.ID, 10), "", token, testOrigin)
	if del.Code != http.StatusNoContent {
		t.Fatalf("delete checklist=%d body=%s", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, taskPath+"/checklist/"+strconv.FormatInt(item3.ID, 10), "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/99999/checklist/"+strconv.FormatInt(item1.ID, 10), "", token, testOrigin), http.StatusNotFound)
}

func TestAttachmentsValidationAndCRUD(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	task := e.createTask(token, mustJSON(t, map[string]any{"title": "Lampiran", "column_id": belum, "priority": "sedang"}))
	taskPath := "/api/tasks/" + strconv.FormatInt(task.ID, 10)

	a1 := e.createAttachment(token, task.ID, "  Docs  ", "http://example.com/docs")
	a2 := e.createAttachment(token, task.ID, "", "https://example.com/a?b=1#c")
	if a1.Title != "Docs" || a1.URL != "http://example.com/docs" || a2.Title != "" || a2.URL != "https://example.com/a?b=1#c" {
		t.Errorf("attachment=%+v %+v", a1, a2)
	}

	badURLs := []string{
		"javascript:alert(1)",
		"JavaScript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"file:///etc/passwd",
		"ftp://example.com/file",
		"http://",
		"https://",
		"bukan-url",
		"",
		"https://example.com/" + strings.Repeat("a", 2040),
		"https://example.com/a b",
		"http://:80",
		"https://:443/path",
		"https://user:pass@:80/foo",
		"https://\u00a0",
	}
	for _, u := range badURLs {
		rec := e.do(http.MethodPost, taskPath+"/attachments", mustJSON(t, map[string]any{"title": "X", "url": u}), token, testOrigin)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("url %q seharusnya 400, dapat %d body=%s", u, rec.Code, rec.Body.String())
		}
	}
	assertErrorResponse(t, e.do(http.MethodPost, taskPath+"/attachments",
		mustJSON(t, map[string]any{"title": strings.Repeat("é", 161), "url": "https://example.com"}), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks/99999/attachments",
		`{"title":"X","url":"https://example.com"}`, token, testOrigin), http.StatusNotFound)

	listed := e.taskList(token, "?workspace_id=1")
	if len(listed.Items) != 1 || listed.Items[0].AttachmentCount != 2 {
		t.Errorf("attachment_count list=%+v", listed.Items)
	}
	detail := e.taskDetail(token, task.ID)
	if len(detail.Attachments) != 2 || detail.Attachments[0].URL != "http://example.com/docs" {
		t.Errorf("detail attachments=%+v", detail.Attachments)
	}

	del := e.do(http.MethodDelete, taskPath+"/attachments/"+strconv.FormatInt(a1.ID, 10), "", token, testOrigin)
	if del.Code != http.StatusNoContent {
		t.Fatalf("delete attachment=%d body=%s", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, taskPath+"/attachments/"+strconv.FormatInt(a1.ID, 10), "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/99999/attachments/"+strconv.FormatInt(a2.ID, 10), "", token, testOrigin), http.StatusNotFound)
}

func TestActivitiesManualAndAutoLog(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	berjalan := e.defaultColumnID(token, 1, "Berjalan")
	task := e.createTask(token, mustJSON(t, map[string]any{"title": "Aktivitas", "column_id": belum, "priority": "sedang"}))
	taskPath := "/api/tasks/" + strconv.FormatInt(task.ID, 10)

	c1 := e.createComment(token, task.ID, "  Catatan pertama  ")
	if c1.Kind != "comment" || c1.Body != "Catatan pertama" {
		t.Errorf("komentar=%+v", c1)
	}
	assertErrorResponse(t, e.do(http.MethodPost, taskPath+"/activities", `{"body":"   "}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, taskPath+"/activities", mustJSON(t, map[string]any{"body": strings.Repeat("é", 2001)}), token, testOrigin), http.StatusBadRequest)
	if rec := e.do(http.MethodPost, taskPath+"/activities", mustJSON(t, map[string]any{"body": strings.Repeat("é", 2000)}), token, testOrigin); rec.Code != http.StatusCreated {
		t.Errorf("komentar 2000 rune=%d", rec.Code)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks/99999/activities", `{"body":"X"}`, token, testOrigin), http.StatusNotFound)

	// Pindah kolom -> auto-log system; kolom sama tidak menambah log.
	if rec := e.do(http.MethodPatch, taskPath, mustJSON(t, map[string]any{"column_id": berjalan}), token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("patch column=%d", rec.Code)
	}
	d1 := e.taskDetail(token, task.ID)
	systemCount := 0
	for _, a := range d1.Activities {
		if a.Kind == "system" {
			systemCount++
			if a.Body != "Kolom diubah dari Belum ke Berjalan" {
				t.Errorf("body auto-log=%q", a.Body)
			}
		}
	}
	if systemCount != 1 {
		t.Fatalf("jumlah system log setelah pindah=%d want=1", systemCount)
	}
	if rec := e.do(http.MethodPatch, taskPath, mustJSON(t, map[string]any{"column_id": berjalan}), token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("patch kolom sama=%d", rec.Code)
	}
	d2 := e.taskDetail(token, task.ID)
	sc2 := 0
	for _, a := range d2.Activities {
		if a.Kind == "system" {
			sc2++
		}
	}
	if sc2 != 1 {
		t.Errorf("status sama menambah system log: %d", sc2)
	}

	// Archive + restore -> auto-log.
	if rec := e.do(http.MethodPost, taskPath+"/archive", "", token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("archive=%d", rec.Code)
	}
	if rec := e.do(http.MethodPost, taskPath+"/restore", "", token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("restore=%d", rec.Code)
	}
	detail := e.taskDetail(token, task.ID)
	var systemIDs []int64
	commentCount := 0
	for _, a := range detail.Activities {
		if a.Kind == "system" {
			systemIDs = append(systemIDs, a.ID)
		} else {
			commentCount++
		}
	}
	if len(systemIDs) != 3 {
		t.Errorf("jumlah system log=%d want=3", len(systemIDs))
	}
	if commentCount != 2 {
		t.Errorf("jumlah komentar=%d want=2", commentCount)
	}
	// comment_count di list hanya menghitung comment.
	listed := e.taskList(token, "?workspace_id=1")
	if len(listed.Items) != 1 || listed.Items[0].CommentCount != 2 {
		t.Errorf("comment_count list=%+v", listed.Items)
	}

	// Hapus komentar boleh, hapus system ditolak.
	del := e.do(http.MethodDelete, taskPath+"/activities/"+strconv.FormatInt(c1.ID, 10), "", token, testOrigin)
	if del.Code != http.StatusNoContent {
		t.Fatalf("delete comment=%d body=%s", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, taskPath+"/activities/"+strconv.FormatInt(c1.ID, 10), "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, taskPath+"/activities/"+strconv.FormatInt(systemIDs[0], 10), "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/99999/activities/"+strconv.FormatInt(systemIDs[0], 10), "", token, testOrigin), http.StatusNotFound)
	if listed = e.taskList(token, "?workspace_id=1"); listed.Items[0].CommentCount != 1 {
		t.Errorf("comment_count setelah hapus=%d", listed.Items[0].CommentCount)
	}
	// System log tetap ada.
	if detail = e.taskDetail(token, task.ID); len(detail.Activities) != 4 {
		t.Errorf("jumlah aktivitas akhir=%d want=4", len(detail.Activities))
	}
}

func TestTaskDetailFull(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	label := e.createLabel(token, 1, "Detail", "amber")
	belum := e.defaultColumnID(token, 1, "Belum")
	task := e.createTask(token, mustJSON(t, map[string]any{
		"title":       "Detail lengkap",
		"description": "Baris satu\nBaris dua",
		"column_id":   belum,
		"priority":    "tinggi",
		"start_date":  "2027-01-01",
		"due_date":    "2027-01-05",
		"label_ids":   []int64{label.ID},
	}))
	_ = e.createChecklist(token, task.ID, "Cek satu")
	_ = e.createAttachment(token, task.ID, "Acuan", "https://example.com/acuan")
	_ = e.createComment(token, task.ID, "Siap dicek")

	detail := e.taskDetail(token, task.ID)
	if detail.ID != task.ID || detail.Title != "Detail lengkap" || detail.Description != "Baris satu\nBaris dua" {
		t.Errorf("detail identitas=%+v", detail.taskResponse)
	}
	if detail.StartDate == nil || *detail.StartDate != "2027-01-01" || detail.DueDate == nil || *detail.DueDate != "2027-01-05" {
		t.Errorf("detail tanggal=%+v", detail.taskResponse)
	}
	if detail.ArchivedAt != nil {
		t.Errorf("archived_at detail aktif=%v", detail.ArchivedAt)
	}
	if len(detail.Labels) != 1 || detail.Labels[0].Name != "Detail" {
		t.Errorf("detail labels=%+v", detail.Labels)
	}
	if len(detail.Checklist) != 1 || detail.ChecklistTotal != 1 || detail.ChecklistDone != 0 {
		t.Errorf("detail checklist=%+v total=%d done=%d", detail.Checklist, detail.ChecklistTotal, detail.ChecklistDone)
	}
	if len(detail.Attachments) != 1 || detail.AttachmentCount != 1 {
		t.Errorf("detail attachments=%+v count=%d", detail.Attachments, detail.AttachmentCount)
	}
	if len(detail.Activities) != 1 || detail.Activities[0].Kind != "comment" || detail.CommentCount != 1 {
		t.Errorf("detail activities=%+v count=%d", detail.Activities, detail.CommentCount)
	}
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks/99999", "", token, ""), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks/abc", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks/"+url.PathEscape(strconv.FormatInt(task.ID, 10)), "", "", ""), http.StatusUnauthorized)
}
