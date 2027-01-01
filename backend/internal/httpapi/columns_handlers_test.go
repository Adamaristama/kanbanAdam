package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"kanbanboard/internal/db"
	"kanbanboard/migrations"
)

func (e *testEnv) listColumns(token string, workspaceID int64) []columnResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/workspaces/"+strconv.FormatInt(workspaceID, 10)+"/columns", "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list columns status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []columnResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items kolom harus array, bukan null")
	}
	return out.Items
}

func (e *testEnv) createColumn(token string, workspaceID int64, name string, isDone bool) columnResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/workspaces/"+strconv.FormatInt(workspaceID, 10)+"/columns",
		mustJSON(e.t, map[string]any{"name": name, "is_done": isDone}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create column status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item columnResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) defaultColumnID(token string, workspaceID int64, name string) int64 {
	e.t.Helper()
	for _, c := range e.listColumns(token, workspaceID) {
		if c.Name == name {
			return c.ID
		}
	}
	e.t.Fatalf("kolom %q tidak ditemukan di workspace %d", name, workspaceID)
	return 0
}

func TestMigration004UpgradeV12(t *testing.T) {
	_ = newTestEnv(t)
	ctx := context.Background()

	for _, stmt := range []string{
		"DROP TABLE IF EXISTS card_templates, workspace_templates, task_custom_field_values, workspace_custom_fields, task_labels, task_checklist_items, task_attachments, task_activities, labels, tasks, workspace_columns, workspaces, sessions, schema_migrations CASCADE",
	} {
		if _, err := testPool.Exec(ctx, stmt); err != nil {
			t.Fatalf("bersihkan skema: %v", err)
		}
	}
	for _, name := range []string{"001_init.sql", "002_workspaces.sql", "003_card_details.sql"} {
		data, err := migrations.FS.ReadFile(name)
		if err != nil {
			t.Fatalf("baca %s: %v", name, err)
		}
		if _, err := testPool.Exec(ctx, string(data)); err != nil {
			t.Fatalf("terapkan %s: %v", name, err)
		}
	}
	// Data v1.2 aktif & arsip di dua workspace.
	for _, stmt := range []string{
		`INSERT INTO tasks (workspace_id, title, description, status, priority, position)
			VALUES (1, 'Aktif Belum', '', 'belum', 'sedang', 10),
			       (1, 'Aktif Jalan', '', 'berjalan', 'tinggi', 10),
			       (1, 'Aktif Selesai', '', 'selesai', 'rendah', 10),
			       (2, 'Kerja Belum', '', 'belum', 'sedang', 10)`,
		`INSERT INTO tasks (workspace_id, title, description, status, priority, position, archived_at)
			VALUES (1, 'Arsip Selesai', '', 'selesai', 'sedang', 10, now()),
			       (2, 'Arsip Jalan', '', 'berjalan', 'rendah', 10, now())`,
	} {
		if _, err := testPool.Exec(ctx, stmt); err != nil {
			t.Fatalf("isi data v1.2: %v", err)
		}
	}

	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 004: %v", err)
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi ulang 1: %v", err)
	}

	var applied int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM schema_migrations").Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if applied != 8 { // 001..008 (008 = Task 6)
		t.Errorf("schema_migrations=%d want=8", applied)
	}
	var statusCol int64
	if err := testPool.QueryRow(ctx,
		"SELECT count(*) FROM information_schema.columns WHERE table_name='tasks' AND column_name='status'",
	).Scan(&statusCol); err != nil {
		t.Fatal(err)
	}
	if statusCol != 0 {
		t.Errorf("kolom tasks.status masih ada")
	}
	for _, idx := range []string{"tasks_workspace_archived_column_position_id_idx", "workspace_columns_workspace_lower_name_uidx", "workspace_columns_workspace_position_id_idx"} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname=$1", idx).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("index %s tidak ada", idx)
		}
	}
	var oldIdx int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname='tasks_workspace_archived_status_position_id_idx'").Scan(&oldIdx); err != nil {
		t.Fatal(err)
	}
	if oldIdx != 0 {
		t.Errorf("index lama masih ada")
	}
	var fk int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_constraint WHERE conname='tasks_workspace_column_fkey' AND contype='f'").Scan(&fk); err != nil {
		t.Fatal(err)
	}
	if fk != 1 {
		t.Errorf("FK komposit=%d want=1", fk)
	}

	// Setiap workspace punya 3 kolom default dan backfill sesuai status.
	for wsID := int64(1); wsID <= 2; wsID++ {
		var count int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_columns WHERE workspace_id=$1", wsID).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 3 {
			t.Errorf("workspace %d kolom=%d want=3", wsID, count)
		}
	}
	var belumID, selesaiID int64
	if err := testPool.QueryRow(ctx, "SELECT id FROM workspace_columns WHERE workspace_id=1 AND name='Belum'").Scan(&belumID); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT id FROM workspace_columns WHERE workspace_id=1 AND name='Selesai'").Scan(&selesaiID); err != nil {
		t.Fatal(err)
	}
	var selesaiDone bool
	if err := testPool.QueryRow(ctx, "SELECT is_done FROM workspace_columns WHERE id=$1", selesaiID).Scan(&selesaiDone); err != nil {
		t.Fatal(err)
	}
	if !selesaiDone {
		t.Error("kolom Selesai harus is_done=true")
	}
	var activeBelum, archivedSelesai int64
	if err := testPool.QueryRow(ctx, "SELECT column_id FROM tasks WHERE workspace_id=1 AND title='Aktif Belum'").Scan(&activeBelum); err != nil {
		t.Fatal(err)
	}
	if activeBelum != belumID {
		t.Errorf("backfill belum=%d want=%d", activeBelum, belumID)
	}
	if err := testPool.QueryRow(ctx, "SELECT column_id FROM tasks WHERE workspace_id=1 AND title='Arsip Selesai'").Scan(&archivedSelesai); err != nil {
		t.Fatal(err)
	}
	if archivedSelesai != selesaiID {
		t.Errorf("backfill arsip selesai=%d want=%d", archivedSelesai, selesaiID)
	}

	// Rename kolom lalu Migrate 2x: rename tidak boleh diduplikasi/ditimpa.
	if _, err := testPool.Exec(ctx, "UPDATE workspace_columns SET name='Selesai Final' WHERE id=$1", selesaiID); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
			t.Fatalf("migrasi ulang rename %d: %v", i+1, err)
		}
		if err := db.EnsureDefaults(ctx, testPool); err != nil {
			t.Fatalf("ensure defaults %d: %v", i+1, err)
		}
	}
	var totalCols, renamed int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_columns WHERE workspace_id=1").Scan(&totalCols); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_columns WHERE id=$1 AND name='Selesai Final'", selesaiID).Scan(&renamed); err != nil {
		t.Fatal(err)
	}
	if totalCols != 3 || renamed != 1 {
		t.Errorf("setelah rename+remigrasi total=%d renamed=%d want 3/1", totalCols, renamed)
	}
}

func TestColumnsCRUDAndValidation(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	// Auth & CSRF.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces/1/columns", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/columns", `{"name":"X"}`, token, ""), http.StatusForbidden)

	// Default 3 kolom.
	cols := e.listColumns(token, 1)
	if len(cols) != 3 {
		t.Fatalf("kolom default=%d want=3", len(cols))
	}
	wantNames := []string{"Belum", "Berjalan", "Selesai"}
	wantPos := []int32{10, 20, 30}
	wantDone := []bool{false, false, true}
	for i, c := range cols {
		if c.Name != wantNames[i] || c.Position != wantPos[i] || c.IsDone != wantDone[i] ||
			c.WorkspaceID != 1 || c.TaskCount != 0 || c.ArchivedCount != 0 {
			t.Errorf("kolom default[%d]=%+v", i, c)
		}
	}
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces/99999/columns", "", token, ""), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces/abc/columns", "", token, ""), http.StatusBadRequest)

	// POST valid + trim + posisi akhir.
	rec := e.do(http.MethodPost, "/api/workspaces/1/columns", `{"name":"  Review  ","is_done":true}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item columnResponse `json:"item"`
	}](t, rec).Item
	if created.Name != "Review" || created.Position != 40 || !created.IsDone || created.WorkspaceID != 1 {
		t.Errorf("created=%+v", created)
	}
	// is_done default false.
	rec = e.do(http.MethodPost, "/api/workspaces/1/columns", `{"name":"Arsip"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create kolom default is_done=%d body=%s", rec.Code, rec.Body.String())
	}
	createdDefault := decodeBody[struct {
		Item columnResponse `json:"item"`
	}](t, rec).Item
	if createdDefault.IsDone || createdDefault.Position != 50 {
		t.Errorf("created default=%+v", createdDefault)
	}

	// Validasi negatif POST.
	for _, body := range []string{
		`{"name":""}`,
		`{"name":"   "}`,
		`{"name":"` + strings.Repeat("é", 41) + `"}`,
		`{"name":"Bad\u0000Name"}`,
		`{"name":"X","is_done":null}`,
		`{"name":"X","extra":1}`,
		`{"name":null}`,
	} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/columns", body, token, testOrigin), http.StatusBadRequest)
	}
	if rec := e.do(http.MethodPost, "/api/workspaces/1/columns",
		mustJSON(t, map[string]any{"name": strings.Repeat("é", 40)}), token, testOrigin); rec.Code != http.StatusCreated {
		t.Errorf("nama 40 rune=%d body=%s", rec.Code, rec.Body.String())
	}
	// Duplikat case-insensitive per workspace -> 409; workspace lain boleh.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/columns", `{"name":"review"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/columns", `{"name":"BELUM"}`, token, testOrigin), http.StatusConflict)
	other := e.createColumn(token, 2, "Review", false)
	if other.WorkspaceID != 2 {
		t.Errorf("kolom workspace 2=%+v", other)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/99999/columns", `{"name":"X"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/abc/columns", `{"name":"X"}`, token, testOrigin), http.StatusBadRequest)

	// PATCH parsial: nama & is_done, posisi tetap.
	path := "/api/columns/" + strconv.FormatInt(created.ID, 10)
	rec = e.do(http.MethodPatch, path, `{"name":"  Final  ","is_done":false}`, token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	patched := decodeBody[struct {
		Item columnResponse `json:"item"`
	}](t, rec).Item
	if patched.Name != "Final" || patched.IsDone || patched.Position != 40 {
		t.Errorf("patched=%+v", patched)
	}
	for _, body := range []string{
		`{}`,
		`{"name":""}`,
		`{"name":"` + strings.Repeat("é", 41) + `"}`,
		`{"name":null}`,
		`{"is_done":null}`,
		`{"name":"X","extra":1}`,
	} {
		assertErrorResponse(t, e.do(http.MethodPatch, path, body, token, testOrigin), http.StatusBadRequest)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, path, `{"name":"belum"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/columns/99999", `{"name":"X"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/columns/abc", `{"name":"X"}`, token, testOrigin), http.StatusBadRequest)

	// Reorder: permutasi valid vs tidak lengkap/duplikat/lintas workspace.
	all := e.listColumns(token, 1)
	ids := make([]int64, 0, len(all))
	for _, c := range all {
		ids = append(ids, c.ID)
	}
	reversed := make([]int64, len(ids))
	for i := range ids {
		reversed[i] = ids[len(ids)-1-i]
	}
	rec = e.do(http.MethodPost, "/api/workspaces/1/columns/reorder",
		mustJSON(t, map[string]any{"column_ids": reversed}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("reorder valid=%d body=%s", rec.Code, rec.Body.String())
	}
	reordered := decodeBody[struct {
		Items []columnResponse `json:"items"`
	}](t, rec).Items
	if len(reordered) != len(reversed) {
		t.Fatalf("reorder items=%d want=%d", len(reordered), len(reversed))
	}
	for i, c := range reordered {
		if c.ID != reversed[i] || c.Position != int32((i+1)*10) {
			t.Errorf("reorder[%d]=%+v want id=%d", i, c, reversed[i])
		}
	}
	// Body invalid: tidak lengkap, duplikat, lintas workspace, kosong, null, hilang.
	badBodies := []string{
		mustJSON(t, map[string]any{"column_ids": reversed[:len(reversed)-1]}),
		mustJSON(t, map[string]any{"column_ids": append(append([]int64{}, reversed...), reversed[0])}),
		mustJSON(t, map[string]any{"column_ids": []int64{reversed[0], reversed[1], other.ID}}),
		mustJSON(t, map[string]any{"column_ids": []int64{}}),
		`{"column_ids":null}`,
		`{}`,
	}
	for _, body := range badBodies {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/columns/reorder", body, token, testOrigin), http.StatusBadRequest)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/99999/columns/reorder",
		mustJSON(t, map[string]any{"column_ids": reversed}), token, testOrigin), http.StatusNotFound)

	// Hapus kolom kosong -> 204; ulangi -> 404.
	emptyCol := e.createColumn(token, 1, "Kosong Hapus", false)
	del := e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(emptyCol.ID, 10), "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete kolom kosong=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(emptyCol.ID, 10), "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/abc", "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/99999", "", token, testOrigin), http.StatusNotFound)

	// Blokir hapus kolom berisi tugas aktif 409 dan arsip 409.
	belum := e.defaultColumnID(token, 1, "Belum")
	activeTask := e.createTask(token, mustJSON(t, map[string]any{"title": "Aktif", "column_id": belum, "priority": "sedang"}))
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(belum, 10), "", token, testOrigin), http.StatusConflict)
	if rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(activeTask.ID, 10)+"/archive", "", token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("archive task=%d body=%s", rec.Code, rec.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(belum, 10), "", token, testOrigin), http.StatusConflict)
	// task_count & archived_count kolom.
	for _, c := range e.listColumns(token, 1) {
		if c.ID == belum && (c.TaskCount != 0 || c.ArchivedCount != 1) {
			t.Errorf("counts kolom belum=%+v", c)
		}
	}
	// Hapus tugas permanen lalu kolom bisa dihapus.
	if rec := e.do(http.MethodDelete, "/api/tasks/"+strconv.FormatInt(activeTask.ID, 10), "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Fatalf("hapus task=%d", rec.Code)
	}
	if rec := e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(belum, 10), "", token, testOrigin); rec.Code != http.StatusNoContent {
		t.Errorf("hapus kolom setelah kosong=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestDeleteLastColumnRejected(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	rec := e.do(http.MethodPost, "/api/workspaces", `{"name":"Kolom Satu"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace=%d body=%s", rec.Code, rec.Body.String())
	}
	ws := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols := e.listColumns(token, ws.ID)
	if len(cols) != 3 {
		t.Fatalf("kolom workspace baru=%d want=3", len(cols))
	}
	for i := 0; i < 2; i++ {
		rec := e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(cols[i].ID, 10), "", token, testOrigin)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("hapus kolom %d=%d body=%s", i, rec.Code, rec.Body.String())
		}
	}
	last := cols[2]
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/columns/"+strconv.FormatInt(last.ID, 10), "", token, testOrigin), http.StatusConflict)
	remaining := e.listColumns(token, ws.ID)
	if len(remaining) != 1 || remaining[0].ID != last.ID {
		t.Errorf("kolom tersisa=%+v", remaining)
	}
}

func TestCreateWorkspaceCreatesDefaultColumns(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	before := countRows(t, "workspace_columns")
	rec := e.do(http.MethodPost, "/api/workspaces", `{"name":"Proyek Kolom"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace=%d body=%s", rec.Code, rec.Body.String())
	}
	ws := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols := e.listColumns(token, ws.ID)
	if len(cols) != 3 {
		t.Fatalf("kolom default workspace baru=%d want=3", len(cols))
	}
	wantNames := []string{"Belum", "Berjalan", "Selesai"}
	wantPos := []int32{10, 20, 30}
	wantDone := []bool{false, false, true}
	for i, c := range cols {
		if c.Name != wantNames[i] || c.Position != wantPos[i] || c.IsDone != wantDone[i] ||
			c.WorkspaceID != ws.ID || c.TaskCount != 0 || c.ArchivedCount != 0 {
			t.Errorf("kolom default baru[%d]=%+v", i, c)
		}
	}
	if after := countRows(t, "workspace_columns"); after != before+3 {
		t.Errorf("workspace_columns bertambah=%d want=3", after-before)
	}
	// Duplikat workspace 409 tidak membuat kolom yatim.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"proyek kolom"}`, token, testOrigin), http.StatusConflict)
	if after := countRows(t, "workspace_columns"); after != before+3 {
		t.Errorf("duplikat workspace mengubah workspace_columns: %d", after)
	}
}

func TestMoveTaskContract(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	berjalan := e.defaultColumnID(token, 1, "Berjalan")
	selesai := e.defaultColumnID(token, 1, "Selesai")
	belumLain := e.defaultColumnID(token, 2, "Belum")

	mk := func(title string, columnID int64) taskResponse {
		return e.createTask(token, mustJSON(t, map[string]any{
			"title": title, "column_id": columnID, "priority": "sedang",
		}))
	}
	t1 := mk("Satu", belum)
	t2 := mk("Dua", belum)
	t3 := mk("Tiga", belum)
	if t1.Position != 10 || t2.Position != 20 || t3.Position != 30 {
		t.Errorf("posisi append awal salah: %d %d %d", t1.Position, t2.Position, t3.Position)
	}

	move := func(taskID int64, body map[string]any) *httptest.ResponseRecorder {
		return e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(taskID, 10)+"/move",
			mustJSON(t, body), token, testOrigin)
	}

	// Reorder dalam kolom: pindah t3 ke index 0 -> 10,20,30.
	rec := move(t3.ID, map[string]any{"column_id": belum, "target_index": 0})
	if rec.Code != http.StatusOK {
		t.Fatalf("move dalam kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	moved := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if moved.Position != 10 || moved.ColumnID != belum {
		t.Errorf("moved t3=%+v", moved)
	}
	items := e.listTasks(token, "?workspace_id=1")
	order := []int64{items[0].ID, items[1].ID, items[2].ID}
	wantOrder := []int64{t3.ID, t1.ID, t2.ID}
	for i := range wantOrder {
		if order[i] != wantOrder[i] {
			t.Errorf("urutan setelah reorder=%v want=%v", order, wantOrder)
		}
	}
	if items[0].Position != 10 || items[1].Position != 20 || items[2].Position != 30 {
		t.Errorf("posisi reindex=%d,%d,%d", items[0].Position, items[1].Position, items[2].Position)
	}
	// Reorder dalam kolom tidak menambah auto-log.
	detail := e.taskDetail(token, t3.ID)
	for _, a := range detail.Activities {
		if a.Kind == "system" {
			t.Errorf("reorder dalam kolom tidak boleh menambah auto-log: %+v", a)
		}
	}
	// Clamp target_index melebihi panjang -> append.
	rec = move(t1.ID, map[string]any{"column_id": belum, "target_index": 99})
	if rec.Code != http.StatusOK {
		t.Fatalf("move clamp=%d body=%s", rec.Code, rec.Body.String())
	}
	items = e.listTasks(token, "?workspace_id=1")
	gotOrder := []int64{items[0].ID, items[1].ID, items[2].ID}
	wantClamp := []int64{t3.ID, t2.ID, t1.ID}
	for i := range wantClamp {
		if gotOrder[i] != wantClamp[i] {
			t.Errorf("urutan clamp=%v want=%v", gotOrder, wantClamp)
		}
	}

	// Pindah antar kolom: append ke Berjalan (pos 10) + auto-log; source reindex.
	rec = move(t1.ID, map[string]any{"column_id": berjalan})
	if rec.Code != http.StatusOK {
		t.Fatalf("move antar kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	moved = decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if moved.ColumnID != berjalan || moved.ColumnName != "Berjalan" || moved.ColumnIsDone || moved.Position != 10 {
		t.Errorf("moved t1=%+v", moved)
	}
	detail = e.taskDetail(token, t1.ID)
	systemLogs := 0
	for _, a := range detail.Activities {
		if a.Kind == "system" {
			systemLogs++
			if a.Body != "Kolom diubah dari Belum ke Berjalan" {
				t.Errorf("body auto-log move=%q", a.Body)
			}
		}
	}
	if systemLogs != 1 {
		t.Errorf("auto-log move=%d want=1", systemLogs)
	}
	// Pindah t2 ke Berjalan index 0 -> Berjalan [t2(10), t1(20)], Belum [t3(10)].
	rec = move(t2.ID, map[string]any{"column_id": berjalan, "target_index": 0})
	if rec.Code != http.StatusOK {
		t.Fatalf("move index 0=%d body=%s", rec.Code, rec.Body.String())
	}
	byColumn := map[int64][]taskResponse{}
	for _, it := range e.listTasks(token, "?workspace_id=1") {
		byColumn[it.ColumnID] = append(byColumn[it.ColumnID], it)
	}
	if len(byColumn[belum]) != 1 || byColumn[belum][0].ID != t3.ID || byColumn[belum][0].Position != 10 {
		t.Errorf("kolom Belum setelah move=%+v", byColumn[belum])
	}
	if len(byColumn[berjalan]) != 2 || byColumn[berjalan][0].ID != t2.ID || byColumn[berjalan][0].Position != 10 ||
		byColumn[berjalan][1].ID != t1.ID || byColumn[berjalan][1].Position != 20 {
		t.Errorf("kolom Berjalan setelah move=%+v", byColumn[berjalan])
	}

	// Urutan GET /api/tasks mengikuti urutan kolom (position, id), lalu posisi kartu.
	rec = e.do(http.MethodPost, "/api/workspaces/1/columns/reorder",
		mustJSON(t, map[string]any{"column_ids": []int64{berjalan, selesai, belum}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("reorder kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	listed := e.listTasks(token, "?workspace_id=1")
	wantList := []int64{t2.ID, t1.ID, t3.ID}
	for i, id := range wantList {
		if listed[i].ID != id {
			t.Errorf("urutan task lintas kolom[%d]=%d want=%d", i, listed[i].ID, id)
		}
	}
	if !strings.Contains(e.do(http.MethodGet, "/api/tasks?workspace_id=1", "", token, "").Body.String(), `"column_name"`) {
		t.Error("response task harus memuat column_name")
	}
	if strings.Contains(e.do(http.MethodGet, "/api/tasks?workspace_id=1", "", token, "").Body.String(), `"status"`) {
		t.Error("response task tidak boleh memuat field status")
	}

	// PATCH column_id: lintas workspace 400, pindah kolom append + auto-log.
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(t3.ID, 10),
		mustJSON(t, map[string]any{"column_id": belumLain}), token, testOrigin), http.StatusBadRequest)
	rec = e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(t3.ID, 10),
		mustJSON(t, map[string]any{"column_id": selesai}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch pindah kolom=%d body=%s", rec.Code, rec.Body.String())
	}
	patched := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if patched.ColumnID != selesai || !patched.ColumnIsDone || patched.ColumnName != "Selesai" {
		t.Errorf("patched pindah kolom=%+v", patched)
	}
	detail = e.taskDetail(token, t3.ID)
	foundLog := false
	for _, a := range detail.Activities {
		if a.Kind == "system" && a.Body == "Kolom diubah dari Belum ke Selesai" {
			foundLog = true
		}
	}
	if !foundLog {
		t.Errorf("auto-log PATCH pindah kolom tidak ditemukan: %+v", detail.Activities)
	}

	// Validasi move: lintas workspace 400, target_index < 0 400, arsip 409.
	assertErrorResponse(t, move(t3.ID, map[string]any{"column_id": belumLain}), http.StatusBadRequest)
	assertErrorResponse(t, move(t3.ID, map[string]any{"column_id": belum, "target_index": -1}), http.StatusBadRequest)
	assertErrorResponse(t, move(t3.ID, map[string]any{"column_id": 99999}), http.StatusBadRequest)
	assertErrorResponse(t, move(t3.ID, map[string]any{}), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks/99999/move", mustJSON(t, map[string]any{"column_id": belum}), token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks/abc/move", mustJSON(t, map[string]any{"column_id": belum}), token, testOrigin), http.StatusBadRequest)
	if rec := e.do(http.MethodPost, "/api/tasks/"+strconv.FormatInt(t3.ID, 10)+"/archive", "", token, testOrigin); rec.Code != http.StatusOK {
		t.Fatalf("archive t3=%d", rec.Code)
	}
	assertErrorResponse(t, move(t3.ID, map[string]any{"column_id": belum}), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(t3.ID, 10),
		`{"column_id":0}`, token, testOrigin), http.StatusBadRequest)
}

func TestNextTaskPositionClampsInt32Overflow(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")

	task := e.createTask(token, mustJSON(t, map[string]any{
		"title": "Posisi Maksimum", "column_id": belum, "priority": "sedang",
	}))
	rec := e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(task.ID, 10),
		`{"position":2147483647}`, token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch position maksimum=%d body=%s", rec.Code, rec.Body.String())
	}
	next := e.createTask(token, mustJSON(t, map[string]any{
		"title": "Setelah Maksimum", "column_id": belum, "priority": "sedang",
	}))
	if next.ColumnID != belum || next.Position != 2147483647 {
		t.Errorf("posisi task baru setelah overflow=%+v", next)
	}
}
