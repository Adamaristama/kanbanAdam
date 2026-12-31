package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type seedChecklistItem struct {
	Title string
	Done  bool
}

type seedAttachment struct {
	Title string
	URL   string
}

type seedActivity struct {
	Kind string
	Body string
}

type seedTask struct {
	Title       string
	Description string
	Status      string
	Priority    string
	StartDate   string
	DueDate     string
	Position    int32
	Labels      []string
	Checklist   []seedChecklistItem
	Attachments []seedAttachment
	Activities  []seedActivity
	Archived    bool
}

type seedLabel struct {
	Name  string
	Color string
}

var seedLabels = []seedLabel{
	{"Backend", "blue"},
	{"UI/UX", "purple"},
	{"Rilis", "teal"},
	{"Penting", "red"},
	{"Dokumentasi", "slate"},
}

type seedCardTemplate struct {
	Name         string
	DefaultTitle string
	Description  string
	Priority     string
	Checklist    []string
}

var seedCardTemplates = []seedCardTemplate{
	{
		Name:         "Onboarding Klien Baru",
		DefaultTitle: "Onboarding klien: [Nama Klien]",
		Description:  "Langkah awal menyiapkan akses dan materi untuk klien baru.",
		Priority:     "tinggi",
		Checklist: []string{
			"Kumpulkan data kontak dan penanggung jawab klien",
			"Buat akses workspace dan undang tim klien",
			"Kirim paket dokumen sambutan",
			"Jadwalkan sesi serah terima awal",
		},
	},
	{
		Name:         "Checklist Rilis Fitur",
		DefaultTitle: "Rilis fitur: [Nama Fitur]",
		Description:  "Daftar periksa sebelum fitur baru dirilis ke pengguna.",
		Priority:     "sedang",
		Checklist: []string{
			"Pastikan pengujian manual lulus",
			"Siapkan catatan rilis",
			"Cek cadangan basis data",
			"Pantau metrik setelah rilis",
			"Umumkan rilis ke tim terkait",
		},
	},
	{
		Name:         "Tindak Lanjut Tagihan",
		DefaultTitle: "Follow-up pembayaran termin",
		Description:  "Langkah menindaklanjuti tagihan yang belum dibayar.",
		Priority:     "sedang",
		Checklist: []string{
			"Kirim pengingat tagihan",
			"Konfirmasi status pembayaran",
			"Catat bukti pembayaran",
		},
	},
}

// seedTasks is the fixed synthetic Indonesian dataset: 8 active tasks plus 1
// archived task in Pribadi.
var seedTasks = []seedTask{
	{
		Title:       "Susun jadwal rilis mingguan",
		Description: "Samakan urutan pekerjaan dan tenggat tim untuk minggu ini.",
		Status:      "belum",
		Priority:    "tinggi",
		StartDate:   "2026-12-29",
		DueDate:     "2027-01-04",
		Position:    10,
		Labels:      []string{"Backend", "Penting"},
		Checklist: []seedChecklistItem{
			{"Kumpulkan agenda", true},
			{"Tentukan pemilik tugas", true},
			{"Cek tanggal rilis", false},
			{"Siapkan ruang rapat", false},
			{"Kirim ringkasan", false},
		},
		Attachments: []seedAttachment{
			{"Dokumen acuan rilis", "https://example.com/jadwal-rilis"},
		},
		Activities: []seedActivity{
			{"comment", "Catatan: cek ulang jadwal tim."},
		},
	},
	{
		Title:       "Rapikan catatan rapat desain",
		Description: "Ringkas keputusan dan tindak lanjut dari pertemuan terakhir.",
		Status:      "belum",
		Priority:    "sedang",
		StartDate:   "2026-12-30",
		DueDate:     "2027-01-06",
		Position:    20,
		Labels:      []string{"UI/UX"},
		Activities: []seedActivity{
			{"comment", "Rapat desain perlu dijadwalkan ulang."},
		},
	},
	{
		Title:       "Cek daftar belanja bulanan",
		Description: "Bandingkan stok dapur dengan kebutuhan akhir bulan.",
		Status:      "belum",
		Priority:    "rendah",
		StartDate:   "2026-12-28",
		DueDate:     "2026-12-29",
		Position:    30,
		Labels:      []string{"Rilis"},
	},
	{
		Title:       "Bayar tagihan listrik rumah",
		Description: "Pastikan pembayaran selesai sebelum tanggal jatuh tempo.",
		Status:      "berjalan",
		Priority:    "tinggi",
		StartDate:   "2026-12-20",
		DueDate:     "2026-12-31",
		Position:    10,
		Labels:      []string{"Penting", "Rilis"},
		Activities: []seedActivity{
			{"system", "Kolom diubah dari Belum ke Berjalan"},
		},
	},
	{
		Title:       "Perbarui cadangan dokumen lokal",
		Description: "Salin berkas penting ke drive cadangan dan cek hasilnya.",
		Status:      "berjalan",
		Priority:    "sedang",
		StartDate:   "2026-12-29",
		DueDate:     "2027-01-03",
		Position:    20,
		Labels:      []string{"Dokumentasi"},
	},
	{
		Title:       "Rencanakan jadwal olahraga",
		Description: "Atur tiga sesi ringan untuk pekan depan.",
		Status:      "berjalan",
		Priority:    "rendah",
		StartDate:   "2026-12-30",
		DueDate:     "2027-01-09",
		Position:    30,
		Labels:      []string{"Rilis"},
	},
	{
		Title:       "Arsipkan kuitansi bulan lalu",
		Description: "Kelompokkan bukti pengeluaran dan simpan dalam satu folder.",
		Status:      "selesai",
		Priority:    "sedang",
		StartDate:   "2026-12-01",
		DueDate:     "2026-12-30",
		Position:    10,
		Labels:      []string{"Dokumentasi"},
	},
	{
		Title:       "Kirim ulang ringkasan proyek",
		Description: "Teruskan catatan progres terbaru ke penerima yang belum menerima.",
		Status:      "selesai",
		Priority:    "tinggi",
		StartDate:   "2026-12-30",
		DueDate:     "2027-01-05",
		Position:    20,
		Labels:      []string{"Backend"},
	},
	{
		Title:       "Tinjau ulang arsip lama",
		Description: "Catatan lama yang sudah tidak aktif di papan utama.",
		Status:      "selesai",
		Priority:    "rendah",
		StartDate:   "2026-12-01",
		DueDate:     "2026-12-15",
		Position:    10,
		Labels:      []string{"Dokumentasi"},
		Activities: []seedActivity{
			{"system", "Tugas diarsipkan"},
		},
		Archived: true,
	},
}

func seedColumnName(status string) string {
	switch status {
	case "belum":
		return "Belum"
	case "berjalan":
		return "Berjalan"
	case "selesai":
		return "Selesai"
	}
	return ""
}

// Seed ensures the default workspaces exist and inserts the fixed synthetic
// v1.2 dataset into Pribadi only when the tasks table is empty.
// It returns the number of inserted tasks (0 when skipped).
func Seed(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	if err := EnsureDefaults(ctx, pool); err != nil {
		return 0, fmt.Errorf("pastikan default seed: %w", err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("mulai transaksi seed: %w", err)
	}
	defer tx.Rollback(ctx)

	q := New(tx)
	templateCount, err := q.CountCardTemplates(ctx)
	if err != nil {
		return 0, fmt.Errorf("hitung card_templates: %w", err)
	}
	if templateCount == 0 {
		for _, t := range seedCardTemplates {
			checklist, err := json.Marshal(t.Checklist)
			if err != nil {
				return 0, fmt.Errorf("marshal checklist template seed %s: %w", t.Name, err)
			}
			if _, err := q.CreateCardTemplate(ctx, CreateCardTemplateParams{
				Name:           t.Name,
				DefaultTitle:   t.DefaultTitle,
				Description:    t.Description,
				Priority:       t.Priority,
				ChecklistItems: checklist,
			}); err != nil {
				return 0, fmt.Errorf("sisip template kartu seed %s: %w", t.Name, err)
			}
		}
	}
	pribadiID, err := q.GetWorkspaceByNameLower(ctx, "Pribadi")
	if errors.Is(err, pgx.ErrNoRows) {
		pribadiID, err = q.GetDefaultWorkspace(ctx)
	}
	if err != nil {
		return 0, fmt.Errorf("cari workspace tujuan seed: %w", err)
	}

	columnRows, err := q.ListColumnsByWorkspace(ctx, pribadiID)
	if err != nil {
		return 0, fmt.Errorf("baca kolom seed: %w", err)
	}
	columnIDs := make(map[string]int64, len(columnRows))
	for _, c := range columnRows {
		columnIDs[c.Name] = c.ID
	}
	fallbackColumnID := int64(0)
	if len(columnRows) > 0 {
		fallbackColumnID = columnRows[0].ID
	}
	if len(columnRows) == 0 {
		return 0, errors.New("workspace tujuan seed tidak memiliki kolom")
	}

	existingLabels, err := q.ListLabelsByWorkspace(ctx, pribadiID)
	if err != nil {
		return 0, fmt.Errorf("baca label seed: %w", err)
	}
	labelIDs := make(map[string]int64, len(seedLabels))
	for _, l := range existingLabels {
		labelIDs[l.Name] = l.ID
	}
	if len(existingLabels) == 0 {
		for _, l := range seedLabels {
			label, err := q.UpsertLabel(ctx, UpsertLabelParams{
				WorkspaceID: pribadiID,
				Name:        l.Name,
				ColorToken:  l.Color,
			})
			if err != nil {
				return 0, fmt.Errorf("sisip label seed %s: %w", l.Name, err)
			}
			labelIDs[l.Name] = label.ID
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

	for _, t := range seedTasks {
		startDate, err := time.Parse("2006-01-02", t.StartDate)
		if err != nil {
			return 0, fmt.Errorf("start_date seed tidak valid: %w", err)
		}
		dueDate, err := time.Parse("2006-01-02", t.DueDate)
		if err != nil {
			return 0, fmt.Errorf("due_date seed tidak valid: %w", err)
		}
		columnID := columnIDs[seedColumnName(t.Status)]
		if columnID == 0 {
			columnID = fallbackColumnID
		}
		task, err := q.CreateTask(ctx, CreateTaskParams{
			WorkspaceID: pribadiID,
			Title:       t.Title,
			Description: t.Description,
			ColumnID:    columnID,
			Priority:    t.Priority,
			StartDate:   pgtype.Date{Time: startDate, Valid: true},
			DueDate:     pgtype.Date{Time: dueDate, Valid: true},
			Position:    t.Position,
		})
		if err != nil {
			return 0, fmt.Errorf("sisip seed: %w", err)
		}
		for _, labelName := range t.Labels {
			labelID, ok := labelIDs[labelName]
			if !ok {
				continue
			}
			if err := q.AddTaskLabel(ctx, AddTaskLabelParams{TaskID: task.ID, LabelID: labelID}); err != nil {
				return 0, fmt.Errorf("sisip label tugas seed: %w", err)
			}
		}
		for _, ci := range t.Checklist {
			item, err := q.CreateChecklistItem(ctx, CreateChecklistItemParams{TaskID: task.ID, Title: ci.Title})
			if err != nil {
				return 0, fmt.Errorf("sisip checklist seed: %w", err)
			}
			if ci.Done {
				if _, err := q.UpdateChecklistItem(ctx, UpdateChecklistItemParams{
					ID: item.ID, TaskID: task.ID, Title: ci.Title, IsDone: true,
				}); err != nil {
					return 0, fmt.Errorf("centang checklist seed: %w", err)
				}
			}
		}
		for _, a := range t.Attachments {
			if _, err := q.CreateAttachment(ctx, CreateAttachmentParams{TaskID: task.ID, Title: a.Title, Url: a.URL}); err != nil {
				return 0, fmt.Errorf("sisip attachment seed: %w", err)
			}
		}
		for _, a := range t.Activities {
			if _, err := q.CreateActivity(ctx, CreateActivityParams{TaskID: task.ID, Kind: a.Kind, Body: a.Body}); err != nil {
				return 0, fmt.Errorf("sisip aktivitas seed: %w", err)
			}
		}
		if t.Archived {
			if _, err := q.ArchiveTask(ctx, task.ID); err != nil {
				return 0, fmt.Errorf("arsipkan tugas seed: %w", err)
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit seed: %w", err)
	}
	return len(seedTasks), nil
}
