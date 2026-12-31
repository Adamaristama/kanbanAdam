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

func (e *testEnv) listWorkspaces(token string) []workspaceResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/workspaces", "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list workspace status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []workspaceResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items harus array, bukan null")
	}
	return out.Items
}

func (e *testEnv) listTasksWithCounts(token, query string) ([]taskResponse, taskCountsResponse) {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/tasks"+query, "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list task status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items  []taskResponse     `json:"items"`
		Counts taskCountsResponse `json:"counts"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items harus array, bukan null")
	}
	return out.Items, out.Counts
}

func TestWorkspaceCRUD(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")

	// Auth & CSRF wajib.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Baru"}`, "", testOrigin), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Baru"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Baru"}`, token, "https://jahat.example"), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/1", `{"name":"X"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/2", "", token, ""), http.StatusForbidden)

	// Default Pribadi & Pekerjaan urut id ASC, awal kosong.
	items := e.listWorkspaces(token)
	if len(items) != 2 || items[0].Name != "Pribadi" || items[0].ID != 1 || items[0].TaskCount != 0 ||
		items[1].Name != "Pekerjaan" || items[1].ID != 2 || items[1].TaskCount != 0 {
		t.Fatalf("workspace default=%+v", items)
	}

	// Tambah workspace dengan trim.
	rec := e.do(http.MethodPost, "/api/workspaces", `{"name":"  Proyek Baru  "}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	if created.ID != 3 || created.Name != "Proyek Baru" || created.TaskCount != 0 {
		t.Errorf("created=%+v", created)
	}

	// Batas panjang nama 60 rune dan validasi 400.
	name60 := strings.Repeat("é", 60)
	if code := e.do(http.MethodPost, "/api/workspaces", mustJSON(t, map[string]any{"name": name60}), token, testOrigin).Code; code != http.StatusCreated {
		t.Errorf("nama 60 rune=%d", code)
	}
	for _, body := range []string{
		`{"name":""}`,
		`{"name":"   "}`,
		`{"name":"` + name60 + `x"}`,
		`{"name":"Bad\u0000Name"}`,
		`{"name":null}`,
		`{"name":"A","extra":1}`,
	} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", body, token, testOrigin), http.StatusBadRequest)
	}
	if _, err := validateWorkspaceName(string([]byte{0xff})); err == nil {
		t.Error("nama UTF-8 invalid seharusnya ditolak")
	}

	// Duplikat case-insensitive -> 409.
	for _, dup := range []string{"pribadi", "PEKERJAAN", "proyek baru"} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", mustJSON(t, map[string]any{"name": dup}), token, testOrigin), http.StatusConflict)
	}

	// PATCH nama, 404, 400, 409.
	patch := e.do(http.MethodPatch, "/api/workspaces/3", `{"name":"  Proyek Utama  "}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch workspace status=%d body=%s", patch.Code, patch.Body.String())
	}
	patched := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, patch).Item
	if patched.ID != 3 || patched.Name != "Proyek Utama" || patched.TaskCount != 0 {
		t.Errorf("patched=%+v", patched)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/9999", `{"name":"X"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/abc", `{"name":"X"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/0", `{"name":"X"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/3", `{"name":""}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspaces/3", `{"name":"pribadi"}`, token, testOrigin), http.StatusConflict)

	// Task di Pribadi -> task_count tercermin dan PATCH mengembalikannya.
	e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas Pribadi", "column_id": belum, "priority": "sedang"}))
	pribadiPatch := e.do(http.MethodPatch, "/api/workspaces/1", `{"name":"Pribadi"}`, token, testOrigin)
	if pribadiPatch.Code != http.StatusOK {
		t.Fatalf("patch pribadi status=%d body=%s", pribadiPatch.Code, pribadiPatch.Body.String())
	}
	if got := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, pribadiPatch).Item; got.TaskCount != 1 || got.Name != "Pribadi" {
		t.Errorf("pribadi item=%+v", got)
	}
	if got := e.listWorkspaces(token); len(got) != 4 || got[0].TaskCount != 1 || got[1].TaskCount != 0 {
		t.Errorf("list setelah task=%+v", got)
	}

	// DELETE: invalid, tidak ada, non-kosong -> 409, kosong -> 204.
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/abc", "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/0", "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/9999", "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/1", "", token, testOrigin), http.StatusConflict)
	del := e.do(http.MethodDelete, "/api/workspaces/3", "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete workspace status=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/3", "", token, testOrigin), http.StatusNotFound)
}

func TestWorkspaceDeleteLastRejected(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	// Hapus Pekerjaan (kosong, total 2) -> 204.
	if rec := e.do(http.MethodDelete, "/api/workspaces/2", "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Fatalf("hapus pekerjaan kosong status=%d body=%s", rec.Code, rec.Body.String())
	}
	// Pribadi kosong tetapi workspace terakhir -> 409.
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspaces/1", "", token, testOrigin), http.StatusConflict)
	if items := e.listWorkspaces(token); len(items) != 1 || items[0].ID != 1 {
		t.Errorf("workspace tersisa=%+v", items)
	}
}

func TestWorkspaceIsolationAndCounts(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum1 := e.defaultColumnID(token, 1, "Belum")
	belum2 := e.defaultColumnID(token, 2, "Belum")
	selesai2 := e.defaultColumnID(token, 2, "Selesai")
	mk := func(workspaceID int64, title, priority string) taskResponse {
		columnID := belum1
		if workspaceID == 2 {
			columnID = belum2
		}
		return e.createTask(token, mustJSON(t, map[string]any{
			"workspace_id": workspaceID,
			"title":        title,
			"description":  "deskripsi " + title,
			"column_id":    columnID,
			"priority":     priority,
		}))
	}
	p1 := mk(1, "Alpha rilis", "tinggi")
	p2 := mk(1, "Beta rilis", "rendah")
	p3 := mk(1, "Gamma harian", "sedang")
	k1 := mk(2, "Alpha kerja", "rendah")
	k2 := mk(2, "Delta kerja", "tinggi")
	if p1.WorkspaceID != 1 || p3.WorkspaceID != 1 || k1.WorkspaceID != 2 || k2.WorkspaceID != 2 {
		t.Fatalf("workspace_id item salah: p1=%+v k1=%+v", p1, k1)
	}

	// Isolasi daftar tugas per workspace + item memuat workspace_id.
	items, counts := e.listTasksWithCounts(token, "")
	if len(items) != 3 || counts != (taskCountsResponse{Semua: 3, Tinggi: 1, Sedang: 1, Rendah: 1}) {
		t.Errorf("default Pribadi items=%+v counts=%+v", items, counts)
	}
	for _, it := range items {
		if it.WorkspaceID != 1 {
			t.Errorf("item Pribadi workspace_id=%d", it.WorkspaceID)
		}
	}
	items, counts = e.listTasksWithCounts(token, "?workspace_id=1")
	if len(items) != 3 || counts.Semua != 3 || counts.Rendah != 1 {
		t.Errorf("Pribadi items=%d counts=%+v", len(items), counts)
	}
	items, counts = e.listTasksWithCounts(token, "?workspace_id=2")
	if len(items) != 2 || counts != (taskCountsResponse{Semua: 2, Tinggi: 1, Sedang: 0, Rendah: 1}) {
		t.Errorf("Pekerjaan items=%+v counts=%+v", items, counts)
	}
	for _, it := range items {
		if it.WorkspaceID != 2 {
			t.Errorf("item Pekerjaan workspace_id=%d", it.WorkspaceID)
		}
	}

	// Pencarian q terisolasi per workspace.
	items, counts = e.listTasksWithCounts(token, "?workspace_id=1&q="+url.QueryEscape("ALPHA"))
	if len(items) != 1 || items[0].ID != p1.ID || counts != (taskCountsResponse{Semua: 1, Tinggi: 1}) {
		t.Errorf("q Pribadi items=%+v counts=%+v", items, counts)
	}
	items, counts = e.listTasksWithCounts(token, "?workspace_id=2&q="+url.QueryEscape("alpha"))
	if len(items) != 1 || items[0].ID != k1.ID || counts != (taskCountsResponse{Semua: 1, Rendah: 1}) {
		t.Errorf("q Pekerjaan items=%+v counts=%+v", items, counts)
	}

	// Regresi counts: filter priority=rendah tidak mengubah counts (sebelum priority).
	items, counts = e.listTasksWithCounts(token, "?workspace_id=1&priority=rendah")
	if len(items) != 1 || items[0].ID != p2.ID {
		t.Errorf("priority rendah items=%+v", items)
	}
	if counts != (taskCountsResponse{Semua: 3, Tinggi: 1, Sedang: 1, Rendah: 1}) {
		t.Errorf("counts priority rendah=%+v", counts)
	}
	// Kombinasi q + priority: counts dari q sebelum filter priority.
	items, counts = e.listTasksWithCounts(token, "?workspace_id=1&q="+url.QueryEscape("rilis")+"&priority=rendah")
	if len(items) != 1 || items[0].ID != p2.ID {
		t.Errorf("q+priority items=%+v", items)
	}
	if counts != (taskCountsResponse{Semua: 2, Tinggi: 1, Sedang: 0, Rendah: 1}) {
		t.Errorf("counts q+priority=%+v", counts)
	}

	// workspace_id invalid / tidak ada / fallback kosong.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?workspace_id=0", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?workspace_id=-1", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?workspace_id=abc", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?workspace_id=1.5", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?workspace_id=9999", "", token, ""), http.StatusNotFound)
	if items, counts = e.listTasksWithCounts(token, "?workspace_id="); len(items) != 3 || counts.Semua != 3 {
		t.Errorf("fallback workspace_id kosong items=%d counts=%+v", len(items), counts)
	}

	// POST workspace_id: invalid 400, tidak ada 404, valid ke Pekerjaan.
	badTask := func(workspaceID any) string {
		return mustJSON(t, map[string]any{"workspace_id": workspaceID, "title": "X", "column_id": belum1, "priority": "rendah"})
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", badTask(0), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", badTask(-2), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", badTask(9999), token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", badTask("1"), token, testOrigin), http.StatusBadRequest)

	// PATCH/DELETE tetap bekerja dan mempertahankan workspace_id.
	patch := e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(k2.ID, 10), mustJSON(t, map[string]any{"column_id": selesai2}), token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch task Pekerjaan status=%d body=%s", patch.Code, patch.Body.String())
	}
	got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, patch).Item
	if got.WorkspaceID != 2 || got.ColumnID != selesai2 || got.ColumnName != "Selesai" || !got.ColumnIsDone {
		t.Errorf("patch item=%+v", got)
	}
	if rec := e.do(http.MethodDelete, "/api/tasks/"+strconv.FormatInt(k2.ID, 10), "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Fatalf("delete task Pekerjaan status=%d", rec.Code)
	}
	items, counts = e.listTasksWithCounts(token, "?workspace_id=2")
	if len(items) != 1 || counts != (taskCountsResponse{Semua: 1, Rendah: 1}) {
		t.Errorf("Pekerjaan setelah delete items=%+v counts=%+v", items, counts)
	}

	// task_count workspace sesuai isi masing-masing.
	ws := e.listWorkspaces(token)
	if len(ws) != 2 || ws[0].TaskCount != 3 || ws[1].TaskCount != 1 {
		t.Errorf("workspace counts=%+v", ws)
	}
}

func TestRerunMigrateSeedPreservesWorkspaceChanges(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	token, _ := e.login()

	// Rename Pribadi lalu hapus Pekerjaan (kosong).
	if rec := e.do(http.MethodPatch, "/api/workspaces/1", `{"name":"Rumah"}`, token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("rename Pribadi status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodDelete, "/api/workspaces/2", "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Fatalf("hapus Pekerjaan status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Re-run migrasi dan seed tidak boleh memunculkan Pribadi/Pekerjaan lagi.
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
			t.Fatalf("migrasi ulang %d: %v", i+1, err)
		}
	}
	n1, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 1: %v", err)
	}
	n2, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 2: %v", err)
	}
	if n1 != 9 || n2 != 0 {
		t.Errorf("seed ulang inserted=%d/%d want 9/0", n1, n2)
	}

	items := e.listWorkspaces(token)
	if len(items) != 1 || items[0].Name != "Rumah" || items[0].ID != 1 || items[0].TaskCount != 8 {
		t.Errorf("workspace setelah re-run=%+v", items)
	}
	var defaults int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspaces WHERE lower(name) IN ('pribadi','pekerjaan')").Scan(&defaults); err != nil {
		t.Fatal(err)
	}
	if defaults != 0 {
		t.Errorf("workspace default muncul kembali: %d", defaults)
	}
	if tasks := countRows(t, "tasks"); tasks != 9 {
		t.Errorf("jumlah tasks=%d want=9", tasks)
	}
}

func TestMigration002IdempotentOldData(t *testing.T) {
	_ = newTestEnv(t)
	ctx := context.Background()

	// Turunkan skema ke keadaan pra-002 (hanya tabel tasks v1.0) lalu isi data lama.
	for _, stmt := range []string{
		"DROP TABLE IF EXISTS task_custom_field_values, workspace_custom_fields, task_labels, task_checklist_items, task_attachments, task_activities, labels, tasks, workspace_columns, workspaces, sessions, schema_migrations CASCADE",
		`CREATE TABLE tasks (
			id BIGSERIAL PRIMARY KEY,
			title TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL CHECK (status IN ('belum', 'berjalan', 'selesai')),
			priority TEXT NOT NULL CHECK (priority IN ('rendah', 'sedang', 'tinggi')),
			due_date DATE NULL,
			position INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)`,
	} {
		if _, err := testPool.Exec(ctx, stmt); err != nil {
			t.Fatalf("siapkan skema lama: %v", err)
		}
	}
	for _, title := range []string{"Lama Satu", "Lama Dua", "Lama Tiga"} {
		if _, err := testPool.Exec(ctx,
			"INSERT INTO tasks (title, description, status, priority, position) VALUES ($1, '', 'belum', 'sedang', 0)",
			title,
		); err != nil {
			t.Fatalf("sisip data lama: %v", err)
		}
	}

	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 1: %v", err)
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 2: %v", err)
	}

	var workspaceCount int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspaces").Scan(&workspaceCount); err != nil {
		t.Fatal(err)
	}
	if workspaceCount != 2 {
		t.Errorf("jumlah workspace=%d want=2", workspaceCount)
	}
	var pribadiID, pekerjaanID int64
	if err := testPool.QueryRow(ctx, "SELECT id FROM workspaces WHERE name = 'Pribadi'").Scan(&pribadiID); err != nil {
		t.Fatalf("Pribadi tidak ada: %v", err)
	}
	if err := testPool.QueryRow(ctx, "SELECT id FROM workspaces WHERE name = 'Pekerjaan'").Scan(&pekerjaanID); err != nil {
		t.Fatalf("Pekerjaan tidak ada: %v", err)
	}
	if pribadiID >= pekerjaanID {
		t.Errorf("urutan id default tidak konsisten: pribadi=%d pekerjaan=%d", pribadiID, pekerjaanID)
	}
	var pribadiTasks, pekerjaanTasks int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks WHERE workspace_id = $1", pribadiID).Scan(&pribadiTasks); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks WHERE workspace_id = $1", pekerjaanID).Scan(&pekerjaanTasks); err != nil {
		t.Fatal(err)
	}
	if pribadiTasks != 3 || pekerjaanTasks != 0 {
		t.Errorf("migrasi data lama: pribadi=%d pekerjaan=%d want 3/0", pribadiTasks, pekerjaanTasks)
	}
	var nullable string
	if err := testPool.QueryRow(ctx,
		"SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='workspace_id'",
	).Scan(&nullable); err != nil {
		t.Fatal(err)
	}
	if nullable != "NO" {
		t.Errorf("workspace_id is_nullable=%q want=NO", nullable)
	}
	if err := testPool.QueryRow(ctx,
		"SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='column_id'",
	).Scan(&nullable); err != nil {
		t.Fatal(err)
	}
	if nullable != "NO" {
		t.Errorf("column_id is_nullable=%q want=NO", nullable)
	}
	var fkCount int64
	if err := testPool.QueryRow(ctx,
		"SELECT count(*) FROM pg_constraint WHERE conname='tasks_workspace_id_fkey' AND contype='f'",
	).Scan(&fkCount); err != nil {
		t.Fatal(err)
	}
	if fkCount != 1 {
		t.Errorf("FK workspace_id=%d want=1", fkCount)
	}
	var colFkCount int64
	if err := testPool.QueryRow(ctx,
		"SELECT count(*) FROM pg_constraint WHERE conname='tasks_workspace_column_fkey' AND contype='f'",
	).Scan(&colFkCount); err != nil {
		t.Fatal(err)
	}
	if colFkCount != 1 {
		t.Errorf("FK column_id=%d want=1", colFkCount)
	}
	var cols int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_columns WHERE workspace_id = $1", pribadiID).Scan(&cols); err != nil {
		t.Fatal(err)
	}
	if cols != 3 {
		t.Errorf("kolom default Pribadi=%d want=3", cols)
	}
}
