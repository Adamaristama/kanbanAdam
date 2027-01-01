package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"kanbanboard/internal/auth"
	"kanbanboard/internal/config"
	"kanbanboard/internal/db"
	"kanbanboard/migrations"
)

const (
	testUsername = "pengguna-uji"
	testPassword = "sandi-uji-sintetis"
	testOrigin   = "http://127.0.0.1:8080"
)

var (
	testPool *pgxpool.Pool
	testDB   string
	testHash string
)

func TestMain(m *testing.M) {
	testDB = os.Getenv("DATABASE_URL")
	if testDB == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL kosong; test integrasi DB dilewati")
		os.Exit(0)
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, testDB)
	if err != nil {
		fmt.Fprintln(os.Stderr, "gagal membuat pool:", err)
		os.Exit(1)
	}
	if err := pool.Ping(ctx); err != nil {
		fmt.Fprintln(os.Stderr, "database uji tidak dapat dihubungi:", err)
		pool.Close()
		os.Exit(1)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(testPassword), bcrypt.MinCost)
	if err != nil {
		fmt.Fprintln(os.Stderr, "gagal membuat hash uji:", err)
		pool.Close()
		os.Exit(1)
	}
	testHash = string(hash)
	testPool = pool

	if err := db.Migrate(ctx, pool, migrations.FS); err != nil {
		fmt.Fprintln(os.Stderr, "migrasi uji gagal:", err)
		pool.Close()
		os.Exit(1)
	}
	if err := db.Migrate(ctx, pool, migrations.FS); err != nil {
		fmt.Fprintln(os.Stderr, "migrasi ulang uji gagal:", err)
		pool.Close()
		os.Exit(1)
	}

	code := m.Run()

	if err := finalizeTestDB(); err != nil {
		fmt.Fprintln(os.Stderr, "finalisasi DB uji gagal:", err)
		code = 1
	}
	pool.Close()
	os.Exit(code)
}

func finalizeTestDB() error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := testPool.Exec(ctx, "TRUNCATE telegram_digest_runs, card_templates, workspace_templates, task_custom_field_values, workspace_custom_fields, task_labels, task_checklist_items, task_attachments, task_activities, labels, tasks, workspace_columns, workspaces, sessions RESTART IDENTITY"); err != nil {
		return err
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		return err
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		return err
	}
	n1, err := db.Seed(ctx, testPool)
	if err != nil {
		return err
	}
	n2, err := db.Seed(ctx, testPool)
	if err != nil {
		return err
	}
	if n1 != 9 || n2 != 0 {
		return fmt.Errorf("seed tidak idempoten: n1=%d n2=%d", n1, n2)
	}
	var tasks, sessions, workspaces, pribadi, pekerjaan, pribadiActive, pribadiArchived, labels, cardTemplates, workspaceTemplates int64
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks").Scan(&tasks); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM sessions").Scan(&sessions); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspaces").Scan(&workspaces); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks t JOIN workspaces w ON w.id = t.workspace_id WHERE w.name = 'Pribadi'").Scan(&pribadi); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks t JOIN workspaces w ON w.id = t.workspace_id WHERE w.name = 'Pekerjaan'").Scan(&pekerjaan); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks t JOIN workspaces w ON w.id = t.workspace_id WHERE w.name = 'Pribadi' AND t.archived_at IS NULL").Scan(&pribadiActive); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM tasks t JOIN workspaces w ON w.id = t.workspace_id WHERE w.name = 'Pribadi' AND t.archived_at IS NOT NULL").Scan(&pribadiArchived); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM labels").Scan(&labels); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM card_templates").Scan(&cardTemplates); err != nil {
		return err
	}
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM workspace_templates").Scan(&workspaceTemplates); err != nil {
		return err
	}
	if tasks != 9 || sessions != 0 || workspaces != 2 || pribadi != 9 || pekerjaan != 0 || pribadiActive != 8 || pribadiArchived != 1 || labels != 5 || cardTemplates != 3 || workspaceTemplates != 3 {
		return fmt.Errorf("keadaan akhir salah: tasks=%d sessions=%d workspaces=%d pribadi=%d pekerjaan=%d aktif=%d arsip=%d labels=%d card_templates=%d workspace_templates=%d", tasks, sessions, workspaces, pribadi, pekerjaan, pribadiActive, pribadiArchived, labels, cardTemplates, workspaceTemplates)
	}
	return nil
}

func resetDB(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	if _, err := testPool.Exec(ctx, "TRUNCATE telegram_digest_runs, card_templates, workspace_templates, task_custom_field_values, workspace_custom_fields, task_labels, task_checklist_items, task_attachments, task_activities, labels, tasks, workspace_columns, workspaces, sessions RESTART IDENTITY"); err != nil {
		t.Fatalf("reset DB: %v", err)
	}
	if err := db.Migrate(ctx, testPool, migrations.FS); err != nil {
		t.Fatalf("reset DB migrasi: %v", err)
	}
	if err := db.EnsureDefaults(ctx, testPool); err != nil {
		t.Fatalf("reset DB ensure defaults: %v", err)
	}
}

type testEnv struct {
	t       *testing.T
	cfg     config.Config
	srv     *Server
	handler http.Handler
}

func baseConfig() config.Config {
	return config.Config{
		AppEnv:           "test",
		AppTimezone:      "Asia/Jakarta",
		BindAddr:         "127.0.0.1:8080",
		CookieSecure:     false,
		DatabaseURL:      testDB,
		AuthUsername:     testUsername,
		AuthPasswordHash: testHash,
		SessionTTLHours:  168,
		Location:         time.UTC,
	}
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	return newTestEnvWith(t, func(*config.Config) {})
}

func newTestEnvWith(t *testing.T, mutate func(*config.Config)) *testEnv {
	t.Helper()
	resetDB(t)
	cfg := baseConfig()
	mutate(&cfg)
	srv, err := New(cfg, testPool)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return &testEnv{t: t, cfg: cfg, srv: srv, handler: srv.Handler()}
}

type reqOpt func(*http.Request)

func withRemote(addr string) reqOpt {
	return func(r *http.Request) { r.RemoteAddr = addr }
}

func withHeader(k, v string) reqOpt {
	return func(r *http.Request) { r.Header.Set(k, v) }
}

func (e *testEnv) do(method, path, body, cookie, origin string, opts ...reqOpt) *httptest.ResponseRecorder {
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, "http://127.0.0.1:8080"+path, rdr)
	req.RemoteAddr = "127.0.0.1:40000"
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != "" {
		req.Header.Set("Cookie", auth.SessionCookieName+"="+cookie)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	for _, o := range opts {
		o(req)
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

func (e *testEnv) login() (string, *http.Cookie) {
	e.t.Helper()
	body := fmt.Sprintf(`{"username":%q,"password":%q}`, testUsername, testPassword)
	rec := e.do(http.MethodPost, "/api/auth/login", body, "", testOrigin)
	if rec.Code != http.StatusOK {
		e.t.Fatalf("login gagal: status=%d body=%s", rec.Code, rec.Body.String())
	}
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			return c.Value, c
		}
	}
	e.t.Fatal("cookie sesi tidak ditemukan")
	return "", nil
}

func decodeBody[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode JSON gagal: %v; body=%s", err, rec.Body.String())
	}
	return v
}

func assertErrorResponse(t *testing.T, rec *httptest.ResponseRecorder, status int) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status=%d want=%d body=%s", rec.Code, status, rec.Body.String())
	}
	var payload map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("error response bukan JSON: %v body=%s", err, rec.Body.String())
	}
	if payload["error"] == "" {
		t.Errorf("error response tanpa pesan: %s", rec.Body.String())
	}
}

func countRows(t *testing.T, table string) int64 {
	t.Helper()
	var n int64
	if err := testPool.QueryRow(context.Background(), "SELECT count(*) FROM "+table).Scan(&n); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}
