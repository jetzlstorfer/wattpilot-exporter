package wattpilot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Expected official and purchase rates, kept independent of the production defaults.
const (
	officialPrice2024 = 0.33182
	officialPrice2025 = 0.35889
	officialPrice2026 = 0.32806
	officialPrice2027 = 0.32700
	purchasePrice2024 = 0.2824
)

func TestHTTPClientHasTimeout(t *testing.T) {
	if httpClient.Timeout <= 0 {
		t.Errorf("httpClient.Timeout must be > 0, got %v", httpClient.Timeout)
	}
}

func TestFetchJSON_TimesOut(t *testing.T) {
	// Create a test server that never responds.
	slowServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Block until the test context is cancelled.
		<-r.Context().Done()
	}))
	defer slowServer.Close()

	testTimeout := 100 * time.Millisecond
	original := httpClient
	httpClient = &http.Client{Timeout: testTimeout}
	defer func() { httpClient = original }()

	start := time.Now()
	_, err := FetchJSON(context.Background(), slowServer.URL)
	elapsed := time.Since(start)

	if err == nil {
		t.Fatal("FetchJSON should return an error when the server does not respond")
	}
	// Allow generous headroom (10x the configured timeout) to account for CI variability,
	// while still catching a true hang.
	if elapsed > 10*testTimeout {
		t.Errorf("FetchJSON hung for %v; expected it to time out within ~%v", elapsed, testTimeout)
	}
}

func TestRoundFloat(t *testing.T) {
	tests := []struct {
		val       float64
		precision uint
		want      float64
	}{
		{1.234567, 2, 1.23},
		{1.235, 2, 1.24},
		{1.0, 0, 1.0},
		{0.0, 2, 0.0},
		{99.999, 1, 100.0},
		{-1.555, 2, -1.56},
	}
	for _, tt := range tests {
		got := RoundFloat(tt.val, tt.precision)
		if got != tt.want {
			t.Errorf("RoundFloat(%v, %d) = %v, want %v", tt.val, tt.precision, got, tt.want)
		}
	}
}

func TestGetPrevMonth(t *testing.T) {
	tests := []struct {
		input string
		want  string
	}{
		{"2024-07", "2024-06"},
		{"2024-06", ""}, // lower bound
		{"2025-01", "2024-12"},
		{"2024-05", ""}, // before data start
	}
	for _, tt := range tests {
		got := GetPrevMonth(tt.input)
		if got != tt.want {
			t.Errorf("GetPrevMonth(%q) = %q, want %q", tt.input, got, tt.want)
		}
	}
}

func TestGetNextMonth(t *testing.T) {
	// GetNextMonth returns "" if result is after current month,
	// so we test with historical months that are always valid.
	tests := []struct {
		input string
		want  string
	}{
		{"2024-06", "2024-07"},
		{"2024-12", "2025-01"},
		{"2025-06", "2025-07"},
	}
	for _, tt := range tests {
		got := GetNextMonth(tt.input)
		if got != tt.want {
			t.Errorf("GetNextMonth(%q) = %q, want %q", tt.input, got, tt.want)
		}
	}
}

func TestGetOfficialPricePerKwhForMonth(t *testing.T) {
	tests := []struct {
		yearMonth string
		want      float64
	}{
		{"2024-01", officialPrice2024},
		{"2024-12", officialPrice2024},
		{"2025-06", officialPrice2025},
		{"2026-03", officialPrice2026},
		{"2026-12", officialPrice2026},
		{"2027-01", officialPrice2027},
		{"2027-12", officialPrice2027},
		{"2099-01", officialPrice2025}, // unknown year defaults to 2025
	}
	for _, tt := range tests {
		got := settings.Defaults().OfficialPrice(tt.yearMonth)
		if got != tt.want {
			t.Errorf("GetOfficialPricePerKwhForMonth(%q) = %v, want %v", tt.yearMonth, got, tt.want)
		}
	}
}

func TestCalculatePrice(t *testing.T) {
	tests := []struct {
		endTime string
		energy  float64
		want    float64
	}{
		{"15.06.2024 10:00:00", 10.0, 10.0 * officialPrice2024},
		{"15.01.2025 10:00:00", 5.0, 5.0 * officialPrice2025},
		{"15.03.2026 10:00:00", 20.0, 20.0 * officialPrice2026},
		{"31.12.2026 23:59:59", 10.0, 10.0 * officialPrice2026},
		{"01.01.2027 00:00:00", 10.0, 3.27},
		{"31.12.2027 23:59:59", 20.0, 6.54},
	}
	for _, tt := range tests {
		got := CalculatePrice(settings.Defaults(), tt.endTime, tt.energy)
		if RoundFloat(got, 5) != RoundFloat(tt.want, 5) {
			t.Errorf("CalculatePrice(%q, %v) = %v, want %v", tt.endTime, tt.energy, got, tt.want)
		}
	}
}

func TestCalculatePriceMargin(t *testing.T) {
	// eco == 100: margin = energy * sellingPrice
	got := CalculatePriceMargin(settings.Defaults(), "15.06.2024 10:00:00", 10.0, 100)
	want := 10.0 * officialPrice2024
	if RoundFloat(got, 5) != RoundFloat(want, 5) {
		t.Errorf("CalculatePriceMargin(eco=100) = %v, want %v", got, want)
	}

	// eco != 100: margin = energy * (sellingPrice - purchasePrice)
	got = CalculatePriceMargin(settings.Defaults(), "15.06.2024 10:00:00", 10.0, 50)
	want = 10.0 * (officialPrice2024 - purchasePrice2024)
	if RoundFloat(got, 5) != RoundFloat(want, 5) {
		t.Errorf("CalculatePriceMargin(eco=50) = %v, want %v", got, want)
	}
}

func TestCalculatePriceMargin2027(t *testing.T) {
	tests := []struct {
		eco  float64
		want float64
	}{
		{100, 3.27},
		{50, 0.77},
		{0, 0.77},
	}
	for _, tt := range tests {
		got := CalculatePriceMargin(settings.Defaults(), "15.06.2027 10:00:00", 10, tt.eco)
		if RoundFloat(got, 5) != tt.want {
			t.Errorf("CalculatePriceMargin(2027, eco=%v) = %v, want %v", tt.eco, got, tt.want)
		}
	}
}

func TestPrepUrl(t *testing.T) {
	result := PrepUrl(WattpilotDataUrl, "1000", "2000", "mykey")
	if result == "" {
		t.Fatal("PrepUrl returned empty string")
	}
	// Should contain the key
	if !contains(result, "e=mykey") {
		t.Errorf("PrepUrl result should contain e=mykey, got %s", result)
	}
	// Should contain from and to
	if !contains(result, "from=1000") {
		t.Errorf("PrepUrl result should contain from=1000, got %s", result)
	}
	if !contains(result, "to=2000") {
		t.Errorf("PrepUrl result should contain to=2000, got %s", result)
	}

	// Empty from/to should remove them
	result2 := PrepUrl(WattpilotDataUrl, "", "", "mykey")
	if contains(result2, "from=") {
		t.Errorf("PrepUrl with empty from should not contain from=, got %s", result2)
	}
}

func TestGetUnixTimestampStart(t *testing.T) {
	result := GetUnixTimestampStart("2024-06")
	if result == "" {
		t.Fatal("GetUnixTimestampStart returned empty string")
	}
	// Should be a numeric string
	for _, c := range result {
		if c < '0' || c > '9' {
			t.Fatalf("GetUnixTimestampStart returned non-numeric: %s", result)
		}
	}
}

func TestGetUnixTimestampEnd(t *testing.T) {
	start := GetUnixTimestampStart("2024-06")
	end := GetUnixTimestampEnd("2024-06")
	if end <= start {
		t.Errorf("GetUnixTimestampEnd(%q) = %s should be > start = %s", "2024-06", end, start)
	}
}

func TestParseJSON(t *testing.T) {
	jsonData := []byte(`{
		"columns": [{"key": "energy", "caption": "Energy"}],
		"data": [{"session_number": 1, "energy": 12.5, "start": "01.06.2024 10:00:00", "end": "01.06.2024 12:00:00"}]
	}`)

	parsed, err := ParseJSON(jsonData)
	if err != nil {
		t.Fatalf("ParseJSON failed: %v", err)
	}
	if len(parsed.Columns) != 1 {
		t.Errorf("expected 1 column, got %d", len(parsed.Columns))
	}
	if len(parsed.Data) != 1 {
		t.Errorf("expected 1 data entry, got %d", len(parsed.Data))
	}
	if parsed.Data[0].Energy != 12.5 {
		t.Errorf("expected energy 12.5, got %v", parsed.Data[0].Energy)
	}
}

func TestParseJSON_Invalid(t *testing.T) {
	_, err := ParseJSON([]byte(`{invalid json`))
	if err == nil {
		t.Error("ParseJSON should fail on invalid JSON")
	}
}

func TestFetchUsesProviderTimestampsForLocalizedDates(t *testing.T) {
	original := httpClient
	t.Cleanup(func() { httpClient = original })
	// A session crossing midnight in Vienna. Display dates are localized; Unix fields are milliseconds.
	start := time.Date(2026, 11, 30, 22, 40, 0, 0, time.UTC)
	end := start.Add(40 * time.Minute)
	payload := fmt.Sprintf(`{"columns":[{"key":"energy"}],"data":[{"energy":4.5,"start":"30.11.2026, 23:40:00","end":"01.12.2026, 00:20:00","startUnix":%d,"endUnix":%d}]}`, start.UnixMilli(), end.UnixMilli())
	httpClient = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(payload))}, nil
	})}
	data, err := Fetch(context.Background(), "synthetic-only", "2026-12")
	if err != nil || len(data.Data) != 1 || data.Data[0].Start != "30.11.2026 23:40:00" || data.Data[0].End != "01.12.2026 00:20:00" {
		t.Fatal("valid session timestamps did not produce the December charging session", err)
	}
}

func TestParseJSON_APIErrorPayload(t *testing.T) {
	_, err := ParseJSON([]byte(`{"success":false,"message":"Cannot parse key"}`))
	if err == nil {
		t.Fatal("ParseJSON should fail on Wattpilot API error payloads")
	}
	if contains(err.Error(), "Cannot parse key") {
		t.Fatal("upstream error bodies must never be exposed")
	}
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFetchProviderRange(t *testing.T) {
	original := httpClient
	t.Cleanup(func() { httpClient = original })
	for _, tt := range []struct{ month, first, last string }{
		{"2026-03", "2026-03", "2026-03"}, // Vienna changes to daylight saving time in March.
		{"", "2024-06", CurrentMonth()},
	} {
		httpClient = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
			q := r.URL.Query()
			if q.Get("from") != GetUnixTimestampStart(tt.first) || q.Get("to") != GetUnixTimestampEnd(tt.last) || q.Get("timezone") != "Europe/Vienna" {
				t.Error("unexpected provider month bounds")
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"columns":[{"key":"energy"}],"data":[]}`))}, nil
		})}
		if _, err := Fetch(context.Background(), "synthetic-only", tt.month); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCredentialRedactionInErrorsAndSpans(t *testing.T) {
	const secret = "synthetic-private-key"
	exporter := tracetest.NewInMemoryExporter()
	provider := trace.NewTracerProvider(trace.WithSyncer(exporter))
	originalTracer := tracer
	tracer = provider.Tracer("redaction")
	originalClient := httpClient
	t.Cleanup(func() {
		httpClient = originalClient
		tracer = originalTracer
		_ = provider.Shutdown(context.Background())
	})
	httpClient = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		return nil, errors.New("failed: " + r.URL.String())
	})}
	_, err := FetchJSON(context.Background(), PrepUrl(WattpilotDataUrl, "", "", secret))
	if err == nil || strings.Contains(err.Error(), secret) {
		t.Fatalf("unsafe error: %v", err)
	}
	for _, span := range exporter.GetSpans() {
		text := fmt.Sprintf("%+v %+v %+v", span.Attributes, span.Events, span.Status)
		if strings.Contains(text, secret) || strings.Contains(text, "direct_json") {
			t.Fatal("credentials in telemetry")
		}
	}
}

func TestFetchRejectsRedirectsAndInvalidBodies(t *testing.T) {
	original := httpClient
	t.Cleanup(func() { httpClient = original })
	for _, tt := range []struct {
		status int
		body   string
	}{
		{302, ""}, {200, `{"error":"secret-key-in-upstream-message"}`}, {200, `{"columns":[],"data":null}`},
		{200, strings.Repeat("x", MaxPayload+1)},
	} {
		client := *original
		client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: tt.status, Header: http.Header{"Location": {"https://untrusted.invalid"}}, Body: io.NopCloser(strings.NewReader(tt.body)), Request: r}, nil
		})
		httpClient = &client
		_, err := Fetch(context.Background(), "test-key", "")
		if err == nil || strings.Contains(err.Error(), "secret-key") {
			t.Fatalf("unsafe validation: %v", err)
		}
	}
}

func TestValidationAndCredentialLinkRemoval(t *testing.T) {
	valid := `{"columns":[{"key":"energy"}],"data":[{"start":"01.06.2024 10:00:00","end":"01.06.2024 11:00:00","energy":10,"link":"https://example.invalid/?e=secret"}]}`
	data, err := ParseJSON([]byte(valid))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(data)
	if strings.Contains(string(body), "secret") {
		t.Fatal("export link was retained")
	}
	for _, invalid := range []string{
		strings.Replace(valid, `"energy":10`, `"energy":-1`, 1),
		strings.Replace(valid, "01.06.2024 11:00:00", "not a date", 1),
		strings.Replace(valid, "01.06.2024 11:00:00", "01.06.2024 09:00:00", 1),
		`{"columns":null,"data":[]}`, `{"columns":[{"key":"energy"}],"data":null}`,
	} {
		if _, err := ParseJSON([]byte(invalid)); err == nil {
			t.Error("accepted invalid payload")
		}
	}
}
func TestParseJSON_MissingExpectedFields(t *testing.T) {
	_, err := ParseJSON([]byte(`{"foo":"bar"}`))
	if err == nil {
		t.Fatal("ParseJSON should fail when columns/data are missing")
	}
}

func contains(s, substr string) bool {
	return len(s) >= len(substr) && searchString(s, substr)
}

func searchString(s, substr string) bool {
	for i := 0; i <= len(s)-len(substr); i++ {
		if s[i:i+len(substr)] == substr {
			return true
		}
	}
	return false
}

func TestNormalizeKey(t *testing.T) {
	tests := []struct {
		name, input, want string
		ok                bool
	}{
		{"bare key", "synthetic-key_123", "synthetic-key_123", true},
		{"trimmed", "  synthetic-key\n", "synthetic-key", true},
		{"export link", "https://data.wattpilot.io/export?e=synthetic-key", "synthetic-key", true},
		{"direct json link", "https://data.wattpilot.io/api/v1/direct_json?e=synthetic-key&from=1&to=2", "synthetic-key", true},
		{"host without scheme", "data.wattpilot.io/export?e=synthetic-key", "synthetic-key", true},
		{"query", "?e=synthetic-key", "synthetic-key", true},
		{"parameter", "e=synthetic-key", "synthetic-key", true},
		{"percent encoded", "synthetic%2Dkey", "synthetic-key", true},
		{"empty", "", "", false},
		{"other host", "https://example.com/export?e=synthetic-key", "", false},
		{"lookalike host", "https://data.wattpilot.io.example.com/?e=synthetic-key", "", false},
		{"other scheme", "ftp://data.wattpilot.io/?e=synthetic-key", "", false},
		{"link without key", "https://data.wattpilot.io/export", "", false},
		{"whitespace", "synthetic key", "", false},
		{"too long", strings.Repeat("x", MaxKeyLength+1), "", false},
		{"input too long", strings.Repeat("x", MaxKeyInputLength+1), "", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := NormalizeKey(tt.input)
			if (err == nil) != tt.ok || got != tt.want {
				t.Fatalf("NormalizeKey(%q) = %q, %v; want %q, ok=%v", tt.input, got, err, tt.want, tt.ok)
			}
		})
	}
}
