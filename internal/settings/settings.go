package settings

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Settings is supplied by each request, never stored by the host.
type Settings struct {
	CarModel                  string             `json:"carModel"`
	OfficialPrices            map[string]float64 `json:"officialPrices"`
	PurchasePrices            map[string]float64 `json:"purchasePrices"`
	NetworkFeeMonthly         float64            `json:"networkFeeMonthly"`
	LiveChargingWindowMinutes int                `json:"liveChargingWindowMinutes"`
	DataTTLMinutes            int                `json:"dataTTLMinutes"`
	HomeAddress               string             `json:"homeAddress"`
	HomeLatitude              float64            `json:"homeLatitude"`
	HomeLongitude             float64            `json:"homeLongitude"`
	PVPeakKW                  float64            `json:"pvPeakKw"`
	PVPerformanceFactor       float64            `json:"pvPerformanceFactor"`
	ForecastTTLMinutes        int                `json:"forecastTTLMinutes"`
	// Optional: settings saved before these existed omit them and use the defaults. Zero hides the estimate.
	BatteryCapacityKwh     *float64 `json:"batteryCapacityKwh,omitempty"`
	ConsumptionKwhPer100Km *float64 `json:"consumptionKwhPer100Km,omitempty"`
}

const (
	defaultBatteryCapacityKwh     = 75
	defaultConsumptionKwhPer100Km = 19
)

func Defaults() Settings {
	battery, consumption := float64(defaultBatteryCapacityKwh), float64(defaultConsumptionKwhPer100Km)
	return Settings{
		CarModel: "Volvo EX40",
		OfficialPrices: map[string]float64{
			"2024": 0.33182, "2025": 0.35889, "2026": 0.32806,
			"2027": 0.32700, // https://findok.bmf.gv.at/findok/volltext?dokumentId=a7569128-308f-4383-bba7-06eaaef412f5
		},
		PurchasePrices:    map[string]float64{"2024": 0.2824, "2025": 0.25, "2026": 0.25},
		NetworkFeeMonthly: 4.20, LiveChargingWindowMinutes: 5, DataTTLMinutes: 30,
		PVPerformanceFactor: 0.82, ForecastTTLMinutes: 120,
		BatteryCapacityKwh: &battery, ConsumptionKwhPer100Km: &consumption,
	}
}

// BatteryCapacity is only used for the labelled "battery fills" estimate.
func (s Settings) BatteryCapacity() float64 {
	if s.BatteryCapacityKwh == nil {
		return defaultBatteryCapacityKwh
	}
	return *s.BatteryCapacityKwh
}

// Consumption is only used for the labelled "km of range" estimate.
func (s Settings) Consumption() float64 {
	if s.ConsumptionKwhPer100Km == nil {
		return defaultConsumptionKwhPer100Km
	}
	return *s.ConsumptionKwhPer100Km
}

var priceKey = regexp.MustCompile(`^20[0-9]{2}(-(0[1-9]|1[0-2]))?$`)

func finite(value, min, max float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= min && value <= max
}

func (s Settings) Validate() error {
	if len(s.CarModel) > 160 || len(s.HomeAddress) > 300 ||
		!finite(s.NetworkFeeMonthly, 0, 10000) || !finite(s.HomeLatitude, -90, 90) ||
		!finite(s.HomeLongitude, -180, 180) || !finite(s.PVPeakKW, 0, 1000) ||
		!finite(s.PVPerformanceFactor, 0.1, 1.2) ||
		s.LiveChargingWindowMinutes < 1 || s.LiveChargingWindowMinutes > 1440 ||
		s.DataTTLMinutes < 1 || s.DataTTLMinutes > 10080 ||
		s.ForecastTTLMinutes < 1 || s.ForecastTTLMinutes > 10080 ||
		!finite(s.BatteryCapacity(), 0, 1000) || !finite(s.Consumption(), 0, 200) {
		return errors.New("settings outside supported limits")
	}
	for _, prices := range []map[string]float64{s.OfficialPrices, s.PurchasePrices} {
		if prices == nil || len(prices) > 200 {
			return errors.New("invalid price map")
		}
		for key, value := range prices {
			if !priceKey.MatchString(key) || !finite(value, 0, 100) {
				return errors.New("invalid price entry")
			}
		}
	}
	return nil
}

// Exact month, then year override, then immutable defaults (historical 2025 fallback).
func price(key string, prices, defaults map[string]float64) float64 {
	if p, ok := prices[key]; ok {
		return p
	}
	year := key
	if len(key) == 7 {
		year = key[:4]
	}
	if p, ok := prices[year]; ok {
		return p
	}
	if p, ok := defaults[year]; ok {
		return p
	}
	return defaults["2025"]
}

func (s Settings) OfficialPrice(key string) float64 {
	return price(key, s.OfficialPrices, Defaults().OfficialPrices)
}

func (s Settings) PurchasePrice(key string) float64 {
	return price(key, s.PurchasePrices, Defaults().PurchasePrices)
}

var settingsHTTPClient = &http.Client{
	Timeout:       6 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// Helper requests use only fixed providers. No URL, address or upstream body enters errors.
func get(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, errors.New("unable to create provider request")
	}
	req.Header.Set("User-Agent", "wattpilot-exporter/2.0")
	resp, err := settingsHTTPClient.Do(req)
	if err != nil {
		return nil, errors.New("provider unavailable")
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("provider rejected request")
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20+1))
	if err != nil || len(body) > 2<<20 {
		return nil, errors.New("invalid provider response")
	}
	return body, nil
}

func FetchSteirerStromFlexPrice(ctx context.Context) (float64, error) {
	body, err := get(ctx, "https://www.tarife.at/energie/anbieter/energie-steiermark/steirerstrom-flex-391")
	if err != nil {
		return 0, err
	}
	re := regexp.MustCompile(`Arbeitspreis[\s\S]*?<span[^>]*class="[^"]*align-baseline[^"]*"[^>]*>\s*(\d+,\d+)\s*</span>`)
	matches := re.FindSubmatch(body)
	if len(matches) < 2 {
		return 0, errors.New("price not found")
	}
	p, err := strconv.ParseFloat(strings.Replace(string(matches[1]), ",", ".", 1), 64)
	if err != nil || !finite(p, 0, 10000) {
		return 0, errors.New("invalid provider price")
	}
	return p / 100, nil
}

func GeocodeAddress(ctx context.Context, address string) (float64, float64, string, error) {
	if strings.TrimSpace(address) == "" || len(address) > 300 {
		return 0, 0, "", errors.New("invalid address")
	}
	query := url.Values{"name": {address}, "count": {"1"}, "language": {"en"}, "format": {"json"}}
	body, err := get(ctx, "https://geocoding-api.open-meteo.com/v1/search?"+query.Encode())
	var data struct {
		Results []struct {
			Name      string  `json:"name"`
			Latitude  float64 `json:"latitude"`
			Longitude float64 `json:"longitude"`
		} `json:"results"`
	}
	if err == nil && json.Unmarshal(body, &data) == nil && len(data.Results) > 0 {
		m := data.Results[0]
		if finite(m.Latitude, -90, 90) && finite(m.Longitude, -180, 180) {
			return m.Latitude, m.Longitude, m.Name, nil
		}
	}
	query = url.Values{"q": {address}, "format": {"jsonv2"}, "limit": {"1"}}
	body, err = get(ctx, "https://nominatim.openstreetmap.org/search?"+query.Encode())
	var fallback []struct {
		Lat, Lon    string
		DisplayName string `json:"display_name"`
	}
	if err == nil && json.Unmarshal(body, &fallback) == nil && len(fallback) > 0 {
		lat, e1 := strconv.ParseFloat(fallback[0].Lat, 64)
		lon, e2 := strconv.ParseFloat(fallback[0].Lon, 64)
		if e1 == nil && e2 == nil && finite(lat, -90, 90) && finite(lon, -180, 180) {
			return lat, lon, fallback[0].DisplayName, nil
		}
	}
	return 0, 0, "", errors.New("address could not be resolved")
}
