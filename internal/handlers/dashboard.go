package handlers

import (
	"bytes"
	"html/template"
	"log/slog"
	"net/http"
	"path/filepath"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/forecast"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

type SessionPoint struct {
	EndTime string  `json:"endTime"`
	Energy  float64 `json:"energy"`
	Price   float64 `json:"price"`
}

type DashboardData struct {
	OfflineShell     bool                       `json:"offlineShell"`
	Date             string                     `json:"date"`
	FormattedDate    string                     `json:"formattedDate"`
	PrevMonth        string                     `json:"prevMonth"`
	NextMonth        string                     `json:"nextMonth"`
	IsCurrentMonth   bool                       `json:"isCurrentMonth"`
	ChargingSessions int                        `json:"chargingSessions"`
	LatestSession    string                     `json:"latestSession"`
	IsCharging       bool                       `json:"isCharging"`
	TotalEnergy      float64                    `json:"totalEnergy"`
	TotalPrice       float64                    `json:"totalPrice"`
	TotalMargin      float64                    `json:"totalMargin"`
	Sessions         []SessionPoint             `json:"sessions"`
	Forecast         forecast.DashboardForecast `json:"forecast"`
	Error            string                     `json:"error"`
}

func isActiveCharging(month string, end, now time.Time, loc *time.Location, windowMinutes int) bool {
	if end.IsZero() || loc == nil || month != now.In(loc).Format("2006-01") {
		return false
	}
	age := now.In(loc).Sub(end.In(loc))
	return age >= -2*time.Minute && age <= time.Duration(windowMinutes)*time.Minute
}

func sessionEndTime(entry wattpilot.WattpilotEntry, loc *time.Location) time.Time {
	// Use the validated display timestamp for both grouping and charging state.
	t, _ := time.ParseInLocation("02.01.2006 15:04:05", entry.End, loc)
	return t
}

func calculateData(month string, entries []wattpilot.WattpilotEntry, s settings.Settings) DashboardData {
	t, _ := time.Parse("2006-01", month)
	loc, _ := time.LoadLocation("Europe/Vienna")
	now := time.Now().In(loc)
	d := DashboardData{
		Date: month, FormattedDate: t.Format("January 2006"),
		PrevMonth: wattpilot.GetPrevMonth(month), NextMonth: wattpilot.GetNextMonth(month),
		IsCurrentMonth: month == now.Format("2006-01"), ChargingSessions: len(entries),
		Sessions: []SessionPoint{},
	}
	latest := time.Time{}
	for _, entry := range entries {
		p := wattpilot.CalculatePrice(s, entry.End, entry.Energy)
		d.TotalEnergy += entry.Energy
		d.TotalPrice += p
		d.TotalMargin += wattpilot.CalculatePriceMargin(s, entry.End, entry.Energy, entry.Eco)
		d.Sessions = append(d.Sessions, SessionPoint{entry.End, wattpilot.RoundFloat(entry.Energy, 2), wattpilot.RoundFloat(p, 2)})
		end := sessionEndTime(entry, loc)
		if end.After(latest) {
			latest = end
			d.LatestSession = entry.End
		}
	}
	if len(entries) > 0 {
		d.TotalMargin -= s.NetworkFeeMonthly
	}
	d.IsCharging = isActiveCharging(month, latest, now, loc, s.LiveChargingWindowMinutes)
	return d
}

func parsePageTemplate(dir, name string) (*template.Template, error) {
	return template.New(name).Funcs(template.FuncMap{"defaults": settings.Defaults}).ParseFiles(filepath.Join(dir, name), filepath.Join(dir, "app-shell.html"))
}

// All GET pages are identity-free shells, even if legacy identity headers are present.
func PageHandler(dir, page string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var data any
		switch page {
		case "template.html":
			data = DashboardData{OfflineShell: true, FormattedDate: "Monthly overview"}
		case "charts.html":
			data = ChartsData{Months: []MonthStat{}}
		case "settings.html":
			data = newSettingsData(settings.Defaults())
		}
		t, err := parsePageTemplate(dir, page)
		var out bytes.Buffer
		if err == nil {
			err = t.Execute(&out, data)
		}
		if err != nil {
			slog.ErrorContext(r.Context(), "page rendering failed", "page", page)
			http.Error(w, "Page unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Wattpilot-App-Shell", "10")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(out.Bytes())
	}
}

func ServiceWorkerHandler(dir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Service-Worker-Allowed", "/")
		http.ServeFile(w, r, filepath.Join(dir, "sw.js"))
	}
}
