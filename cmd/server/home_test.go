package main

import (
	"net/http/httptest"
	"strings"
	"testing"

	"portfolio/internal/config"
	"portfolio/internal/profile"
	"portfolio/internal/site"
	dbtest "portfolio/internal/testutil/postgres"
)

func TestPublicHomepageResponseContainsProfileBeforeJavaScript(t *testing.T) {
	database, _ := dbtest.OpenPostgres(t)
	if _, err := database.ExecContext(t.Context(), `UPDATE profile SET name = 'Ada', headline = 'Backend engineer', summary = 'Building reliable systems', seo_title = 'Ada | Go engineering' WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	profiles := profile.NewRepository(database)
	homes := site.NewHomeRepository(database, nil)
	shell := []byte(`<html lang="en"><head><title></title></head><body><div id="root"></div></body></html>`)
	cfg := config.Config{PublicBaseURL: "https://example.com", SiteName: "Portfolio"}
	recorder := httptest.NewRecorder()
	servePublicIndex(recorder, httptest.NewRequest("GET", "/zh", nil), shell, cfg, profiles, homes)
	if recorder.Code != 200 {
		t.Fatalf("homepage status %d: %s", recorder.Code, recorder.Body.String())
	}
	for _, expected := range []string{"<h1>Ada</h1>", "Building reliable systems", "<title>Ada | Go engineering</title>", `id="public-home-data"`} {
		if !strings.Contains(recorder.Body.String(), expected) {
			t.Fatalf("initial homepage HTML missing %q", expected)
		}
	}
	database.Close()
	unavailable := httptest.NewRecorder()
	servePublicIndex(unavailable, httptest.NewRequest("GET", "/zh", nil), shell, cfg, profiles, homes)
	if unavailable.Code != 503 || unavailable.Header().Get("Retry-After") != "60" {
		t.Fatalf("failed homepage read should be retryable, got %d", unavailable.Code)
	}
}
