package site

import "testing"

func TestDiaryMetadataDoesNotIndexProtectedPages(t *testing.T) {
	for _, path := range []string{"/diary", "/zh/diary", "/en/diary/17", "/ja/diary/24"} {
		meta := RouteMeta(path, SEOConfig{SiteName: "Portfolio", PublicBaseURL: "https://example.com"})
		if meta.Robots != "noindex, nofollow" || meta.Title != "Diary | Portfolio" {
			t.Fatalf("diary meta for %s: %#v", path, meta)
		}
		if meta.Description != "" || meta.Image != "" {
			t.Fatalf("private diary metadata should not contain entry content: %#v", meta)
		}
	}
}

func TestDiaryMetadataPolicyDoesNotAffectOtherPublicPages(t *testing.T) {
	for _, path := range []string{"/zh/writing/diary-notes", "/zh/projects/diary", "/en/diary-notes"} {
		meta := RouteMeta(path, SEOConfig{SiteName: "Portfolio", PublicBaseURL: "https://example.com"})
		if meta.Robots != "" || meta.Title == "Diary | Portfolio" {
			t.Fatalf("diary policy unexpectedly applied to %s: %#v", path, meta)
		}
	}
}
