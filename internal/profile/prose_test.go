package profile

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"portfolio/internal/i18n"
)

func TestProfileProseIndentationSurvivesSaveRefreshAndTranslations(t *testing.T) {
	const prose = "\u3000\u3000简介。\n\n\u3000\u3000第二段。"
	repo, handler := newProfileTestServer(t)
	get := httptest.NewRecorder()
	handler.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/api/admin/profile", nil))
	req := httptest.NewRequest(http.MethodPut, "/api/admin/profile", profileJSON(ProfileInput{Name: "Name", Headline: "Headline", Summary: prose, Bio: prose}))
	req.Header.Set("If-Match", get.Header().Get("ETag"))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	if response.Code != http.StatusNoContent {
		t.Fatalf("save: %d %s", response.Code, response.Body.String())
	}
	admin, _, err := repo.GetAdmin(t.Context())
	if err != nil || admin.Summary != prose || admin.Bio != prose {
		t.Fatalf("refreshed profile = %+v, error = %v", admin, err)
	}
	public, err := repo.GetPublic(t.Context())
	if err != nil || public.Summary != prose || public.Bio != prose {
		t.Fatalf("public profile = %+v, error = %v", public, err)
	}
	for _, locale := range []i18n.Locale{i18n.LocaleEN, i18n.LocaleJA} {
		if err := repo.SaveTranslation(t.Context(), locale, ProfileTranslationInput{Name: "Name", Headline: "Headline", Summary: prose, Bio: prose}, "", "*"); err != nil {
			t.Fatal(err)
		}
		fresh, _, err := repo.GetAdmin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		translated := fresh.Translations[string(locale)]
		if translated.Summary != prose || translated.Bio != prose || translated.ETag == nil {
			t.Fatalf("refreshed translation = %+v", translated)
		}
		if err := repo.MarkTranslationReviewed(t.Context(), locale, *translated.ETag); err != nil {
			t.Fatal(err)
		}
		public, _, err := repo.GetPublicByLocale(t.Context(), locale)
		if err != nil || public.Summary != prose || public.Bio != prose {
			t.Fatalf("public %s = %+v, error = %v", locale, public, err)
		}
	}
}
