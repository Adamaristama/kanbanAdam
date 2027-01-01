package httpapi

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestArchiveColumnTasksBatch(t *testing.T) {
	e := newTestEnv(t)
	cookie, _ := e.login()
	ws1, _, colBelum, colDone, _ := seedTwoWorkspaces(t, e)
	today := "2026-01-02"
	a := mustCreateTask(t, e, cookie, ws1, colDone, "Kartu Selesai A", "sedang", today)
	b := mustCreateTask(t, e, cookie, ws1, colDone, "Kartu Selesai B", "tinggi", today)
	_ = a
	_ = b

	// kolom non-is_done -> 409
	rec := e.do(http.MethodPost, fmt.Sprintf("/api/columns/%d/archive-tasks", colBelum), "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusConflict)

	// kolom selesai -> 200 archived_count=2
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/columns/%d/archive-tasks", colDone), "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive-tasks status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		ArchivedCount int   `json:"archived_count"`
		ColumnID      int64 `json:"column_id"`
	}
	decodeBodyInto(t, rec, &out)
	if out.ArchivedCount != 2 || out.ColumnID != colDone {
		t.Errorf("out=%+v", out)
	}
	// auto-log per kartu
	var n int
	if err := testPool.QueryRow(t.Context(), "SELECT count(*) FROM task_activities WHERE kind='system' AND body='Tugas diarsipkan (arsip massal kolom selesai)'").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Errorf("auto-log=%d want 2", n)
	}
	// 0 kartu -> tetap 200 count 0
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/columns/%d/archive-tasks", colDone), "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive kosong status=%d", rec.Code)
	}
	decodeBodyInto(t, rec, &struct {
		ArchivedCount int `json:"archived_count"`
	}{})
	// 404
	rec = e.do(http.MethodPost, "/api/columns/999999/archive-tasks", "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusNotFound)
	// 400 id invalid
	rec = e.do(http.MethodPost, "/api/columns/abc/archive-tasks", "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusBadRequest)
}

func TestDuplicateTaskCopiesEverything(t *testing.T) {
	e := newTestEnv(t)
	cookie, _ := e.login()
	ws1, _, col1, _, _ := seedTwoWorkspaces(t, e)
	srcID := mustCreateTask(t, e, cookie, ws1, col1, "Kartu Sumber Uji", "tinggi", "2026-01-05")
	// label
	labelID := mustLabel(t, e, cookie, ws1)
	rec := e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d", srcID),
		fmt.Sprintf(`{"label_ids":[%d]}`, labelID), cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch label status=%d body=%s", rec.Code, rec.Body.String())
	}
	// checklist 1 done + 1 belum
	mustChecklist(t, e, cookie, srcID, "Item Satu", true)
	mustChecklist(t, e, cookie, srcID, "Item Dua", false)
	// attachment + komentar lama
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/attachments", srcID),
		`{"title":"Dok Uji","url":"https://contoh.example/dok"}`, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("attachment status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/activities", srcID),
		`{"body":"komentar lama tidak boleh tersalin"}`, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("komentar status=%d body=%s", rec.Code, rec.Body.String())
	}
	// custom field value
	fieldID := mustCustomField(t, e, cookie, ws1)
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", srcID),
		fmt.Sprintf(`{"values":[{"field_id":%d,"value":"isi-uji"}]}`, fieldID), cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("custom field status=%d body=%s", rec.Code, rec.Body.String())
	}

	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/duplicate", srcID), "", cookie, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("duplicate status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Item struct {
			ID     int64  `json:"id"`
			Title  string `json:"title"`
			Labels []struct {
				ID int64 `json:"id"`
			} `json:"labels"`
			Checklist []struct {
				Title  string `json:"title"`
				IsDone bool   `json:"is_done"`
			} `json:"checklist"`
			Attachments []struct {
				URL string `json:"url"`
			} `json:"attachments"`
			Activities []struct {
				Kind string `json:"kind"`
				Body string `json:"body"`
			} `json:"activities"`
			CustomFieldValues []struct {
				FieldID int64  `json:"field_id"`
				Value   string `json:"value"`
			} `json:"custom_field_values"`
		} `json:"item"`
	}
	decodeBodyInto(t, rec, &out)
	it := out.Item
	if it.ID == 0 || it.ID == srcID {
		t.Fatalf("id duplikat salah: %d src=%d", it.ID, srcID)
	}
	if it.Title != "Kartu Sumber Uji (Salinan)" {
		t.Errorf("title=%q", it.Title)
	}
	if len(it.Labels) != 1 || it.Labels[0].ID != labelID {
		t.Errorf("labels=%+v", it.Labels)
	}
	if len(it.Checklist) != 2 {
		t.Fatalf("checklist=%+v", it.Checklist)
	}
	for _, c := range it.Checklist {
		if c.IsDone {
			t.Errorf("checklist duplikat harus is_done=false: %+v", c)
		}
	}
	if len(it.Attachments) != 1 {
		t.Errorf("attachments=%+v", it.Attachments)
	}
	foundCF := false
	for _, v := range it.CustomFieldValues {
		if v.FieldID == fieldID && v.Value == "isi-uji" {
			foundCF = true
		}
	}
	if !foundCF {
		t.Errorf("custom field tidak tersalin: %+v", it.CustomFieldValues)
	}
	// nol komentar lama; hanya 1 auto-log system duplikat
	for _, a := range it.Activities {
		if strings.Contains(a.Body, "komentar lama") {
			t.Errorf("komentar lama tersalin: %+v", a)
		}
	}
	if len(it.Activities) != 1 || it.Activities[0].Kind != "system" || !strings.Contains(it.Activities[0].Body, fmt.Sprintf("Diduplikasi dari kartu #%d", srcID)) {
		t.Errorf("activities=%+v", it.Activities)
	}

	// judul panjang terpotong aman 160 rune
	longTitle := strings.Repeat("a", 160)
	longID := mustCreateTask(t, e, cookie, ws1, col1, longTitle, "sedang", "2026-01-05")
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/duplicate", longID), "", cookie, testOrigin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("duplicate panjang status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out2 struct {
		Item struct {
			Title string `json:"title"`
		} `json:"item"`
	}
	decodeBodyInto(t, rec, &out2)
	if n := len([]rune(out2.Item.Title)); n != 160 {
		t.Errorf("judul terpotong runes=%d want 160 title=%q", n, out2.Item.Title)
	}
	if !strings.HasSuffix(out2.Item.Title, " (Salinan)") {
		t.Errorf("judul duplikat harus berakhiran sufiks penuh: %q", out2.Item.Title)
	}
	if want := strings.Repeat("a", 160-len(" (Salinan)")) + " (Salinan)"; out2.Item.Title != want {
		t.Errorf("judul duplikat=%q want=%q", out2.Item.Title, want)
	}

	// arsip -> 409
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/archive", longID), "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive status=%d", rec.Code)
	}
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/duplicate", longID), "", cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusConflict)
}

func TestTransferTaskAcrossWorkspaces(t *testing.T) {
	e := newTestEnv(t)
	cookie, _ := e.login()
	ws1, ws2, col1, _, col2 := seedTwoWorkspaces(t, e)
	srcID := mustCreateTask(t, e, cookie, ws1, col1, "Kartu Pindah Uji", "sedang", "2026-01-06")
	labelID := mustLabel(t, e, cookie, ws1)
	rec := e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d", srcID),
		fmt.Sprintf(`{"label_ids":[%d]}`, labelID), cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("label status=%d", rec.Code)
	}
	fieldID := mustCustomField(t, e, cookie, ws1)
	rec = e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/custom-fields", srcID),
		fmt.Sprintf(`{"values":[{"field_id":%d,"value":"nilai"}]}`, fieldID), cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("cf status=%d body=%s", rec.Code, rec.Body.String())
	}
	mustChecklist(t, e, cookie, srcID, "Tetap Ada", false)
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/activities", srcID), `{"body":"komentar tetap"}`, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("komentar status=%d", rec.Code)
	}
	// kartu lain di kolom asal (untuk re-index)
	otherID := mustCreateTask(t, e, cookie, ws1, col1, "Kartu Tetap Uji", "rendah", "2026-01-07")

	// negatif: workspace sama -> 400
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/transfer", srcID),
		fmt.Sprintf(`{"target_workspace_id":%d,"target_column_id":%d}`, ws1, col1), cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusBadRequest)
	// negatif: kolom lintas workspace -> 400
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/transfer", srcID),
		fmt.Sprintf(`{"target_workspace_id":%d,"target_column_id":%d}`, ws2, col1), cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusBadRequest)

	// positif
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/transfer", srcID),
		fmt.Sprintf(`{"target_workspace_id":%d,"target_column_id":%d}`, ws2, col2), cookie, testOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("transfer status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Item struct {
			ID          int64 `json:"id"`
			WorkspaceID int64 `json:"workspace_id"`
			ColumnID    int64 `json:"column_id"`
			Labels      []any `json:"labels"`
			Checklist   []struct {
				Title string `json:"title"`
			} `json:"checklist"`
			Activities []struct {
				Body string `json:"body"`
			} `json:"activities"`
		} `json:"item"`
		ClearedLabels       int64 `json:"cleared_labels"`
		ClearedCustomFields int64 `json:"cleared_custom_fields"`
	}
	decodeBodyInto(t, rec, &out)
	if out.Item.WorkspaceID != ws2 || out.Item.ColumnID != col2 {
		t.Errorf("pindah salah: %+v", out.Item)
	}
	if out.ClearedLabels != 1 || out.ClearedCustomFields != 1 {
		t.Errorf("cleared labels=%d cf=%d want 1/1", out.ClearedLabels, out.ClearedCustomFields)
	}
	if len(out.Item.Labels) != 0 {
		t.Errorf("label harus lepas: %+v", out.Item.Labels)
	}
	if len(out.Item.Checklist) != 1 {
		t.Errorf("checklist harus dipertahankan: %+v", out.Item.Checklist)
	}
	bodies := ""
	for _, a := range out.Item.Activities {
		bodies += a.Body + "\n"
	}
	if !strings.Contains(bodies, "komentar tetap") {
		t.Errorf("komentar harus dipertahankan: %s", bodies)
	}
	if !strings.Contains(bodies, "Dipindahkan dari workspace Pribadi") {
		t.Errorf("auto-log transfer tidak ada: %s", bodies)
	}
	// re-index kolom asal: otherID tetap ada; posisi kolom asal terurut rapat (cek via GET tasks)
	task, err := e.srv.queries.GetTask(t.Context(), otherID)
	if err != nil {
		t.Fatal(err)
	}
	if task.ColumnID != col1 {
		t.Errorf("kartu lain berpindah salah column=%d", task.ColumnID)
	}
	// re-index kolom asal: kartu tersisa terurut rapat mulai 10
	srcRows, err := e.srv.queries.ListActiveTasksByColumnForUpdate(t.Context(), col1)
	if err != nil {
		t.Fatal(err)
	}
	for i, row := range srcRows {
		if row.Position != int32((i+1)*10) {
			t.Errorf("re-index kolom asal baris %d: id=%d position=%d want %d", i, row.ID, row.Position, (i+1)*10)
		}
	}
	if len(srcRows) == 0 || srcRows[0].ID != otherID {
		t.Errorf("kartu tersisa harus %d di posisi pertama, rows=%+v", otherID, srcRows)
	}

	// arsip -> 409
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/archive", srcID), "", cookie, testOrigin)
	if rec.Code != http.StatusOK {
		// srcID sekarang di ws2; archive handler tidak membatasi workspace, harus OK
		t.Fatalf("archive transferred status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/transfer", srcID),
		fmt.Sprintf(`{"target_workspace_id":%d,"target_column_id":%d}`, ws1, col1), cookie, testOrigin)
	assertErrorResponse(t, rec, http.StatusConflict)
}

func mustLabel(t *testing.T, e *testEnv, cookie string, wsID int64) int64 {
	t.Helper()
	rec := e.do(http.MethodPost, fmt.Sprintf("/api/workspaces/%d/labels", wsID),
		`{"name":"Label Uji","color_token":"blue"}`, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("create label status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Item struct {
			ID int64 `json:"id"`
		} `json:"item"`
	}
	decodeBodyInto(t, rec, &out)
	return out.Item.ID
}

func mustChecklist(t *testing.T, e *testEnv, cookie string, taskID int64, title string, done bool) {
	t.Helper()
	rec := e.do(http.MethodPost, fmt.Sprintf("/api/tasks/%d/checklist", taskID),
		fmt.Sprintf(`{"title":%q}`, title), cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("checklist create status=%d body=%s", rec.Code, rec.Body.String())
	}
	if done {
		var out struct {
			Item struct {
				ID int64 `json:"id"`
			} `json:"item"`
		}
		decodeBodyInto(t, rec, &out)
		rec2 := e.do(http.MethodPatch, fmt.Sprintf("/api/tasks/%d/checklist/%d", taskID, out.Item.ID),
			`{"is_done":true}`, cookie, testOrigin)
		if rec2.Code != http.StatusOK {
			t.Fatalf("checklist done status=%d body=%s", rec2.Code, rec2.Body.String())
		}
	}
}

func mustCustomField(t *testing.T, e *testEnv, cookie string, wsID int64) int64 {
	t.Helper()
	rec := e.do(http.MethodPost, fmt.Sprintf("/api/workspaces/%d/custom-fields", wsID),
		`{"name":"Field Uji","field_type":"teks"}`, cookie, testOrigin)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("custom field status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Item struct {
			ID int64 `json:"id"`
		} `json:"item"`
	}
	decodeBodyInto(t, rec, &out)
	return out.Item.ID
}
