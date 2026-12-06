package handlers

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

func snapshotTimestamp(updatedAt time.Time) string {
	if updatedAt.IsZero() {
		return ""
	}
	return updatedAt.UTC().Format(time.RFC3339Nano)
}

func snapshotLabel(updatedAt time.Time) string {
	if updatedAt.IsZero() {
		return ""
	}
	return updatedAt.UTC().Format("02 Jan 2006, 15:04 UTC")
}

func snapshotExpiry(updatedAt time.Time) string {
	if updatedAt.IsZero() {
		return ""
	}
	return snapshotTimestamp(updatedAt.Add(time.Duration(settings.GetDataTTLMinutes()) * time.Minute))
}

func dataRefreshState() string {
	status := wattpilot.DataCacheStatus()
	if status.Refreshing {
		return "refreshing"
	}
	if status.Err != nil {
		return "failed"
	}
	return "idle"
}

func setDataCacheHeaders(w http.ResponseWriter, updatedAt string) {
	w.Header().Set("Cache-Control", "no-store")
	if updatedAt != "" {
		w.Header().Set("X-Wattpilot-Data-Updated-At", updatedAt)
	}
	w.Header().Set("X-Wattpilot-Refresh-Status", dataRefreshState())
}

// DataStatusHandler rechecks age without rendering a page or returning charging data.
func DataStatusHandler(w http.ResponseWriter, r *http.Request) {
	status := wattpilot.CheckDataFreshness(r.Context())
	setDataCacheHeaders(w, snapshotTimestamp(status.UpdatedAt))
	w.Header().Set("X-Wattpilot-Data-Expires-At", snapshotExpiry(status.UpdatedAt))
	w.WriteHeader(http.StatusNoContent)
}

type offlineSnapshot struct {
	DashboardData
	ViewVersion int    `json:"viewVersion"`
	Markup      string `json:"markup"`
}

func offlineCacheScope(r *http.Request) string {
	principalID := r.Header.Get("X-MS-CLIENT-PRINCIPAL-ID")
	if principalID == "" {
		return "unauthenticated"
	}
	sum := sha256.Sum256([]byte(principalID))
	return hex.EncodeToString(sum[:])
}

// OfflineSnapshotHandler saves the same escaped dashboard content used by the online page.
func OfflineSnapshotHandler(templateDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		wattpilot.CheckDataFreshness(r.Context())
		data, err := calculateData(r.Context(), r.URL.Query().Get("date"))
		if err != nil {
			slog.ErrorContext(r.Context(), "offlineSnapshotHandler: error calculating data", "error", err)
			http.Error(w, "Unable to load dashboard snapshot", http.StatusInternalServerError)
			return
		}
		data.CacheScope = offlineCacheScope(r)
		tmpl, err := parsePageTemplate(templateDir, "template.html")
		if err != nil {
			slog.ErrorContext(r.Context(), "offlineSnapshotHandler: template parse error", "error", err)
			http.Error(w, "Unable to render dashboard snapshot", http.StatusInternalServerError)
			return
		}
		var markup bytes.Buffer
		if err := tmpl.ExecuteTemplate(&markup, "dashboard-content", data); err != nil {
			slog.ErrorContext(r.Context(), "offlineSnapshotHandler: template execute error", "error", err)
			http.Error(w, "Unable to render dashboard snapshot", http.StatusInternalServerError)
			return
		}
		setDataCacheHeaders(w, data.DataUpdatedAt)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		payload := offlineSnapshot{DashboardData: data, ViewVersion: 2, Markup: markup.String()}
		if err := json.NewEncoder(w).Encode(payload); err != nil {
			slog.ErrorContext(r.Context(), "offlineSnapshotHandler: error encoding snapshot", "error", err)
		}
	}
}
