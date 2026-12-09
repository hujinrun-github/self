package translation

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"portfolio/internal/i18n"
)

func TestGeneratedProseKeepsFullWidthIndentationAndRejectsBlankResponses(t *testing.T) {
	const prose = "\u3000\u3000Indented paragraph.\n\n\u3000\u3000Second paragraph."
	for _, value := range []string{prose, " \t\n" + prose + "\n ", " \t\n\u3000\u3000\n "} {
		payload, err := json.Marshal(map[string]string{
			"title": " Title ", "slug": " title ", "name": " Name ", "headline": " Headline ",
			"period": " 2026 ", "organization": " Org ", "event_name": " Event ",
			"summary": value, "content_md": value, "excerpt": value, "description": value, "bio": prose,
		})
		if err != nil {
			t.Fatal(err)
		}
		service := NewService(Config{Provider: "deepseek", APIKey: "test-key", Timeout: time.Second,
			Client: roundTripFunc(func(*http.Request) (*http.Response, error) { return jsonResponse(string(payload)), nil })})
		checks := map[string]func() ([]string, error){
			"project": func() ([]string, error) {
				v, e := service.GenerateProject(t.Context(), ProjectTranslationSource{ContentMD: "Body"}, i18n.LocaleEN)
				return []string{v.Summary, v.ContentMD}, e
			},
			"writing": func() ([]string, error) {
				v, e := service.GenerateWriting(t.Context(), WritingTranslationSource{Excerpt: "Excerpt", ContentMD: "Body"}, i18n.LocaleJA)
				return []string{v.Excerpt, v.ContentMD}, e
			},
			"profile": func() ([]string, error) {
				v, e := service.GenerateProfile(t.Context(), ProfileTranslationSource{}, i18n.LocaleEN)
				return []string{v.Summary, v.Bio}, e
			},
			"talk": func() ([]string, error) {
				v, e := service.GenerateTalk(t.Context(), TalkTranslationSource{}, i18n.LocaleJA)
				return []string{v.Summary}, e
			},
			"experience": func() ([]string, error) {
				v, e := service.GenerateExperience(t.Context(), ExperienceTranslationSource{}, i18n.LocaleEN)
				return []string{v.Description}, e
			},
			"excerpt": func() ([]string, error) {
				v, e := service.GenerateWritingExcerpt(t.Context(), WritingExcerptSource{})
				return []string{v.Excerpt}, e
			},
		}
		for name, check := range checks {
			t.Run(name+"/"+value, func(t *testing.T) {
				values, err := check()
				if value == " \t\n\u3000\u3000\n " {
					if !errors.Is(err, ErrInvalidResponse) {
						t.Fatalf("blank response error = %v", err)
					}
					return
				}
				if err != nil {
					t.Fatal(err)
				}
				for _, got := range values {
					if got != prose {
						t.Fatalf("paragraph = %q, want %q", got, prose)
					}
				}
			})
		}
	}
}
