package handlers

import (
	"bytes"
	"strings"
	"testing"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/forecast"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

func TestIsActiveCharging(t *testing.T) {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatalf("failed to load location: %v", err)
	}

	now := time.Date(2026, 4, 29, 12, 0, 0, 0, loc)
	currentMonth := now.Format("2006-01")
	prevMonth := now.AddDate(0, -1, 0).Format("2006-01")

	tests := []struct {
		name             string
		monthToCalculate string
		latestSessionEnd time.Time
		want             bool
	}{
		{
			name:             "active when recent in current month",
			monthToCalculate: currentMonth,
			latestSessionEnd: time.Date(2026, 4, 29, 11, 55, 0, 0, loc),
			want:             true,
		},
		{
			name:             "inactive when stale in current month",
			monthToCalculate: currentMonth,
			latestSessionEnd: time.Date(2026, 4, 29, 11, 40, 0, 0, loc),
			want:             false,
		},
		{
			name:             "inactive for historical month",
			monthToCalculate: prevMonth,
			latestSessionEnd: time.Date(2026, 3, 29, 11, 55, 0, 0, loc),
			want:             false,
		},
		{
			name:             "inactive when timestamp missing",
			monthToCalculate: currentMonth,
			latestSessionEnd: time.Time{},
			want:             false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := isActiveCharging(tt.monthToCalculate, tt.latestSessionEnd, now, loc, 5)
			if got != tt.want {
				t.Fatalf("isActiveCharging(...) = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestSessionEndTime(t *testing.T) {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatalf("failed to load location: %v", err)
	}

	t.Run("uses validated End consistently even with conflicting Unix value", func(t *testing.T) {
		expected := time.Date(2026, 4, 29, 6, 48, 57, 0, loc)
		entry := wattpilot.WattpilotEntry{
			End:     "29.04.2026 06:48:57",
			EndUnix: expected.UTC().UnixMilli(),
		}

		got := sessionEndTime(entry, loc)
		if !got.Equal(expected) {
			t.Fatalf("sessionEndTime() = %v, want %v", got, expected)
		}
	})

	t.Run("falls back to End string", func(t *testing.T) {
		expected := time.Date(2026, 4, 29, 6, 48, 57, 0, loc)
		entry := wattpilot.WattpilotEntry{End: "29.04.2026 06:48:57"}

		got := sessionEndTime(entry, loc)
		if !got.Equal(expected) {
			t.Fatalf("sessionEndTime() = %v, want %v", got, expected)
		}
	})
}

func TestCalculateDataBuildsNewestFirstEnergyLedger(t *testing.T) {
	entries := []wattpilot.WattpilotEntry{
		{Start: "01.06.2024 09:00:00", End: "01.06.2024 10:00:00", Energy: 10, Eco: 100},
		{Start: "02.06.2024 18:00:00", End: "02.06.2024 19:15:00", Energy: 5, Eco: 50},
		{Start: "03.06.2024 12:00:00", End: "03.06.2024 12:30:00", Energy: 0},
	}

	got := calculateData("2024-06", entries, settings.Defaults())
	if len(got.Sessions) != 3 {
		t.Fatalf("got %d sessions, want 3", len(got.Sessions))
	}
	zeroEnergy, newest, oldest := got.Sessions[0], got.Sessions[1], got.Sessions[2]
	if newest.EndTime != entries[1].End || newest.StartTime != entries[1].Start || newest.Duration != "1h 15m" {
		t.Fatalf("newest session details = %+v", newest)
	}
	if zeroEnergy.EnergyPercent != 0 || newest.EnergyPercent != 50 || oldest.EnergyPercent != 100 {
		t.Fatalf("energy bar percentages = %d, %d, %d; want 0, 50, 100", zeroEnergy.EnergyPercent, newest.EnergyPercent, oldest.EnergyPercent)
	}
	if newest.Price != 1.66 {
		t.Fatalf("newest session official-rate amount = %.2f", newest.Price)
	}
}

func TestAlmanacPlacesDaysAndLabelsEstimates(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Vienna")
	entries := []wattpilot.WattpilotEntry{
		{Start: "31.10.2026 20:00:00", End: "01.11.2026 02:00:00", Energy: 20},
		{Start: "05.11.2026 10:00:00", End: "05.11.2026 12:00:00", Energy: 10, Eco: 100, MaxPower: 5.5},
		{Start: "05.11.2026 18:00:00", End: "05.11.2026 20:00:00", Energy: 30},
	}
	now := time.Date(2026, 11, 10, 9, 0, 0, 0, loc)
	d := calculateDataAt("2026-11", entries, settings.Defaults(), now)
	if len(d.Days) != 2 || d.Days[0].Day != 1 || d.Days[1].Day != 5 {
		t.Fatalf("days = %+v; a session from the previous month belongs to its end day", d.Days)
	}
	five := d.Days[1]
	if len(five.Sessions) != 2 || five.Sessions[0].StartClock != "10:00" || five.EcoPercent != 25 || five.Prev != 1 || five.Next != 0 {
		t.Fatalf("day 5 = %+v", five)
	}
	if d.EcoPercent != 17 || d.RangeKm != 316 || d.BatteryFills != 0.8 || d.PurchaseCost != 15 || d.ChargingHours != 10 {
		t.Fatalf("month almanac = eco %d%%, %d km, %.1f fills, purchase %.2f, %.1f h", d.EcoPercent, d.RangeKm, d.BatteryFills, d.PurchaseCost, d.ChargingHours)
	}
	// 1 November 2026 is a Sunday: six blanks in a Monday-first week, complete final week.
	if !d.Calendar[5].Blank || d.Calendar[6].Day != 1 || !d.Calendar[6].Sunday || len(d.Calendar)%7 != 0 {
		t.Fatal("calendar grid does not start on Monday")
	}
	today, future := d.Calendar[6+9], d.Calendar[6+10]
	if !today.Today || today.Day != 10 || !future.Future {
		t.Fatal("current month must mark today and later days")
	}
	off := settings.Defaults()
	zero := 0.0
	off.BatteryCapacityKwh, off.ConsumptionKwhPer100Km = &zero, &zero
	if d := calculateDataAt("2026-11", entries, off, now); d.BatteryFills != 0 || d.RangeKm != 0 || d.Days[1].RangeKm != 0 {
		t.Fatal("zero estimate settings must hide battery and range estimates")
	}
}

func TestPieDrawsTheSunShare(t *testing.T) {
	for _, tt := range []struct {
		share float64
		want  string
	}{
		{0, `<circle r="10" class="p-grid"/><circle r="10" class="p-ring"/>`},
		{1, `<circle r="10" class="p-sun"/><circle r="10" class="p-ring"/>`},
		{0.25, `d="M0 0V-10A10 10 0 0 1 10.000 -0.000Z"`},
		{0.75, `d="M0 0V-10A10 10 0 1 1 -10.000 0.000Z"`},
	} {
		if got := string(pie(tt.share, "disc")); !strings.Contains(got, tt.want) {
			t.Errorf("pie(%v) = %s", tt.share, got)
		}
	}
}

func TestChartsDataBuildsYearsLedgerAndTotals(t *testing.T) {
	months := []MonthStat{
		{Month: "2026-11", Sessions: 4, Energy: 100, Price: 32.81, Margin: 10, EcoEnergy: 10},
		{Month: "2024-06", Sessions: 2, Energy: 50, Price: 16.59, Margin: -4, EcoEnergy: 40},
		{Month: "2025-08", Sessions: 0},
	}
	data := newChartsData(months, settings.Defaults(), "2026-12")
	if data.Ledger[0].Month != "2026-11" || data.Ledger[2].Month != "2024-06" {
		t.Fatal("ledger must be newest first")
	}
	if len(data.Years) != 3 || data.Years[0].Year != "2026" || data.Years[2].Year != "2024" {
		t.Fatalf("years = %d", len(data.Years))
	}
	nov, dec, jan := data.Years[0].Columns[10], data.Years[0].Columns[11], data.Years[0].Columns[0]
	if nov.Height != 1 || nov.EcoShare != 0.1 || nov.Sunny || !dec.Out || !dec.Partial || !jan.Out {
		t.Fatalf("2026 columns = %+v %+v %+v", nov, dec, jan)
	}
	if aug := data.Years[1].Columns[7]; aug.Out || !aug.Empty {
		t.Fatal("a saved month without charging is empty, not missing")
	}
	if jun := data.Years[2].Columns[5]; !jun.Sunny || jun.Height != 0.5 {
		t.Fatal("June 2024 was mostly charged in Eco mode")
	}
	if data.Total.Sunniest != "June 2024" || data.Total.SunniestPercent != 80 || data.Total.RangeKm != 789 || data.Total.Sessions != 6 {
		t.Fatalf("totals = %+v", data.Total)
	}
	if data.Margins[0].Key != "2024-06" || data.Margins[0].Down != 0.4 || data.Margins[0].YearStart != "2024" || data.Margins[2].Up != 1 || !data.Margins[2].Best || data.Margins[0].Best {
		t.Fatalf("margins = %+v", data.Margins)
	}
	if empty := newChartsData(nil, settings.Defaults(), ""); empty.HasHistory || empty.Months == nil {
		t.Fatal("public shell must render an empty, JSON-safe chart page")
	}
}

func TestForecastStripMarksDaysPeaksAndBestWindow(t *testing.T) {
	strip := newForecastStrip(forecast.DashboardForecast{Hours: []forecast.HourForecast{
		{TimeLabel: "Tue 22:00", TemperatureC: 2},
		{TimeLabel: "Tue 23:00", TemperatureC: -1.5},
		{TimeLabel: "Wed 00:00", TemperatureC: -3},
		{TimeLabel: "Wed 11:00", TemperatureC: 5, PVKwh: 2, Recommended: true},
		{TimeLabel: "Wed 12:00", TemperatureC: 4, PVKwh: 1},
	}})
	if strip.Count != 5 || !strip.HasPV || strip.Columns[2].Day != "Wed" || strip.Columns[0].Day != "" {
		t.Fatalf("strip = %+v", strip)
	}
	if strip.Columns[3].PV != 1 || strip.Columns[4].PV != 0.5 || !strip.Columns[3].Best || !strip.Columns[3].ShowHour || strip.Columns[3].Hour != "11" {
		t.Fatalf("columns = %+v", strip.Columns)
	}
	if strip.Low.Label != "−3.0°" || strip.High.Label != "5.0°" || strip.Low.Top <= strip.High.Top {
		t.Fatalf("temperature marks = %+v %+v", strip.Low, strip.High)
	}
}

func TestDashboardMarkupRendersAlmanac(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Vienna")
	tmpl, err := parsePageTemplate("../../templates", "template.html")
	if err != nil {
		t.Fatal(err)
	}

	entries := []wattpilot.WattpilotEntry{{Start: "02.06.2024 10:00:00", End: "02.06.2024 12:00:00", Energy: 103.6, Eco: 50}}
	var out bytes.Buffer
	if err := tmpl.ExecuteTemplate(&out, "dashboard-content", calculateDataAt("2024-06", entries, settings.Defaults(), time.Date(2026, 12, 8, 14, 0, 0, 0, loc))); err != nil {
		t.Fatal(err)
	}
	html := out.String()
	for _, want := range []string{`id="energy">103<span class="dec">.60</span>`, `data-sun="0.500"`, `data-day="2"`, `<template id="day-2"`,
		`id="forecast-disclosure"`, `Configure forecasts`, `≈ 545 km of range`, `≈ 1.4 battery fills`} {
		if !strings.Contains(html, want) {
			t.Errorf("dashboard markup lacks %q", want)
		}
	}
}

func TestMonthlyFigureCarriesRoundedCents(t *testing.T) {
	for _, tt := range []struct {
		value float64
		want  string
	}{{0.995, "1.00"}, {999.999, "1,000.00"}, {0.994, "0.99"}} {
		if got := wholePart(tt.value) + decimalPart(tt.value); got != tt.want {
			t.Errorf("monthly figure for %v = %s, want %s", tt.value, got, tt.want)
		}
	}
}

func TestMonthlySunIndicatorUsesUnroundedEcoShare(t *testing.T) {
	tmpl, err := parsePageTemplate("../../templates", "template.html")
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		eco  float64
		icon string
	}{{29.9, "i-cloud-sun"}, {30, "i-sun"}} {
		entry := wattpilot.WattpilotEntry{Start: "02.06.2024 10:00:00", End: "02.06.2024 12:00:00", Energy: 100, Eco: tt.eco}
		var out bytes.Buffer
		if err := tmpl.ExecuteTemplate(&out, "dashboard-content", calculateData("2024-06", []wattpilot.WattpilotEntry{entry}, settings.Defaults())); err != nil {
			t.Fatal(err)
		}
		_, after, ok := strings.Cut(out.String(), `<p class="quiet sun-share">`)
		indicator, _, _ := strings.Cut(after, `</p>`)
		if !ok || !strings.Contains(indicator, `href="#`+tt.icon+`"`) || !strings.Contains(indicator, `30% sun`) || strings.Contains(indicator, `session`) {
			t.Errorf("sun indicator for %g%% Eco = %s", tt.eco, indicator)
		}
	}
}
