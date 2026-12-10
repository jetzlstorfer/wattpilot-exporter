package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
	"github.com/xuri/excelize/v2"
)

func fixture() wattpilot.WattpilotData {
	return wattpilot.WattpilotData{Columns: []wattpilot.WattpilotColumn{{Key: "energy"}, {Key: "id_chip_name"}},
		Data: []wattpilot.WattpilotEntry{{Energy: 10, Start: "01.06.2024 10:00:00", End: "01.06.2024 11:00:00"}}}
}
func apiRequest(a *API, action string, body any) *httptest.ResponseRecorder {
	payload, _ := json.Marshal(body)
	r := httptest.NewRequest("POST", "/api/"+action, bytes.NewReader(payload))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Wattpilot-Request", "1")
	w := httptest.NewRecorder()
	a.ServeHTTP(w, r)
	return w
}
func api() *API { return NewAPI(filepath.Join("..", "..", "templates")) }

func TestExplicitFrontendOriginBehindProxy(t *testing.T) {
	for _, tt := range []struct {
		name, configured, origin, forwarded, site string
		want                                      int
	}{
		{"direct host", "", "https://backend.example", "", "same-origin", 400},
		{"linked frontend", "https://app.example", "https://app.example", "", "same-origin", 400},
		{"other origin", "https://app.example", "https://other.example", "", "same-origin", 403},
		{"backend origin excluded", "https://app.example", "https://backend.example", "", "same-origin", 403},
		{"forged forwarding", "", "https://app.example", "app.example", "same-origin", 403},
		{"cross-site metadata", "https://app.example", "https://app.example", "", "cross-site", 403},
		{"origin with path", "", "https://backend.example/path", "", "same-origin", 403},
	} {
		t.Run(tt.name, func(t *testing.T) {
			a, err := NewAPIForOrigin("", tt.configured)
			if err != nil {
				t.Fatal(err)
			}
			r := httptest.NewRequest("POST", "https://backend.example/api/calculate", strings.NewReader("{}"))
			r.Header.Set("Origin", tt.origin)
			r.Header.Set("X-Forwarded-Host", tt.forwarded)
			r.Header.Set("Sec-Fetch-Site", tt.site)
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("X-Wattpilot-Request", "1")
			w := httptest.NewRecorder()
			a.ServeHTTP(w, r)
			if w.Code != tt.want {
				t.Fatalf("got %d, want %d: %s", w.Code, tt.want, w.Body.String())
			}
		})
	}
}

func TestRejectInvalidConfiguredFrontendOrigin(t *testing.T) {
	for _, origin := range []string{"*", "http://app.example", "https://app.example/", "https://user@app.example",
		"https://app.example?x=1", "https://app.example?", "https://app.example#part", "https://app.example#",
		"https://:443", "https://*.example", "//app.example"} {
		if _, err := NewAPIForOrigin("", origin); err == nil {
			t.Errorf("accepted invalid frontend origin %q", origin)
		}
	}
}

func TestConcurrentRequestsDoNotSharePersonalDataOrSettings(t *testing.T) {
	a := api()
	var wg sync.WaitGroup
	for _, price := range []float64{1, 2} {
		wg.Add(1)
		go func(price float64) {
			defer wg.Done()
			s := settings.Defaults()
			s.OfficialPrices["2024-06"] = price
			w := apiRequest(a, "calculate", requestData{Data: fixture(), Settings: s})
			if w.Code != 200 {
				t.Errorf("%d: %s", w.Code, w.Body.String())
				return
			}
			var b bundle
			if json.Unmarshal(w.Body.Bytes(), &b) != nil {
				t.Error("bad JSON")
				return
			}
			if b.Views["2024-06"].TotalPrice != 10*price || b.FetchedAt != "" {
				t.Error("cross-request prices or false freshness")
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Error("private response cached")
			}
		}(price)
	}
	wg.Wait()
}

func TestFetchRedactsUpstreamErrorAndValidates(t *testing.T) {
	a := api()
	a.fetch = func(context.Context, string, string) (wattpilot.WattpilotData, error) {
		return fixture(), errors.New("https://data.wattpilot.io/?e=private-key")
	}
	w := apiRequest(a, "fetch", requestData{Key: "private-key", Settings: settings.Defaults()})
	if w.Code != 502 || strings.Contains(w.Body.String(), "private-key") {
		t.Fatal("unsafe upstream error")
	}
	a.fetch = func(context.Context, string, string) (wattpilot.WattpilotData, error) {
		return wattpilot.WattpilotData{}, nil
	}
	if w := apiRequest(a, "fetch", requestData{Key: "private-key", Settings: settings.Defaults()}); w.Code != 400 {
		t.Fatal("invalid fetch accepted")
	}
	a.fetch = func(context.Context, string, string) (wattpilot.WattpilotData, error) { return fixture(), nil }
	w = apiRequest(a, "fetch", requestData{Key: "private-key", Settings: settings.Defaults()})
	if w.Code != 200 || strings.Contains(w.Body.String(), "private-key") || !strings.Contains(w.Body.String(), "fetchedAt") {
		t.Fatal("invalid successful fetch")
	}
}

func TestFetchNormalizesExportLinksBeforeUpstream(t *testing.T) {
	a := api()
	var got string
	a.fetch = func(_ context.Context, key, _ string) (wattpilot.WattpilotData, error) {
		got = key
		return fixture(), nil
	}
	link := "https://data.wattpilot.io/export?e=synthetic-key"
	if w := apiRequest(a, "fetch", requestData{Key: link, Settings: settings.Defaults()}); w.Code != 200 || got != "synthetic-key" {
		t.Fatalf("link not normalized: %d, %q", w.Code, got)
	}
	got = ""
	w := apiRequest(a, "fetch", requestData{Key: "https://example.com/export?e=synthetic-key", Settings: settings.Defaults()})
	if w.Code != 400 || got != "" || strings.Contains(w.Body.String(), "synthetic-key") {
		t.Fatalf("foreign link reached upstream: %d, %q", w.Code, got)
	}
}

func TestMonthlyFetchOnlyRendersChangedDashboardAndKeepsChartHistory(t *testing.T) {
	a := api()
	month := wattpilot.CurrentMonth()
	input := requestData{Month: month, Settings: settings.Defaults(), Key: "synthetic-only",
		PreviousCharts: []MonthStat{{Month: "2024-06", Sessions: 1, Energy: 10, ChargeToCompany: 3.32}}}
	snapshot := fixture()
	snapshot.Data = []wattpilot.WattpilotEntry{}
	a.fetch = func(_ context.Context, _, m string) (wattpilot.WattpilotData, error) {
		if m != month {
			t.Fatal("expected current-month fetch")
		}
		return snapshot, nil
	}
	w := apiRequest(a, "fetch", input)
	var b bundle
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &b) != nil || len(b.Views) != 1 || b.Views[month].Date != month ||
		len(b.Charts) != 2 || b.Charts[0] != input.PreviousCharts[0] || b.Charts[1].Month != month ||
		!strings.Contains(b.ChartsMarkup, `data-export-month="2024-06"`) || b.FetchedAt == "" || b.Views[month].MarkupVersion != MarkupVersion {
		t.Fatal("unexpected monthly delta or lost historical chart row")
	}
	snapshot = fixture()
	current := snapshot.Data[0]
	day := "01." + month[5:] + "." + month[:4]
	current.Start, current.End = day+" 10:00:00", day+" 11:00:00"
	snapshot.Data = append(snapshot.Data, current)
	w = apiRequest(a, "fetch", input)
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &b) != nil || len(b.Data.Data) != 1 || b.Data.Data[0] != current || b.Views[month].ChargingSessions != 1 {
		t.Fatal("an extra provider row blocked or contaminated the requested month's refresh")
	}
	snapshot = fixture()
	if w := apiRequest(a, "fetch", input); w.Code != http.StatusBadGateway {
		t.Fatal("out-of-month provider response accepted")
	}
	input.Month = "2024-06"
	if w := apiRequest(a, "fetch", input); w.Code != http.StatusBadRequest {
		t.Fatal("historical single-month fetch accepted")
	}
}

func TestAPIValidationAndCapacity(t *testing.T) {
	for _, tt := range []struct {
		name, body, origin, contentType, header string
		status                                  int
	}{
		{"missing header", `{}`, "", "application/json", "", 403},
		{"cross origin", `{}`, "https://other.invalid", "application/json", "1", 403},
		{"form", `{}`, "", "application/x-www-form-urlencoded", "1", 415},
		{"unknown URL", `{"url":"http://internal"}`, "", "application/json", "1", 400},
		{"malformed", `{"settings":`, "", "application/json", "1", 400},
		{"null", `null`, "", "application/json", "1", 400},
		{"trailing", `{} {}`, "", "application/json", "1", 400},
		{"oversized", `{"key":"` + strings.Repeat("x", wattpilot.MaxPayload) + `"}`, "", "application/json", "1", 413},
	} {
		t.Run(tt.name, func(t *testing.T) {
			a := api()
			r := httptest.NewRequest("POST", "/api/calculate", strings.NewReader(tt.body))
			r.Header.Set("Content-Type", tt.contentType)
			r.Header.Set("Origin", tt.origin)
			r.Header.Set("X-Wattpilot-Request", tt.header)
			w := httptest.NewRecorder()
			a.ServeHTTP(w, r)
			if w.Code != tt.status {
				t.Fatalf("%d: %s", w.Code, w.Body.String())
			}
		})
	}
	a := api()
	for i := 0; i < cap(a.slots); i++ {
		a.slots <- struct{}{}
	}
	if w := apiRequest(a, "calculate", requestData{}); w.Code != 429 {
		t.Fatal("concurrency limit missing")
	}
	b := api()
	b.tokens = 0
	w := apiRequest(b, "calculate", requestData{})
	if w.Code != 429 || w.Header().Get("Retry-After") == "" {
		t.Fatal("rate limit missing")
	}
}

func TestExportUsesOnlyProvidedDataAndSettings(t *testing.T) {
	a := api()
	s := settings.Defaults()
	s.CarModel = "Synthetic car"
	s.OfficialPrices["2024-06"] = .5
	w := apiRequest(a, "export", requestData{Data: fixture(), Settings: s, Month: "2024-06"})
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	book, err := excelize.OpenReader(bytes.NewReader(w.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	if v, _ := book.GetCellValue("Sheet1", "B2"); v != "Synthetic car" {
		t.Fatal("wrong car")
	}
	if v, _ := book.GetCellValue("Sheet1", "B6"); v != "5" {
		t.Fatalf("wrong price: %s", v)
	}
}

func TestFragmentsEscapeUserContent(t *testing.T) {
	d := calculateData("2024-06", fixture().Data, settings.Defaults())
	d.Error = `<img src=x onerror=alert(1)>`
	tmpl, err := parsePageTemplate(filepath.Join("..", "..", "templates"), "dashboard.html")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := tmpl.ExecuteTemplate(&out, "dashboard-content", d); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "<img src=x") {
		t.Fatal("unescaped user data")
	}
	if !strings.Contains(out.String(), "&lt;img src=x") {
		t.Fatal("escaped user data was not rendered")
	}
}

var _ http.Handler = (*API)(nil)
