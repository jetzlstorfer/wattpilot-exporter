package handlers

import (
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"sort"
)

type PriceEntry struct {
	Month string
	Price float64
}

type SettingsData struct {
	settings.Settings
	OfficialPrices []PriceEntry
	PurchasePrices []PriceEntry
	Defaults       settings.Settings
}

func sortedPriceEntries(prices map[string]float64) []PriceEntry {
	entries := make([]PriceEntry, 0, len(prices))
	for key, price := range prices {
		entries = append(entries, PriceEntry{key, price})
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Month < entries[j].Month })
	return entries
}

func newSettingsData(s settings.Settings) SettingsData {
	return SettingsData{s, sortedPriceEntries(s.OfficialPrices), sortedPriceEntries(s.PurchasePrices), s}
}
