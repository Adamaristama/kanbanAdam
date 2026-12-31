package httpapi

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return string(b)
}

func (e *testEnv) createTask(token, body string) taskResponse {
	e.t.Helper()
	rec := e.do(http.MethodPost, "/api/tasks", body, token, testOrigin)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("create task status=%d body=%s", rec.Code, rec.Body.String())
	}
	return decodeBody[struct {
		Item taskResponse `json:"item"`
	}](e.t, rec).Item
}

func (e *testEnv) listTasks(token, query string) []taskResponse {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/tasks"+query, "", token, "")
	if rec.Code != http.StatusOK {
		e.t.Fatalf("list task status=%d body=%s", rec.Code, rec.Body.String())
	}
	out := decodeBody[struct {
		Items []taskResponse `json:"items"`
	}](e.t, rec)
	if out.Items == nil {
		e.t.Fatal("items harus array, bukan null")
	}
	return out.Items
}

func TestTasksCRUD(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	berjalan := e.defaultColumnID(token, 1, "Berjalan")
	selesai := e.defaultColumnID(token, 1, "Selesai")

	// Tanpa sesi -> 401.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks", "", "", ""), http.StatusUnauthorized)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{}`, "", testOrigin), http.StatusUnauthorized)

	// Mutasi tanpa Origin / Origin salah -> 403.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{}`, token, ""), http.StatusForbidden)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{}`, token, "https://jahat.example"), http.StatusForbidden)

	// List kosong -> items [] bukan null.
	empty := e.do(http.MethodGet, "/api/tasks", "", token, "")
	if empty.Code != http.StatusOK {
		t.Fatalf("list kosong status=%d", empty.Code)
	}
	if !strings.Contains(empty.Body.String(), `"items":[]`) {
		t.Errorf("list kosong harus items []: %s", empty.Body.String())
	}

	// Create dengan judul ber-spasi dan field lengkap.
	created := e.createTask(token, mustJSON(t, map[string]any{
		"title":       "  Tugas Pertama  ",
		"description": "Deskripsi awal",
		"column_id":   berjalan,
		"priority":    "tinggi",
		"due_date":    "2027-01-04",
	}))
	if created.ID != 1 || created.Title != "Tugas Pertama" || created.Description != "Deskripsi awal" {
		t.Errorf("created=%+v", created)
	}
	if created.ColumnID != berjalan || created.ColumnName != "Berjalan" || created.ColumnIsDone ||
		created.Priority != "tinggi" || created.Position != 10 {
		t.Errorf("created=%+v", created)
	}
	if created.DueDate == nil || *created.DueDate != "2027-01-04" {
		t.Errorf("due_date=%v", created.DueDate)
	}

	// Create minimal -> description "" dan due_date null.
	minimal := e.createTask(token, mustJSON(t, map[string]any{
		"title":     "Tugas Kedua",
		"column_id": belum,
		"priority":  "rendah",
	}))
	if minimal.ID != 2 || minimal.Description != "" || minimal.DueDate != nil {
		t.Errorf("minimal=%+v", minimal)
	}

	// PATCH parsial: hanya column_id berubah.
	patch := e.do(http.MethodPatch, "/api/tasks/2", mustJSON(t, map[string]any{"column_id": selesai}), token, testOrigin)
	if patch.Code != http.StatusOK {
		t.Fatalf("patch status=%d body=%s", patch.Code, patch.Body.String())
	}
	patched := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, patch).Item
	if patched.ColumnID != selesai || patched.ColumnName != "Selesai" || !patched.ColumnIsDone ||
		patched.Title != "Tugas Kedua" || patched.Priority != "rendah" {
		t.Errorf("patch parsial salah: %+v", patched)
	}

	// PATCH title trim, due_date set, null, set lagi, position, no-op.
	patchTitle := e.do(http.MethodPatch, "/api/tasks/2", `{"title":"  Judul Baru  "}`, token, testOrigin)
	if patchTitle.Code != http.StatusOK {
		t.Fatalf("patch title status=%d", patchTitle.Code)
	}
	if got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, patchTitle).Item; got.Title != "Judul Baru" {
		t.Errorf("title=%q", got.Title)
	}
	patchDue := e.do(http.MethodPatch, "/api/tasks/2", `{"due_date":"2027-02-03","position":25}`, token, testOrigin)
	if patchDue.Code != http.StatusOK {
		t.Fatalf("patch due/pos status=%d body=%s", patchDue.Code, patchDue.Body.String())
	}
	gotDue := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, patchDue).Item
	if gotDue.DueDate == nil || *gotDue.DueDate != "2027-02-03" || gotDue.Position != 25 {
		t.Errorf("due/pos=%+v", gotDue)
	}
	patchNull := e.do(http.MethodPatch, "/api/tasks/2", `{"due_date":null}`, token, testOrigin)
	if patchNull.Code != http.StatusOK {
		t.Fatalf("patch null due status=%d body=%s", patchNull.Code, patchNull.Body.String())
	}
	if !strings.Contains(patchNull.Body.String(), `"due_date":null`) {
		t.Errorf("due_date null tidak eksplisit: %s", patchNull.Body.String())
	}
	gotNull := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, patchNull).Item
	if gotNull.DueDate != nil || gotNull.Position != 25 {
		t.Errorf("patch null=%+v", gotNull)
	}
	noop := e.do(http.MethodPatch, "/api/tasks/2", `{}`, token, testOrigin)
	if noop.Code != http.StatusOK {
		t.Fatalf("patch kosong status=%d", noop.Code)
	}

	// PATCH tidak ada / id invalid.
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/99999", `{"title":"X"}`, token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/abc", `{"title":"X"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/0", `{"title":"X"}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/99999", "", token, testOrigin), http.StatusNotFound)
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/abc", "", token, testOrigin), http.StatusBadRequest)

	// DELETE sukses -> 204 tanpa body; ulangi -> 404.
	del := e.do(http.MethodDelete, "/api/tasks/1", "", token, testOrigin)
	if del.Code != http.StatusNoContent || del.Body.Len() != 0 {
		t.Fatalf("delete status=%d body=%q", del.Code, del.Body.String())
	}
	assertErrorResponse(t, e.do(http.MethodDelete, "/api/tasks/1", "", token, testOrigin), http.StatusNotFound)

	items := e.listTasks(token, "")
	if len(items) != 1 || items[0].ID != 2 {
		t.Errorf("items setelah delete=%+v", items)
	}

	// JSON ketat pada create/patch.
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{"title":"A","column_id":1,"priority":"rendah","extra":1}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{"title":"A","column_id":1,"priority":"rendah"}{"x":1}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", `{"title":`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/2", `{"title":"A","unknown":true}`, token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/2", `{"title":"A"} {"x":1}`, token, testOrigin), http.StatusBadRequest)

	// Null untuk field non-nullable ditolak.
	for _, body := range []string{`{"title":null}`, `{"description":null}`, `{"column_id":null}`, `{"priority":null}`, `{"position":null}`} {
		assertErrorResponse(t, e.do(http.MethodPatch, "/api/tasks/2", body, token, testOrigin), http.StatusBadRequest)
	}
}

func TestTaskValidationAndBoundaries(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	belumLain := e.defaultColumnID(token, 2, "Belum")
	valid := func(overrides map[string]any) map[string]any {
		m := map[string]any{"title": "Judul", "column_id": belum, "priority": "sedang"}
		for k, v := range overrides {
			m[k] = v
		}
		return m
	}
	post := func(v any) int {
		return e.do(http.MethodPost, "/api/tasks", mustJSON(t, v), token, testOrigin).Code
	}

	// Field wajib & kolom invalid/lintas workspace.
	for _, bad := range []any{0, -1, 99999, belumLain, "belum"} {
		if code := post(valid(map[string]any{"column_id": bad})); code != http.StatusBadRequest {
			t.Errorf("column_id %v=%d", bad, code)
		}
	}
	if code := post(valid(map[string]any{"priority": "urgent"})); code != http.StatusBadRequest {
		t.Errorf("priority invalid=%d", code)
	}
	if code := post(map[string]any{"title": "A", "priority": "sedang"}); code != http.StatusBadRequest {
		t.Errorf("tanpa column_id=%d", code)
	}
	if code := post(map[string]any{"title": "A", "column_id": belum}); code != http.StatusBadRequest {
		t.Errorf("tanpa priority=%d", code)
	}
	if code := post(valid(map[string]any{"title": ""})); code != http.StatusBadRequest {
		t.Errorf("title kosong=%d", code)
	}
	if code := post(valid(map[string]any{"title": "   \t\n "})); code != http.StatusBadRequest {
		t.Errorf("title spasi=%d", code)
	}

	// Batas panjang judul berbasis rune.
	title160 := strings.Repeat("é", 160)
	if code := post(valid(map[string]any{"title": title160})); code != http.StatusCreated {
		t.Errorf("title 160 rune=%d", code)
	}
	if code := post(valid(map[string]any{"title": title160 + "x"})); code != http.StatusBadRequest {
		t.Errorf("title 161 rune=%d", code)
	}
	if code := post(valid(map[string]any{"title": "  " + title160 + "  "})); code != http.StatusCreated {
		t.Errorf("title 160 rune dengan spasi=%d", code)
	}

	// Batas panjang deskripsi.
	desc10000 := strings.Repeat("é", 10000)
	if code := post(valid(map[string]any{"description": desc10000})); code != http.StatusCreated {
		t.Errorf("description 10000 rune=%d", code)
	}
	if code := post(valid(map[string]any{"description": desc10000 + "x"})); code != http.StatusBadRequest {
		t.Errorf("description 10001 rune=%d", code)
	}

	// Validasi due_date.
	for _, bad := range []any{"2027-1-1", "2027-02-29", "2027-13-01", "2027-01-04T00:00:00Z", "", 20270104} {
		if code := post(valid(map[string]any{"due_date": bad})); code != http.StatusBadRequest {
			t.Errorf("due_date %v=%d", bad, code)
		}
	}
	if code := post(valid(map[string]any{"due_date": "2028-02-29"})); code != http.StatusCreated {
		t.Errorf("due_date kabisat valid=%d", code)
	}
	if code := post(valid(map[string]any{"due_date": nil})); code != http.StatusCreated {
		t.Errorf("due_date null=%d", code)
	}

	// Batas position.
	created := e.createTask(token, mustJSON(t, valid(nil)))
	patchPos := func(v any) int {
		return e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(created.ID, 10), mustJSON(t, map[string]any{"position": v}), token, testOrigin).Code
	}
	if code := patchPos(-1); code != http.StatusBadRequest {
		t.Errorf("position -1=%d", code)
	}
	if code := patchPos(2147483648); code != http.StatusBadRequest {
		t.Errorf("position overflow=%d", code)
	}
	if code := patchPos(0); code != http.StatusOK {
		t.Errorf("position 0=%d", code)
	}

	// PATCH invalid enum/due_date/id.
	path := "/api/tasks/" + strconv.FormatInt(created.ID, 10)
	for _, body := range []string{`{"column_id":0}`, `{"column_id":99999}`, `{"column_id":` + strconv.FormatInt(belumLain, 10) + `}`, `{"priority":"x"}`, `{"due_date":"2027-1-1"}`} {
		assertErrorResponse(t, e.do(http.MethodPatch, path, body, token, testOrigin), http.StatusBadRequest)
	}

	// Body melebihi batas MaxBytesReader.
	big := mustJSON(t, valid(map[string]any{"title": strings.Repeat("a", 70000)}))
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", big, token, testOrigin), http.StatusRequestEntityTooLarge)
}

func TestTaskFiltersAndOrdering(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	colIDs := map[string]int64{
		"belum":    e.defaultColumnID(token, 1, "Belum"),
		"berjalan": e.defaultColumnID(token, 1, "Berjalan"),
		"selesai":  e.defaultColumnID(token, 1, "Selesai"),
	}
	mk := func(title, desc, status, priority string, pos int) taskResponse {
		task := e.createTask(token, mustJSON(t, map[string]any{
			"title": title, "description": desc, "column_id": colIDs[status], "priority": priority,
		}))
		if pos != 0 {
			rec := e.do(http.MethodPatch, "/api/tasks/"+strconv.FormatInt(task.ID, 10), mustJSON(t, map[string]any{"position": pos}), token, testOrigin)
			if rec.Code != http.StatusOK {
				t.Fatalf("set pos status=%d", rec.Code)
			}
		}
		return task
	}

	a := mk("Alpha Rilis", "catatan biasa", "belum", "tinggi", 20)
	b := mk("Beta Rilis", "Kata Kunci penting", "belum", "rendah", 10)
	c := mk("Gamma Harian", "deskripsi", "berjalan", "tinggi", 5)
	d := mk("Delta Selesai", "arsip", "selesai", "sedang", 0)
	_ = mk("Epsilon Rilis", "catatan biasa", "belum", "rendah", 10)

	// Urutan kolom (position, id), lalu position ASC, id ASC.
	all := e.listTasks(token, "")
	ids := make([]int64, 0, len(all))
	for _, it := range all {
		ids = append(ids, it.ID)
	}
	wantIDs := []int64{b.ID, 5, a.ID, c.ID, d.ID}
	if len(ids) != len(wantIDs) {
		t.Fatalf("jumlah=%d want=%d", len(ids), len(wantIDs))
	}
	for i := range wantIDs {
		if ids[i] != wantIDs[i] {
			t.Errorf("urutan[%d]=%d want=%d (semua=%v)", i, ids[i], wantIDs[i], ids)
		}
	}

	// Filter q case-insensitive judul.
	got := e.listTasks(token, "?q="+url.QueryEscape("ALPHA"))
	if len(got) != 1 || got[0].ID != a.ID {
		t.Errorf("filter q judul=%+v", got)
	}
	// Filter q case-insensitive deskripsi.
	got = e.listTasks(token, "?q="+url.QueryEscape("kata kunci"))
	if len(got) != 1 || got[0].ID != b.ID {
		t.Errorf("filter q deskripsi=%+v", got)
	}
	// Filter priority.
	got = e.listTasks(token, "?priority=tinggi")
	if len(got) != 2 || got[0].ID != a.ID || got[1].ID != c.ID {
		t.Errorf("filter priority=%+v", got)
	}
	// Kombinasi q + priority.
	got = e.listTasks(token, "?q="+url.QueryEscape("rilis")+"&priority=rendah")
	if len(got) != 2 {
		t.Errorf("kombinasi filter=%+v", got)
	}
	// Tidak ada hasil -> array kosong.
	rec := e.do(http.MethodGet, "/api/tasks?q=tidak-ada-yang-cocok", "", token, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"items":[]`) {
		t.Errorf("hasil kosong=%d %s", rec.Code, rec.Body.String())
	}
	// Priority invalid -> 400.
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?priority=urgent", "", token, ""), http.StatusBadRequest)
}

func TestTaskSearchLiteralSpecialChars(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	percent := e.createTask(token, mustJSON(t, map[string]any{
		"title": "Diskon 50% akhir tahun", "column_id": belum, "priority": "sedang",
	}))
	underscore := e.createTask(token, mustJSON(t, map[string]any{
		"title": "Cek_data stok", "column_id": belum, "priority": "sedang",
	}))
	backslash := e.createTask(token, mustJSON(t, map[string]any{
		"title": `Path C:\arsip`, "column_id": belum, "priority": "sedang",
	}))
	e.createTask(token, mustJSON(t, map[string]any{
		"title": "Laporan biasa", "description": "tanpa simbol", "column_id": belum, "priority": "sedang",
	}))

	cases := []struct {
		q    string
		want int64
	}{
		{"%", percent.ID},
		{"50%", percent.ID},
		{"_", underscore.ID},
		{"Cek_data", underscore.ID},
		{`\`, backslash.ID},
		{`C:\arsip`, backslash.ID},
	}
	for _, tc := range cases {
		got := e.listTasks(token, "?q="+url.QueryEscape(tc.q))
		if len(got) != 1 || got[0].ID != tc.want {
			t.Errorf("q=%q hasil=%+v want id=%d", tc.q, got, tc.want)
		}
	}
	if got := e.listTasks(token, "?q="+url.QueryEscape("%%")); len(got) != 0 {
		t.Errorf("q=%%%% seharusnya kosong: %+v", got)
	}
}

func TestTaskInvalidBytesAndDuplicateKey(t *testing.T) {
	e := newTestEnv(t)
	token, _ := e.login()

	belum := e.defaultColumnID(token, 1, "Belum")
	base := func(overrides map[string]any) map[string]any {
		m := map[string]any{"title": "Judul", "column_id": belum, "priority": "sedang"}
		for k, v := range overrides {
			m[k] = v
		}
		return m
	}
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", mustJSON(t, base(map[string]any{"title": "Judul\x00X"})), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", mustJSON(t, base(map[string]any{"description": "Desc\x00X"})), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodPost, "/api/tasks", mustJSON(t, base(map[string]any{"due_date": "2027-01-0\x00"})), token, testOrigin), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?q=%00", "", token, ""), http.StatusBadRequest)
	assertErrorResponse(t, e.do(http.MethodGet, "/api/tasks?q=%ff", "", token, ""), http.StatusBadRequest)

	task := e.createTask(token, mustJSON(t, base(map[string]any{"due_date": "2027-01-04"})))
	path := "/api/tasks/" + strconv.FormatInt(task.ID, 10)
	assertErrorResponse(t, e.do(http.MethodPatch, path, `{"due_date":null,"due_date":"bukan-tanggal"}`, token, testOrigin), http.StatusBadRequest)
	rec := e.do(http.MethodPatch, path, `{"due_date":null,"due_date":"2027-03-04"}`, token, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("duplicate key valid status=%d body=%s", rec.Code, rec.Body.String())
	}
	got := decodeBody[struct {
		Item taskResponse `json:"item"`
	}](t, rec).Item
	if got.DueDate == nil || *got.DueDate != "2027-03-04" {
		t.Errorf("due_date=%v", got.DueDate)
	}
}
