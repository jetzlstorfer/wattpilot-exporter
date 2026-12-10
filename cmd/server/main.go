package main

import (
	"context"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"go.opentelemetry.io/contrib/bridges/otelslog"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/handlers"
	"github.com/joho/godotenv"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Optional local telemetry configuration; no account key is read by the host.
	if os.Getenv("WATTPILOT_SKIP_DOTENV") != "1" {
		if err := godotenv.Overload(); err != nil {
			// Not fatal — the variable may already be in the environment
			log.Println("Note: .env file not loaded:", err)
		}
	} else {
		log.Println("Note: skipping .env loading because WATTPILOT_SKIP_DOTENV=1")
	}

	// Initialise OpenTelemetry (traces + logs).
	shutdown, err := initTelemetry(ctx)
	if err != nil {
		log.Fatalf("Failed to initialise telemetry: %v", err)
	}
	defer func() {
		if err := shutdown(context.Background()); err != nil {
			log.Printf("Telemetry shutdown error: %v", err)
		}
	}()

	// Replace the default slog logger with one that bridges to OTel.
	logger := otelslog.NewLogger(serviceName)
	slog.SetDefault(logger)

	mux, err := newMux("templates", "static", os.Getenv("WATTPILOT_PUBLIC_ORIGIN"))
	if err != nil {
		log.Fatal(err)
	}
	// Fixed-name API spans only: do not record request URLs, headers or bodies.
	handler := handlers.SecurityHeaders(mux)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadTimeout:       15 * time.Second,
		ReadHeaderTimeout: 5 * time.Second,
		MaxHeaderBytes:    16 << 10,
		WriteTimeout:      45 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	slog.InfoContext(ctx, "Starting server", "addr", srv.Addr)
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("Server error", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	slog.InfoContext(context.Background(), "Shutting down server...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Error("Server shutdown error", "error", err)
	}
}

func newMux(templateDir, staticDir, publicOrigin string) (*http.ServeMux, error) {
	api, err := handlers.NewAPIForOrigin(templateDir, publicOrigin)
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	// Keep previous namespaces reachable while installed service workers upgrade.
	mux.Handle("/static/app-v3/", http.StripPrefix("/static/app-v3/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v4/", http.StripPrefix("/static/app-v4/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v5/", http.StripPrefix("/static/app-v5/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v6/", http.StripPrefix("/static/app-v6/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v7/", http.StripPrefix("/static/app-v7/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v8/", http.StripPrefix("/static/app-v8/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v9/", http.StripPrefix("/static/app-v9/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v10/", http.StripPrefix("/static/app-v10/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v11/", http.StripPrefix("/static/app-v11/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/app-v12/", http.StripPrefix("/static/app-v12/", http.FileServer(http.Dir(staticDir))))
	mux.Handle("/static/", http.StripPrefix("/static/", http.FileServer(http.Dir(staticDir))))
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(staticDir, "favicon.ico"))
	})
	mux.HandleFunc("GET /favicon.svg", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(staticDir, "favicon.svg"))
	})
	mux.HandleFunc("GET /service-worker.js", handlers.ServiceWorkerHandler(staticDir))
	mux.HandleFunc("GET /{$}", handlers.PageHandler(templateDir, "template.html"))
	mux.HandleFunc("GET /dashboard", handlers.PageHandler(templateDir, "template.html"))
	mux.HandleFunc("GET /offline-shell", handlers.PageHandler(templateDir, "template.html"))
	mux.HandleFunc("GET /charts", handlers.PageHandler(templateDir, "charts.html"))
	mux.HandleFunc("GET /info", handlers.PageHandler(templateDir, "info.html"))
	mux.HandleFunc("GET /settings", handlers.PageHandler(templateDir, "settings.html"))
	mux.Handle("/api/", api)
	for _, path := range []string{"/refresh", "/data-status", "/offline-snapshot", "/download", "/settings/fetch-price"} {
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			http.Error(w, "This shared-account endpoint has been retired. Update the app.", http.StatusGone)
		})
	}
	return mux, nil
}
