package handlers

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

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

func setDataCacheHeaders(w http.ResponseWriter, updatedAt string) {
	status := wattpilot.DataCacheStatus()
	w.Header().Set("Cache-Control", "no-store")
	if updatedAt != "" {
		w.Header().Set("X-Wattpilot-Data-Updated-At", updatedAt)
	}
	state := "idle"
	if status.Err != nil {
		state = "failed"
	}
	if status.Refreshing {
		state = "refreshing"
	}
	w.Header().Set("X-Wattpilot-Refresh-Status", state)
}

// DataStatusHandler rechecks age without rendering a page or returning charging data.
func DataStatusHandler(w http.ResponseWriter, r *http.Request) {
	status := wattpilot.CheckDataFreshness(r.Context())
	setDataCacheHeaders(w, snapshotTimestamp(status.UpdatedAt))
	w.WriteHeader(http.StatusNoContent)
}

type offlineSnapshot struct {
	CacheScope       string         `json:"cacheScope"`
	Date             string         `json:"date"`
	FormattedDate    string         `json:"formattedDate"`
	PrevMonth        string         `json:"prevMonth"`
	NextMonth        string         `json:"nextMonth"`
	IsCurrentMonth   bool           `json:"isCurrentMonth"`
	ChargingSessions int            `json:"chargingSessions"`
	LatestSession    string         `json:"latestSession"`
	IsCharging       bool           `json:"isCharging"`
	TotalEnergy      float64        `json:"totalEnergy"`
	TotalPrice       float64        `json:"totalPrice"`
	TotalMargin      float64        `json:"totalMargin"`
	Sessions         []SessionPoint `json:"sessions"`
	DataUpdatedAt    string         `json:"dataUpdatedAt"`
	DataUpdatedLabel string         `json:"dataUpdatedLabel"`
	DataFallback     bool           `json:"dataFallback"`
	Error            string         `json:"error"`
}

func offlineCacheScope(r *http.Request) string {
	principalID := r.Header.Get("X-MS-CLIENT-PRINCIPAL-ID")
	if principalID == "" {
		return "unauthenticated"
	}
	sum := sha256.Sum256([]byte(principalID))
	return hex.EncodeToString(sum[:])
}

// OfflineSnapshotHandler returns a compact, no-store dashboard payload for local browser storage.
func OfflineSnapshotHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	wattpilot.CheckDataFreshness(r.Context())
	data, err := calculateData(r.Context(), r.URL.Query().Get("date"))
	if err != nil {
		slog.ErrorContext(r.Context(), "offlineSnapshotHandler: error calculating data", "error", err)
		http.Error(w, "Unable to load dashboard snapshot", http.StatusInternalServerError)
		return
	}

	status := wattpilot.DataCacheStatus()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if data.DataUpdatedAt != "" {
		w.Header().Set("X-Wattpilot-Data-Updated-At", data.DataUpdatedAt)
	}
	state := "idle"
	if status.Err != nil {
		state = "failed"
	}
	if status.Refreshing {
		state = "refreshing"
	}
	w.Header().Set("X-Wattpilot-Refresh-Status", state)
	payload := offlineSnapshot{
		CacheScope:       offlineCacheScope(r),
		Date:             data.Date,
		FormattedDate:    data.FormattedDate,
		PrevMonth:        data.PrevMonth,
		NextMonth:        data.NextMonth,
		IsCurrentMonth:   data.IsCurrentMonth,
		ChargingSessions: data.ChargingSessions,
		LatestSession:    data.LatestSession,
		IsCharging:       data.IsCharging,
		TotalEnergy:      data.TotalEnergy,
		TotalPrice:       data.TotalPrice,
		TotalMargin:      data.TotalMargin,
		Sessions:         data.Sessions,
		DataUpdatedAt:    data.DataUpdatedAt,
		DataUpdatedLabel: data.DataUpdatedLabel,
		DataFallback:     data.DataFallback,
		Error:            data.Error,
	}
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		slog.ErrorContext(r.Context(), "offlineSnapshotHandler: error encoding snapshot", "error", err)
	}
}
