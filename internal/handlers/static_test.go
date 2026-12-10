package handlers

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStaticExportMatchesPublicHost(t *testing.T) {
	output := t.TempDir()
	templates := filepath.Join("..", "..", "templates")
	static := filepath.Join("..", "..", "static")
	if err := ExportStaticSite(output, templates, static); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(output, "staticwebapp.config.json"))
	if err != nil {
		t.Fatal(err)
	}
	var config staticConfig
	if err := json.Unmarshal(data, &config); err != nil {
		t.Fatal(err)
	}
	for _, page := range []struct{ route, file, template string }{
		{"/", "index.html", "dashboard.html"}, {"/dashboard", "dashboard.html", "dashboard.html"},
		{"/offline-shell", "offline-shell.html", "dashboard.html"}, {"/charts", "charts.html", "charts.html"},
		{"/settings", "settings.html", "settings.html"}, {"/info", "info.html", "info.html"},
	} {
		t.Run(page.route, func(t *testing.T) {
			got, err := os.ReadFile(filepath.Join(output, page.file))
			if err != nil {
				t.Fatal(err)
			}
			w := httptest.NewRecorder()
			PageHandler(templates, page.template).ServeHTTP(w, httptest.NewRequest("GET", page.route, nil))
			if w.Code != 200 || !bytes.Equal(got, w.Body.Bytes()) {
				t.Fatal("static page differs from the public Go shell")
			}
			found := false
			for _, rule := range config.Routes {
				if rule.Route == page.route && rule.Rewrite == "/"+page.file {
					found = rule.Headers["X-Wattpilot-App-Shell"] == w.Header().Get("X-Wattpilot-App-Shell") &&
						rule.Headers["Cache-Control"] == "no-cache"
				}
			}
			if !found {
				t.Fatal("missing shell rewrite/header required by the service worker")
			}
		})
	}
	for _, file := range []string{"service-worker.js", "static/manifest.json", "static/almanac.css", "static/fonts/bricolage-grotesque-latin.woff2",
		"static/app-v12/navigation.js", "static/app-v11/local-app.js", "favicon.svg"} {
		if _, err := os.Stat(filepath.Join(output, filepath.FromSlash(file))); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{"data", ".env", "templates", "api"} {
		if _, err := os.Stat(filepath.Join(output, file)); !os.IsNotExist(err) {
			t.Fatalf("non-public path exported: %s (%v)", file, err)
		}
	}
	if config.GlobalHeaders["Content-Security-Policy"] != publicSecurityHeaders()["Content-Security-Policy"] {
		t.Fatal("static frontend must preserve same-origin security policy")
	}
	if strings.Contains(string(data), "navigationFallback") {
		t.Fatal("unknown paths and API failures must not fall back to a dashboard")
	}
	if err := ExportStaticSite(output, templates, static); err == nil {
		t.Fatal("must not publish into a directory containing stale build files")
	}
}

func TestStaticExportFailsOnMissingTemplate(t *testing.T) {
	if err := ExportStaticSite(t.TempDir(), t.TempDir(), filepath.Join("..", "..", "static")); err == nil {
		t.Fatal("missing shell template must fail the build")
	}
}
