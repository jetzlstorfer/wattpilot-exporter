package handlers

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

type staticRoute struct {
	Route      string            `json:"route"`
	Rewrite    string            `json:"rewrite,omitempty"`
	Methods    []string          `json:"methods,omitempty"`
	StatusCode int               `json:"statusCode,omitempty"`
	Headers    map[string]string `json:"headers,omitempty"`
}

type staticConfig struct {
	Routes        []staticRoute     `json:"routes"`
	GlobalHeaders map[string]string `json:"globalHeaders"`
	MimeTypes     map[string]string `json:"mimeTypes"`
}

// ExportStaticSite renders only identity-free shells. It never opens local data
// directories, reads export keys or invokes an upstream provider.
func ExportStaticSite(output, templateDir, staticDir string) error {
	if err := os.MkdirAll(output, 0755); err != nil {
		return err
	}
	entries, err := os.ReadDir(output)
	if err != nil {
		return err
	}
	if len(entries) != 0 {
		return fmt.Errorf("static output must be empty: %s", output)
	}
	config := staticConfig{
		GlobalHeaders: publicSecurityHeaders(),
		MimeTypes:     map[string]string{".webmanifest": "application/manifest+json", ".svg": "image/svg+xml"},
		Routes: []staticRoute{
			{Route: "/api/*", Headers: map[string]string{"Cache-Control": "no-store"}},
			{Route: "/service-worker.js", Headers: map[string]string{"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"}},
			{Route: "/static/*", Headers: map[string]string{"Cache-Control": "no-cache"}},
		},
	}
	for _, page := range []struct{ route, file, template string }{
		{"/", "index.html", "dashboard.html"},
		{"/dashboard", "dashboard.html", "dashboard.html"},
		{"/offline-shell", "offline-shell.html", "dashboard.html"},
		{"/charts", "charts.html", "charts.html"},
		{"/settings", "settings.html", "settings.html"},
		{"/info", "info.html", "info.html"},
	} {
		content, err := renderPublicPage(templateDir, page.template)
		if err != nil {
			return fmt.Errorf("render %s: %w", page.route, err)
		}
		if err := os.WriteFile(filepath.Join(output, page.file), content, 0644); err != nil {
			return err
		}
		headers := map[string]string{"X-Wattpilot-App-Shell": "11", "Cache-Control": "no-cache"}
		config.Routes = append(config.Routes,
			staticRoute{Route: page.route, Rewrite: "/" + page.file, Methods: []string{"GET", "HEAD"}, Headers: headers},
			staticRoute{Route: "/" + page.file, Methods: []string{"GET", "HEAD"}, Headers: headers})
	}
	for _, route := range []string{"/refresh", "/data-status", "/offline-snapshot", "/download", "/settings/fetch-price"} {
		config.Routes = append(config.Routes, staticRoute{Route: route, StatusCode: 410, Headers: map[string]string{"Cache-Control": "no-store"}})
	}
	if err := os.CopyFS(filepath.Join(output, "static"), os.DirFS(staticDir)); err != nil {
		return err
	}
	// Match the Go host's aliases while existing installations finish upgrading.
	for version := 3; version <= 11; version++ {
		if err := os.CopyFS(filepath.Join(output, "static", fmt.Sprintf("app-v%d", version)), os.DirFS(staticDir)); err != nil {
			return err
		}
	}
	for source, destination := range map[string]string{"sw.js": "service-worker.js", "favicon.svg": "favicon.svg", "favicon.ico": "favicon.ico"} {
		content, err := fs.ReadFile(os.DirFS(staticDir), source)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(output, destination), content, 0644); err != nil {
			return err
		}
	}
	data, err := json.MarshalIndent(config, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(output, "staticwebapp.config.json"), append(data, '\n'), 0644)
}
