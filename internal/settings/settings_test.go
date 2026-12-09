package settings

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestRequestScopedPricesAndDefaults(t *testing.T) {
	a, b := Defaults(), Defaults()
	a.OfficialPrices = map[string]float64{"2027": 0.4, "2027-06": 0}
	for _, tt := range []struct {
		key  string
		want float64
	}{{"2027-01", .4}, {"2027-06", 0}, {"2026-12", .32806}, {"2099-01", .35889}} {
		if got := a.OfficialPrice(tt.key); got != tt.want {
			t.Errorf("%s = %v, want %v", tt.key, got, tt.want)
		}
	}
	if b.OfficialPrice("2027-01") != .327 {
		t.Fatal("request settings leaked")
	}
	if b.PurchasePrice("2027-01") != .25 {
		t.Fatal("purchase fallback changed")
	}
}

func TestSettingsValidation(t *testing.T) {
	for _, mutate := range []func(*Settings){
		func(s *Settings) { s.DataTTLMinutes = 0 },
		func(s *Settings) { s.OfficialPrices["2027-13"] = .1 },
		func(s *Settings) { s.PurchasePrices["2027"] = -1 },
		func(s *Settings) { s.HomeLatitude = 91 },
		func(s *Settings) { v := -1.0; s.BatteryCapacityKwh = &v },
		func(s *Settings) { v := 201.0; s.ConsumptionKwhPer100Km = &v },
	} {
		s := Defaults()
		mutate(&s)
		if s.Validate() == nil {
			t.Error("accepted invalid settings")
		}
	}
}

func TestEstimateSettingsAreOptional(t *testing.T) {
	var legacy Settings
	if err := json.Unmarshal([]byte(`{"carModel":"EV","officialPrices":{},"purchasePrices":{},"liveChargingWindowMinutes":5,"dataTTLMinutes":30,"pvPerformanceFactor":0.82,"forecastTTLMinutes":120}`), &legacy); err != nil {
		t.Fatal(err)
	}
	if legacy.Validate() != nil || legacy.BatteryCapacity() != 75 || legacy.Consumption() != 19 {
		t.Fatal("settings saved before the estimates must keep working with defaults")
	}
	zero := 0.0
	legacy.BatteryCapacityKwh, legacy.ConsumptionKwhPer100Km = &zero, &zero
	if legacy.Validate() != nil || legacy.BatteryCapacity() != 0 || legacy.Consumption() != 0 {
		t.Fatal("zero must be accepted to hide the estimates")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGeocodeFixedProvidersAndRedaction(t *testing.T) {
	original := settingsHTTPClient
	defer func() { settingsHTTPClient = original }()
	var hosts []string
	settingsHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		hosts = append(hosts, r.URL.Host)
		body := `{"results":[]}`
		if r.URL.Host == "nominatim.openstreetmap.org" {
			body = `[{"lat":"47.1","lon":"15.4","display_name":"Example"}]`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	lat, lon, _, err := GeocodeAddress(context.Background(), "https://not-a-proxy.invalid")
	if err != nil || lat != 47.1 || lon != 15.4 || strings.Join(hosts, ",") != "geocoding-api.open-meteo.com,nominatim.openstreetmap.org" {
		t.Fatal("unexpected geocode result")
	}
	settingsHTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) { return nil, errors.New(r.URL.String()) })
	_, _, _, err = GeocodeAddress(context.Background(), "private-address")
	if err == nil || strings.Contains(err.Error(), "private-address") {
		t.Fatal("unsafe geocode error")
	}
}
