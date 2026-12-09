package content

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/go-chi/chi/v5"
	"portfolio/internal/i18n"
	"portfolio/internal/prose"
	"portfolio/internal/translation"
)

type stylesDocument struct {
	Item         *stylesDocument `json:"item"`
	ID           int64           `json:"id"`
	TextStyles   prose.Styles    `json:"text_styles"`
	Translations map[string]struct {
		TextStyles prose.Styles `json:"text_styles"`
		ETag       *string      `json:"etag"`
		Status     string       `json:"translation_status"`
		Stale      bool         `json:"stale"`
	} `json:"translations"`
}

func stylesHTTP(t *testing.T, h http.Handler, method, path string, body any, status int, headers ...string) stylesDocument {
	t.Helper()
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(payload))
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != status {
		t.Fatalf("%s %s: %d want%d %s", method, path, w.Code, status, w.Body.String())
	}
	var doc stylesDocument
	if status < 300 && w.Body.Len() > 0 {
		if err := json.Unmarshal(w.Body.Bytes(), &doc); err != nil {
			t.Fatal(err)
		}
	}
	return doc
}

func TestContentStylesRoundTripWithoutChangingSourceOrTranslationSemantics(t *testing.T) {
	const text = "😀 plain text"
	for _, test := range []struct{ resource, table, field string }{{"projects", "projects", "summary"}, {"writing", "writings", "excerpt"}, {"talks", "talks", "summary"}, {"experience", "experiences", "description"}} {
		t.Run(test.resource, func(t *testing.T) {
			repo := newContentRepo(t)
			router := chi.NewRouter()
			RegisterAdminRoutes(router, repo)
			RegisterSiteRoutes(router, repo)
			styles := prose.Styles{test.field: {{From: 0, To: 2, Bold: true, Color: "red"}}}
			body := map[string]any{"title": "Example", "slug": "example", "summary": text, "excerpt": text, "description": text, "content_md": "Markdown body", "period": "2026", "organization": "Org", "event_name": "Event", "text_styles": styles}
			created := stylesHTTP(t, router, "POST", "/api/admin/"+test.resource, body, 201)
			path := fmt.Sprintf("/api/admin/%s/%d", test.resource, created.ID)
			if !reflect.DeepEqual(created.TextStyles, styles) {
				t.Fatalf("created styles=%+v", created.TextStyles)
			}
			stylesHTTP(t, router, "PATCH", path+"/status", map[string]string{"status": "published"}, 204)
			if test.resource != "experience" {
				public := stylesHTTP(t, router, "GET", "/api/site/"+test.resource+"/example?locale=zh", nil, 200)
				if public.Item == nil || !reflect.DeepEqual(public.Item.TextStyles, styles) {
					t.Fatalf("public styles=%+v", public.Item)
				}
			}
			var before int64
			if err := repo.db.QueryRow(`SELECT translation_source_version FROM `+test.table+` WHERE id=$1`, created.ID).Scan(&before); err != nil {
				t.Fatal(err)
			}
			translated := map[string]any{}
			for k, v := range body {
				translated[k] = v
			}
			translated["title"] = "Translation"
			translated["slug"] = "translation"
			stylesHTTP(t, router, "PUT", path+"/translations/en", translated, 204, "If-None-Match", "*")
			doc := stylesHTTP(t, router, "GET", path, nil, 200)
			stylesHTTP(t, router, "POST", path+"/translations/en/review", nil, 204, "If-Match", *doc.Translations["en"].ETag)
			styles = prose.Styles{test.field: {{From: 3, To: 8, Italic: true, Color: "blue"}}}
			body["text_styles"] = styles
			stylesHTTP(t, router, "PUT", path, body, 200)
			var after int64
			if err := repo.db.QueryRow(`SELECT translation_source_version FROM `+test.table+` WHERE id=$1`, created.ID).Scan(&after); err != nil || before != after {
				t.Fatalf("style changed source version %d→%d: %v", before, after, err)
			}
			doc = stylesHTTP(t, router, "GET", path, nil, 200)
			if doc.Translations["en"].Stale || doc.Translations["en"].Status != "reviewed" {
				t.Fatal("source styling invalidated translation")
			}
			translated["text_styles"] = styles
			stylesHTTP(t, router, "PUT", path+"/translations/en", translated, 204, "If-Match", *doc.Translations["en"].ETag)
			doc = stylesHTTP(t, router, "GET", path, nil, 200)
			if doc.Translations["en"].Status != "reviewed" || !reflect.DeepEqual(doc.Translations["en"].TextStyles, styles) {
				t.Fatalf("style-only translation lost review/styles: %+v", doc.Translations["en"])
			}
			if test.resource != "experience" {
				public := stylesHTTP(t, router, "GET", "/api/site/"+test.resource+"/translation?locale=en", nil, 200)
				if public.Item == nil || !reflect.DeepEqual(public.Item.TextStyles, styles) {
					t.Fatalf("localized public styles=%+v", public.Item)
				}
			}
			// Legacy requests retain ranges only if their exact prose is unchanged.
			delete(body, "text_styles")
			stylesHTTP(t, router, "PUT", path, body, 200)
			if !reflect.DeepEqual(stylesHTTP(t, router, "GET", path, nil, 200).TextStyles, styles) {
				t.Fatal("unchanged legacy text lost styles")
			}
			body[test.field] = "replacement"
			stylesHTTP(t, router, "PUT", path, body, 200)
			if len(stylesHTTP(t, router, "GET", path, nil, 200).TextStyles) != 0 {
				t.Fatal("replacement inherited stale ranges")
			}
			body["text_styles"] = prose.Styles{test.field: {{From: 0, To: 1, Color: "#ff0000"}}}
			stylesHTTP(t, router, "PUT", path, body, 400)
		})
	}
}

func TestGeneratedTranslationsClearOldStylesAndRequireReview(t *testing.T) {
	for _, kind := range []string{"projects", "writing", "talks", "experience"} {
		t.Run(kind, func(t *testing.T) {
			repo := newContentRepo(t)
			router := chi.NewRouter()
			RegisterAdminRoutes(router, repo)
			field := "summary"
			if kind == "writing" {
				field = "excerpt"
			}
			if kind == "experience" {
				field = "description"
			}
			body := map[string]any{"title": "Example", "slug": "example", "summary": "Text", "excerpt": "Text", "description": "Text", "content_md": "Body", "period": "2026", "organization": "Org", "event_name": "Event", "text_styles": prose.Styles{field: {{From: 0, To: 4, Bold: true}}}}
			created := stylesHTTP(t, router, "POST", "/api/admin/"+kind, body, 201)
			path := fmt.Sprintf("/api/admin/%s/%d", kind, created.ID)
			stylesHTTP(t, router, "PUT", path+"/translations/en", body, 204, "If-None-Match", "*")
			doc := stylesHTTP(t, router, "GET", path, nil, 200)
			stylesHTTP(t, router, "POST", path+"/translations/en/review", nil, 204, "If-Match", *doc.Translations["en"].ETag)
			var err error
			switch kind {
			case "projects":
				start, _, e := repo.LoadProjectTranslationGeneration(t.Context(), created.ID, i18n.LocaleEN)
				if e != nil {
					t.Fatal(e)
				}
				err = repo.SaveGeneratedProjectTranslation(t.Context(), created.ID, i18n.LocaleEN, start, translation.GeneratedProjectTranslation{Title: "Example", Slug: "example", Summary: "Text", ContentMD: "Body"})
			case "writing":
				start, _, e := repo.LoadWritingTranslationGeneration(t.Context(), created.ID, i18n.LocaleEN)
				if e != nil {
					t.Fatal(e)
				}
				err = repo.SaveGeneratedWritingTranslation(t.Context(), created.ID, i18n.LocaleEN, start, translation.GeneratedWritingTranslation{Title: "Example", Slug: "example", Excerpt: "Text", ContentMD: "Body"})
			case "talks":
				start, _, e := repo.LoadTalkTranslationGeneration(t.Context(), created.ID, i18n.LocaleEN)
				if e != nil {
					t.Fatal(e)
				}
				err = repo.SaveGeneratedTalkTranslation(t.Context(), created.ID, i18n.LocaleEN, start, translation.GeneratedTalkTranslation{Title: "Example", Slug: "example", Summary: "Text", EventName: "Event"})
			case "experience":
				start, _, e := repo.LoadExperienceTranslationGeneration(t.Context(), created.ID, i18n.LocaleEN)
				if e != nil {
					t.Fatal(e)
				}
				err = repo.SaveGeneratedExperienceTranslation(t.Context(), created.ID, i18n.LocaleEN, start, translation.GeneratedExperienceTranslation{Period: "2026", Title: "Example", Organization: "Org", Description: "Text"})
			}
			if err != nil {
				t.Fatal(err)
			}
			doc = stylesHTTP(t, router, "GET", path, nil, 200)
			if len(doc.Translations["en"].TextStyles) != 0 || doc.Translations["en"].Status != "ai_draft" {
				t.Fatalf("generated translation retained styles/review: %+v", doc.Translations["en"])
			}
		})
	}
}
