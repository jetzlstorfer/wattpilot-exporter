package main

import (
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicShellsAndRetiredSharedAccountRoutes(t *testing.T) {
	t.Setenv("WATTPILOT_KEY", "legacy-key-must-not-be-used")
	mux, err := newMux(filepath.Join("..", "..", "templates"), filepath.Join("..", "..", "static"), "")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/", "/dashboard", "/charts", "/settings", "/info", "/offline-shell"} {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("X-MS-CLIENT-PRINCIPAL-ID", "old-account")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != 200 || w.Header().Get("X-Wattpilot-App-Shell") != "11" {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		for _, forbidden := range []string{"legacy-key-must-not-be-used", "old-account", "/.auth/", "app-v7"} {
			if strings.Contains(w.Body.String(), forbidden) {
				t.Fatalf("%s contains %s", path, forbidden)
			}
		}
	}
	for _, path := range []string{"/refresh", "/data-status", "/offline-snapshot", "/download", "/settings/fetch-price"} {
		for _, method := range []string{"GET", "POST"} {
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
			if w.Code != 410 {
				t.Errorf("%s %s: %d", method, path, w.Code)
			}
		}
	}
}
