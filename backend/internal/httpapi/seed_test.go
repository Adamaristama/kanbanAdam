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
	if n1 != 8 {
		t.Errorf("seed 1 inserted=%d want=8", n1)
	}
	n2, err := db.Seed(ctx, testPool)
	if err != nil {
		t.Fatalf("seed 2: %v", err)
	}
	if n2 != 0 {
		t.Errorf("seed 2 inserted=%d want=0", n2)
	}
	if n := countRows(t, "tasks"); n != 8 {
		t.Errorf("jumlah tasks=%d want=8", n)
	}
	if n := countRows(t, "sessions"); n != 0 {
		t.Errorf("sessions=%d want=0", n)
	}

	// Migrasi ulang tidak menghapus data.
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("migrasi setelah seed: %v", err)
	}
	if n := countRows(t, "tasks"); n != 8 {
		t.Errorf("jumlah tasks setelah migrasi ulang=%d", n)
	}

	// Verifikasi isi tepat 8 tugas sintetis sesuai kontrak.
	token, _ := e.login()
	items := e.listTasks(token, "")
	type expected struct {
		title, desc, status, priority, due string
		pos                                int32
	}
	want := []expected{
		{"Susun jadwal rilis mingguan", "Samakan urutan pekerjaan dan tenggat tim untuk minggu ini.", "belum", "tinggi", "2027-01-04", 10},
		{"Rapikan catatan rapat desain", "Ringkas keputusan dan tindak lanjut dari pertemuan terakhir.", "belum", "sedang", "2027-01-06", 20},
		{"Cek daftar belanja bulanan", "Bandingkan stok dapur dengan kebutuhan akhir bulan.", "belum", "rendah", "2027-01-08", 30},
		{"Bayar tagihan listrik rumah", "Pastikan pembayaran selesai sebelum tanggal jatuh tempo.", "berjalan", "tinggi", "2026-12-31", 10},
		{"Perbarui cadangan dokumen lokal", "Salin berkas penting ke drive cadangan dan cek hasilnya.", "berjalan", "sedang", "2027-01-03", 20},
		{"Rencanakan jadwal olahraga", "Atur tiga sesi ringan untuk pekan depan.", "berjalan", "rendah", "2027-01-09", 30},
		{"Arsipkan kuitansi bulan lalu", "Kelompokkan bukti pengeluaran dan simpan dalam satu folder.", "selesai", "sedang", "2026-12-30", 10},
		{"Kirim ulang ringkasan proyek", "Teruskan catatan progres terbaru ke penerima yang belum menerima.", "selesai", "tinggi", "2027-01-05", 20},
	}
	if len(items) != len(want) {
		t.Fatalf("items=%d want=%d", len(items), len(want))
	}
	for i, w := range want {
		it := items[i]
		if it.Title != w.title || it.Description != w.desc || it.Status != w.status ||
			it.Priority != w.priority || it.Position != w.pos {
			t.Errorf("seed[%d] salah: %+v want=%+v", i, it, w)
		}
		if it.DueDate == nil || *it.DueDate != w.due {
			t.Errorf("seed[%d] due_date=%v want=%s", i, it.DueDate, w.due)
		}
	}
}

func TestSeedSkipsWhenTasksNotEmpty(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()

	token, _ := e.login()
	created := e.createTask(token, `{"title":"Tugas Kustom","status":"belum","priority":"rendah"}`)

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
