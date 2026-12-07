package handlers

type MonthStat struct {
	Month           string
	Sessions        int
	Energy          float64
	Price           float64
	Margin          float64
	ChargeToCompany float64
}

type ChartsData struct {
	Months []MonthStat
}
