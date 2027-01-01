package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"kanbanboard/internal/config"
	"kanbanboard/internal/db"
	"kanbanboard/internal/httpapi"
	tg "kanbanboard/internal/telegram"
	"kanbanboard/migrations"
)

func main() {
	migrateFlag := flag.Bool("migrate", false, "jalankan migrasi SQL lalu keluar")
	seedFlag := flag.Bool("seed", false, "isi data dummy idempoten lalu keluar")
	flag.Parse()

	cfg, err := config.Load()
	if err != nil {
		slog.Error("konfigurasi tidak valid", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("gagal membuat pool database", "err", redact(err, cfg))
		os.Exit(1)
	}
	defer pool.Close()

	if *migrateFlag || *seedFlag {
		runCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		if *migrateFlag {
			if err := db.Migrate(runCtx, pool, migrations.FS); err != nil {
				slog.Error("migrasi gagal", "err", redact(err, cfg))
				os.Exit(1)
			}
			slog.Info("migrasi selesai")
		}
		if *seedFlag {
			n, err := db.Seed(runCtx, pool)
			if err != nil {
				slog.Error("seed gagal", "err", redact(err, cfg))
				os.Exit(1)
			}
			slog.Info("seed selesai", "inserted", n)
		}
		return
	}

	api, err := httpapi.New(cfg, pool)
	if err != nil {
		slog.Error("gagal menyiapkan server", "err", err)
		os.Exit(1)
	}
	srv := &http.Server{
		Addr:              cfg.BindAddr,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	if cfg.TelegramDigestActive() {
		sched := &tg.Scheduler{
			Cfg:    cfg,
			Q:      db.New(pool),
			Client: tg.NewClient(cfg.TelegramBotToken, cfg.TelegramTargets, ""),
		}
		go sched.Run(ctx)
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("server mendengarkan", "addr", cfg.BindAddr)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server berhenti dengan error", "err", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			slog.Error("shutdown gagal", "err", err)
		}
	}
}

func redact(err error, cfg config.Config) string {
	return cfg.Redact(err.Error())
}
