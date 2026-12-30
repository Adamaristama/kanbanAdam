package db

import (
	"context"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Migrate applies all .sql files in fsys in lexical order. Files must be
// idempotent because Migrate can be run repeatedly.
func Migrate(ctx context.Context, pool *pgxpool.Pool, fsys fs.FS) error {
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
		data, err := fs.ReadFile(fsys, name)
		if err != nil {
			return fmt.Errorf("baca migrasi %s: %w", name, err)
		}
		conn, err := pool.Acquire(ctx)
		if err != nil {
			return fmt.Errorf("ambil koneksi untuk %s: %w", name, err)
		}
		_, execErr := conn.Conn().PgConn().Exec(ctx, string(data)).ReadAll()
		conn.Release()
		if execErr != nil {
			return fmt.Errorf("jalankan migrasi %s: %w", name, execErr)
		}
	}
	return nil
}
