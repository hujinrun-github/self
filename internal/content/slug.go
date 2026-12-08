package content

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

var reservedSlugs = map[string]bool{
	"admin":       true,
	"api":         true,
	"uploads":     true,
	"sitemap.xml": true,
	"robots.txt":  true,
	"login":       true,
	"logout":      true,
	"preview":     true,
	"new":         true,
	"edit":        true,
}

func Slugify(input string) (string, error) {
	return slugify(input, false)
}

func slugify(input string, allowUnicode bool) (string, error) {
	value := strings.TrimSpace(strings.ToLower(input))
	var builder strings.Builder
	lastHyphen := false
	for _, r := range value {
		switch {
		case r == '\'':
			continue
		case r >= 'a' && r <= 'z' || r >= '0' && r <= '9',
			allowUnicode && (unicode.IsLetter(r) || unicode.IsDigit(r)):
			builder.WriteRune(r)
			lastHyphen = false
		default:
			if !lastHyphen && builder.Len() > 0 {
				builder.WriteByte('-')
				lastHyphen = true
			}
		}
	}
	slug := strings.Trim(builder.String(), "-")
	if slug == "" {
		return "", ErrEmptySlug
	}
	if utf8.RuneCountInString(slug) > 80 {
		return "", ErrSlugTooLong
	}
	if reservedSlugs[slug] {
		return "", ErrReservedSlug
	}
	return slug, nil
}
