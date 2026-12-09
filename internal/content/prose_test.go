package content

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"portfolio/internal/translation"
)

func TestProseIndentationSurvivesContentAndTranslationHTTPRefresh(t *testing.T) {
	const prose = "\u3000\u3000第一段。\n\n\u3000\u3000第二段。"
	cases := []struct {
		resource string
		fields   []string
	}{
		{"projects", []string{"summary", "content_md"}},
		{"writing", []string{"excerpt", "content_md"}},
		{"talks", []string{"summary"}},
		{"experience", []string{"description"}},
	}
	for _, test := range cases {
		t.Run(test.resource, func(t *testing.T) {
			repo := newContentRepo(t)
			router := chi.NewRouter()
			RegisterAdminRoutes(router, repo)
			body := map[string]any{"title": "Example", "slug": "example", "period": "2026", "organization": "Org", "event_name": "Event"}
			call := func(method, path string, body any, firstTranslation bool) map[string]any {
				t.Helper()
				payload, err := json.Marshal(body)
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest(method, path, bytes.NewReader(payload))
				if firstTranslation {
					req.Header.Set("If-None-Match", "*")
				}
				response := httptest.NewRecorder()
				router.ServeHTTP(response, req)
				if response.Code < 200 || response.Code >= 300 {
					t.Fatalf("%s %s: %d %s", method, path, response.Code, response.Body.String())
				}
				var result map[string]any
				if response.Body.Len() > 0 {
					if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
						t.Fatal(err)
					}
				}
				return result
			}
			path := "/api/admin/" + test.resource
			created := call(http.MethodPost, path, body, false)
			path += fmt.Sprintf("/%.0f", created["id"])
			for _, field := range test.fields {
				body[field] = prose
			}
			call(http.MethodPut, path, body, false)
			fresh := call(http.MethodGet, path, nil, false)
			for _, field := range test.fields {
				if fresh[field] != prose {
					t.Fatalf("saved %s = %q", field, fresh[field])
				}
			}
			for _, locale := range []string{"en", "ja"} {
				call(http.MethodPut, path+"/translations/"+locale, body, true)
				fresh = call(http.MethodGet, path, nil, false)
				translated := fresh["translations"].(map[string]any)[locale].(map[string]any)
				for _, field := range test.fields {
					if translated[field] != prose {
						t.Fatalf("saved %s %s = %q", locale, field, translated[field])
					}
				}
			}
		})
	}
}

func TestWritingExcerptSourcePreservesBodyIndentationWithoutAcceptingBlankContent(t *testing.T) {
	const body = "\u3000\u3000正文。\n\n\u3000\u3000第二段。"
	generator := &stubContentTranslationGenerator{writingExcerpt: translation.GeneratedWritingExcerpt{Excerpt: "摘要"}}
	for _, source := range []translation.WritingExcerptSource{{ContentMD: body}, {ContentMD: " \n\u3000\u3000\t"}} {
		payload, err := json.Marshal(source)
		if err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		generateWritingExcerptHandler(generator)(response, httptest.NewRequest(http.MethodPost, "/excerpt", bytes.NewReader(payload)))
		if source.ContentMD == body {
			if response.Code != 200 || generator.writingExcerptSource.ContentMD != body {
				t.Fatalf("body changed: %q, status %d", generator.writingExcerptSource.ContentMD, response.Code)
			}
		} else if response.Code != 400 {
			t.Fatalf("blank body status = %d", response.Code)
		}
	}
}
