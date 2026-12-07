package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestHomeIsAnIdentityAwareRedirectNotADashboard(t *testing.T) {
	t.Setenv("WATTPILOT_KEY", "")
	mux := newMux(filepath.Join("..", "..", "templates"), filepath.Join("..", "..", "static"))
	for _, test := range []struct {
		name      string
		method    string
		target    string
		principal string
		status    int
		location  string
	}{
		{"new visitor", http.MethodGet, "/", "", http.StatusSeeOther, "/info"},
		{"blank identity", http.MethodGet, "/", " \t ", http.StatusSeeOther, "/info"},
		{"query is not identity", http.MethodGet, "/?signedIn=true&returnTo=/dashboard", "", http.StatusSeeOther, "/info"},
		{"signed in", http.MethodGet, "/", "preview-principal", http.StatusSeeOther, "/dashboard"},
		{"old month bookmark", http.MethodGet, "/?date=2024-06", "preview-principal", http.StatusSeeOther, "/dashboard?date=2024-06"},
		{"head request", http.MethodHead, "/", "", http.StatusSeeOther, "/info"},
		{"post is not a public data route", http.MethodPost, "/", "", http.StatusMethodNotAllowed, ""},
		{"unknown path is not a dashboard", http.MethodGet, "/unknown", "preview-principal", http.StatusNotFound, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.target, nil)
			request.Header.Set("X-MS-CLIENT-PRINCIPAL-ID", test.principal)
			recorder := httptest.NewRecorder()
			mux.ServeHTTP(recorder, request)
			if recorder.Code != test.status || recorder.Header().Get("Location") != test.location {
				t.Fatalf("status=%d location=%q; want %d %q", recorder.Code, recorder.Header().Get("Location"), test.status, test.location)
			}
			if test.status == http.StatusSeeOther && recorder.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("sign-in-dependent redirects must not be cached")
			}
			for _, private := range []string{`id="dashboard-data"`, `id="dashboard-content"`, "preview-principal", "chargingSessions"} {
				if strings.Contains(recorder.Body.String(), private) {
					t.Errorf("home response contains %s", private)
				}
			}
		})
	}
}

func TestDashboardAndVersionedAssetsRemainReachable(t *testing.T) {
	mux := newMux(filepath.Join("..", "..", "templates"), filepath.Join("..", "..", "static"))
	for _, test := range []struct {
		target string
		body   string
	}{
		{"/dashboard?date=invalid", "The requested month is invalid."},
		{"/static/app-v7/navigation.js", "WattpilotNavigation"},
		{"/static/app-v7/charts.js", "WattpilotChartPage"},
		{"/static/app-v7/settings.js", "WattpilotSettings"},
		{"/static/app-v6/dashboard.js", "/dashboard?date="},
		{"/static/app-v5/dashboard.js", "/dashboard?date="},
		{"/static/app-v4/dashboard.js", "/dashboard?date="},
		{"/static/app-v3/dashboard.js", "/dashboard?date="},
	} {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, test.target, nil))
		if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), test.body) {
			t.Errorf("%s: unexpected response %d", test.target, recorder.Code)
		}
	}
}
