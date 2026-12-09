package profile

import (
	"errors"
	"reflect"
	"testing"

	"portfolio/internal/i18n"
	"portfolio/internal/prose"
	"portfolio/internal/translation"
)

func TestProfileStylesRoundTripAndTranslationReviewSurvivesStyleOnlySave(t *testing.T) {
	repo, _ := newProfileTestServer(t)
	styles := prose.Styles{"summary": {{From: 0, To: 2, Bold: true, Color: "red"}}}
	input := ProfileInput{Name: "Name", Headline: "Headline", Summary: "简介😀", TextStyles: styles}
	seedProfile(t, repo, input)
	admin, etag, err := repo.GetAdmin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	before := profileTranslationSourceVersion(t, repo)
	input.TextStyles = prose.Styles{"summary": {{From: 0, To: 2, Underline: true, Highlight: "yellow"}}}
	if err := repo.SaveAdmin(t.Context(), input, etag); err != nil {
		t.Fatal(err)
	}
	if profileTranslationSourceVersion(t, repo) != before {
		t.Fatal("Style change staled translations")
	}
	public, err := repo.GetPublic(t.Context())
	if err != nil || !reflect.DeepEqual(public.TextStyles, input.TextStyles) {
		t.Fatalf("public styles=%+v err=%v", public.TextStyles, err)
	}
	for _, locale := range []i18n.Locale{i18n.LocaleEN, i18n.LocaleJA} {
		translated := ProfileTranslationInput{Name: "Name", Headline: "Headline", Summary: "Text😀", TextStyles: prose.Styles{"summary": {{From: 0, To: 4, Bold: true}}}}
		if err := repo.SaveTranslation(t.Context(), locale, translated, "", "*"); err != nil {
			t.Fatal(err)
		}
		admin, _, _ = repo.GetAdmin(t.Context())
		state := admin.Translations[string(locale)]
		if err := repo.MarkTranslationReviewed(t.Context(), locale, *state.ETag); err != nil {
			t.Fatal(err)
		}
		admin, _, _ = repo.GetAdmin(t.Context())
		state = admin.Translations[string(locale)]
		translated.TextStyles = prose.Styles{"summary": {{From: 0, To: 4, Color: "blue", Italic: true}}}
		if err := repo.SaveTranslation(t.Context(), locale, translated, *state.ETag, ""); err != nil {
			t.Fatal(err)
		}
		admin, _, _ = repo.GetAdmin(t.Context())
		state = admin.Translations[string(locale)]
		if state.TranslationStatus != "reviewed" || state.Stale {
			t.Fatalf("style-only state=%+v", state)
		}
		result, meta, err := repo.GetPublicByLocale(t.Context(), locale)
		if err != nil || meta.ResolvedLocale != string(locale) || !reflect.DeepEqual(result.TextStyles, translated.TextStyles) {
			t.Fatalf("translated public=%+v meta=%+v err=%v", result, meta, err)
		}
		snapshot, _, err := repo.LoadTranslationGeneration(t.Context(), locale)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.SaveGeneratedTranslation(t.Context(), locale, snapshot, translation.GeneratedProfileTranslation{Name: "Name", Headline: "Headline", Summary: "Text😀"}); err != nil {
			t.Fatal(err)
		}
		admin, _, _ = repo.GetAdmin(t.Context())
		state = admin.Translations[string(locale)]
		if len(state.TextStyles) != 0 || state.TranslationStatus != "ai_draft" {
			t.Fatalf("generated styles persisted=%+v", state)
		}
	}
}

func TestProfileStylesOldClientCompatibilityAndValidation(t *testing.T) {
	repo, _ := newProfileTestServer(t)
	input := ProfileInput{Name: "Name", Summary: "😀文字", TextStyles: prose.Styles{"summary": {{From: 0, To: 2, Color: "green"}}}}
	seedProfile(t, repo, input)
	input.TextStyles = nil
	_, etag, _ := repo.GetAdmin(t.Context())
	if err := repo.SaveAdmin(t.Context(), input, etag); err != nil {
		t.Fatal(err)
	}
	admin, etag, _ := repo.GetAdmin(t.Context())
	if len(admin.TextStyles["summary"]) != 1 {
		t.Fatal("old client erased unchanged text styles")
	}
	input.Summary = "replacement"
	if err := repo.SaveAdmin(t.Context(), input, etag); err != nil {
		t.Fatal(err)
	}
	admin, etag, _ = repo.GetAdmin(t.Context())
	if len(admin.TextStyles) != 0 {
		t.Fatal("replacement inherited unrelated styles")
	}
	input.Summary = "😀文字"
	input.TextStyles = prose.Styles{"summary": {{From: 1, To: 2, Bold: true}}}
	if err := repo.SaveAdmin(t.Context(), input, etag); !errors.Is(err, prose.ErrInvalidStyles) {
		t.Fatalf("split surrogate accepted: %v", err)
	}
}

func TestReviewedProfileTranslationSocialLabelsRequireReviewAfterChanges(t *testing.T) {
	for _, change := range []string{"styles only", "relabel", "remove", "clear label"} {
		t.Run(change, func(t *testing.T) {
			repo, _ := newProfileTestServer(t)
			seedProfile(t, repo, ProfileInput{Name: "Name", Summary: "Summary", SocialLinks: []SocialLinkInput{
				{Label: "代码", URL: "https://example.test/code", Icon: "github"},
				{Label: "笔记", URL: "https://example.test/notes", Icon: "link"},
			}})
			admin, _, err := repo.GetAdmin(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			codeID, notesID := admin.SocialLinks[0].ID, admin.SocialLinks[1].ID
			styles := prose.Styles{"summary": {{From: 0, To: 7, Bold: true}}}
			input := ProfileTranslationInput{Name: "Name", Summary: "Summary", TextStyles: styles, SocialLinks: []SocialLinkTranslationInput{{ID: codeID, Label: "Code"}, {ID: notesID, Label: "Notes"}}}
			if err := repo.SaveTranslation(t.Context(), i18n.LocaleEN, input, "", "*"); err != nil {
				t.Fatal(err)
			}
			admin, _, err = repo.GetAdmin(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			if err := repo.MarkTranslationReviewed(t.Context(), i18n.LocaleEN, *admin.Translations["en"].ETag); err != nil {
				t.Fatal(err)
			}
			admin, _, err = repo.GetAdmin(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			switch change {
			case "styles only":
				input.TextStyles = prose.Styles{"summary": {{From: 0, To: 7, Color: "blue"}}}
				// Input order and wrapper spaces do not change the ID/label map.
				input.SocialLinks = []SocialLinkTranslationInput{{ID: notesID, Label: " Notes "}, {ID: codeID, Label: " Code "}}
			case "relabel":
				input.TextStyles = nil // An old client changing labels keeps exact-summary styles.
				input.SocialLinks[0].Label = "Source code"
			case "clear label":
				input.TextStyles = nil
				input.SocialLinks[0].Label = " \t"
			case "remove":
				input.TextStyles = nil
				input.SocialLinks = input.SocialLinks[1:]
			}
			if err := repo.SaveTranslation(t.Context(), i18n.LocaleEN, input, *admin.Translations["en"].ETag, ""); err != nil {
				t.Fatal(err)
			}
			admin, _, err = repo.GetAdmin(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			state := admin.Translations["en"]
			wantStatus, wantStyles := "ai_draft", styles
			if change == "styles only" {
				wantStatus, wantStyles = "reviewed", input.TextStyles
			}
			if state.TranslationStatus != wantStatus || state.Stale || !reflect.DeepEqual(state.TextStyles, wantStyles) {
				t.Fatalf("%s state = %+v", change, state)
			}
			var remaining int
			if err := repo.db.QueryRowContext(t.Context(), `SELECT count(*) FROM social_link_translations WHERE locale='en'`).Scan(&remaining); err != nil {
				t.Fatal(err)
			}
			wantRemaining := 2
			if change == "remove" || change == "clear label" {
				wantRemaining = 1
			}
			if remaining != wantRemaining {
				t.Fatalf("remaining labels = %d, want %d", remaining, wantRemaining)
			}
			var notesStatus string
			if err := repo.db.QueryRowContext(t.Context(), `SELECT translation_status FROM social_link_translations WHERE social_link_id=$1 AND locale='en'`, notesID).Scan(&notesStatus); err != nil || notesStatus != "reviewed" {
				t.Fatalf("unchanged notes label status = %s, error = %v", notesStatus, err)
			}
			if change == "relabel" {
				var status string
				if err := repo.db.QueryRowContext(t.Context(), `SELECT translation_status FROM social_link_translations WHERE social_link_id=$1 AND locale='en'`, codeID).Scan(&status); err != nil || status != "ai_draft" {
					t.Fatalf("changed code label status = %s, error = %v", status, err)
				}
			}
		})
	}
}
