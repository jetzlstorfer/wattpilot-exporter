package handlers

import (
	"testing"
	"time"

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
