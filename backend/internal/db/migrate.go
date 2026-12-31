package db

import (
	"context"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Migrate applies all .sql files in fsys in lexical order, recording each
// applied file in schema_migrations. Files that are already recorded are
// skipped, so a database upgraded from v1.2 (001..003 without the tracker)
// applies 001..003 idempotently once and then records them.
func Migrate(ctx context.Context, pool *pgxpool.Pool, fsys fs.FS) error {
	if _, err := pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		filename TEXT PRIMARY KEY,
		applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
	)`); err != nil {
		return fmt.Errorf("siapkan schema_migrations: %w", err)
	}

	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		return fmt.Errorf("baca direktori migrasi: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		names = append(names, e.Name())
	}
	sort.Strings(names)

	for _, name := range names {
		var applied bool
		if err := pool.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = $1)`, name,
		).Scan(&applied); err != nil {
			return fmt.Errorf("cek migrasi %s: %w", name, err)
		}
		if applied {
			continue
		}
		data, err := fs.ReadFile(fsys, name)
		if err != nil {
			return fmt.Errorf("baca migrasi %s: %w", name, err)
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return fmt.Errorf("mulai transaksi migrasi %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, string(data)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("jalankan migrasi %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO schema_migrations (filename) VALUES ($1)`, name,
		); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("catat migrasi %s: %w", name, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit migrasi %s: %w", name, err)
		}
	}
	return nil
}

// EnsureDefaults idempotently guarantees the default workspaces exist (when
// the table is empty) and that every workspace without columns receives the
// three default columns.
func EnsureDefaults(ctx context.Context, pool *pgxpool.Pool) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("mulai transaksi ensure defaults: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `INSERT INTO workspaces (name)
		SELECT v.name FROM (VALUES ('Pribadi'), ('Pekerjaan')) AS v(name)
		WHERE NOT EXISTS (SELECT 1 FROM workspaces)`); err != nil {
		return fmt.Errorf("pastikan workspace default: %w", err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_columns (workspace_id, name, position, is_done)
		SELECT w.id, d.name, d.position, d.is_done
		FROM workspaces w
		CROSS JOIN (
			VALUES
				('Belum', 10, false),
				('Berjalan', 20, false),
				('Selesai', 30, true)
		) AS d(name, position, is_done)
		WHERE NOT EXISTS (
			SELECT 1 FROM workspace_columns wc WHERE wc.workspace_id = w.id
		)`); err != nil {
		return fmt.Errorf("pastikan kolom default: %w", err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_templates (name, is_builtin, columns_json, custom_fields_json)
		SELECT v.name, true, v.columns_json, v.custom_fields_json
		FROM (
			VALUES
				('Kanban Dasar', '[{"name":"Belum","is_done":false},{"name":"Berjalan","is_done":false},{"name":"Selesai","is_done":true}]'::jsonb, '[]'::jsonb),
				('Proyek Klien', '[{"name":"Masuk","is_done":false},{"name":"Dikerjakan","is_done":false},{"name":"Menunggu Klien","is_done":false},{"name":"Selesai","is_done":true}]'::jsonb, '[{"name":"Klien","field_type":"teks","prefix":"","options":[],"show_on_card":true},{"name":"Nilai Proyek","field_type":"angka","prefix":"Rp","options":[],"show_on_card":true},{"name":"Status Pembayaran","field_type":"pilihan","prefix":"","options":["Belum Bayar","DP","Lunas"],"show_on_card":true},{"name":"Nomor WhatsApp","field_type":"teks","prefix":"","options":[],"show_on_card":false},{"name":"Tanggal Kickoff","field_type":"tanggal","prefix":"","options":[],"show_on_card":false},{"name":"Kontrak Ditandatangani","field_type":"checkbox","prefix":"","options":[],"show_on_card":false}]'::jsonb),
				('Produksi Konten', '[{"name":"Ide","is_done":false},{"name":"Naskah","is_done":false},{"name":"Produksi","is_done":false},{"name":"Tayang","is_done":true}]'::jsonb, '[{"name":"Kanal","field_type":"pilihan","prefix":"","options":["Blog","Video","Media Sosial"],"show_on_card":true},{"name":"Jadwal Tayang","field_type":"tanggal","prefix":"","options":[],"show_on_card":true}]'::jsonb)
		) AS v(name, columns_json, custom_fields_json)
		WHERE NOT EXISTS (
			SELECT 1 FROM workspace_templates wt WHERE lower(wt.name) = lower(v.name)
		)`); err != nil {
		return fmt.Errorf("pastikan template workspace bawaan: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE workspace_templates
		SET custom_fields_json = v.custom_fields_json,
		    updated_at = now()
		FROM (
			VALUES
				('Kanban Dasar', '[]'::jsonb),
				('Proyek Klien', '[{"name":"Klien","field_type":"teks","prefix":"","options":[],"show_on_card":true},{"name":"Nilai Proyek","field_type":"angka","prefix":"Rp","options":[],"show_on_card":true},{"name":"Status Pembayaran","field_type":"pilihan","prefix":"","options":["Belum Bayar","DP","Lunas"],"show_on_card":true},{"name":"Nomor WhatsApp","field_type":"teks","prefix":"","options":[],"show_on_card":false},{"name":"Tanggal Kickoff","field_type":"tanggal","prefix":"","options":[],"show_on_card":false},{"name":"Kontrak Ditandatangani","field_type":"checkbox","prefix":"","options":[],"show_on_card":false}]'::jsonb),
				('Produksi Konten', '[{"name":"Kanal","field_type":"pilihan","prefix":"","options":["Blog","Video","Media Sosial"],"show_on_card":true},{"name":"Jadwal Tayang","field_type":"tanggal","prefix":"","options":[],"show_on_card":true}]'::jsonb)
		) AS v(name, custom_fields_json)
		WHERE workspace_templates.is_builtin = true
		  AND lower(workspace_templates.name) = lower(v.name)
		  AND workspace_templates.custom_fields_json = '[]'::jsonb
		  AND v.custom_fields_json <> '[]'::jsonb`); err != nil {
		return fmt.Errorf("sinkronkan custom field preset bawaan: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit ensure defaults: %w", err)
	}
	return nil
}
