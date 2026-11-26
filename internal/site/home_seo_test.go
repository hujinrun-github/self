package site

import (
	"strings"
	"testing"

	"portfolio/internal/content"
	"portfolio/internal/profile"
)

const homeIndex = `<!doctype html><html lang="en"><head><title></title></head><body><div id="root"></div></body></html>`

func TestHomeHTMLContainsPublicContentAndMatchingMetadata(t *testing.T) {
	avatarID := int64(7)
	person := profile.ProfilePublicDTO{
		Name: "胡锦闰", Headline: "后端开发工程师",
		AvatarMediaID: &avatarID, AvailableLocales: []string{"zh"},
	}
	home := HomePayload{
		Projects: []ContentSummary{{Title: "DAG 运行框架", Slug: "dag", Summary: "推荐系统中的有向无环图"}},
		Writing:  []ContentSummary{{Title: "Harness 实践", Slug: "harness"}},
	}
	document, err := HomePageHTML(homeIndex, SEOConfig{SiteName: "Portfolio", PublicBaseURL: "https://example.com"}, home, person, content.LocaleMeta{RequestedLocale: "zh", ResolvedLocale: "zh"})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		`<html lang="zh">`, "<title>胡锦闰 | 后端开发工程师 · 作品集</title>",
		`<h1>胡锦闰</h1>`, `href="/zh/projects/dag"`, "推荐系统中的有向无环图",
		`href="/zh/writing/harness"`, `"@type":"Person"`, `"@type":"WebSite"`,
		`"@type":"ProfilePage"`, `id="public-home-data"`,
		`property="og:image" content="https://example.com/media/7/card"`,
	} {
		if !strings.Contains(document, expected) {
			t.Fatalf("homepage missing %q", expected)
		}
	}
	if strings.Contains(document, `hreflang="en"`) || strings.Contains(document, `name="robots" content="noindex`) {
		t.Fatal("published Chinese homepage must be indexable and only list available translations")
	}
}

func TestHomeHTMLFallbackAndUserSuppliedMetadata(t *testing.T) {
	person := profile.ProfilePublicDTO{
		Name: "Ada", SEOTitle: "Custom title", SEODescription: "Custom description",
		AvailableLocales: []string{"zh", "en"},
	}
	document, err := HomePageHTML(homeIndex, SEOConfig{PublicBaseURL: "https://example.com"}, HomePayload{}, person, content.LocaleMeta{RequestedLocale: "ja", ResolvedLocale: "en", FallbackFrom: "ja"})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		"<title>Custom title</title>", `name="description" content="Custom description"`,
		`rel="canonical" href="https://example.com/en"`, `<html lang="en">`,
		`name="robots" content="noindex, follow"`, `hreflang="en"`,
	} {
		if !strings.Contains(document, expected) {
			t.Fatalf("fallback homepage missing %q", expected)
		}
	}
	if strings.Contains(document, `hreflang="ja"`) {
		t.Fatal("unreviewed Japanese translation must not be advertised")
	}
}

func TestHomeHTMLUntrustedTextCannotBreakOutOfMarkupOrJSON(t *testing.T) {
	payload := `</script><script>alert("xss")</script>`
	person := profile.ProfilePublicDTO{Name: payload, Summary: payload, AvailableLocales: []string{"zh"}}
	document, err := HomePageHTML(homeIndex, SEOConfig{PublicBaseURL: "https://example.com"}, HomePayload{}, person, content.LocaleMeta{RequestedLocale: "zh", ResolvedLocale: "zh"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(document, payload) || strings.Contains(document, `<script>alert`) {
		t.Fatal("untrusted content broke out of HTML or JSON")
	}
	if !strings.Contains(document, `\u003c/script\u003e`) || !strings.Contains(document, "&lt;/script&gt;") {
		t.Fatal("expected safe JSON and visible HTML escaping")
	}
}
