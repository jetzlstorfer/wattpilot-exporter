package handlers

import (
	"fmt"
	"html/template"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/forecast"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
)

// MarkupVersion changes whenever saved dashboard, chart or forecast markup becomes
// incompatible with the shell. Clients rebuild older saved views once they are online.
const MarkupVersion = 2

// A day with this much energy gets the largest calendar disc.
const fullDiscKwh = 50.0

// Almanac holds presentation-only values for the Sun Almanac dashboard.
type Almanac struct {
	MonthName       string
	Year            string
	EcoShare        float64
	EcoPercent      int
	OfficialRate    float64
	PurchaseRate    float64
	PurchaseCost    float64
	NetworkFee      float64
	ChargingHours   float64
	BatteryCapacity float64
	Consumption     float64
	BatteryFills    float64
	RangeKm         int
	Batteries       []float64
	Calendar        []CalendarCell
	Days            []ChargingDay
	SoFarDay        int
}

type CalendarCell struct {
	Blank   bool
	Day     int
	Sunday  bool
	Today   bool
	Future  bool
	Weekday string
	Charge  *ChargingDay
}

type ChargingDay struct {
	Day          int
	Label        string
	Energy       float64
	EcoShare     float64
	EcoPercent   int
	Size         float64
	Sessions     []SessionPoint
	Prev, Next   int
	PrevLabel    string
	NextLabel    string
	BatteryFills float64
	RangeKm      int
}

func estimates(energy float64, s settings.Settings) (fills float64, km int) {
	if s.BatteryCapacity() > 0 {
		fills = wattpilot.RoundFloat(energy/s.BatteryCapacity(), 1)
	}
	if s.Consumption() > 0 {
		km = int(math.Round(energy / s.Consumption() * 100))
	}
	return fills, km
}

func newAlmanac(month time.Time, sessions []SessionPoint, starts []time.Time, energy, ecoEnergy float64, s settings.Settings, now time.Time, current bool) Almanac {
	a := Almanac{MonthName: month.Format("January"), Year: month.Format("2006"),
		BatteryCapacity: s.BatteryCapacity(), Consumption: s.Consumption()}
	if energy > 0 {
		a.EcoShare = math.Min(1, ecoEnergy/energy)
		a.EcoPercent = int(math.Round(a.EcoShare * 100))
	}
	a.BatteryFills, a.RangeKm = estimates(energy, s)
	glyphs := int(math.Min(8, math.Max(1, math.Ceil(a.BatteryFills-1e-9))))
	for i := 0; i < glyphs; i++ {
		a.Batteries = append(a.Batteries, math.Max(0, math.Min(1, a.BatteryFills-float64(i))))
	}

	days := map[int]*ChargingDay{}
	for i, session := range sessions {
		day := session.endAt.Day()
		if i < len(starts) && starts[i].Year() == month.Year() && starts[i].Month() == month.Month() {
			day = starts[i].Day()
		}
		if days[day] == nil {
			days[day] = &ChargingDay{Day: day}
		}
		d := days[day]
		d.Energy += session.Energy
		d.EcoShare += session.Energy * session.Eco / 100
		d.Sessions = append(d.Sessions, session)
	}
	numbers := make([]int, 0, len(days))
	for day := range days {
		numbers = append(numbers, day)
	}
	sort.Ints(numbers)
	label := func(day int) string {
		return time.Date(month.Year(), month.Month(), day, 12, 0, 0, 0, time.UTC).Format("Mon 2 Jan")
	}
	for i, day := range numbers {
		d := days[day]
		if d.Energy > 0 {
			d.EcoShare = math.Min(1, d.EcoShare/d.Energy)
		}
		d.Energy = wattpilot.RoundFloat(d.Energy, 2)
		d.EcoPercent = int(math.Round(d.EcoShare * 100))
		d.Size = math.Sqrt(math.Min(1, d.Energy/fullDiscKwh))
		d.Label = time.Date(month.Year(), month.Month(), day, 12, 0, 0, 0, time.UTC).Format("Monday 2 January")
		d.BatteryFills, d.RangeKm = estimates(d.Energy, s)
		// Oldest first inside a day reads like the day itself.
		for l, r := 0, len(d.Sessions)-1; l < r; l, r = l+1, r-1 {
			d.Sessions[l], d.Sessions[r] = d.Sessions[r], d.Sessions[l]
		}
		if i > 0 {
			d.Prev, d.PrevLabel = numbers[i-1], label(numbers[i-1])
		}
		if i < len(numbers)-1 {
			d.Next, d.NextLabel = numbers[i+1], label(numbers[i+1])
		}
		a.Days = append(a.Days, *d)
	}
	byDay := map[int]*ChargingDay{}
	for i := range a.Days {
		byDay[a.Days[i].Day] = &a.Days[i]
	}

	first := time.Date(month.Year(), month.Month(), 1, 12, 0, 0, 0, time.UTC)
	daysInMonth := first.AddDate(0, 1, -1).Day()
	today := 0
	if current {
		today = now.Day()
		a.SoFarDay = today
	}
	for i := 0; i < (int(first.Weekday())+6)%7; i++ {
		a.Calendar = append(a.Calendar, CalendarCell{Blank: true})
	}
	for day := 1; day <= daysInMonth; day++ {
		date := first.AddDate(0, 0, day-1)
		a.Calendar = append(a.Calendar, CalendarCell{
			Day: day, Sunday: date.Weekday() == time.Sunday, Today: day == today,
			Future: today > 0 && day > today, Weekday: date.Format("Monday"), Charge: byDay[day],
		})
	}
	for len(a.Calendar)%7 != 0 {
		a.Calendar = append(a.Calendar, CalendarCell{Blank: true})
	}
	return a
}

// pie draws a two-ink disc: the sun wedge is the Eco share, the rest is grid.
func pie(share float64, class string) template.HTML {
	share = math.Max(0, math.Min(1, share))
	var body string
	switch {
	case share < 0.005:
		body = `<circle r="10" class="p-grid"/>`
	case share > 0.995:
		body = `<circle r="10" class="p-sun"/>`
	default:
		angle := share * 2 * math.Pi
		large := 0
		if share > 0.5 {
			large = 1
		}
		body = fmt.Sprintf(`<circle r="10" class="p-grid"/><path class="p-sun" d="M0 0V-10A10 10 0 %d 1 %.3f %.3fZ"/>`,
			large, 10*math.Sin(angle), -10*math.Cos(angle))
	}
	return template.HTML(`<svg class="pie ` + template.HTMLEscapeString(class) + `" viewBox="-11 -11 22 22" aria-hidden="true" focusable="false">` +
		body + `<circle r="10" class="p-ring"/></svg>`)
}

func thousands(value int) string {
	text := fmt.Sprint(int(math.Abs(float64(value))))
	var out strings.Builder
	if value < 0 {
		out.WriteByte('-')
	}
	for i, r := range text {
		if i > 0 && (len(text)-i)%3 == 0 {
			out.WriteByte(',')
		}
		out.WriteRune(r)
	}
	return out.String()
}

func wholePart(value float64) string { return thousands(int(math.Floor(math.Round(value*100) / 100))) }

func decimalPart(value float64) string {
	text := fmt.Sprintf("%.2f", value)
	return text[strings.IndexByte(text, '.'):]
}

func percent(share float64) int { return int(math.Round(share * 100)) }

func templateFuncs() template.FuncMap {
	return template.FuncMap{
		"defaults": settings.Defaults, "pie": pie, "thousands": thousands, "whole": wholePart,
		"decimals": decimalPart, "percent": percent, "forecastStrip": newForecastStrip,
		"mul":        func(a, b float64) float64 { return a * b },
		"add1":       func(i int) int { return i + 1 },
		"skyLevel":   func(share float64) string { return fmt.Sprintf("%.3f", share) },
		"monthLabel": monthLabel,
		"euro":       func(value float64) string { return wholePart(value) + decimalPart(value) },
		"monthEco": func(m MonthStat) float64 {
			if m.Energy <= 0 {
				return 0
			}
			return math.Min(1, m.EcoEnergy/m.Energy)
		},
	}
}

// ChartsData drives the "Year in suns" chart page. Months keeps the stored chart order.
type ChartsData struct {
	Months      []MonthStat
	Ledger      []MonthStat
	Years       []ChartYear
	Margins     []MarginBar
	MarginMax   float64
	MarginHalf  float64
	HasNegative bool
	Total       ChartTotal
	HasHistory  bool
}

type ChartTotal struct {
	Energy, Official, Margin float64
	Sessions, RangeKm        int
	EcoShare                 float64
	Sunniest, Biggest        string
	SunniestPercent          int
	BiggestEnergy            float64
}

type ChartYear struct {
	Year             string
	Energy, Official float64
	Columns          []SkyColumn
}

type SkyColumn struct {
	Key, Short, Label          string
	Energy, Official           float64
	Height, EcoShare           float64
	Out, Empty, Partial, Sunny bool
}

type MarginBar struct {
	Key, Short, Label string
	Value, Up, Down   float64
	YearStart         string
	Best              bool
}

func newChartsData(months []MonthStat, s settings.Settings, current string) ChartsData {
	if months == nil {
		months = []MonthStat{}
	}
	data := ChartsData{Months: months, HasHistory: len(months) > 0}
	byKey := map[string]MonthStat{}
	maxEnergy, maxMargin := 0.0, 0.0
	var eco float64
	for _, m := range months {
		byKey[m.Month] = m
		maxEnergy = math.Max(maxEnergy, m.Energy)
		maxMargin = math.Max(maxMargin, math.Abs(m.Margin))
		data.HasNegative = data.HasNegative || m.Margin < 0
		data.Total.Energy += m.Energy
		data.Total.Official += m.Price
		data.Total.Margin += m.Margin
		data.Total.Sessions += m.Sessions
		eco += m.EcoEnergy
		if m.Energy > data.Total.BiggestEnergy {
			data.Total.BiggestEnergy, data.Total.Biggest = m.Energy, monthLabel(m.Month)
		}
		if m.Energy > 0 && (data.Total.Sunniest == "" || m.EcoEnergy/m.Energy > float64(data.Total.SunniestPercent)/100) {
			data.Total.Sunniest, data.Total.SunniestPercent = monthLabel(m.Month), percent(m.EcoEnergy/m.Energy)
		}
	}
	if data.Total.Energy > 0 {
		data.Total.EcoShare = eco / data.Total.Energy
	}
	_, data.Total.RangeKm = estimates(data.Total.Energy, s)
	data.MarginMax, data.MarginHalf = maxMargin, maxMargin/2
	data.Ledger = append([]MonthStat(nil), months...)
	sort.Slice(data.Ledger, func(i, j int) bool { return data.Ledger[i].Month > data.Ledger[j].Month })
	if len(months) == 0 {
		return data
	}
	first, last := data.Ledger[len(data.Ledger)-1].Month, data.Ledger[0].Month
	if current > last {
		last = current
	}
	for year := last[:4]; year >= first[:4]; year = fmt.Sprint(atoi(year) - 1) {
		row := ChartYear{Year: year}
		for m := 1; m <= 12; m++ {
			key := fmt.Sprintf("%s-%02d", year, m)
			stat, ok := byKey[key]
			column := SkyColumn{Key: key, Short: shortMonth(key), Label: monthLabel(key), Out: !ok, Partial: key == current}
			if ok {
				column.Energy, column.Official, column.Empty = stat.Energy, stat.Price, stat.Sessions == 0
				if maxEnergy > 0 {
					column.Height = stat.Energy / maxEnergy
				}
				if stat.Energy > 0 {
					column.EcoShare = math.Min(1, stat.EcoEnergy/stat.Energy)
				}
				column.Sunny = column.EcoShare >= 0.5
				row.Energy += stat.Energy
				row.Official += stat.Price
			}
			row.Columns = append(row.Columns, column)
		}
		data.Years = append(data.Years, row)
	}
	chronological := append([]MonthStat(nil), data.Ledger...)
	sort.Slice(chronological, func(i, j int) bool { return chronological[i].Month < chronological[j].Month })
	for i, m := range chronological {
		bar := MarginBar{Key: m.Month, Short: shortMonth(m.Month), Label: monthLabel(m.Month), Value: m.Margin}
		if maxMargin > 0 {
			bar.Up, bar.Down = math.Max(0, m.Margin)/maxMargin, math.Max(0, -m.Margin)/maxMargin
		}
		if i == 0 || m.Month[5:] == "01" {
			bar.YearStart = m.Month[:4]
		}
		data.Margins = append(data.Margins, bar)
	}
	best := -1
	for i, bar := range data.Margins {
		if bar.Value > 0 && (best < 0 || bar.Value > data.Margins[best].Value) {
			best = i
		}
	}
	if best >= 0 {
		data.Margins[best].Best = true
	}
	return data
}

func atoi(text string) int {
	value := 0
	_, _ = fmt.Sscan(text, &value)
	return value
}

func monthLabel(key string) string {
	t, err := time.Parse("2006-01", key)
	if err != nil {
		return key
	}
	return t.Format("January 2006")
}

func shortMonth(key string) string {
	t, err := time.Parse("2006-01", key)
	if err != nil {
		return key
	}
	return t.Format("Jan")
}

// ForecastStrip lays out the 24-hour estimate as responsive HTML columns plus one temperature line.
type ForecastStrip struct {
	Columns             []StripColumn
	Points              string
	Count               int
	Low, High           StripMark
	HasPV, HasBest      bool
	BestLeft, BestWidth float64
}

type StripColumn struct {
	Hour, Day string
	ShowHour  bool
	PV        float64
	Best      bool
	Night     bool
}

type StripMark struct {
	Left, Top float64
	Label     string
}

func newForecastStrip(f forecast.DashboardForecast) ForecastStrip {
	strip := ForecastStrip{Count: len(f.Hours)}
	if len(f.Hours) == 0 {
		return strip
	}
	maxPV, low, high := 0.0, f.Hours[0].TemperatureC, f.Hours[0].TemperatureC
	for _, h := range f.Hours {
		maxPV = math.Max(maxPV, h.PVKwh)
		low, high = math.Min(low, h.TemperatureC), math.Max(high, h.TemperatureC)
	}
	strip.HasPV = maxPV > 0
	span := math.Max(4, high-low)
	y := func(t float64) float64 { return 88 - (t-low)/span*70 }
	var points []string
	lowIndex, highIndex := 0, 0
	previousDay := ""
	for i, h := range f.Hours {
		day, hour := h.TimeLabel, h.TimeLabel
		if parts := strings.SplitN(h.TimeLabel, " ", 2); len(parts) == 2 {
			day, hour = parts[0], parts[1]
		}
		column := StripColumn{Hour: strings.SplitN(hour, ":", 2)[0], ShowHour: i%3 == 0, Best: h.Recommended}
		if day != previousDay && i > 0 {
			column.Day = day
		}
		previousDay = day
		if maxPV > 0 {
			column.PV = h.PVKwh / maxPV
			column.Night = h.PVKwh == 0
		}
		if h.Recommended {
			if !strip.HasBest {
				strip.BestLeft = float64(i) / float64(len(f.Hours)) * 100
			}
			strip.HasBest = true
			strip.BestWidth = (float64(i)+1)/float64(len(f.Hours))*100 - strip.BestLeft
		}
		strip.Columns = append(strip.Columns, column)
		points = append(points, fmt.Sprintf("%.2f,%.2f", float64(i)+0.5, y(h.TemperatureC)))
		if h.TemperatureC < f.Hours[lowIndex].TemperatureC {
			lowIndex = i
		}
		if h.TemperatureC > f.Hours[highIndex].TemperatureC {
			highIndex = i
		}
	}
	strip.Points = strings.Join(points, " ")
	mark := func(i int) StripMark {
		return StripMark{Left: (float64(i) + 0.5) / float64(len(f.Hours)) * 100, Top: y(f.Hours[i].TemperatureC),
			Label: strings.Replace(fmt.Sprintf("%.1f°", f.Hours[i].TemperatureC), "-", "−", 1)}
	}
	strip.Low, strip.High = mark(lowIndex), mark(highIndex)
	return strip
}
