package journal

import (
	"fmt"
	"testing"
)

func TestDiaryAndCanvasIndentationSurvivesSaveAndFreshReads(t *testing.T) {
	const prose = "\u3000\u3000正文。\n\n\u3000\u3000第二段。"
	_, h, _ := setupDiary(t)
	b := diaryBook(t, h, "Indentation", true)
	e := diaryEntry(t, h, b)
	e.Body = prose
	path := fmt.Sprintf("/api/admin/diary/entries/%d", e.ID)
	decode[DiaryEntry](t, request(t, h, "PUT", path, e), 200)
	fresh := decode[DiaryEntry](t, request(t, h, "GET", path, nil), 200)
	if fresh.Body != prose {
		t.Fatalf("refreshed diary = %q", fresh.Body)
	}
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	fresh = decode[DiaryEntry](t, request(t, h, "GET", fmt.Sprintf("/api/site/diary/notebooks/%d/entries/%d", b.ID, e.ID), nil, grant), 200)
	if fresh.Body != prose {
		t.Fatalf("public diary = %q", fresh.Body)
	}
	canvas := book(t, h, "Canvas indentation", true)
	page := page()
	page.Scene.Elements[0].Text = prose
	saved := entry(t, h, canvas, page)
	canvasPath := fmt.Sprintf("/api/admin/journal/entries/%d", saved.ID)
	decode[Entry](t, request(t, h, "PUT", canvasPath, saved), 200)
	read := decode[Entry](t, request(t, h, "GET", canvasPath, nil), 200)
	if read.Scene.Elements[0].Text != prose {
		t.Fatalf("refreshed canvas = %q", read.Scene.Elements[0].Text)
	}
}
