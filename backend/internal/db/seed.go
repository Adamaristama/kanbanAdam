package db

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type seedTask struct {
	Title       string
	Description string
	Status      string
	Priority    string
	DueDate     string
	Position    int32
}

// seedTasks is the fixed synthetic Indonesian dataset (8 tasks).
var seedTasks = []seedTask{
	{"Susun jadwal rilis mingguan", "Samakan urutan pekerjaan dan tenggat tim untuk minggu ini.", "belum", "tinggi", "2027-01-04", 10},
	{"Rapikan catatan rapat desain", "Ringkas keputusan dan tindak lanjut dari pertemuan terakhir.", "belum", "sedang", "2027-01-06", 20},
	{"Cek daftar belanja bulanan", "Bandingkan stok dapur dengan kebutuhan akhir bulan.", "belum", "rendah", "2027-01-08", 30},
	{"Bayar tagihan listrik rumah", "Pastikan pembayaran selesai sebelum tanggal jatuh tempo.", "berjalan", "tinggi", "2026-12-31", 10},
	{"Perbarui cadangan dokumen lokal", "Salin berkas penting ke drive cadangan dan cek hasilnya.", "berjalan", "sedang", "2027-01-03", 20},
	{"Rencanakan jadwal olahraga", "Atur tiga sesi ringan untuk pekan depan.", "berjalan", "rendah", "2027-01-09", 30},
	{"Arsipkan kuitansi bulan lalu", "Kelompokkan bukti pengeluaran dan simpan dalam satu folder.", "selesai", "sedang", "2026-12-30", 10},
	{"Kirim ulang ringkasan proyek", "Teruskan catatan progres terbaru ke penerima yang belum menerima.", "selesai", "tinggi", "2027-01-05", 20},
}

// Seed ensures the default workspaces exist and inserts the fixed synthetic
// tasks into Pribadi only when the tasks table is empty.
// It returns the number of inserted rows (0 when skipped).
func Seed(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("mulai transaksi seed: %w", err)
	}
	defer tx.Rollback(ctx)

	q := New(tx)
	wsCount, err := q.CountWorkspaces(ctx)
	if err != nil {
		return 0, fmt.Errorf("hitung workspaces: %w", err)
	}
	if wsCount == 0 {
		if err := q.EnsureDefaultWorkspaces(ctx); err != nil {
			return 0, fmt.Errorf("pastikan workspace default: %w", err)
		}
	}
	count, err := q.CountTasks(ctx)
	if err != nil {
		return 0, fmt.Errorf("hitung tasks: %w", err)
	}
	if count > 0 {
		if err := tx.Commit(ctx); err != nil {
			return 0, fmt.Errorf("commit seed: %w", err)
		}
		return 0, nil
	}

	pribadiID, err := q.GetWorkspaceByNameLower(ctx, "Pribadi")
	if errors.Is(err, pgx.ErrNoRows) {
		pribadiID, err = q.GetDefaultWorkspace(ctx)
	}
	if err != nil {
		return 0, fmt.Errorf("cari workspace tujuan seed: %w", err)
	}
	for _, t := range seedTasks {
		d, err := time.Parse("2006-01-02", t.DueDate)
		if err != nil {
			return 0, fmt.Errorf("tanggal seed tidak valid: %w", err)
		}
		_, err = q.CreateTask(ctx, CreateTaskParams{
			WorkspaceID: pribadiID,
			Title:       t.Title,
			Description: t.Description,
			Status:      t.Status,
			Priority:    t.Priority,
			DueDate:     pgtype.Date{Time: d, Valid: true},
			Position:    t.Position,
		})
		if err != nil {
			return 0, fmt.Errorf("sisip seed: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit seed: %w", err)
	}
	return len(seedTasks), nil
}
