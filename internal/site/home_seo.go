package site

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html/template"
	"net/url"
	"strings"

	"portfolio/internal/content"
	"portfolio/internal/profile"
)

type homeCopy struct {
	Portfolio, Introduction, Experience, Projects, Writing, Contact string
	Summary                                                         string
}

func homeCopyFor(locale string) homeCopy {
	switch locale {
	case "en":
		return homeCopy{"Portfolio", "Bio", "Experience", "Projects", "Writing", "Contact", "Explore projects, technical writing, and work experience."}
	case "ja":
		return homeCopy{"ポートフォリオ", "プロフィール", "職歴", "プロジェクト", "記事", "お問い合わせ", "プロジェクト、技術記事、これまでの仕事をご紹介します。"}
	default:
		return homeCopy{"作品集", "简介", "工作经历", "项目", "写作", "联系", "查看项目案例、技术文章与工作经历。"}
	}
}

// HomePageHTML gives every visitor the same public content before JavaScript loads.
func HomePageHTML(indexHTML string, cfg SEOConfig, home HomePayload, person profile.ProfilePublicDTO, locale content.LocaleMeta) (string, error) {
	copy := homeCopyFor(locale.ResolvedLocale)
	base := strings.TrimRight(cfg.PublicBaseURL, "/")
	basePath := "/" + locale.RequestedLocale
	canonical := base + "/" + locale.ResolvedLocale
	name := firstNonEmpty(person.Name, cfg.SiteName)
	siteName := name + " | " + copy.Portfolio
	title := siteName
	if headline := strings.TrimSpace(person.Headline); headline != "" {
		title = name + " | " + headline + " · " + copy.Portfolio
	}
	if strings.TrimSpace(person.Summary) == "" {
		person.Summary = name
		if headline := strings.TrimSpace(person.Headline); headline != "" {
			person.Summary += "，" + headline
		}
		person.Summary += "。" + copy.Summary
		if locale.ResolvedLocale == "en" {
			person.Summary = name + ". " + copy.Summary
			if headline := strings.TrimSpace(person.Headline); headline != "" {
				person.Summary = name + ". " + headline + ". " + copy.Summary
			}
		}
	}
	meta := PageMeta{
		Title:       firstNonEmpty(person.SEOTitle, title),
		Description: firstNonEmpty(person.SEODescription, person.Summary),
		Canonical:   canonical, Language: locale.ResolvedLocale, SiteName: siteName,
	}
	if locale.FallbackFrom != "" {
		meta.Robots = "noindex, follow"
	}
	for _, language := range person.AvailableLocales {
		meta.Alternates = append(meta.Alternates, AlternateMeta{Href: base + "/" + language, Hreflang: language})
	}
	meta.Alternates = append(meta.Alternates, AlternateMeta{Href: base + "/zh", Hreflang: "x-default"})
	imageID := person.OGImageMediaID
	if imageID == nil {
		imageID = person.AvatarMediaID
	}
	if imageID != nil {
		meta.Image = fmt.Sprintf("%s/media/%d/card", base, *imageID)
	}
	website := map[string]any{"@type": "WebSite", "@id": base + "/#website", "url": base + "/", "name": siteName}
	page := map[string]any{"@type": "WebPage", "@id": canonical + "#webpage", "url": canonical, "name": meta.Title, "description": meta.Description, "inLanguage": meta.Language, "isPartOf": map[string]string{"@id": base + "/#website"}}
	graph := []any{website, page}
	if strings.TrimSpace(person.Name) != "" {
		personData := map[string]any{"@type": "Person", "@id": base + "/#person", "name": person.Name, "url": base + "/" + locale.ResolvedLocale + "/bio", "description": person.Headline}
		if person.AvatarMediaID != nil {
			personData["image"] = fmt.Sprintf("%s/media/%d/avatar", base, *person.AvatarMediaID)
		}
		social := []string{}
		for _, link := range person.SocialLinks {
			if target := safeAbsoluteURL(link.URL); target != "" {
				social = append(social, target)
			}
		}
		if len(social) > 0 {
			personData["sameAs"] = social
		}
		page["@type"] = "ProfilePage"
		page["mainEntity"] = map[string]string{"@id": base + "/#person"}
		graph = append(graph, personData)
	}
	meta.StructuredData = map[string]any{"@context": "https://schema.org", "@graph": graph}

	var body bytes.Buffer
	data := struct {
		Copy           homeCopy
		BasePath, Name string
		Profile        profile.ProfilePublicDTO
		Home           HomePayload
	}{copy, basePath, name, person, home}
	if err := homeSnapshot.Execute(&body, data); err != nil {
		return "", err
	}
	publicProfile := struct {
		content.LocaleMeta
		profile.ProfilePublicDTO
	}{locale, person}
	bootstrap, err := json.Marshal(map[string]any{"locale": locale.RequestedLocale, "home": home, "profile": publicProfile})
	if err != nil {
		return "", err
	}
	document := InjectMeta(indexHTML, meta)
	document = strings.Replace(document, `<div id="root"></div>`, `<div id="root">`+body.String()+`</div>`, 1)
	document = strings.Replace(document, "</body>", `<script type="application/json" id="public-home-data">`+string(bootstrap)+`</script></body>`, 1)
	return document, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			return value
		}
	}
	return ""
}

var homeSnapshot = template.Must(template.New("home").Funcs(template.FuncMap{"segment": url.PathEscape}).Parse(`
<main class="public-home-snapshot">
<nav aria-label="{{.Copy.Portfolio}}">
<a href="{{.BasePath}}/bio">{{.Copy.Introduction}}</a>
<a href="{{.BasePath}}/projects">{{.Copy.Projects}}</a>
<a href="{{.BasePath}}/writing">{{.Copy.Writing}}</a>
<a href="{{.BasePath}}/contact">{{.Copy.Contact}}</a>
</nav>
<header><h1>{{.Name}}</h1><p>{{.Profile.Headline}}</p><p>{{.Profile.Summary}}</p></header>
{{if .Home.Experiences}}<section><h2>{{.Copy.Experience}}</h2>
{{range .Home.Experiences}}<article><h3>{{.Title}}</h3><p>{{.Organization}} · {{.Period}}</p><p>{{.Description}}</p>
{{if .Techs}}<ul>{{range .Techs}}<li>{{.Name}}</li>{{end}}</ul>{{end}}</article>{{end}}</section>{{end}}
{{if .Home.Projects}}<section><h2><a href="{{.BasePath}}/projects">{{.Copy.Projects}}</a></h2>
{{range .Home.Projects}}<article><h3><a href="{{$.BasePath}}/projects/{{segment .Slug}}">{{.Title}}</a></h3><p>{{.Summary}}</p></article>{{end}}</section>{{end}}
{{if .Home.Writing}}<section><h2><a href="{{.BasePath}}/writing">{{.Copy.Writing}}</a></h2>
{{range .Home.Writing}}<article><h3><a href="{{$.BasePath}}/writing/{{segment .Slug}}">{{.Title}}</a></h3><p>{{.Summary}}</p></article>{{end}}</section>{{end}}
</main>`))
