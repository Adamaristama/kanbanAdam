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

func (e *testEnv) listCustomFields(token string, workspaceID int64) []customFieldResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, fmt.Sprintf("/api/workspaces/%d/custom-fields", workspaceID), "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list custom fields status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []customFieldResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("custom field items harus array, bukan null")
	}
	return out.Items
}

func (e *testEnv) createCustomField(token string, workspaceID int64, body string) customFieldResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, fmt.Sprintf("/api/workspaces/%d/custom-fields", workspaceID), body, token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create custom field status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item customFieldResponse `json:"item"`
	}](e.t, rec).Item
}

func TestMigration006UpgradeFrom005(t *testing.T) {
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
	for _, name := range []string{"001_init.sql", "002_workspaces.sql", "003_card_details.sql", "004_workspace_columns.sql", "005_templates.sql"} {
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
	// Template buatan pemilik lama + tugas lama harus tetap utuh.
	if _, err := testPool.Exec(ctx, `INSERT INTO workspace_templates (name, is_builtin, columns_json)
		VALUES ('Template Lama', false, '[{"name":"A","is_done":false}]'::jsonb)`); err != nil {
		t.Fatalf("isi template lama: %v", err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO tasks (workspace_id, title, description, column_id, priority, position)
		VALUES (1, 'Tugas Lama', '', (SELECT id FROM workspace_columns WHERE workspace_id = 1 ORDER BY id ASC LIMIT 1), 'sedang', 10)`); err != nil {
		t.Fatalf("isi tugas lama: %v", err)
	}

	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 006: %v", err)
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

	var applied, tasks int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM schema_migrations").Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks").Scan(&tasks); err != nil {
		t.Fatal(err)
	}
	if applied != 8 || tasks != 1 { // 001..008 (008 = Task 6)
		t.Fatalf("hasil migrasi salah: applied=%d tasks=%d", applied, tasks)
	}
	for _, idx := range []string{"tasks_workspace_id_id_uidx", "workspace_custom_fields_ws_lower_name_uidx", "workspace_custom_fields_ws_pos_id_idx", "task_custom_field_values_field_idx"} {
		var n int64
		if err := testPool.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname=$1", idx).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("index %s tidak ada", idx)
		}
	}

	rows, err := testPool.Query(ctx, "SELECT name, is_builtin, custom_fields_json FROM workspace_templates ORDER BY id ASC")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	type tpl struct {
		name      string
		isBuiltin bool
		fields    []workspaceTemplateCustomField
	}
	var tpls []tpl
	for rows.Next() {
		var tp tpl
		var raw []byte
		if err := rows.Scan(&tp.name, &tp.isBuiltin, &raw); err != nil {
			t.Fatal(err)
		}
		tp.fields, err = parseTemplateCustomFields(raw)
		if err != nil {
			t.Fatalf("decode custom fields %s: %v", tp.name, err)
		}
		tpls = append(tpls, tp)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(tpls) != 4 {
		t.Fatalf("jumlah template=%d want=4: %+v", len(tpls), tpls)
	}
	// Urutan insert 005: Kanban Dasar, Proyek Klien, Produksi Konten, lalu Template Lama.
	if tpls[0].name != "Kanban Dasar" || !tpls[0].isBuiltin || len(tpls[0].fields) != 0 {
		t.Errorf("Kanban Dasar salah: %+v", tpls[0])
	}
	if tpls[1].name != "Proyek Klien" || len(tpls[1].fields) != 6 {
		t.Fatalf("Proyek Klien salah: %+v", tpls[1])
	}
	wantPK := []struct {
		name, typ, prefix string
		options           []string
		show              bool
	}{
		{"Klien", "teks", "", []string{}, true},
		{"Nilai Proyek", "angka", "Rp", []string{}, true},
		{"Status Pembayaran", "pilihan", "", []string{"Belum Bayar", "DP", "Lunas"}, true},
		{"Nomor WhatsApp", "teks", "", []string{}, false},
		{"Tanggal Kickoff", "tanggal", "", []string{}, false},
		{"Kontrak Ditandatangani", "checkbox", "", []string{}, false},
	}
	for i, w := range wantPK {
		f := tpls[1].fields[i]
		if f.Name != w.name || f.FieldType != w.typ || f.Prefix != w.prefix || f.ShowOnCard != w.show || len(f.Options) != len(w.options) {
			t.Errorf("Proyek Klien field[%d]=%+v want=%+v", i, f, w)
		}
		for j := range w.options {
			if f.Options[j] != w.options[j] {
				t.Errorf("Proyek Klien field[%d] options[%d]=%q want=%q", i, j, f.Options[j], w.options[j])
			}
		}
	}
	if tpls[2].name != "Produksi Konten" || len(tpls[2].fields) != 2 {
		t.Fatalf("Produksi Konten salah: %+v", tpls[2])
	}
	if tpls[2].fields[0].Name != "Kanal" || tpls[2].fields[0].FieldType != "pilihan" ||
		len(tpls[2].fields[0].Options) != 3 || tpls[2].fields[0].Options[0] != "Blog" ||
		tpls[2].fields[0].Options[2] != "Media Sosial" || !tpls[2].fields[0].ShowOnCard {
		t.Errorf("Produksi Konten Kanal salah: %+v", tpls[2].fields[0])
	}
	if tpls[2].fields[1].Name != "Jadwal Tayang" || tpls[2].fields[1].FieldType != "tanggal" || !tpls[2].fields[1].ShowOnCard {
		t.Errorf("Produksi Konten Jadwal Tayang salah: %+v", tpls[2].fields[1])
	}
	if tpls[3].name != "Template Lama" || tpls[3].isBuiltin || len(tpls[3].fields) != 0 {
		t.Errorf("template pemilik lama berubah: %+v", tpls[3])
	}

	// Idempoten: migrasi + EnsureDefaults ulang tidak mengubah preset.
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi ulang 2: %v", err)
	}
	if err := db.EnsureDefaults(ctx, testPool); err != nil {
		t.Fatalf("ensure defaults 3: %v", err)
	}
	var pkFields int64
	if err := testPool.QueryRow(ctx, "SELECT jsonb_array_length(custom_fields_json) FROM workspace_templates WHERE name='Proyek Klien'").Scan(&pkFields); err != nil {
		t.Fatal(err)
	}
	if pkFields != 6 {
		t.Errorf("Proyek Klien setelah ulang=%d want=6", pkFields)
	}
}

func TestCustomFieldsCRUDAndReorder(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	// Auth + CSRF.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/workspaces/1/custom-fields", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields", `{"name":"A","field_type":"teks"}`, "", testOrigin), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields", `{"name":"A","field_type":"teks"}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/custom-fields/1", `{"name":"A"}`, token, ""), http.StatusForbidden)

	if items := e.listCustomFields(token, 1); len(items) != 0 {
		t.Fatalf("awal custom fields=%+v", items)
	}

	// Create 5 tipe exact + koersi prefix/options.
	teks := e.createCustomField(token, 1, mustJSON(t, map[string]any{"name": "  Catatan  ", "field_type": "teks", "prefix": "Rp", "options": []string{"X"}, "show_on_card": true}))
	if teks.ID != 1 || teks.Name != "Catatan" || teks.FieldType != "teks" || teks.Prefix != "" || len(teks.Options) != 0 || teks.Position != 10 || !teks.ShowOnCard {
		t.Fatalf("teks=%+v", teks)
	}
	angka := e.createCustomField(token, 1, mustJSON(t, map[string]any{"name": "Nilai Proyek", "field_type": "angka", "prefix": " Rp ", "options": []string{"X"}}))
	if angka.Name != "Nilai Proyek" || angka.Prefix != "Rp" || len(angka.Options) != 0 || angka.Position != 20 || angka.ShowOnCard {
		t.Fatalf("angka=%+v", angka)
	}
	pilihan := e.createCustomField(token, 1, mustJSON(t, map[string]any{"name": "Status", "field_type": "pilihan", "prefix": "ZZ", "options": []string{" Belum ", "DP", "Lunas"}, "show_on_card": true}))
	if pilihan.FieldType != "pilihan" || pilihan.Prefix != "" || len(pilihan.Options) != 3 || pilihan.Options[0] != "Belum" || pilihan.Position != 30 {
		t.Fatalf("pilihan=%+v", pilihan)
	}
	tanggal := e.createCustomField(token, 1, `{"name":"Tanggal Kickoff","field_type":"tanggal"}`)
	if tanggal.FieldType != "tanggal" || tanggal.Position != 40 {
		t.Fatalf("tanggal=%+v", tanggal)
	}
	checkbox := e.createCustomField(token, 1, `{"name":"Kontrak Ditandatangani","field_type":"checkbox"}`)
	if checkbox.FieldType != "checkbox" || checkbox.Position != 50 {
		t.Fatalf("checkbox=%+v", checkbox)
	}

	// List urut position ASC.
	items := e.listCustomFields(token, 1)
	if len(items) != 5 || items[0].ID != teks.ID || items[4].ID != checkbox.ID {
		t.Fatalf("list=%+v", items)
	}

	// Validasi create 400/409.
	name40 := strings.Repeat("é", 40)
	badCreates := []string{
		`{"name":"","field_type":"teks"}`,
		`{"name":"   ","field_type":"teks"}`,
		`{"name":"` + name40 + `x","field_type":"teks"}`,
		`{"name":"Baru","field_type":""}`,
		`{"name":"Baru","field_type":"STRING"}`,
		`{"name":"Baru","field_type":"number"}`,
		`{"name":"Baru","field_type":"pilihan"}`,
		`{"name":"Baru","field_type":"pilihan","options":[]}`,
		`{"name":"Baru","field_type":"pilihan","options":["A","a"]}`,
		`{"name":"Baru","field_type":"pilihan","options":["   "]}`,
		`{"name":"Baru","field_type":"pilihan","options":["` + strings.Repeat("é", 40) + `x"]}`,
		`{"name":"Baru","field_type":"angka","prefix":"` + strings.Repeat("x", 13) + `"}`,
		`{"name":"Baru","field_type":"teks","extra":1}`,
		`{"name":null,"field_type":"teks"}`,
	}
	// options 31 item via JSON terpisah (di atas string repeat bukan 31 item).
	manyOpts := make([]string, 31)
	for i := range manyOpts {
		manyOpts[i] = fmt.Sprintf("Opsi %d", i)
	}
	badCreates = append(badCreates, mustJSON(t, map[string]any{"name": "Baru", "field_type": "pilihan", "options": manyOpts}))
	for _, body := range badCreates {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields", body, token, testOrigin), http.StatusBadRequest)
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields", `{"name":"catatan","field_type":"teks"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/9999/custom-fields", `{"name":"Baru","field_type":"teks"}`, token, testOrigin), http.StatusNotFound)
	if got := len(e.listCustomFields(token, 1)); got != 5 {
		t.Fatalf("field bertambah saat gagal: %d want=5", got)
	}

	// PATCH parsial + immutable field_type.
	patch := e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"name":"  Catatan Baru  ","show_on_card":false}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch teks status=%d body=%s", patch.Code, patch.Body.String())
	}
	if got := decodeBody[struct {
		Item customFieldResponse `json:"item"`
	}](t, patch).Item; got.Name != "Catatan Baru" || got.ShowOnCard || got.FieldType != "teks" {
		t.Errorf("patched teks=%+v", got)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"field_type":"angka"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"field_type":"teks"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"name":""}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"name":null}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"name":"status"}`, token, testOrigin), http.StatusConflict)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/custom-fields/9999", `{"name":"Baru"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/custom-fields/abc", `{"name":"Baru"}`, token, testOrigin), http.StatusBadRequest)
	// Prefix hanya angka; options hanya pilihan (koersi, bukan error).
	patch = e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", angka.ID), `{"prefix":"  USD  "}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch prefix status=%d body=%s", patch.Code, patch.Body.String())
	}
	if got := decodeBody[struct {
		Item customFieldResponse `json:"item"`
	}](t, patch).Item; got.Prefix != "USD" {
		t.Errorf("prefix=%q want USD", got.Prefix)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", angka.ID), `{"prefix":"`+strings.Repeat("x", 13)+`"}`, token, testOrigin), http.StatusBadRequest)
	patch = e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", teks.ID), `{"prefix":"Rp","options":["Satu"]}`, token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch koersi status=%d body=%s", patch.Code, patch.Body.String())
	}
	if got := decodeBody[struct {
		Item customFieldResponse `json:"item"`
	}](t, patch).Item; got.Prefix != "" || len(got.Options) != 0 {
		t.Errorf("koersi teks=%+v want prefix kosong options kosong", got)
	}

	// Reorder: permutasi penuh valid.
	reversed := []int64{checkbox.ID, tanggal.ID, pilihan.ID, angka.ID, teks.ID}
	rec := e.do(http.MethodPost, "/api/workspaces/1/custom-fields/reorder",
		mustJSON(t, map[string]any{"field_ids": reversed}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("reorder status=%d body=%s", rec.Code, rec.Body.String())
	}
	reordered := decodeBody[struct {
		Items []customFieldResponse `json:"items"`
	}](t, rec).Items
	if len(reordered) != 5 {
		t.Fatalf("reordered=%+v", reordered)
	}
	for i, id := range reversed {
		if reordered[i].ID != id || reordered[i].Position != int32((i+1)*10) {
			t.Errorf("reordered[%d]=%+v", i, reordered[i])
		}
	}
	// Reorder invalid: kurang, duplikat, lintas workspace, null.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields/reorder",
		mustJSON(t, map[string]any{"field_ids": reversed[:4]}), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields/reorder",
		mustJSON(t, map[string]any{"field_ids": []int64{teks.ID, teks.ID, tanggal.ID, pilihan.ID, angka.ID}}), token, testOrigin), http.StatusBadRequest)
	otherField := e.createCustomField(token, 2, `{"name":"Lain","field_type":"teks"}`)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields/reorder",
		mustJSON(t, map[string]any{"field_ids": []int64{otherField.ID, tanggal.ID, pilihan.ID, angka.ID, teks.ID}}), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/9999/custom-fields/reorder",
		mustJSON(t, map[string]any{"field_ids": []int64{}}), token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, fmt.Sprintf("/api/custom-fields/%d", otherField.ID), "", token, ""), http.StatusForbidden)

	// DELETE + cascade nilai (diuji detail di TestPatchTaskCustomFieldsValues); di sini definisi hilang.
	del := e.do(http.MethodDelete, fmt.Sprintf("/api/custom-fields/%d", checkbox.ID), "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete field status=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, fmt.Sprintf("/api/custom-fields/%d", checkbox.ID), "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/custom-fields/abc", "", token, testOrigin), http.StatusBadRequest)
	if got := len(e.listCustomFields(token, 1)); got != 4 {
		t.Errorf("setelah delete=%d want=4", got)
	}
}

func TestCustomFieldMax30PerWorkspace(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	for i := 0; i < 30; i++ {
		body := mustJSON(t, map[string]any{"name": fmt.Sprintf("Field %02d", i+1), "field_type": "teks"})
		rec := e.do(http.MethodPost, "/api/workspaces/1/custom-fields", body, token, testOrigin)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create field %d status=%d body=%s", i+1, rec.Code, rec.Body.String())
		}
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspaces/1/custom-fields", `{"name":"Field 31","field_type":"teks"}`, token, testOrigin), http.StatusBadRequest)
	if got := len(e.listCustomFields(token, 1)); got != 30 {
		t.Errorf("jumlah field=%d want=30", got)
	}
}

func TestPatchTaskCustomFieldsValues(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")

	teks := e.createCustomField(token, 1, `{"name":"Catatan","field_type":"teks","show_on_card":true}`)
	angka := e.createCustomField(token, 1, `{"name":"Nilai","field_type":"angka","prefix":"Rp"}`)
	pilihan := e.createCustomField(token, 1, `{"name":"Status","field_type":"pilihan","options":["Belum Bayar","DP","Lunas"],"show_on_card":true}`)
	tanggal := e.createCustomField(token, 1, `{"name":"Kickoff","field_type":"tanggal"}`)
	cb := e.createCustomField(token, 1, `{"name":"Kontrak","field_type":"checkbox"}`)
	otherWSField := e.createCustomField(token, 2, `{"name":"Lain","field_type":"teks"}`)

	task := e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas Uji CF", "column_id": belum, "priority": "sedang"}))
	if task.CustomFieldValues == nil || len(task.CustomFieldValues) != 0 {
		t.Fatalf("task baru custom_field_values=%+v want=[]", task.CustomFieldValues)
	}

	// Simpan 5 tipe valid sekaligus.
	rec := e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID), mustJSON(t, map[string]any{
		"values": []map[string]any{
			{"field_id": teks.ID, "value": "  Halo dunia  "},
			{"field_id": angka.ID, "value": 45000000},
			{"field_id": pilihan.ID, "value": "DP"},
			{"field_id": tanggal.ID, "value": "2027-01-15"},
			{"field_id": cb.ID, "value": true},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch values status=%d body=%s", rec.Code, rec.Body.String())
	}
	items := decodeBody[struct {
		Items []taskCustomFieldValueResponse `json:"items"`
	}](t, rec).Items
	wantValues := []taskCustomFieldValueResponse{
		{FieldID: teks.ID, Value: "Halo dunia"},
		{FieldID: angka.ID, Value: "45000000"},
		{FieldID: pilihan.ID, Value: "DP"},
		{FieldID: tanggal.ID, Value: "2027-01-15"},
		{FieldID: cb.ID, Value: "true"},
	}
	if len(items) != len(wantValues) {
		t.Fatalf("items=%+v", items)
	}
	for i, w := range wantValues {
		if items[i] != w {
			t.Errorf("items[%d]=%+v want=%+v", i, items[i], w)
		}
	}

	// Konsistensi di GET tasks + GET detail.
	detailRec := e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", task.ID), "", token, "")
	if detailRec.Code != http.StatusOK {
		t.Fatalf("detail status=%d body=%s", detailRec.Code, detailRec.Body.String())
	}
	detail := decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](t, detailRec).Item
	if len(detail.CustomFieldValues) != 5 || detail.CustomFieldValues[1].Value != "45000000" {
		t.Errorf("detail cf=%+v", detail.CustomFieldValues)
	}
	if !strings.Contains(detailRec.Body.String(), `"custom_field_values":[{"field_id":`) {
		t.Errorf("detail tanpa custom_field_values array: %s", detailRec.Body.String())
	}
	list := e.listTasks(token, "")
	if len(list) != 1 || len(list[0].CustomFieldValues) != 5 {
		t.Fatalf("list cf=%+v", list)
	}

	// Angka: string numerik, desimal, kanonik.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "0012.5000"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch angka string status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Items []taskCustomFieldValueResponse `json:"items"`
	}](t, rec).Items; len(got) != 5 || got[1].Value != "12.5" {
		t.Errorf("angka kanonik=%+v want 12.5", got)
	}
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": 12.5}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch angka number status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Checkbox string "true"/"false".
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": cb.ID, "value": "false"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch checkbox false string status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Items []taskCustomFieldValueResponse `json:"items"`
	}](t, rec).Items; len(got) != 4 {
		t.Errorf("checkbox false harus menghapus: %+v", got)
	}
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": cb.ID, "value": "true"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch checkbox true string status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Clear via null / kosong / false.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID), mustJSON(t, map[string]any{
		"values": []map[string]any{
			{"field_id": teks.ID, "value": nil},
			{"field_id": pilihan.ID, "value": "   "},
			{"field_id": tanggal.ID, "value": ""},
			{"field_id": cb.ID, "value": false},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear values status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Items []taskCustomFieldValueResponse `json:"items"`
	}](t, rec).Items; len(got) != 1 || got[0].FieldID != angka.ID {
		t.Fatalf("setelah clear=%+v want hanya angka", got)
	}

	// Clear angka via "" dan "   " (§6.4: trim; kosong -> hapus), bukan 400.
	for _, empty := range []string{"", "   "} {
		rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
			mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": empty}}}), token, testOrigin)
		if rec.Code != http.StatusOK {
			t.Fatalf("clear angka %q status=%d body=%s", empty, rec.Code, rec.Body.String())
		}
		if got := decodeBody[struct {
			Items []taskCustomFieldValueResponse `json:"items"`
		}](t, rec).Items; len(got) != 0 {
			t.Fatalf("clear angka %q=%+v want kosong", empty, got)
		}
		// Isi ulang agar iterasi berikutnya punya nilai untuk dihapus.
		rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
			mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "7"}}}), token, testOrigin)
		if rec.Code != http.StatusOK {
			t.Fatalf("isi ulang angka status=%d body=%s", rec.Code, rec.Body.String())
		}
	}
	// Hapus angka terakhir agar blok invalid di bawah mulai dari keadaan kosong.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": ""}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear angka akhir status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Invalid per tipe -> 400 dengan pesan angka exact.
	invalid := []struct {
		body string
	}{
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "abc"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "1e9"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "12,5"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "1000000000000000.000001"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "10000000000000000"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": true}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": tanggal.ID, "value": "2027-02-30"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": tanggal.ID, "value": "15-01-2027"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": tanggal.ID, "value": 20270115}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": pilihan.ID, "value": "Lunas Sekali"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": pilihan.ID, "value": "dp"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": 123}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": strings.Repeat("x", 501)}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": cb.ID, "value": "ya"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": otherWSField.ID, "value": "X"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": 99999, "value": "X"}}})},
		{mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": "A"}, {"field_id": teks.ID, "value": "B"}}})},
		{`{"values":[]}`},
		{`{"values":null}`},
		{`{}`},
	}
	for _, tc := range invalid {
		assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID), tc.body, token, testOrigin), http.StatusBadRequest)
	}
	// Pesan angka exact.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": "bukan angka"}}}), token, testOrigin)
	if got := decodeBody[map[string]string](t, rec)["error"]; got != "Masukkan angka yang valid." {
		t.Errorf("pesan angka=%q want %q", got, "Masukkan angka yang valid.")
	}
	// Patch gagal tidak mengubah nilai (masih kosong setelah clear di atas).
	detailRec = e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", task.ID), "", token, "")
	detail = decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](t, detailRec).Item
	if len(detail.CustomFieldValues) != 0 {
		t.Fatalf("nilai berubah setelah gagal: %+v", detail.CustomFieldValues)
	}

	// Batas valid tepat 1e15 diterima (string maupun pecahan nol).
	for _, boundary := range []string{"1000000000000000", "1000000000000000.000000"} {
		rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
			mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": boundary}}}), token, testOrigin)
		if rec.Code != http.StatusOK {
			t.Fatalf("batas angka %q status=%d body=%s", boundary, rec.Code, rec.Body.String())
		}
		if got := decodeBody[struct {
			Items []taskCustomFieldValueResponse `json:"items"`
		}](t, rec).Items; len(got) != 1 || got[0].Value != "1000000000000000" {
			t.Fatalf("batas angka kanonik=%+v want 1000000000000000", got)
		}
	}
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": angka.ID, "value": ""}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear angka batas status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Task tidak ditemukan 404; auth/CSRF.
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/9999/custom-fields",
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": "X"}}}), token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": "X"}}}), "", testOrigin), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": "X"}}}), token, ""), http.StatusForbidden)

	// Stale cleanup: isi pilihan, lalu ubah options -> nilai stale terhapus.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": pilihan.ID, "value": "DP"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("isi pilihan stale status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/custom-fields/%d", pilihan.ID),
		mustJSON(t, map[string]any{"options": []string{"Belum Bayar", "Lunas"}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch options status=%d body=%s", rec.Code, rec.Body.String())
	}
	detailRec = e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", task.ID), "", token, "")
	detail = decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](t, detailRec).Item
	for _, v := range detail.CustomFieldValues {
		if v.FieldID == pilihan.ID {
			t.Errorf("nilai stale DP tidak terhapus: %+v", detail.CustomFieldValues)
		}
	}

	// DELETE field menghapus nilainya (cascade).
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": pilihan.ID, "value": "Lunas"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("isi pilihan cascade status=%d body=%s", rec.Code, rec.Body.String())
	}
	del := e.do(http.MethodDelete, fmt.Sprintf("/api/custom-fields/%d", pilihan.ID), "", token, testOrigin)
	if del.Code != http.StatusNoContent {
		t.Fatalf("delete pilihan status=%d body=%s", del.Code, del.Body.String())
	}
	var remaining int64
	if err := testPool.QueryRow(context.Background(), "SELECT count(*) FROM task_custom_field_values WHERE field_id = $1", pilihan.ID).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 0 {
		t.Errorf("cascade gagal: sisa=%d", remaining)
	}
	detailRec = e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", task.ID), "", token, "")
	detail = decodeBody[struct {
		Item taskDetailResponse `json:"item"`
	}](t, detailRec).Item
	for _, v := range detail.CustomFieldValues {
		if v.FieldID == pilihan.ID {
			t.Errorf("nilai field terhapus masih tampil: %+v", detail.CustomFieldValues)
		}
	}
}

func TestTaskCustomFieldValuesInAllTaskResponses(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	berjalan := e.defaultColumnID(token, 1, "Berjalan")
	teks := e.createCustomField(token, 1, `{"name":"Catatan","field_type":"teks"}`)

	task := e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas Respon", "column_id": belum, "priority": "sedang"}))
	rec := e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", task.ID),
		mustJSON(t, map[string]any{"values": []map[string]any{{"field_id": teks.ID, "value": "Isi"}}}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("isi cf status=%d body=%s", rec.Code, rec.Body.String())
	}

	// PATCH task.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d", task.ID), `{"title":"Judul Baru"}`, token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch task status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.CustomFieldValues) != 1 || got.CustomFieldValues[0].Value != "Isi" {
		t.Errorf("patch task cf=%+v", got.CustomFieldValues)
	}
	// Move.
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/move", task.ID),
		mustJSON(t, map[string]any{"column_id": berjalan}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("move task status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.CustomFieldValues) != 1 {
		t.Errorf("move cf=%+v", got.CustomFieldValues)
	}
	// Archive + restore.
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/archive", task.ID), "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.CustomFieldValues) != 1 {
		t.Errorf("archive cf=%+v", got.CustomFieldValues)
	}
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/restore", task.ID), "", token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item; len(got.CustomFieldValues) != 1 {
		t.Errorf("restore cf=%+v", got.CustomFieldValues)
	}
	// Raw JSON selalu array bukan null untuk tugas tanpa nilai.
	plain := e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas Polos", "column_id": belum, "priority": "rendah"}))
	rec = e.do(http.MethodGet, fmt.Sprintf("/api/tasks/%d", plain.ID), "", token, "")
	if !strings.Contains(rec.Body.String(), `"custom_field_values":[]`) {
		t.Errorf("task polos harus custom_field_values []: %s", rec.Body.String())
	}
	_ = json.Marshal
}

func TestWorkspaceTemplateCustomFieldsAndCreateWorkspace(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()
	ctx := context.Background()

	// Preset bawaan membawa custom_fields sesuai §6.4.
	items := e.listWorkspaceTemplates(token)
	if len(items) != 3 {
		t.Fatalf("preset=%d want=3", len(items))
	}
	if items[0].CustomFields == nil || len(items[0].CustomFields) != 0 {
		t.Errorf("Kanban Dasar cf=%+v want=[]", items[0].CustomFields)
	}
	if len(items[1].CustomFields) != 6 || items[1].CustomFields[1].Name != "Nilai Proyek" || items[1].CustomFields[1].Prefix != "Rp" {
		t.Fatalf("Proyek Klien cf=%+v", items[1].CustomFields)
	}
	if len(items[2].CustomFields) != 2 || items[2].CustomFields[0].Name != "Kanal" {
		t.Fatalf("Produksi Konten cf=%+v", items[2].CustomFields)
	}

	// POST template dengan custom_fields valid.
	rec := e.do(http.MethodPost, "/api/workspace-templates", mustJSON(t, map[string]any{
		"name": "Template Empat",
		"columns": []map[string]any{
			{"name": "Masuk", "is_done": false},
			{"name": "Beres", "is_done": true},
		},
		"custom_fields": []map[string]any{
			{"name": "Klien", "field_type": "teks", "show_on_card": true},
			{"name": "Tahap", "field_type": "pilihan", "options": []string{"Awal", "Akhir"}, "show_on_card": false},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create template cf status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, rec).Item
	if len(created.CustomFields) != 2 || created.CustomFields[0].Name != "Klien" || created.CustomFields[1].Options[1] != "Akhir" {
		t.Fatalf("created template cf=%+v", created.CustomFields)
	}
	tplID := created.ID

	// Validasi custom_fields pada template -> 400.
	bad := []string{
		mustJSON(t, map[string]any{"name": "Jelek", "columns": []map[string]any{{"name": "A", "is_done": false}}, "custom_fields": []map[string]any{{"name": "X", "field_type": "pilihan"}}}),
		mustJSON(t, map[string]any{"name": "Jelek", "columns": []map[string]any{{"name": "A", "is_done": false}}, "custom_fields": []map[string]any{{"name": "X", "field_type": "aneh"}}}),
		mustJSON(t, map[string]any{"name": "Jelek", "columns": []map[string]any{{"name": "A", "is_done": false}}, "custom_fields": []map[string]any{{"name": "X", "field_type": "teks"}, {"name": "x", "field_type": "teks"}}}),
	}
	for _, body := range bad {
		assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates", body, token, testOrigin), http.StatusBadRequest)
	}
	// >30 field -> 400.
	many := make([]map[string]any, 31)
	for i := range many {
		many[i] = map[string]any{"name": fmt.Sprintf("F%d", i+1), "field_type": "teks"}
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/workspace-templates",
		mustJSON(t, map[string]any{"name": "Jelek", "columns": []map[string]any{{"name": "A", "is_done": false}}, "custom_fields": many}),
		token, testOrigin), http.StatusBadRequest)

	// PATCH custom_fields parsial.
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/workspace-templates/%d", tplID), mustJSON(t, map[string]any{
		"custom_fields": []map[string]any{
			{"name": "Baru", "field_type": "angka", "prefix": "Rp", "show_on_card": true},
		},
	}), token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch template cf status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeBody[struct {
		Item workspaceTemplateResponse `json:"item"`
	}](t, rec).Item; len(got.CustomFields) != 1 || got.CustomFields[0].Name != "Baru" || got.CustomFields[0].Prefix != "Rp" {
		t.Fatalf("patched template cf=%+v", got.CustomFields)
	}
	assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/workspace-templates/%d", tplID),
		`{"custom_fields":[{"name":"X","field_type":"pilihan"}]}`, token, testOrigin), http.StatusBadRequest)

	// Preset builtin tetap 403 untuk PATCH (termasuk dengan custom_fields).
	for _, id := range []int64{items[0].ID, items[1].ID, items[2].ID} {
		assertErrorResponse(t, e.do(http.MethodPatch, fmt.Sprintf("/api/workspace-templates/%d", id),
			mustJSON(t, map[string]any{"custom_fields": []map[string]any{{"name": "X", "field_type": "teks"}}}),
			token, testOrigin), http.StatusForbidden)
	}

	// POST /api/workspaces dari preset Proyek Klien -> 4 kolom + 6 field position (i+1)*10.
	rec = e.do(http.MethodPost, "/api/workspaces", `{"name":"Klien Preset","template_id":2}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace preset status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	cols := e.listColumns(token, ws.ID)
	if len(cols) != 4 {
		t.Fatalf("kolom preset=%+v want=4", cols)
	}
	fields := e.listCustomFields(token, ws.ID)
	if len(fields) != 6 {
		t.Fatalf("field preset=%+v want=6", fields)
	}
	wantNames := []string{"Klien", "Nilai Proyek", "Status Pembayaran", "Nomor WhatsApp", "Tanggal Kickoff", "Kontrak Ditandatangani"}
	for i, name := range wantNames {
		if fields[i].Name != name || fields[i].Position != int32((i+1)*10) {
			t.Errorf("field preset[%d]=%+v want name=%s pos=%d", i, fields[i], name, (i+1)*10)
		}
	}
	if fields[1].Prefix != "Rp" || fields[1].FieldType != "angka" {
		t.Errorf("field preset angka=%+v", fields[1])
	}
	if len(fields[2].Options) != 3 || fields[2].Options[0] != "Belum Bayar" {
		t.Errorf("field preset pilihan=%+v", fields[2])
	}

	// POST /api/workspaces dari template kustom (1 field setelah patch).
	rec = e.do(http.MethodPost, "/api/workspaces", mustJSON(t, map[string]any{"name": "Klien Kustom", "template_id": tplID}), token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace kustom status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws2 := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	fields2 := e.listCustomFields(token, ws2.ID)
	if len(fields2) != 1 || fields2[0].Name != "Baru" || fields2[0].Position != 10 || fields2[0].Prefix != "Rp" {
		t.Fatalf("field kustom=%+v", fields2)
	}

	// Tanpa template_id -> 0 custom field; seed Pribadi/Pekerjaan tetap 0.
	rec = e.do(http.MethodPost, "/api/workspaces", `{"name":"Polos"}`, token, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create workspace polos status=%d body=%s", rec.Code, rec.Body.String())
	}
	ws3 := decodeBody[struct {
		Item workspaceResponse `json:"item"`
	}](t, rec).Item
	if got := e.listCustomFields(token, ws3.ID); len(got) != 0 {
		t.Errorf("workspace polos cf=%+v want kosong", got)
	}
	if got := e.listCustomFields(token, 1); len(got) != 0 {
		t.Errorf("Pribadi cf=%+v want kosong", got)
	}
	if got := e.listCustomFields(token, 2); len(got) != 0 {
		t.Errorf("Pekerjaan cf=%+v want kosong", got)
	}

	// Seed tetap menjaga 0 custom field pada workspace default.
	if _, err := db.Seed(ctx, testPool); err != nil {
		t.Fatalf("seed: %v", err)
	}
	var seedCf int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_custom_fields WHERE workspace_id = 1").Scan(&seedCf); err != nil {
		t.Fatal(err)
	}
	if seedCf != 0 {
		t.Errorf("seed Pribadi cf=%d want=0", seedCf)
	}
}
