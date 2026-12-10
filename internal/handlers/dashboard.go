package handlers

import (
	"bytes"
	"fmt"
	"html/template"
	"log/slog"
	"math"
	"net/http"
	"path/filepath"
	"sort"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/forecast"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

type SessionPoint struct {
	StartTime     string  `json:"startTime"`
	EndTime       string  `json:"endTime"`
	Duration      string  `json:"duration"`
	Energy        float64 `json:"energy"`
	EnergyPercent int     `json:"energyPercent"`
	Price         float64 `json:"price"`
	// Presentation-only fields are rendered into markup, not stored with the view.
	Eco        float64 `json:"-"`
	MaxPower   float64 `json:"-"`
	Rate       float64 `json:"-"`
	DayLabel   string  `json:"-"`
	EndLabel   string  `json:"-"`
	StartClock string  `json:"-"`
	EndClock   string  `json:"-"`
	NextDay    bool    `json:"-"`
	endAt      time.Time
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
	Almanac          `json:"-"`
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

func sessionDuration(start, end string, loc *time.Location) string {
	startAt, _ := time.ParseInLocation("02.01.2006 15:04:05", start, loc)
	endAt, _ := time.ParseInLocation("02.01.2006 15:04:05", end, loc)
	minutes := int(endAt.Sub(startAt).Round(time.Minute).Minutes())
	if minutes < 0 {
		return ""
	}
	days, hours := minutes/1440, minutes%1440/60
	minutes %= 60
	if days > 0 {
		return fmt.Sprintf("%dd %dh", days, hours)
	}
	if hours > 0 {
		return fmt.Sprintf("%dh %dm", hours, minutes)
	}
	return fmt.Sprintf("%dm", minutes)
}

func calculateData(month string, entries []wattpilot.WattpilotEntry, s settings.Settings) DashboardData {
	loc, _ := time.LoadLocation("Europe/Vienna")
	return calculateDataAt(month, entries, s, time.Now().In(loc))
}

func calculateDataAt(month string, entries []wattpilot.WattpilotEntry, s settings.Settings, now time.Time) DashboardData {
	t, _ := time.Parse("2006-01", month)
	loc := now.Location()
	d := DashboardData{
		Date: month, FormattedDate: t.Format("January 2006"),
		PrevMonth: wattpilot.GetPrevMonth(month), NextMonth: wattpilot.GetNextMonth(month),
		IsCurrentMonth: month == now.Format("2006-01"), ChargingSessions: len(entries),
		Sessions: []SessionPoint{},
	}
	latest := time.Time{}
	var startOf []time.Time
	var ecoEnergy, purchaseCost, chargingMinutes float64
	for _, entry := range entries {
		p := wattpilot.CalculatePrice(s, entry.End, entry.Energy)
		d.TotalEnergy += entry.Energy
		d.TotalPrice += p
		d.TotalMargin += wattpilot.CalculatePriceMargin(s, entry.End, entry.Energy, entry.Eco)
		ecoEnergy += entry.Energy * entry.Eco / 100
		purchaseCost += entry.Energy * s.PurchasePrice(wattpilot.Month(entry.End))
		end := sessionEndTime(entry, loc)
		start, _ := time.ParseInLocation("02.01.2006 15:04:05", entry.Start, loc)
		if end.After(start) {
			chargingMinutes += end.Sub(start).Minutes()
		}
		d.Sessions = append(d.Sessions, SessionPoint{
			StartTime: entry.Start, EndTime: entry.End, Duration: sessionDuration(entry.Start, entry.End, loc),
			Energy: wattpilot.RoundFloat(entry.Energy, 2), Price: wattpilot.RoundFloat(p, 2), endAt: end,
			Eco: entry.Eco, MaxPower: entry.MaxPower, Rate: s.OfficialPrice(wattpilot.Month(entry.End)),
			DayLabel: start.Format("Mon 2 Jan"), EndLabel: end.Format("Mon 2 Jan"),
			StartClock: start.Format("15:04"), EndClock: end.Format("15:04"),
			NextDay: start.Format("2006-01-02") != end.Format("2006-01-02"),
		})
		startOf = append(startOf, start)
		if end.After(latest) {
			latest = end
			d.LatestSession = entry.End
		}
	}
	order := make([]int, len(d.Sessions))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(i, j int) bool { return d.Sessions[order[i]].endAt.After(d.Sessions[order[j]].endAt) })
	sorted, sortedStarts := make([]SessionPoint, len(order)), make([]time.Time, len(order))
	for i, index := range order {
		sorted[i], sortedStarts[i] = d.Sessions[index], startOf[index]
	}
	d.Sessions = sorted
	maxEnergy := 0.0
	for _, session := range d.Sessions {
		if session.Energy > maxEnergy {
			maxEnergy = session.Energy
		}
	}
	if maxEnergy > 0 {
		for i := range d.Sessions {
			d.Sessions[i].EnergyPercent = int(math.Round(d.Sessions[i].Energy / maxEnergy * 100))
		}
	}
	d.IsCharging = isActiveCharging(month, latest, now, loc, s.LiveChargingWindowMinutes)
	d.Almanac = newAlmanac(t, d.Sessions, sortedStarts, d.TotalEnergy, ecoEnergy, s, now, d.IsCurrentMonth)
	if len(entries) > 0 {
		d.TotalMargin -= s.NetworkFeeMonthly
		d.NetworkFee = s.NetworkFeeMonthly
	}
	d.PurchaseCost = wattpilot.RoundFloat(purchaseCost, 2)
	d.ChargingHours = wattpilot.RoundFloat(chargingMinutes/60, 1)
	d.OfficialRate = s.OfficialPrice(month)
	d.PurchaseRate = s.PurchasePrice(month)
	return d
}

func parsePageTemplate(dir, name string) (*template.Template, error) {
	return template.New(name).Funcs(templateFuncs()).ParseFiles(filepath.Join(dir, name), filepath.Join(dir, "app-shell.html"))
}

func renderPublicPage(dir, page string) ([]byte, error) {
	var data any
	switch page {
	case "template.html":
		data = DashboardData{OfflineShell: true, FormattedDate: "Monthly overview"}
	case "charts.html":
		data = newChartsData(nil, settings.Defaults(), "")
	case "settings.html":
		data = newSettingsData(settings.Defaults())
	}
	t, err := parsePageTemplate(dir, page)
	var out bytes.Buffer
	if err == nil {
		err = t.Execute(&out, data)
	}
	return out.Bytes(), err
}

// All GET pages are identity-free shells, even if legacy identity headers are present.
func PageHandler(dir, page string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		out, err := renderPublicPage(dir, page)
		if err != nil {
			slog.ErrorContext(r.Context(), "page rendering failed", "page", page)
			http.Error(w, "Page unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Wattpilot-App-Shell", "12")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(out)
	}
}

func ServiceWorkerHandler(dir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Service-Worker-Allowed", "/")
		http.ServeFile(w, r, filepath.Join(dir, "sw.js"))
	}
}
