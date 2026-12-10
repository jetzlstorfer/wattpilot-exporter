package handlers

type MonthStat struct {
	Month    string
	Sessions int
	Energy   float64
	Price    float64
	Margin   float64
	// ChargeToCompany is no longer calculated, but saved charts from older views still send it back.
	ChargeToCompany float64 `json:",omitempty"`
	// EcoEnergy is absent from charts saved before the Sun Almanac and then reads as zero until views are rebuilt.
	EcoEnergy float64 `json:",omitempty"`
}
