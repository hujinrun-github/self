package main

import (
	"net/http"

	"portfolio/internal/config"
	"portfolio/internal/httpserver"
	"portfolio/internal/i18n"
	"portfolio/internal/profile"
	"portfolio/internal/site"
)

func servePublicIndex(w http.ResponseWriter, req *http.Request, indexHTML []byte, cfg config.Config, profiles *profile.Repository, homes *site.HomeRepository) {
	if req.URL.Path != "/zh" && req.URL.Path != "/en" && req.URL.Path != "/ja" {
		serveIndex(w, req, indexHTML, cfg)
		return
	}
	locale := i18n.CoerceLocale(req.URL.Path[1:])
	person, localeMeta, err := profiles.GetPublicByLocale(req.Context(), locale)
	if err != nil {
		w.Header().Set("Retry-After", "60")
		httpserver.WriteError(w, http.StatusServiceUnavailable, "unavailable", "Homepage is temporarily unavailable", nil)
		return
	}
	home, err := homes.GetHomeByLocale(req.Context(), locale)
	if err != nil {
		w.Header().Set("Retry-After", "60")
		httpserver.WriteError(w, http.StatusServiceUnavailable, "unavailable", "Homepage is temporarily unavailable", nil)
		return
	}
	document, err := site.HomePageHTML(string(indexHTML), site.SEOConfig{PublicBaseURL: cfg.PublicBaseURL, SiteName: cfg.SiteName}, home, person, localeMeta)
	if err != nil {
		httpserver.WriteError(w, http.StatusInternalServerError, "internal_error", "Could not render homepage", nil)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(document))
}
