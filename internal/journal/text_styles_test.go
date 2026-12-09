package journal

import (
	"fmt"
	"reflect"
	"testing"

	"portfolio/internal/prose"
)

func TestDiaryStylesShareBodyPersistenceAndAccessPolicy(t *testing.T) {
	_, h, _ := setupDiary(t)
	b := diaryBook(t, h, "Styled diary", true)
	styles := prose.Styles{"body": {{From: 0, To: 2, Bold: true, Color: "red", Highlight: "blue"}}}
	e := decode[DiaryEntry](t, request(t, h, "POST", fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", b.ID), DiaryEntry{EntryDate: "2026-12-10", Body: "😀 plain body", TextStyles: styles}), 201)
	path := fmt.Sprintf("/api/admin/diary/entries/%d", e.ID)
	public := fmt.Sprintf("/api/site/diary/notebooks/%d/entries/%d", b.ID, e.ID)
	if request(t, h, "GET", public, nil).Code != 401 {
		t.Fatal("locked styles/body exposed")
	}
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	fresh := decode[DiaryEntry](t, request(t, h, "GET", public, nil, grant), 200)
	if fresh.Body != e.Body || !reflect.DeepEqual(fresh.TextStyles, styles) {
		t.Fatalf("public styles mismatch: %+v", fresh)
	}
	legacy := map[string]any{"title": e.Title, "entry_date": e.EntryDate, "body": e.Body, "version": e.Version}
	fresh = decode[DiaryEntry](t, request(t, h, "PUT", path, legacy), 200)
	if !reflect.DeepEqual(fresh.TextStyles, styles) {
		t.Fatal("legacy unchanged text lost styles")
	}
	legacy["body"] = "replacement"
	legacy["version"] = fresh.Version
	fresh = decode[DiaryEntry](t, request(t, h, "PUT", path, legacy), 200)
	if len(fresh.TextStyles) != 0 {
		t.Fatal("changed body inherited styles")
	}
	legacy["version"] = fresh.Version
	legacy["text_styles"] = prose.Styles{"body": {{From: 0, To: 999, Bold: true}}}
	if request(t, h, "PUT", path, legacy).Code != 400 {
		t.Fatal("out-of-bounds diary styles accepted")
	}
	if request(t, h, "POST", fmt.Sprintf("/api/site/diary/notebooks/%d/lock", b.ID), nil, grant).Code != 204 || request(t, h, "GET", public, nil, grant).Code != 401 {
		t.Fatal("locked styles/body still exposed")
	}
}

func TestCanvasTextStylesKeepPlainTextAndClearAfterLegacyReplacement(t *testing.T) {
	_, h, _ := setup(t)
	b := book(t, h, "Styled canvas", true)
	p := page()
	p.Scene.Elements[0].Text = "😀 canvas"
	p.Scene.Elements[0].TextStyles = []prose.Span{{From: 0, To: 2, Bold: true, Underline: true}}
	e := entry(t, h, b, p)
	path := fmt.Sprintf("/api/admin/journal/entries/%d", e.ID)
	fresh := decode[Entry](t, request(t, h, "GET", path, nil), 200)
	if !reflect.DeepEqual(fresh.Scene.Elements[0].TextStyles, p.Scene.Elements[0].TextStyles) {
		t.Fatal("canvas styles not persisted")
	}
	e.Scene.Elements[0].TextStyles = nil
	e = decode[Entry](t, request(t, h, "PUT", path, e), 200)
	if len(e.Scene.Elements[0].TextStyles) != 1 {
		t.Fatal("unchanged legacy scene lost styles")
	}
	e.Scene.Elements[0].Text = "replacement"
	e.Scene.Elements[0].TextStyles = nil
	e = decode[Entry](t, request(t, h, "PUT", path, e), 200)
	if len(e.Scene.Elements[0].TextStyles) != 0 {
		t.Fatal("changed scene inherited styles")
	}
}
