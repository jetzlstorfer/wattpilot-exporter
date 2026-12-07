package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"html/template"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/settings"
	"github.com/jetzlstorfer/wattpilot-exporter/internal/wattpilot"
	"github.com/xuri/excelize/v2"
)

type statusTransport func(*http.Request) (*http.Response, error)

func (fn statusTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestDataStatusRefreshesOpenPage(t *testing.T) {
	for _, test := range []struct {
		name    string
		payload string
		state   string
		energy  string
	}{
		{"success", `{"columns":[],"data":[{"energy":42,"end":"01.06.2024 12:00:00"}]}`, "idle", "42"},
		{"invalid upstream data", `{"success":false,"message":"invalid key"}`, "failed", "12.5"},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("WATTPILOT_DATA_DIR", dir)
			t.Setenv("WATTPILOT_KEY", "test-key")
			path := filepath.Join(dir, "data.json")
			if err := os.WriteFile(path, []byte(`{"columns":[],"data":[{"energy":12.5,"end":"01.06.2024 12:00:00"}]}`), 0o600); err != nil {
				t.Fatal(err)
			}
			old := time.Now().Add(-24 * time.Hour)
			if err := os.Chtimes(path, old, old); err != nil {
				t.Fatal(err)
			}
			release := make(chan struct{})
			original := http.DefaultTransport
			http.DefaultTransport = statusTransport(func(r *http.Request) (*http.Response, error) {
				select {
				case <-release:
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(test.payload)), Header: make(http.Header)}, nil
				case <-r.Context().Done():
					return nil, r.Context().Err()
				}
			})
			ctx, cancel := context.WithCancel(context.Background())
			wattpilot.InitCache(ctx)
			t.Setenv("WATTPILOT_KEY", "")
			if _, err := wattpilot.GetStatsForMonth(ctx, "2024-06"); err != nil {
				t.Fatal(err)
			}
			t.Setenv("WATTPILOT_KEY", "test-key")
			t.Cleanup(func() {
				cancel()
				http.DefaultTransport = original
			})
			check := func() *httptest.ResponseRecorder {
				recorder := httptest.NewRecorder()
				DataStatusHandler(recorder, httptest.NewRequest(http.MethodGet, "/data-status", nil))
				if recorder.Code != http.StatusNoContent || recorder.Header().Get("Cache-Control") != "no-store" {
					t.Fatalf("unexpected status response: %+v", recorder.Result())
				}
				return recorder
			}
			// A tab left open must trigger a refresh through status checks alone.
			initial := check()
			if initial.Header().Get("X-Wattpilot-Refresh-Status") != "refreshing" {
				t.Fatal("stale snapshot did not start refreshing")
			}
			oldVersion := initial.Header().Get("X-Wattpilot-Data-Updated-At")
			close(release)
			deadline := time.Now().Add(3 * time.Second)
			var completed *httptest.ResponseRecorder
			for {
				completed = check()
				if completed.Header().Get("X-Wattpilot-Refresh-Status") != "refreshing" {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("refresh did not complete")
				}
				time.Sleep(time.Millisecond)
			}
			if got := completed.Header().Get("X-Wattpilot-Refresh-Status"); got != test.state {
				t.Fatalf("completed refresh state = %q, want %q", got, test.state)
			}
			newVersion := completed.Header().Get("X-Wattpilot-Data-Updated-At")
			if (newVersion != oldVersion) != (test.state == "idle") {
				t.Fatal("snapshot version did not reflect refresh success/failure")
			}
			page := httptest.NewRecorder()
			DashboardHandler(filepath.Join("..", "..", "templates")).ServeHTTP(page,
				httptest.NewRequest(http.MethodGet, "/?date=2024-06", nil))
			if !strings.Contains(page.Body.String(), `data-updated-at="`+newVersion+`"`) ||
				!strings.Contains(page.Body.String(), test.energy) {
				t.Fatal("reloaded dashboard does not render the expected snapshot")
			}
			warning := `id="data-fallback-warning" class="data-fallback-warning" role="status"`
			if !strings.Contains(page.Body.String(), warning) ||
				strings.Contains(page.Body.String(), warning+" hidden") != (test.state == "idle") {
				t.Fatal("fallback warning visibility does not match refresh result")
			}
		})
	}
}

func TestDataRoutesReuseSnapshotAndExposeFreshness(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WATTPILOT_DATA_DIR", dir)
	t.Setenv("WATTPILOT_KEY", "")
	path := filepath.Join(dir, "data.json")
	if err := os.WriteFile(path, []byte(`{"columns":[{"key":"energy","caption":"Energy"}],
		"data":[{"energy":12.5,"end":"01.06.2024 12:00:00"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	wattpilot.InitCache(ctx)
	t.Cleanup(cancel)
	templateDir := filepath.Join("..", "..", "templates")
	for _, test := range []struct {
		name    string
		url     string
		handler http.HandlerFunc
	}{
		{"status", "/data-status", DataStatusHandler},
		{"dashboard", "/?date=2024-06", DashboardHandler(templateDir)},
		{"charts", "/charts", ChartHandler(templateDir)},
		{"download", "/download?date=2024-06", DownloadHandler},
	} {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			test.handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, test.url, nil))
			wantStatus := http.StatusOK
			if test.name == "status" {
				wantStatus = http.StatusNoContent
			}
			if recorder.Code != wantStatus {
				t.Fatalf("status=%d, body=%s", recorder.Code, recorder.Body.String())
			}
			if recorder.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("data response can be cached without checking freshness")
			}
			if state := recorder.Header().Get("X-Wattpilot-Refresh-Status"); state != "failed" {
				t.Fatalf("refresh status = %q, want failed without API key", state)
			}
			if _, err := time.Parse(time.RFC3339, recorder.Header().Get("X-Wattpilot-Data-Updated-At")); err != nil {
				t.Fatalf("missing or invalid snapshot timestamp: %v", err)
			}
			if test.name == "status" {
				if recorder.Body.Len() != 0 {
					t.Fatal("status endpoint returned a body")
				}
				updated, _ := time.Parse(time.RFC3339Nano, recorder.Header().Get("X-Wattpilot-Data-Updated-At"))
				expires, err := time.Parse(time.RFC3339Nano, recorder.Header().Get("X-Wattpilot-Data-Expires-At"))
				if err != nil || expires.Sub(updated) != time.Duration(settings.GetDataTTLMinutes())*time.Minute {
					t.Fatal("cloud status did not expose the configured snapshot expiry")
				}
			} else if test.name == "download" {
				if !strings.HasPrefix(recorder.Body.String(), "PK") {
					t.Fatal("download is not an XLSX archive")
				}
				workbook, err := excelize.OpenReader(bytes.NewReader(recorder.Body.Bytes()))
				if err != nil {
					t.Fatalf("open downloaded workbook: %v", err)
				}
				t.Cleanup(func() {
					if err := workbook.Close(); err != nil {
						t.Errorf("close downloaded workbook: %v", err)
					}
				})
				for _, cell := range []struct {
					name string
					want string
				}{
					{"A1", "Energy"},
					{"A2", "12.5"},
					{"A4", "Total kWh"},
				} {
					if got, err := workbook.GetCellValue("Sheet1", cell.name); err != nil || got != cell.want {
						t.Errorf("cell %s = %q, %v; want %q", cell.name, got, err, cell.want)
					}
				}
				if got, err := workbook.GetCellFormula("Sheet1", "B4"); err != nil || got != "SUM(A2:A2)" {
					t.Errorf("energy formula = %q, %v; want SUM(A2:A2)", got, err)
				}
				if got, err := workbook.CalcCellValue("Sheet1", "B4"); err != nil || got != "12.5" {
					t.Errorf("total energy = %q, %v; want 12.5", got, err)
				}
			} else if !strings.Contains(recorder.Body.String(), "12.5") {
				t.Fatal("cached charging energy is missing from page")
			}
			if test.name == "dashboard" || test.name == "charts" {
				meta := `<meta id="data-freshness" data-updated-at="` + recorder.Header().Get("X-Wattpilot-Data-Updated-At") + `">`
				if test.name == "dashboard" {
					meta = `<meta id="data-freshness" data-updated-at="` + recorder.Header().Get("X-Wattpilot-Data-Updated-At") + `" data-month="`
				}
				script := `/static/app-v7/data-freshness.js`
				if test.name == "dashboard" {
					script = `/static/app-v7/dashboard.js`
				}
				if !strings.Contains(recorder.Body.String(), meta) ||
					!strings.Contains(recorder.Body.String(), script) {
					t.Fatal("page does not track the rendered snapshot for automatic updates")
				}
				if !strings.Contains(recorder.Body.String(), "Live charging data is unavailable. Showing saved data") {
					t.Fatal("offline cached data warning is missing")
				}
			}
			if test.name == "dashboard" {
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestInvalidDashboardDateDoesNotAutoReload(t *testing.T) {
	page := httptest.NewRecorder()
	DashboardHandler(filepath.Join("..", "..", "templates")).ServeHTTP(page,
		httptest.NewRequest(http.MethodGet, "/dashboard?date=invalid", nil))
	if !strings.Contains(page.Body.String(), "The requested month is invalid.") {
		t.Fatal("invalid date error is missing")
	}
	if strings.Contains(page.Body.String(), `id="data-freshness"`) {
		t.Fatal("invalid date page could enter a reload loop when charging data exists")
	}
}

func TestOfflineSnapshotReturnsScopedNoStoreDashboardData(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WATTPILOT_DATA_DIR", dir)
	t.Setenv("WATTPILOT_KEY", "")
	path := filepath.Join(dir, "data.json")
	if err := os.WriteFile(path, []byte(`{"columns":[],"data":[{"energy":12.5,"end":"01.06.2024 12:00:00"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	wattpilot.InitCache(ctx)
	t.Cleanup(cancel)
	request := httptest.NewRequest(http.MethodGet, "/offline-snapshot?date=2024-06", nil)
	request.Header.Set("X-MS-CLIENT-PRINCIPAL-ID", "test-principal-id")
	recorder := httptest.NewRecorder()
	templateDir := filepath.Join("..", "..", "templates")
	OfflineSnapshotHandler(templateDir).ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK || recorder.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status=%d headers=%v body=%s", recorder.Code, recorder.Header(), recorder.Body.String())
	}
	var snapshot offlineSnapshot
	if err := json.Unmarshal(recorder.Body.Bytes(), &snapshot); err != nil {
		t.Fatalf("decode snapshot: %v", err)
	}
	sum := sha256.Sum256([]byte("test-principal-id"))
	wantScope := hex.EncodeToString(sum[:])
	if snapshot.CacheScope != wantScope || snapshot.Date != "2024-06" ||
		snapshot.ChargingSessions != 1 || snapshot.TotalEnergy != 12.5 ||
		len(snapshot.Sessions) != 1 || snapshot.Sessions[0].Energy != 12.5 {
		t.Fatalf("offline snapshot = %+v", snapshot)
	}
	if strings.Contains(recorder.Body.String(), "test-principal-id") {
		t.Fatal("snapshot exposed the raw authenticated principal")
	}
	updated, err := time.Parse(time.RFC3339Nano, snapshot.DataUpdatedAt)
	if err != nil {
		t.Fatal(err)
	}
	expires, err := time.Parse(time.RFC3339Nano, snapshot.DataExpiresAt)
	if err != nil || expires.Sub(updated) != time.Duration(settings.GetDataTTLMinutes())*time.Minute {
		t.Fatalf("expiry %q does not use the configured TTL", snapshot.DataExpiresAt)
	}
	page := httptest.NewRecorder()
	DashboardHandler(templateDir).ServeHTTP(page, request)
	if snapshot.ViewVersion != 2 || snapshot.Markup == "" ||
		!strings.Contains(page.Body.String(), snapshot.Markup) ||
		!strings.Contains(snapshot.Markup, `id="sessionsChart"`) ||
		!strings.Contains(snapshot.Markup, `id="forecast-panel"`) ||
		strings.Contains(snapshot.Markup, "<script") {
		t.Fatal("online and saved dashboards do not share the same script-free template content")
	}
}

func TestServiceWorkerCanControlWholeApp(t *testing.T) {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/service-worker.js", nil)
	ServiceWorkerHandler(filepath.Join("..", "..", "static")).ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK || recorder.Header().Get("Service-Worker-Allowed") != "/" ||
		!strings.Contains(recorder.Body.String(), "wattpilot-shell-v7") {
		t.Fatalf("service worker response status=%d headers=%v", recorder.Code, recorder.Header())
	}
}

func TestOfflineShellIsSharedAndContainsNoAccountData(t *testing.T) {
	t.Setenv("WATTPILOT_DATA_DIR", t.TempDir())
	t.Setenv("WATTPILOT_KEY", "")
	request := httptest.NewRequest(http.MethodGet, "/offline-shell?date=2024-06", nil)
	request.Header.Set("X-MS-CLIENT-PRINCIPAL-ID", "private-principal")
	recorder := httptest.NewRecorder()
	OfflineShellHandler(filepath.Join("..", "..", "templates")).ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK || recorder.Header().Get("X-Wattpilot-App-Shell") != "1" {
		t.Fatalf("shell failed: %d %s", recorder.Code, recorder.Body.String())
	}

	body := recorder.Body.String()
	for _, shared := range []string{"/static/app-v7/dashboard.css", "/static/app-v7/dashboard.js", "/static/app-v7/navigation.js", "/static/sync-icons.svg", `id="sync-panel"`, `id="sessionsChart"`, `"offlineShell":true`} {
		if !strings.Contains(body, shared) {
			t.Errorf("shell missing shared dashboard component %s", shared)
		}
	}
	sum := sha256.Sum256([]byte("private-principal"))
	for _, private := range []string{"private-principal", hex.EncodeToString(sum[:]), "2024-06", "Unable to fetch charging data"} {
		if strings.Contains(body, private) {
			t.Errorf("shell contains request-specific data: %s", private)
		}
	}
}

func TestAppNavigationIsSharedOnEveryPage(t *testing.T) {
	for _, test := range []struct {
		name  string
		file  string
		route string
		data  any
	}{
		{"dashboard", "template.html", "/dashboard", DashboardData{}},
		{"charts", "charts.html", "/charts", ChartsData{}},
		{"settings", "settings.html", "/settings", SettingsData{}},
		{"info", "info.html", "/info", InfoData{}},
	} {
		t.Run(test.name, func(t *testing.T) {
			tmpl, err := parsePageTemplate(filepath.Join("..", "..", "templates"), test.file)
			if err != nil {
				t.Fatal(err)
			}
			var output bytes.Buffer
			if err := tmpl.Execute(&output, test.data); err != nil {
				t.Fatal(err)
			}
			body := output.String()
			theme := strings.Index(body, "localStorage.getItem('theme')")
			styles := strings.Index(body, `<link rel="stylesheet"`)
			if theme < 0 || styles < 0 || theme > styles {
				t.Fatal("theme must be selected before stylesheets can paint the page")
			}
			current := regexp.MustCompile(`<a href="` + regexp.QuoteMeta(test.route) + `"[^>]*aria-current="page"`)
			if !current.MatchString(body) || strings.Count(body, `aria-current="page"`) != 1 {
				t.Fatal("bottom navigation does not identify the current page")
			}
			for _, shared := range []string{`id="app-navigation"`, `id="sync-menu"`, `id="sync-now"`, `id="clear-data"`, `/static/app-v7/app-shell.js`, `/static/app-v7/navigation.js`, `viewport-fit=cover`} {
				if strings.Count(body, shared) != 1 {
					t.Errorf("expected one shared app component %s", shared)
				}
			}
			if strings.Contains(body, `id="hamburger"`) || !strings.Contains(body, `popover="auto"`) {
				t.Fatal("page does not use the shared cloud menu and bottom navigation")
			}
			main := regexp.MustCompile(`(?s)<main data-page="` + test.name + `"[^>]*>(.*?)</main>`).FindStringSubmatch(body)
			if len(main) != 2 {
				t.Fatal("page is not an in-place navigation target")
			}
			if test.name == "dashboard" || test.name == "charts" {
				id := test.name + "-data"
				data := regexp.MustCompile(`<script id="` + id + `" type="application/json">(.*?)</script>`).FindStringSubmatch(main[1])
				if len(data) != 2 || !json.Valid([]byte(data[1])) {
					t.Fatal("navigation must carry valid screen data inside main")
				}
			}
		})
	}
}

func TestInfoHandlerSeparatesPublicAndAuthenticatedUI(t *testing.T) {
	handler := InfoHandler(filepath.Join("..", "..", "templates"))
	for _, test := range []struct {
		name      string
		principal string
		public    bool
	}{
		{"signed in", "private-principal", false},
		{"anonymous", "", true},
		{"empty identity", " \t ", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "/info", nil)
			request.Header.Set("X-MS-CLIENT-PRINCIPAL-ID", test.principal)
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, request)
			if recorder.Code != http.StatusOK || recorder.Header().Get("Cache-Control") != "no-store" ||
				recorder.Header().Get("Content-Type") != "text/html; charset=utf-8" {
				t.Fatalf("unexpected Info response: status=%d headers=%v", recorder.Code, recorder.Header())
			}

			body := recorder.Body.String()
			for _, shared := range []string{"Wattpilot Exporter", "Official Price Rates", `id="themeToggle"`, `id="app-navigation"`, "/static/app-v7/theme.js", "/static/app-v7/dashboard.css"} {
				if !strings.Contains(body, shared) {
					t.Errorf("Info is missing %s", shared)
				}
			}
			if strings.Contains(body, "private-principal") {
				t.Fatal("Info contains an account identifier")
			}
			for _, private := range []string{
				`id="sync-menu"`, `id="sync-now"`, `id="clear-data"`,
				"/static/app-v7/sync-status.js", "/static/app-v7/offline-storage.js",
				"/static/app-v7/app-shell.js", "/static/app-v7/data-freshness.js",
				"/static/app-v7/navigation.js", "/static/app-v7/dashboard.js",
				"/static/app-v7/charts.js", "/static/app-v7/settings.js",
				"/static/pwa-register.js", "/static/manifest.json",
			} {
				if strings.Contains(body, private) == test.public {
					t.Errorf("unexpected private feature %s for public=%t", private, test.public)
				}
			}
			for _, public := range []string{`<a href="/.auth/login/aad?post_login_redirect_uri=/dashboard" class="sync-button">Sign in</a>`, "This page is public.", `aria-label="Wattpilot info"`} {
				if strings.Contains(body, public) != test.public {
					t.Errorf("unexpected guest content %s for public=%t", public, test.public)
				}
			}
		})
	}
}

func TestSharedDashboardFragmentEscapesContent(t *testing.T) {
	tmpl, err := template.ParseFiles(filepath.Join("..", "..", "templates", "template.html"))
	if err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	unsafe := `<img src=x onerror="alert(1)">`
	if err := tmpl.ExecuteTemplate(&output, "dashboard-content", DashboardData{FormattedDate: unsafe}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(output.String(), unsafe) || !strings.Contains(output.String(), "&lt;img") {
		t.Fatal("saved dashboard content was not HTML-escaped")
	}
}

func TestInPlaceRefreshReportsFailureWithoutRedirectOrDataLoss(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WATTPILOT_DATA_DIR", dir)
	t.Setenv("WATTPILOT_KEY", "")
	path := filepath.Join(dir, "data.json")
	payload := []byte(`{"columns":[],"data":[{"energy":12.5,"end":"01.06.2024 12:00:00"}]}`)
	if err := os.WriteFile(path, payload, 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	wattpilot.InitCache(ctx)
	recorder := httptest.NewRecorder()
	RefreshHandler(recorder, httptest.NewRequest(http.MethodPost, "/refresh", nil))
	if recorder.Code != http.StatusBadGateway || recorder.Header().Get("Location") != "" {
		t.Fatalf("in-place refresh hid failure: %d %v", recorder.Code, recorder.Header())
	}
	navigation := httptest.NewRecorder()
	RefreshHandler(navigation, httptest.NewRequest(http.MethodGet, "/refresh", nil))
	location, err := navigation.Result().Location()
	if err != nil || navigation.Code != http.StatusSeeOther || location.Path != "/dashboard" || location.Query().Get("error") == "" {
		t.Fatalf("navigation refresh did not return the error to the dashboard: %d %v", navigation.Code, navigation.Header())
	}
	saved, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(saved, payload) {
		t.Fatal("failed in-place sync changed the saved snapshot")
	}
}
