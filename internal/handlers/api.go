package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/forecast"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
	"go.opentelemetry.io/otel"
)

type requestData struct {
	Key            string                  `json:"key,omitempty"`
	Data           wattpilot.WattpilotData `json:"data"`
	Settings       settings.Settings       `json:"settings"`
	Month          string                  `json:"month,omitempty"`
	Months         []string                `json:"months,omitempty"`
	PreviousCharts []MonthStat             `json:"previousCharts,omitempty"`
	Address        string                  `json:"address,omitempty"`
}

type view struct {
	DashboardData
	Markup string `json:"markup"`
	// Each view carries its own version: older clients merge single months into saved bundles.
	MarkupVersion int `json:"markupVersion"`
}

type bundle struct {
	Schema       int                     `json:"schema"`
	Data         wattpilot.WattpilotData `json:"data"`
	Views        map[string]view         `json:"views"`
	Charts       []MonthStat             `json:"charts"`
	ChartsMarkup string                  `json:"chartsMarkup"`
	FetchedAt    string                  `json:"fetchedAt,omitempty"`
}

// Only capacity counters are shared. There is no account, key, settings or response cache.
type API struct {
	templateDir    string
	fetch          func(context.Context, string, string) (wattpilot.WattpilotData, error)
	slots          chan struct{}
	mu             sync.Mutex
	tokens         float64
	upstreamTokens float64
	last           time.Time
	publicOrigin   string
}

func NewAPI(dir string) *API {
	return &API{templateDir: dir, fetch: wattpilot.Fetch, slots: make(chan struct{}, 4),
		tokens: 16, upstreamTokens: 4, last: time.Now()}
}

// NewAPIForOrigin accepts the operator-configured frontend origin when a trusted
// reverse proxy changes Host. Forwarded headers never authorize an origin.
func NewAPIForOrigin(dir, publicOrigin string) (*API, error) {
	a := NewAPI(dir)
	if publicOrigin == "" {
		return a, nil
	}
	u, err := url.Parse(publicOrigin)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || strings.Contains(u.Host, "*") ||
		publicOrigin != "https://"+u.Host {
		return nil, errors.New("WATTPILOT_PUBLIC_ORIGIN must be an HTTPS origin without a path, credentials, query or fragment")
	}
	a.publicOrigin = publicOrigin
	return a, nil
}

func (a *API) admit(upstream bool) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	seconds := now.Sub(a.last).Seconds()
	a.last = now
	a.tokens = min(16, a.tokens+seconds*2)
	a.upstreamTokens = min(4, a.upstreamTokens+seconds*0.5)
	if a.tokens < 1 || (upstream && a.upstreamTokens < 1) {
		return false
	}
	a.tokens--
	if upstream {
		a.upstreamTokens--
	}
	return true
}

func publicSecurityHeaders() map[string]string {
	return map[string]string{
		"Referrer-Policy":         "no-referrer",
		"X-Content-Type-Options":  "nosniff",
		"Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
		"Permissions-Policy":      "camera=(), microphone=(), geolocation=()",
	}
}

func SecurityHeaders(next http.Handler) http.Handler {
	headers := publicSecurityHeaders()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for key, value := range headers {
			w.Header().Set(key, value)
		}
		next.ServeHTTP(w, r)
	})
}

func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	action := strings.TrimPrefix(r.URL.Path, "/api/")
	switch action {
	case "fetch", "calculate", "export", "forecast", "geocode", "tariff":
	default:
		http.NotFound(w, r)
		return
	}
	// No forwarding headers are used for rate-limit identity or origin decisions.
	originHeader := r.Header.Get("Origin")
	origin, err := url.Parse(originHeader)
	allowedOrigin := originHeader == "" || (err == nil && origin.Host == r.Host &&
		(origin.Scheme == "https" || origin.Scheme == "http") && originHeader == origin.Scheme+"://"+origin.Host)
	if a.publicOrigin != "" && originHeader != "" {
		allowedOrigin = originHeader == a.publicOrigin
	}
	if r.URL.RawQuery != "" || r.Header.Get("X-Wattpilot-Request") != "1" ||
		r.Header.Get("Sec-Fetch-Site") == "cross-site" ||
		!allowedOrigin {
		http.Error(w, "Same-origin JSON requests required", http.StatusForbidden)
		return
	}
	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if contentType != "application/json" {
		http.Error(w, "JSON required", http.StatusUnsupportedMediaType)
		return
	}
	upstream := action == "fetch" || action == "forecast" || action == "geocode" || action == "tariff"
	if !a.admit(upstream) {
		w.Header().Set("Retry-After", "30")
		http.Error(w, "Server busy; retry shortly", http.StatusTooManyRequests)
		return
	}
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	default:
		w.Header().Set("Retry-After", "5")
		http.Error(w, "Server busy; retry shortly", http.StatusTooManyRequests)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	ctx, span := otel.Tracer("wattpilot/api").Start(ctx, action)
	defer span.End()
	r = r.WithContext(ctx)
	r.Body = http.MaxBytesReader(w, r.Body, wattpilot.MaxPayload)
	var input requestData
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		var tooLarge *http.MaxBytesError
		status := http.StatusBadRequest
		if errors.As(err, &tooLarge) {
			status = http.StatusRequestEntityTooLarge
		}
		http.Error(w, "Invalid or oversized request", status)
		return
	}
	if decoder.Decode(&struct{}{}) != io.EOF {
		http.Error(w, "Invalid request", 400)
		return
	}
	if action != "geocode" && action != "tariff" {
		if input.Settings.Validate() != nil {
			http.Error(w, "Invalid settings", 400)
			return
		}
	}
	switch action {
	case "geocode":
		lat, lon, _, err := settings.GeocodeAddress(ctx, input.Address)
		if err != nil {
			http.Error(w, "Address could not be resolved. Try coordinates instead.", http.StatusBadGateway)
			return
		}
		writeJSON(w, map[string]float64{"latitude": lat, "longitude": lon})
	case "tariff":
		price, err := settings.FetchSteirerStromFlexPrice(ctx)
		if err != nil {
			http.Error(w, "Tariff provider unavailable", http.StatusBadGateway)
			return
		}
		writeJSON(w, map[string]any{"month": time.Now().Format("2006-01"), "price": price})
	case "forecast":
		value := forecast.GetDashboardForecast(ctx, input.Settings)
		if !value.Available {
			http.Error(w, "Forecast unavailable", http.StatusBadGateway)
			return
		}
		tmpl, err := parsePageTemplate(a.templateDir, "template.html")
		var markup bytes.Buffer
		if err == nil {
			err = tmpl.ExecuteTemplate(&markup, "forecast-content", DashboardData{Forecast: value})
		}
		if err != nil {
			http.Error(w, "Forecast view unavailable", 500)
			return
		}
		writeJSON(w, map[string]any{"forecast": value, "markup": markup.String(), "markupVersion": MarkupVersion, "fetchedAt": time.Now().UTC().Format(time.RFC3339Nano)})
	case "fetch", "calculate", "export":
		fetchedAt := ""
		var months []string
		var previous []MonthStat
		if action == "fetch" {
			if input.Month != "" {
				if input.Month != wattpilot.CurrentMonth() || len(input.PreviousCharts) >= 600 {
					w.Header().Set("X-Wattpilot-Error", "month")
					http.Error(w, "Current month required", 400)
					return
				}
				months = []string{input.Month}
				previous = input.PreviousCharts
				seen := map[string]bool{}
				for _, stat := range previous {
					if !validHistoryMonth(stat.Month, input.Month) || stat.Month == input.Month || seen[stat.Month] {
						http.Error(w, "Invalid saved chart months", 400)
						return
					}
					seen[stat.Month] = true
				}
			}
			key, err := wattpilot.NormalizeKey(input.Key)
			if err != nil {
				http.Error(w, "Enter a valid Wattpilot export key or data.wattpilot.io export link", 400)
				return
			}
			data, err := a.fetch(ctx, key, input.Month)
			if err != nil {
				// Neither HTTP errors (which may contain URLs) nor upstream bodies are exposed.
				reason := "provider"
				switch {
				case errors.Is(err, wattpilot.ErrProviderData):
					reason = "provider-data"
				case errors.Is(err, wattpilot.ErrProviderKey):
					reason = "provider-key"
				case errors.Is(err, wattpilot.ErrProviderTimeout):
					reason = "provider-timeout"
				}
				w.Header().Set("X-Wattpilot-Error", reason)
				http.Error(w, "Wattpilot refresh failed. Check the key and connection; saved data is unchanged.", http.StatusBadGateway)
				return
			}
			input.Data = data
			fetchedAt = time.Now().UTC().Format(time.RFC3339Nano)
		}
		if wattpilot.Validate(input.Data) != nil {
			http.Error(w, "Invalid charging data; saved data is unchanged", 400)
			return
		}
		if action == "export" {
			if _, err := time.Parse("2006-01", input.Month); err != nil || input.Month < "2024-06" || input.Month > time.Now().Format("2006-01") {
				http.Error(w, "Invalid report month", 400)
				return
			}
			download(w, r, input.Data, input.Settings, input.Month)
			return
		}
		if action == "fetch" && input.Month != "" {
			n := len(input.Data.Data)
			input.Data.Data = slices.DeleteFunc(input.Data.Data, func(e wattpilot.WattpilotEntry) bool {
				return wattpilot.Month(e.End) != input.Month
			})
			// A nonempty export for a different period is not proof this month is empty.
			if n > 0 && len(input.Data.Data) == 0 {
				w.Header().Set("X-Wattpilot-Error", "provider-range")
				http.Error(w, "Unexpected month in Wattpilot response", http.StatusBadGateway)
				return
			}
		}
		if action == "calculate" && input.Months != nil {
			months = input.Months
			if len(months) == 0 || len(months) > 600 {
				http.Error(w, "Invalid saved months", 400)
				return
			}
			slices.Sort(months)
			currentMonth := wattpilot.CurrentMonth()
			for i, m := range months {
				if !validHistoryMonth(m, currentMonth) || (i > 0 && months[i-1] == m) {
					http.Error(w, "Invalid saved months", 400)
					return
				}
			}
		}
		result, err := a.calculate(ctx, input.Data, input.Settings, months, previous)
		if err != nil {
			http.Error(w, "Unable to calculate views; saved data is unchanged", 500)
			return
		}
		result.FetchedAt = fetchedAt
		writeJSON(w, result)
	}
}

func writeJSON(w http.ResponseWriter, value any) {
	body, err := json.Marshal(value)
	if err != nil {
		http.Error(w, "Unable to encode response", 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func validHistoryMonth(m, end string) bool {
	_, err := time.Parse("2006-01", m)
	return err == nil && m >= "2024-06" && m <= end
}

func (a *API) calculate(ctx context.Context, data wattpilot.WattpilotData, s settings.Settings, months []string, previous []MonthStat) (bundle, error) {
	result := bundle{Schema: 1, Data: data, Views: map[string]view{}, Charts: []MonthStat{}}
	dashboard, err := parsePageTemplate(a.templateDir, "template.html")
	if err != nil {
		return result, err
	}
	charts, err := parsePageTemplate(a.templateDir, "charts.html")
	if err != nil {
		return result, err
	}
	grouped := map[string][]wattpilot.WattpilotEntry{}
	for _, entry := range data.Data {
		month := wattpilot.Month(entry.End)
		grouped[month] = append(grouped[month], entry)
	}
	if months == nil {
		for m := "2024-06"; m != "" && len(months) < 600; m = wattpilot.GetNextMonth(m) {
			months = append(months, m)
		}
	}
	result.Charts = append(result.Charts, previous...)
	for _, month := range months {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		d := calculateData(month, grouped[month], s)
		var markup bytes.Buffer
		if err := dashboard.ExecuteTemplate(&markup, "dashboard-content", d); err != nil {
			return result, err
		}
		result.Views[month] = view{d, markup.String(), MarkupVersion}
		result.Charts = append(result.Charts, MonthStat{
			Month: month, Sessions: d.ChargingSessions, Energy: wattpilot.RoundFloat(d.TotalEnergy, 2),
			Price: wattpilot.RoundFloat(d.TotalPrice, 2), Margin: wattpilot.RoundFloat(d.TotalMargin, 2),
			ChargeToCompany: wattpilot.RoundFloat(d.TotalEnergy*s.OfficialPrice(month), 2),
			EcoEnergy:       wattpilot.RoundFloat(d.TotalEnergy*d.EcoShare, 2),
		})
	}
	var markup bytes.Buffer
	if err := charts.ExecuteTemplate(&markup, "charts-content", newChartsData(result.Charts, s, wattpilot.CurrentMonth())); err != nil {
		return result, err
	}
	result.ChartsMarkup = markup.String()
	return result, nil
}
