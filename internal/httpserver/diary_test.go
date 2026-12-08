package httpserver

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDiaryRoutesDoNotCacheOrIndexPrivateContent(t *testing.T) {
	for _, path := range []string{
		"/diary", "/diary/12", "/zh/diary", "/en/diary/12", "/ja/diary/12",
		"/admin/diary", "/admin/diary/entries/4",
		"/api/site/diary/notebooks/12/assets/9", "/api/admin/diary/assets/9",
	} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			t.Run(method+path, func(t *testing.T) {
				w := httptest.NewRecorder()
				r := httptest.NewRequest(method, path, nil)
				r.Header.Set("Range", "bytes=0-99")
				SetCacheHeaders(w, r)
				if got := w.Header().Get("Cache-Control"); got != "private, no-store" {
					t.Fatalf("private diary cache control: %q", got)
				}
				if got := w.Header().Get("X-Robots-Tag"); got != "noindex, nofollow" {
					t.Fatalf("private diary robot policy: %q", got)
				}
			})
		}
	}
}

func TestDiaryPolicyDoesNotHideUnrelatedPublicPages(t *testing.T) {
	for _, path := range []string{"/zh/writing/diary-notes", "/assets/diary.js", "/zh/diary-notes", "/api/site/diary-other"} {
		w := httptest.NewRecorder()
		SetCacheHeaders(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Header().Get("X-Robots-Tag") != "" || w.Header().Get("Cache-Control") == "private, no-store" {
			t.Fatalf("diary privacy policy applied to unrelated route %q", path)
		}
	}
}

func TestLegacyDiaryLinksRedirectWithLocaleAndQuery(t *testing.T) {
	router := NewRouter(RouterOptions{ReactFallback: http.HandlerFunc(writeText("spa"))})
	for _, path := range []string{"/diary", "/diary/12", "/diary/12?entry=4"} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != http.StatusPermanentRedirect || w.Header().Get("Location") != "/zh"+path {
			t.Fatalf("legacy diary redirect %q = status %d, location %q", path, w.Code, w.Header().Get("Location"))
		}
	}
}

func TestProductionCSPAllowsPrivateMediaAndRecordingPreviews(t *testing.T) {
	handler := SecurityHeaders(true)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/zh/diary", nil))
	if csp := w.Header().Get("Content-Security-Policy"); !containsDirective(csp, "media-src 'self' blob:;") {
		t.Fatalf("CSP must allow authenticated same-origin media and local recording previews: %s", csp)
	}
}
