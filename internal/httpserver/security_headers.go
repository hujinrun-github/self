package httpserver

import (
	"net/http"
	"strings"
)

func SecurityHeaders(production bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
			w.Header().Set("X-Frame-Options", "DENY")
			if production {
				w.Header().Set("Content-Security-Policy", productionCSP())
			}
			next.ServeHTTP(w, r)
		})
	}
}

func productionCSP() string {
	return strings.Join([]string{
		"default-src 'self';",
		"script-src 'self';",
		"style-src 'self';",
		"img-src 'self' https: blob:;",
		"media-src 'self' blob:;",
		"font-src 'self';",
		"connect-src 'self';",
		"frame-ancestors 'none';",
		"base-uri 'self';",
		"form-action 'self';",
		"object-src 'none';",
	}, " ")
}

func containsDirective(csp string, directive string) bool {
	return strings.Contains(csp, directive)
}

func SetCacheHeaders(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if isJournalPath(path) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		return
	}
	switch {
	case strings.HasPrefix(path, "/api/"):
		w.Header().Set("Cache-Control", "no-store")
	case strings.HasPrefix(path, "/assets/"), strings.HasPrefix(path, "/uploads/"):
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	default:
		w.Header().Set("Cache-Control", "no-cache")
	}
}

func isJournalPath(path string) bool {
	for _, root := range []string{"/journal", "/zh/journal", "/en/journal", "/ja/journal", "/admin/journal", "/api/admin/journal", "/api/site/journal", "/diary", "/zh/diary", "/en/diary", "/ja/diary", "/admin/diary", "/api/admin/diary", "/api/site/diary"} {
		if path == root || strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}
