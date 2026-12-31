package httpapi

import (
	"context"
	"testing"

	"kanbanboard/internal/db"
	"kanbanboard/migrations"
)

func TestSeedIdempotentAndMigration(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()

	// Migrasi idempoten dijalankan dua kali.
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 1: %v", err)
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi 2: %v", err)
	}

	n1, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 1: %v", err)
	}
	if n1 != 9 {
		t.Errorf("seed 1 inserted=%d want=9", n1)
	}
	n2, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 2: %v", err)
	}
	if n2 != 0 {
		t.Errorf("seed 2 inserted=%d want=0", n2)
	}
	if n := countRows(t, "tasks"); n != 9 {
		t.Errorf("jumlah tasks=%d want=9", n)
	}
	if n := countRows(t, "labels"); n != 5 {
		t.Errorf("jumlah labels=%d want=5", n)
	}
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("sessions=%d want=0", n)
	}

	// Migrasi ulang tidak menghapus data.
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi setelah seed: %v", err)
	}
	if n := countRows(t, "tasks"); n != 9 {
		t.Errorf("jumlah tasks setelah migrasi ulang=%d", n)
	}

	// Verifikasi 8 tugas aktif sintetis sesuai kontrak.
	token, _ := e.login()
	items := e.listTasks(token, "")
	type expected struct {
		title, desc, columnName, priority, start, due string
		isDone                                        bool
		pos                                           int32
	}
	want := []expected{
		{"Susun jadwal rilis mingguan", "Samakan urutan pekerjaan dan tenggat tim untuk minggu ini.", "Belum", "tinggi", "2026-12-29", "2027-01-04", false, 10},
		{"Rapikan catatan rapat desain", "Ringkas keputusan dan tindak lanjut dari pertemuan terakhir.", "Belum", "sedang", "2026-12-30", "2027-01-06", false, 20},
		{"Cek daftar belanja bulanan", "Bandingkan stok dapur dengan kebutuhan akhir bulan.", "Belum", "rendah", "2026-12-28", "2026-12-29", false, 30},
		{"Bayar tagihan listrik rumah", "Pastikan pembayaran selesai sebelum tanggal jatuh tempo.", "Berjalan", "tinggi", "2026-12-20", "2026-12-31", false, 10},
		{"Perbarui cadangan dokumen lokal", "Salin berkas penting ke drive cadangan dan cek hasilnya.", "Berjalan", "sedang", "2026-12-29", "2027-01-03", false, 20},
		{"Rencanakan jadwal olahraga", "Atur tiga sesi ringan untuk pekan depan.", "Berjalan", "rendah", "2026-12-30", "2027-01-09", false, 30},
		{"Arsipkan kuitansi bulan lalu", "Kelompokkan bukti pengeluaran dan simpan dalam satu folder.", "Selesai", "sedang", "2026-12-01", "2026-12-30", true, 10},
		{"Kirim ulang ringkasan proyek", "Teruskan catatan progres terbaru ke penerima yang belum menerima.", "Selesai", "tinggi", "2026-12-30", "2027-01-05", true, 20},
	}
	if len(items) != len(want) {
		t.Fatalf("items aktif=%d want=%d", len(items), len(want))
	}
	for i, w := range want {
		it := items[i]
		if it.Title != w.title || it.Description != w.desc || it.ColumnName != w.columnName ||
			it.ColumnIsDone != w.isDone || it.ColumnID == 0 ||
			it.Priority != w.priority || it.Position != w.pos {
			t.Errorf("seed[%d] salah: %+v want=%+v", i, it, w)
		}
		if it.StartDate == nil || *it.StartDate != w.start {
			t.Errorf("seed[%d] start_date=%v want=%s", i, it.StartDate, w.start)
		}
		if it.DueDate == nil || *it.DueDate != w.due {
			t.Errorf("seed[%d] due_date=%v want=%s", i, it.DueDate, w.due)
		}
	}
	// Tugas pertama punya label, checklist 2/5, attachment, dan komentar.
	first := items[0]
	if len(first.Labels) != 2 || first.ChecklistDone != 2 || first.ChecklistTotal != 5 ||
		first.AttachmentCount != 1 || first.CommentCount != 1 {
		t.Errorf("ringkasan seed[0] salah: %+v", first)
	}

	// Tugas terarsip muncul saat archived=true dan archived_count workspace 1.
	archived := e.listTasks(token, "?archived=true")
	if len(archived) != 1 || archived[0].ArchivedAt == nil || archived[0].Title != "Tinjau ulang arsip lama" {
		t.Errorf("seed arsip=%+v", archived)
	}
	ws := e.listWorkspaces(token)
	if len(ws) != 2 || ws[0].TaskCount != 8 || ws[0].ArchivedCount != 1 || ws[1].TaskCount != 0 || ws[1].ArchivedCount != 0 {
		t.Errorf("workspace seed=%+v", ws)
	}
}

func TestSeedSkipsWhenTasksNotEmpty(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()

	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	created := e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas Kustom", "column_id": belum, "priority": "rendah"}))

	n, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	if n != 0 {
		t.Errorf("seed pada tabel non-kosong inserted=%d want=0", n)
	}
	if count := countRows(t, "tasks"); count != 1 {
		t.Errorf("jumlah tasks=%d want=1", count)
	}
	items := e.listTasks(token, "")
	if len(items) != 1 || items[0].ID != created.ID || items[0].Title != "Tugas Kustom" {
		t.Errorf("data kustom berubah: %+v", items)
	}
}

func TestSeedUpgradesLabelsOnlyWhenWorkspaceHasNone(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	token, _ := e.login()
	belum := e.defaultColumnID(token, 1, "Belum")
	// Simulasikan DB v1.1: sudah ada task, belum ada label.
	_ = e.createTask(token, mustJSON(t, map[string]any{"title": "Tugas lama", "column_id": belum, "priority": "sedang"}))

	n, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed upgrade: %v", err)
	}
	if n != 0 {
		t.Errorf("seed saat tasks ada inserted=%d want=0", n)
	}
	if got := countRows(t, "labels"); got != 5 {
		t.Errorf("label setelah upgrade=%d want=5", got)
	}
	if got := countRows(t, "tasks"); got != 1 {
		t.Errorf("task setelah upgrade=%d want=1", got)
	}
	// Idempoten saat sudah ada label.
	if _, err := db.Seed(ctx, testPool); err != nil {
		t.Fatalf("seed ulang: %v", err)
	}
	if got := countRows(t, "labels"); got != 5 {
		t.Errorf("label setelah seed ulang=%d want=5", got)
	}
	// User menghapus satu label: seed ulang tidak boleh merecreate karena >=1 label.
	if _, err := testPool.Exec(ctx, "DELETE FROM labels WHERE id = (SELECT min(id) FROM labels)"); err != nil {
		t.Fatalf("hapus label: %v", err)
	}
	if _, err := db.Seed(ctx, testPool); err != nil {
		t.Fatalf("seed setelah hapus label: %v", err)
	}
	if got := countRows(t, "labels"); got != 4 {
		t.Errorf("label setelah hapus+seed=%d want=4", got)
	}
}
