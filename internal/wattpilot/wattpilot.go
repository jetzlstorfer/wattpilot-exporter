package wattpilot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
)

const WattpilotDataUrl = "https://data.wattpilot.io/api/v1/direct_json?timezone=Europe%2FVienna"
const FetchTimeoutSeconds = 10
const MaxPayload = 8 << 20
const MaxSessions = 10000

var tracer = otel.Tracer("github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot")
var httpClient = &http.Client{
	Timeout:       FetchTimeoutSeconds * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type WattpilotColumn struct {
	Key       string `json:"key"`
	Caption   string `json:"caption,omitempty"`
	Hide      bool   `json:"hide,omitempty"`
	HideInCsv bool   `json:"hideInCsv,omitempty"`
	Unit      string `json:"unit,omitempty"`
	Type      string `json:"type,omitempty"`
}

type WattpilotData struct {
	Columns []WattpilotColumn `json:"columns"`
	Data    []WattpilotEntry  `json:"data"`
}

type WattpilotEntry struct {
	SessionNumber     int     `json:"session_number"`
	SessionIdentifier string  `json:"session_identifier"`
	IDChip            string  `json:"id_chip"`
	IDChipName        string  `json:"id_chip_name"`
	Eco               float64 `json:"eco"`
	Nexttrip          int     `json:"nexttrip"`
	Start             string  `json:"start"`
	End               string  `json:"end"`
	StartUnix         int64   `json:"startUnix"`
	EndUnix           int64   `json:"endUnix"`
	SecondsTotal      string  `json:"seconds_total"`
	SecondsCharged    string  `json:"seconds_charged"`
	MaxPower          float64 `json:"max_power"`
	MaxCurrent        float64 `json:"max_current"`
	Energy            float64 `json:"energy"`
	EtoStart          float64 `json:"eto_start"`
	EtoEnd            float64 `json:"eto_end"`
	// Export links can embed credentials. They are never decoded, returned or persisted.
}

var location, _ = time.LoadLocation("Europe/Vienna")

var (
	ErrProviderData    = errors.New("invalid Wattpilot response")
	ErrProviderKey     = errors.New("Wattpilot rejected the export key")
	ErrProviderTimeout = errors.New("Wattpilot did not respond in time")
)

func ParseJSON(payload []byte) (WattpilotData, error) {
	var data WattpilotData
	if len(payload) > MaxPayload || json.Unmarshal(payload, &data) != nil {
		return WattpilotData{}, ErrProviderData
	}
	// Export display strings may be localized. The provider's Unix fields are milliseconds.
	const layout = "02.01.2006 15:04:05"
	for i := range data.Data {
		e := &data.Data[i]
		_, startErr := time.ParseInLocation(layout, e.Start, location)
		_, endErr := time.ParseInLocation(layout, e.End, location)
		if startErr == nil && endErr == nil {
			continue
		}
		start, end := time.UnixMilli(e.StartUnix).In(location), time.UnixMilli(e.EndUnix).In(location)
		if start.Year() < 2024 || end.Year() > 2099 || end.Before(start) {
			return WattpilotData{}, ErrProviderData
		}
		e.Start, e.End = start.Format(layout), end.Format(layout)
	}
	if err := Validate(data); err != nil {
		return WattpilotData{}, ErrProviderData
	}
	return data, nil
}

func Validate(data WattpilotData) error {
	if data.Columns == nil || data.Data == nil || len(data.Columns) == 0 || len(data.Columns) > 32 || len(data.Data) > MaxSessions {
		return errors.New("invalid charging payload dimensions")
	}
	seen := map[string]bool{}
	for _, col := range data.Columns {
		if len(col.Key) == 0 || len(col.Key) > 64 || len(col.Caption) > 160 ||
			len(col.Unit) > 40 || len(col.Type) > 40 || seen[col.Key] {
			return errors.New("invalid charging columns")
		}
		seen[col.Key] = true
	}
	for _, entry := range data.Data {
		end, err := time.ParseInLocation("02.01.2006 15:04:05", entry.End, location)
		start, startErr := time.ParseInLocation("02.01.2006 15:04:05", entry.Start, location)
		if err != nil || startErr != nil || end.Before(start) || end.Year() < 2024 || end.Year() > 2099 ||
			len(entry.SessionIdentifier) > 256 || len(entry.IDChip) > 160 || len(entry.IDChipName) > 160 ||
			len(entry.SecondsTotal) > 32 || len(entry.SecondsCharged) > 32 || entry.Energy < 0 ||
			entry.Eco < 0 || entry.Eco > 100 || entry.Energy > 100000 {
			return errors.New("invalid charging session")
		}
		for _, v := range []float64{entry.Eco, entry.Energy, entry.MaxPower, entry.MaxCurrent, entry.EtoStart, entry.EtoEnd} {
			if math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > 1e12 {
				return errors.New("invalid charging measurement")
			}
		}
	}
	return nil
}

// FetchJSON deliberately never records the credential-bearing URL or raw HTTP errors.
func FetchJSON(ctx context.Context, fetchURL string) ([]byte, error) {
	ctx, span := tracer.Start(ctx, "FetchWattpilot")
	defer span.End()
	fail := func(err error) ([]byte, error) {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL, nil)
	if err != nil {
		return fail(errors.New("unable to create Wattpilot request"))
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return fail(ErrProviderTimeout)
		}
		return fail(errors.New("Wattpilot could not be reached"))
	}
	defer func() { _ = resp.Body.Close() }()
	span.SetAttributes(attribute.Int("http.status_code", resp.StatusCode))
	if resp.StatusCode != http.StatusOK {
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			return fail(ErrProviderKey)
		}
		return fail(errors.New("Wattpilot rejected the request"))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxPayload+1))
	if err != nil || len(body) > MaxPayload {
		return fail(errors.New("unable to read bounded Wattpilot response"))
	}
	return body, nil
}

const MaxKeyLength = 2048
const MaxKeyInputLength = 4096

var errInvalidKey = errors.New("invalid export key")

// NormalizeKey accepts the bare export key or a data.wattpilot.io link (export page,
// direct_json or direct_export) and returns only the e parameter value.
func NormalizeKey(input string) (string, error) {
	value := strings.TrimSpace(input)
	if value == "" || len(value) > MaxKeyInputLength {
		return "", errInvalidKey
	}
	lower := strings.ToLower(value)
	switch {
	case strings.Contains(value, "://") || strings.HasPrefix(lower, "data.wattpilot.io"):
		if !strings.Contains(value, "://") {
			value = "https://" + value
		}
		u, err := url.Parse(value)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || !strings.EqualFold(u.Hostname(), "data.wattpilot.io") {
			return "", errInvalidKey
		}
		value = u.Query().Get("e")
	case strings.HasPrefix(value, "?") || strings.HasPrefix(lower, "e="):
		query, err := url.ParseQuery(strings.TrimPrefix(value, "?"))
		if err != nil {
			return "", errInvalidKey
		}
		value = query.Get("e")
	case strings.Contains(value, "%"):
		decoded, err := url.PathUnescape(value)
		if err != nil {
			return "", errInvalidKey
		}
		value = decoded
	}
	if value == "" || len(value) > MaxKeyLength || strings.ContainsAny(value, " \t\r\n") {
		return "", errInvalidKey
	}
	return value, nil
}

func CurrentMonth() string { return time.Now().In(location).Format("2006-01") }

func Fetch(ctx context.Context, key, month string) (WattpilotData, error) {
	key, err := NormalizeKey(key)
	if err != nil {
		return WattpilotData{}, err
	}
	start, end := "2024-06", CurrentMonth()
	if month != "" {
		start, end = month, month
	}
	payload, err := FetchJSON(ctx, PrepUrl(WattpilotDataUrl, GetUnixTimestampStart(start), GetUnixTimestampEnd(end), key))
	if err != nil {
		return WattpilotData{}, err
	}
	return ParseJSON(payload)
}

func PrepUrl(base, from, to, key string) string {
	u, err := url.Parse(base)
	if err != nil {
		panic("invalid fixed upstream URL")
	}
	q := u.Query()
	if from != "" && to != "" {
		q.Set("from", from)
		q.Set("to", to)
	} else {
		q.Del("from")
		q.Del("to")
	}
	q.Set("e", key)
	u.RawQuery = q.Encode()
	return u.String()
}

func GetUnixTimestampStart(month string) string {
	t, _ := time.ParseInLocation("2006-01", month, location)
	return strconv.FormatInt(t.UnixMilli(), 10)
}
func GetUnixTimestampEnd(month string) string {
	t, _ := time.ParseInLocation("2006-01", month, location)
	return strconv.FormatInt(t.AddDate(0, 1, 0).Add(-time.Second).UnixMilli(), 10)
}
func GetPrevMonth(month string) string {
	t, _ := time.Parse("2006-01", month)
	t = t.AddDate(0, -1, 0)
	if t.Before(time.Date(2024, 6, 1, 0, 0, 0, 0, time.UTC)) {
		return ""
	}
	return t.Format("2006-01")
}
func GetNextMonth(month string) string {
	t, _ := time.Parse("2006-01", month)
	t = t.AddDate(0, 1, 0)
	if t.Format("2006-01") > time.Now().In(location).Format("2006-01") {
		return ""
	}
	return t.Format("2006-01")
}
func RoundFloat(v float64, precision uint) float64 {
	ratio := math.Pow(10, float64(precision))
	return math.Round(v*ratio) / ratio
}
func Month(end string) string {
	t, _ := time.Parse("02.01.2006 15:04:05", end)
	return fmt.Sprintf("%04d-%02d", t.Year(), t.Month())
}
func CalculatePrice(s settings.Settings, end string, energy float64) float64 {
	return energy * s.OfficialPrice(Month(end))
}
func CalculatePriceMargin(s settings.Settings, end string, energy, eco float64) float64 {
	if eco == 100 {
		return CalculatePrice(s, end, energy)
	}
	return energy * (s.OfficialPrice(Month(end)) - s.PurchasePrice(Month(end)))
}
