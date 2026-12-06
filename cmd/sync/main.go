package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/joho/godotenv"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/storage"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if os.Getenv("WATTPILOT_SKIP_DOTENV") != "1" {
		if err := godotenv.Overload(); err != nil {
			slog.InfoContext(ctx, "No .env file loaded; using environment variables", "error", err)
		}
	}

	storage.InitStore(ctx)
	settings.Load(ctx)
	wattpilot.InitCache(ctx)

	if err := wattpilot.RefreshData(ctx); err != nil {
		slog.ErrorContext(ctx, "Scheduled Wattpilot sync failed", "error", err)
		os.Exit(1)
	}
	slog.InfoContext(ctx, "Scheduled Wattpilot sync completed")
}
