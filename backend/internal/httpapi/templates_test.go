package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"kanbanboard/internal/db"
	"kanbanboard/migrations"
)

func (e *testEnv) listCardTemplates(token string) []cardTemplateResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/card-templates", "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list card templates status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []cardTemplateResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items card template harus array, bukan null")
	}
	return out.Items
}

func (e *testEnv) listWorkspaceTemplates(token string) []workspaceTemplateResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/workspace-templates", "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list workspace templates status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []workspaceTemplateResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items workspace template harus array, bukan null")
	}
	return out.Items
}

func TestMigration005UpgradeFrom004(t *testing.T) {
	_ = newTestEnv(t)
	ctx := context.Background()

	if _, err := testPool.Exec(ctx, "DROP TABLE IF EXISTS card_templates, workspace_templates, task_custom_field_values, workspace_custom_fields, task_labels, task_checklist_items, task_attachments, task_activities, labels, tasks, workspace_columns, workspaces, sessions, schema_migrations CASCADE"); err != nil {
		t.Fatalf("bersihkan skema: %v", err)
	}
	if _, err := testPool.Exec(ctx, `CREATE TABLE schema_migrations (
		filename TEXT PRIMARY KEY,
		applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
	)`); err != nil {
		t.Fatalf("schema_migrations: %v", err)
	}
	for _, name := range []string{"001_init.sql", "002_workspaces.sql", "003_card_details.sql", "004_workspace_columns.sql"} {
		data, err := migrations.FS.ReadFile(name)
		if err != nil {
			t.Fatalf("baca %s: %v", name, err)
		}
		if _, err := testPool.Exec(ctx, string(data)); err != nil {
			t.Fatalf("terapkan %s: %v", name, err)
		}
		if _, err := testPool.Exec(ctx, "INSERT INTO schema_migrations (filename) VALUES ($1)", name); err != nil {
			t.Fatalf("catat %s: %v", name, err)
		}
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO tasks (workspace_id, title, description, column_id, priority, position)
		VALUES (1, 'Tugas Lama', '', (SELECT id FROM workspace_columns WHERE workspace_id = 1 ORDER BY id ASC LIMIT 1), 'sedang', 10)`); err != nil {
		t.Fatalf("isi tugas lama: %v", err)
	}

	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 005: %v", err)
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi ulang: %v", err)
	}
	if err := db.EnsureDefaults(ctx, testPool); err != nil {
		t.Fatalf("ensure defaults 1: %v", err)
	}
	if err := db.EnsureDefaults(ctx, testPool); err != nil {
		t.Fatalf("ensure defaults 2: %v", err)
	}

	var applied, templates, builtins, tasks int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM schema_migrations").Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_templates").Scan(&templates); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_templates WHERE is_builtin").Scan(&builtins); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks").Scan(&tasks); err != nil {
		t.Fatal(err)
	}
	if applied != 8 || templates != 3 || builtins != 3 || tasks != 1 { // 001..008 (008 = Task 6)
		t.Fatalf("hasil migrasi salah: applied=%d templates=%d builtins=%d tasks=%d", applied, templates, builtins, tasks)
	}
	for _, idx := range []string{"card_templates_lower_name_uidx", "workspace_templates_lower_name_uidx"} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname=$1", idx).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("index %s tidak ada", idx)
		}
	}
	rows, err := testPool.Query(ctx, "SELECT name, is_builtin, columns_json FROM workspace_templates ORDER BY id ASC")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var names []string
	var allCols [][]workspaceTemplateColumn
	for rows.Next() {
		var name string
		var isBuiltin bool
		var raw []byte
		if err := rows.Scan(&name, &isBuiltin, &raw); err != nil {
			t.Fatal(err)
		}
		if !isBuiltin {
			t.Errorf("preset %s is_builtin=false", name)
		}
		names = append(names, name)
		cols, err := parseTemplateColumns(raw)
		if err != nil {
			t.Fatalf("decode columns %s: %v", name, err)
		}
		allCols = append(allCols, cols)
	}
	if len(names) != 3 || names[0] != "Kanban Dasar" || names[1] != "Proyek Klien" || names[2] != "Produksi Konten" {
		t.Fatalf("preset bawaan salah: %v", names)
	}
	if len(allCols[0]) != 3 || allCols[0][2].Name != "Selesai" || !allCols[0][2].IsDone {
		t.Errorf("kolom Kanban Dasar salah: %+v", allCols[0])
	}
	if len(allCols[1]) != 4 || allCols[1][2].Name != "Menunggu Klien" || !allCols[1][3].IsDone {
		t.Errorf("kolom Proyek Klien salah: %+v", allCols[1])
	}
	if len(allCols[2]) != 4 || allCols[2][0].Name != "Ide" || allCols[2][3].Name != "Tayang" || !allCols[2][3].IsDone {
		t.Errorf("kolom Produksi Konten salah: %+v", allCols[2])
	}
}

func TestCardTemplatesCRUD(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	assertErrorResponse(t, e.do(http.MethodGet, "/api/card-templates", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/card-templates", `{}`, "", testOrigin), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/card-templates", `{"name":"X","default_title":"Y"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"name":"X"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/card-templates/1", "", token, ""), http.StatusForbidden)

	if items := e.listCardTemplates(token); len(items) != 0 {
		t.Fatalf("awal card templates=%+v", items)
	}

	// Create valid dengan trim + checklist trim.
	rec := e.do(http.MethodPost, "/api/card-templates", mustJSON(t, map[string]any{
		"name":            "  Onboarding Klien Baru  ",
		"default_title":   "  Onboarding klien: [Nama Klien]  ",
		"description":     "Langkah awal klien baru.",
		"priority":        "tinggi",
		"checklist_items": []string{"  Kumpulkan data  ", "Buat akses"},
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create card template status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item cardTemplateResponse `json:"item"`
	}](t, rec).Item
	if created.ID != 1 || created.Name != "Onboarding Klien Baru" || created.DefaultTitle != "Onboarding klien: [Nama Klien]" ||
		created.Description != "Langkah awal klien baru." || created.Priority != "tinggi" ||
		len(created.ChecklistItems) != 2 || created.ChecklistItems[0] != "Kumpulkan data" || created.ChecklistItems[1] != "Buat akses" {
		t.Fatalf("created card template=%+v", created)
	}

	// Minimal: priority default sedang, description '', checklist [].
	rec = e.do(http.MethodPost, "/api/card-templates", `{"name":"Zeta","default_title":"Judul Zeta"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create minimal status=%d body=%s", rec.Code, rec.Body.String())
	}
	minimal := decodeBody[struct {
		Item cardTemplateResponse `json:"item"`
	}](t, rec).Item
	if minimal.Priority != "sedang" || minimal.Description != "" || minimal.ChecklistItems == nil || len(minimal.ChecklistItems) != 0 {
		t.Errorf("minimal card template=%+v", minimal)
	}
	// Urutan lower(name) ASC, id ASC: buat "alpha" dan "Beta" lalu cek list.
	for _, name := range []string{"beta", "Alpha"} {
		r := e.do(http.MethodPost, "/api/card-templates", mustJSON(t, map[string]any{"name": name, "default_title": "Judul"}), token, testOrigin)
		if r.Code != http.StatusCreated {
			t.Fatalf("create %s status=%d body=%s", name, r.Code, r.Body.String())
		}
	}
	items := e.listCardTemplates(token)
	if len(items) != 4 || items[0].Name != "Alpha" || items[1].Name != "beta" || items[2].Name != "Onboarding Klien Baru" || items[3].Name != "Zeta" {
		t.Errorf("urutan card templates salah: %+v", items)
	}

	// Validasi create 400.
	name60 := strings.Repeat("é", 60)
	title200 := strings.Repeat("é", 200)
	item200 := strings.Repeat("é", 200)
	tooMany := make([]string, 51)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("item %d", i)
	}
	badCreates := []string{
		`{"name":"","default_title":"Judul"}`,
		`{"name":"   ","default_title":"Judul"}`,
		`{"name":"` + name60 + `x","default_title":"Judul"}`,
		`{"name":"Valid","default_title":""}`,
		`{"name":"Valid","default_title":"   "}`,
		`{"name":"Valid","default_title":"` + title200 + `x"}`,
		`{"name":"Valid","default_title":"Judul","priority":"urgent"}`,
		`{"name":"Valid","default_title":"Judul","priority":""}`,
		`{"name":"Valid","default_title":"Judul","priority":null}`,
		mustJSON(t, map[string]any{"name": "Valid", "default_title": "Judul", "checklist_items": tooMany}),
		mustJSON(t, map[string]any{"name": "Valid", "default_title": "Judul", "checklist_items": []string{""}}),
		mustJSON(t, map[string]any{"name": "Valid", "default_title": "Judul", "checklist_items": []string{"   "}}),
		mustJSON(t, map[string]any{"name": "Valid", "default_title": "Judul", "checklist_items": []string{item200 + "x"}}),
		`{"name":"Valid","default_title":"Judul","extra":1}`,
		`{"name":null,"default_title":"Judul"}`,
	}
	for _, body := range badCreates {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/card-templates", body, token, testOrigin), http.StatusBadRequest)
	}
	// Batas atas valid.
	if code := e.do(http.MethodPost, "/api/card-templates", mustJSON(t, map[string]any{
		"name": name60, "default_title": title200, "checklist_items": []string{item200},
	}), token, testOrigin).Code; code != http.StatusCreated {
		t.Errorf("batas atas card template=%d", code)
	}
	if code := e.do(http.MethodPost, "/api/card-templates", mustJSON(t, map[string]any{
		"name": "Lima Puluh", "default_title": "Judul", "checklist_items": tooMany[:50],
	}), token, testOrigin).Code; code != http.StatusCreated {
		t.Errorf("checklist 50 item=%d", code)
	}

	// Duplikat case-insensitive 409.
	for _, dup := range []string{"onboarding klien baru", "ZETA", "alpha"} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/card-templates",
			mustJSON(t, map[string]any{"name": dup, "default_title": "Judul"}), token, testOrigin), http.StatusConflict)
	}

	// PATCH parsial.
	patch := e.do(http.MethodPatch, "/api/card-templates/1", `{"name":"  Onboarding v2  ","priority":"rendah"}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch card template status=%d body=%s", patch.Code, patch.Body.String())
	}
	patched := decodeBody[struct {
		Item cardTemplateResponse `json:"item"`
	}](t, patch).Item
	if patched.Name != "Onboarding v2" || patched.Priority != "rendah" || patched.DefaultTitle != "Onboarding klien: [Nama Klien]" ||
		patched.Description != "Langkah awal klien baru." || len(patched.ChecklistItems) != 2 {
		t.Errorf("patched card template=%+v", patched)
	}
	// PATCH checklist menjadi kosong.
	patch = e.do(http.MethodPatch, "/api/card-templates/1", `{"checklist_items":[]}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch checklist status=%d body=%s", patch.Code, patch.Body.String())
	}
	if got := decodeBody[struct {
		Item cardTemplateResponse `json:"item"`
	}](t, patch).Item; got.ChecklistItems == nil || len(got.ChecklistItems) != 0 {
		t.Errorf("checklist kosong setelah patch=%+v", got.ChecklistItems)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"name":""}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"name":null}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"default_title":"   "}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"priority":"invalid"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"checklist_items":null}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", mustJSON(t, map[string]any{"checklist_items": tooMany}), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/1", `{"name":"zeta"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/9999", `{"name":"Baru"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/abc", `{"name":"Baru"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/card-templates/0", `{"name":"Baru"}`, token, testOrigin), http.StatusBadRequest)

	// DELETE.
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/card-templates/abc", "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/card-templates/9999", "", token, testOrigin), http.StatusNotFound)
	del := e.do(http.MethodDelete, "/api/card-templates/1", "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete card template status=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/card-templates/1", "", token, testOrigin), http.StatusNotFound)
}

func TestWorkspaceTemplatesCRUD(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspace-templates", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates", `{}`, "", testOrigin), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates", `{}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/1", `{"name":"X"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspace-templates/1", "", token, ""), http.StatusForbidden)

	items := e.listWorkspaceTemplates(token)
	if len(items) != 3 {
		t.Fatalf("preset bawaan=%d want=3", len(items))
	}
	wantBuiltin := []struct {
		name string
		cols []string
	}{
		{"Kanban Dasar", []string{"Belum", "Berjalan", "Selesai"}},
		{"Proyek Klien", []string{"Masuk", "Dikerjakan", "Menunggu Klien", "Selesai"}},
		{"Produksi Konten", []string{"Ide", "Naskah", "Produksi", "Tayang"}},
	}
	for i, w := range wantBuiltin {
		it := items[i]
		if !it.IsBuiltin || it.Name != w.name || len(it.Columns) != len(w.cols) {
			t.Fatalf("preset[%d]=%+v", i, it)
		}
		for j, name := range w.cols {
			if it.Columns[j].Name != name || it.Columns[j].IsDone != (j == len(w.cols)-1) {
				t.Errorf("preset[%d] kolom[%d]=%+v", i, j, it.Columns[j])
			}
		}
	}

	// Create custom dengan trim.
	rec := e.do(http.MethodPost, "/api/workspace-templates", mustJSON(t, map[string]any{
		"name": "  Sprint Mingguan  ",
		"columns": []map[string]any{
			{"name": "  Backlog  ", "is_done": false},
			{"name": "Selesai", "is_done": true},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace template status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, rec).Item
	if created.ID != 4 || created.Name != "Sprint Mingguan" || created.IsBuiltin ||
		len(created.Columns) != 2 || created.Columns[0].Name != "Backlog" || created.Columns[0].IsDone ||
		created.Columns[1].Name != "Selesai" || !created.Columns[1].IsDone {
		t.Fatalf("created workspace template=%+v", created)
	}

	// Validasi create 400.
	tooManyCols := make([]map[string]any, 21)
	for i := range tooManyCols {
		tooManyCols[i] = map[string]any{"name": fmt.Sprintf("Kolom %d", i), "is_done": false}
	}
	badCreates := []string{
		`{"name":"","columns":[{"name":"A","is_done":false}]}`,
		`{"name":"   ","columns":[{"name":"A","is_done":false}]}`,
		`{"name":"` + strings.Repeat("é", 60) + `x","columns":[{"name":"A","is_done":false}]}`,
		`{"name":"Valid","columns":[]}`,
		`{"name":"Valid","columns":null}`,
		`{"name":"Valid"}`,
		`{"name":"Valid","columns":[{"name":"","is_done":false}]}`,
		`{"name":"Valid","columns":[{"name":"   ","is_done":false}]}`,
		`{"name":"Valid","columns":[{"name":"` + strings.Repeat("é", 40) + `x","is_done":false}]}`,
		`{"name":"Valid","columns":[{"name":"Sama","is_done":false},{"name":"sama","is_done":true}]}`,
		mustJSON(t, map[string]any{"name": "Valid", "columns": tooManyCols}),
		`{"name":"Valid","columns":[{"name":"A","is_done":false}],"extra":1}`,
	}
	for _, body := range badCreates {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates", body, token, testOrigin), http.StatusBadRequest)
	}
	// Batas 20 kolom valid.
	cols20 := make([]map[string]any, 20)
	for i := range cols20 {
		cols20[i] = map[string]any{"name": fmt.Sprintf("Kolom %d", i), "is_done": i == 19}
	}
	if code := e.do(http.MethodPost, "/api/workspace-templates",
		mustJSON(t, map[string]any{"name": "Dua Puluh Kolom", "columns": cols20}), token, testOrigin).Code; code != http.StatusCreated {
		t.Errorf("create 20 kolom=%d", code)
	}
	// Duplikat nama template case-insensitive 409.
	for _, dup := range []string{"kanban dasar", "sprint mingguan"} {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates",
			mustJSON(t, map[string]any{"name": dup, "columns": []map[string]any{{"name": "A", "is_done": false}}}),
			token, testOrigin), http.StatusConflict)
	}

	// Preset bawaan read-only 403.
	for _, id := range []int{1, 2, 3} {
		rec := e.do(http.MethodPatch, fmt.Sprintf("/api/workspace-templates/%d", id), `{"name":"Diubah"}`, token, testOrigin)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("patch builtin %d status=%d body=%s", id, rec.Code, rec.Body.String())
		}
		if got := decodeBody[map[string]string](t, rec)["error"]; got != "template bawaan tidak dapat diubah" {
			t.Errorf("pesan 403 patch=%q", got)
		}
		rec = e.do(http.MethodDelete, fmt.Sprintf("/api/workspace-templates/%d", id), "", token, testOrigin)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("delete builtin %d status=%d body=%s", id, rec.Code, rec.Body.String())
		}
		if got := decodeBody[map[string]string](t, rec)["error"]; got != "template bawaan tidak dapat dihapus" {
			t.Errorf("pesan 403 delete=%q", got)
		}
	}

	// PATCH custom parsial.
	patch := e.do(http.MethodPatch, "/api/workspace-templates/4", mustJSON(t, map[string]any{
		"name": "Sprint Mingguan v2",
		"columns": []map[string]any{
			{"name": "Todo", "is_done": false},
			{"name": "Review", "is_done": false},
			{"name": "Selesai", "is_done": true},
		},
	}), token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch workspace template status=%d body=%s", patch.Code, patch.Body.String())
	}
	patched := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, patch).Item
	if patched.Name != "Sprint Mingguan v2" || patched.IsBuiltin || len(patched.Columns) != 3 || patched.Columns[2].Name != "Selesai" || !patched.Columns[2].IsDone {
		t.Errorf("patched workspace template=%+v", patched)
	}
	patchNameOnly := e.do(http.MethodPatch, "/api/workspace-templates/4", `{"name":"Sprint Baru"}`, token, testOrigin)
	if patchNameOnly.Code != http.StatusOK {
		t.Fatalf("patch nama saja status=%d body=%s", patchNameOnly.Code, patchNameOnly.Body.String())
	}
	if got := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, patchNameOnly).Item; got.Name != "Sprint Baru" || len(got.Columns) != 3 {
		t.Errorf("patch nama saja=%+v", got)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"name":""}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"name":null}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"columns":[]}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"columns":null}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"columns":[{"name":"A","is_done":false},{"name":"a","is_done":true}]}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/4", `{"name":"kanban dasar"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/9999", `{"name":"X"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/workspace-templates/abc", `{"name":"X"}`, token, testOrigin), http.StatusBadRequest)

	// DELETE custom.
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspace-templates/abc", "", token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspace-templates/9999", "", token, testOrigin), http.StatusNotFound)
	del := e.do(http.MethodDelete, "/api/workspace-templates/4", "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete workspace template status=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/workspace-templates/4", "", token, testOrigin), http.StatusNotFound)
}

func TestWorkspaceCreateWithTemplateID(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	// Preset Proyek Klien (id 2).
	rec := e.do(http.MethodPost, "/api/workspaces", `{"name":"Klien A","template_id":2}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace template status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols := e.listColumns(token, ws.ID)
	want := []struct {
		name   string
		isDone bool
	}{
		{"Masuk", false}, {"Dikerjakan", false}, {"Menunggu Klien", false}, {"Selesai", true},
	}
	if len(cols) != len(want) {
		t.Fatalf("kolom workspace template=%+v", cols)
	}
	for i, w := range want {
		if cols[i].Name != w.name || cols[i].IsDone != w.isDone || cols[i].Position != int32((i+1)*10) {
			t.Errorf("kolom[%d]=%+v want=%+v", i, cols[i], w)
		}
	}

	// Template buatan pemilik.
	rec = e.do(http.MethodPost, "/api/workspace-templates", mustJSON(t, map[string]any{
		"name": "Dua Kolom",
		"columns": []map[string]any{
			{"name": "Antre", "is_done": false},
			{"name": "Beres", "is_done": true},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create template status=%d body=%s", rec.Code, rec.Body.String())
	}
	tplID := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, rec).Item.ID
	rec = e.do(http.MethodPost, "/api/workspaces", mustJSON(t, map[string]any{"name": "Workspace Dua", "template_id": tplID}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace custom template status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws2 := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols2 := e.listColumns(token, ws2.ID)
	if len(cols2) != 2 || cols2[0].Name != "Antre" || cols2[0].IsDone || cols2[0].Position != 10 ||
		cols2[1].Name != "Beres" || !cols2[1].IsDone || cols2[1].Position != 20 {
		t.Errorf("kolom template custom=%+v", cols2)
	}

	// Tanpa template_id tetap 3 kolom default.
	rec = e.do(http.MethodPost, "/api/workspaces", `{"name":"Tanpa Template"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace default status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws3 := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols3 := e.listColumns(token, ws3.ID)
	if len(cols3) != 3 || cols3[0].Name != "Belum" || cols3[0].Position != 10 ||
		cols3[1].Name != "Berjalan" || cols3[1].Position != 20 ||
		cols3[2].Name != "Selesai" || !cols3[2].IsDone || cols3[2].Position != 30 {
		t.Errorf("kolom default=%+v", cols3)
	}

	// Validasi template_id.
	before := len(e.listWorkspaces(token))
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Invalid Nol","template_id":0}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Invalid Negatif","template_id":-5}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Tidak Ada","template_id":9999}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces", `{"name":"Tipe Salah","template_id":"dua"}`, token, testOrigin), http.StatusBadRequest)
	if after := len(e.listWorkspaces(token)); after != before {
		t.Errorf("workspace bertambah saat gagal: before=%d after=%d", before, after)
	}
}

func TestTaskCreateWithChecklistItems(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")

	rec := e.do(http.MethodPost, "/api/tasks", mustJSON(t, map[string]any{
		"title":           "Tugas dengan checklist awal",
		"column_id":       belum,
		"priority":        "sedang",
		"checklist_items": []string{"  Langkah satu  ", "Langkah dua", "Langkah tiga"},
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create task checklist status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if created.ChecklistTotal != 3 || created.ChecklistDone != 0 {
		t.Errorf("checklist_total=%d done=%d want=3/0", created.ChecklistTotal, created.ChecklistDone)
	}
	detail := e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", created.ID), "", token, "")
	if detail.Code != http.StatusOK {
		t.Fatalf("get task detail status=%d body=%s", detail.Code, detail.Body.String())
	}
	detailItem := decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](t, detail).Item
	if len(detailItem.Checklist) != 3 {
		t.Fatalf("checklist detail=%+v", detailItem.Checklist)
	}
	wantTitles := []string{"Langkah satu", "Langkah dua", "Langkah tiga"}
	for i, c := range detailItem.Checklist {
		if c.Title != wantTitles[i] || c.IsDone || c.Position != int32((i+1)*10) {
			t.Errorf("checklist[%d]=%+v", i, c)
		}
	}
	if detailItem.ChecklistTotal != 3 {
		t.Errorf("detail checklist_total=%d want=3", detailItem.ChecklistTotal)
	}

	// Tanpa checklist_items tetap kompatibel.
	rec = e.do(http.MethodPost, "/api/tasks", mustJSON(t, map[string]any{
		"title": "Tugas tanpa checklist", "column_id": belum, "priority": "rendah",
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create task tanpa checklist status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; got.ChecklistTotal != 0 {
		t.Errorf("checklist_total tanpa item=%d want=0", got.ChecklistTotal)
	}

	// Validasi 400 + atomik (tidak membuat tugas).
	before := countRows(t, "tasks")
	tooMany := make([]string, 51)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("item %d", i)
	}
	badBodies := []string{
		mustJSON(t, map[string]any{"title": "X", "column_id": belum, "priority": "sedang", "checklist_items": tooMany}),
		mustJSON(t, map[string]any{"title": "X", "column_id": belum, "priority": "sedang", "checklist_items": []string{""}}),
		mustJSON(t, map[string]any{"title": "X", "column_id": belum, "priority": "sedang", "checklist_items": []string{"   "}}),
		mustJSON(t, map[string]any{"title": "X", "column_id": belum, "priority": "sedang", "checklist_items": []string{strings.Repeat("é", 200) + "x"}}),
	}
	for _, body := range badBodies {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", body, token, testOrigin), http.StatusBadRequest)
	}
	if after := countRows(t, "tasks"); after != before {
		t.Errorf("tugas bertambah saat validasi gagal: before=%d after=%d", before, after)
	}
	// Batas 50 item valid.
	items50 := make([]string, 50)
	for i := range items50 {
		items50[i] = fmt.Sprintf("item %d", i)
	}
	rec = e.do(http.MethodPost, "/api/tasks", mustJSON(t, map[string]any{
		"title": "Tugas 50 checklist", "column_id": belum, "priority": "sedang", "checklist_items": items50,
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create 50 checklist status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; got.ChecklistTotal != 50 {
		t.Errorf("checklist_total 50=%d", got.ChecklistTotal)
	}
}

func TestSeedCardTemplatesIdempotent(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	token, _ := e.login()

	n1, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 1: %v", err)
	}
	if n1 != 9 {
		t.Errorf("seed 1 tasks=%d want=9", n1)
	}
	items := e.listCardTemplates(token)
	if len(items) != 3 {
		t.Fatalf("card templates seed=%d want=3", len(items))
	}
	want := []struct {
		name, title, priority string
		checklist             int
	}{
		{"Checklist Rilis Fitur", "Rilis fitur: [Nama Fitur]", "sedang", 5},
		{"Onboarding Klien Baru", "Onboarding klien: [Nama Klien]", "tinggi", 4},
		{"Tindak Lanjut Tagihan", "Follow-up pembayaran termin", "sedang", 3},
	}
	for i, w := range want {
		it := items[i]
		if it.Name != w.name || it.DefaultTitle != w.title || it.Priority != w.priority || len(it.ChecklistItems) != w.checklist {
			t.Errorf("template seed[%d]=%+v want=%+v", i, it, w)
		}
	}
	n2, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 2: %v", err)
	}
	if n2 != 0 {
		t.Errorf("seed 2 tasks=%d want=0", n2)
	}
	if got := countRows(t, "card_templates"); got != 3 {
		t.Errorf("card_templates setelah seed ulang=%d want=3", got)
	}
	if got := countRows(t, "workspace_templates"); got != 3 {
		t.Errorf("workspace_templates setelah seed ulang=%d want=3", got)
	}

	// Bila card_templates tidak kosong, seed tidak menambah contoh.
	_ = newTestEnv(t)
	token, _ = e.login()
	rec := e.do(http.MethodPost, "/api/card-templates", `{"name":"Kustom","default_title":"Judul"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create kustom status=%d body=%s", rec.Code, rec.Body.String())
	}
	if _, err := db.Seed(ctx, testPool); err != nil {
		t.Fatalf("seed setelah kustom: %v", err)
	}
	if got := countRows(t, "card_templates"); got != 1 {
		t.Errorf("card_templates non-kosong berubah=%d want=1", got)
	}
	// Pastikan JSON checklist seed valid array.
	raw, err := json.Marshal(items[0].ChecklistItems)
	if err != nil || string(raw) == "null" {
		t.Errorf("checklist seed tidak valid: %v %s", err, raw)
	}
}
