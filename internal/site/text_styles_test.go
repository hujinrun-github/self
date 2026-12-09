package site

import (
	"reflect"
	"testing"
	"time"

	"portfolio/internal/i18n"
	"portfolio/internal/prose"
	dbtest "portfolio/internal/testutil/postgres"
)

func TestHomeReturnsStylesForMatchingSourceAndTranslatedProse(t *testing.T) {
	db, _ := dbtest.OpenPostgres(t)
	now := time.Now().UTC()
	repo := NewHomeRepository(db, func() time.Time { return now })
	seedHomeRows(t, repo, now)
	for _, test := range []struct{ table, translation, idColumn, field string }{{"projects", "project_translations", "project_id", "summary"}, {"writings", "writing_translations", "writing_id", "excerpt"}, {"talks", "talk_translations", "talk_id", "summary"}, {"experiences", "experience_translations", "experience_id", "description"}} {
		sourceStyles := prose.Styles{test.field: {{From: 0, To: 4, Bold: true, Color: "red"}}}
		if _, err := db.Exec(`UPDATE `+test.table+` SET `+test.field+`='Text',text_styles=$1`, sourceStyles); err != nil {
			t.Fatal(err)
		}
		translatedStyles := prose.Styles{test.field: {{From: 0, To: 4, Italic: true, Color: "blue"}}}
		columns := "title,slug," + test.field
		values := "'English','english','Text'"
		if test.table == "projects" || test.table == "writings" {
			columns += ",content_md"
			values += ",'Body'"
		}
		if test.table == "talks" {
			columns += ",event_name"
			values += ",'Event'"
		}
		if test.table == "experiences" {
			columns = "title,period,organization,description"
			values = "'English','2026','Org','Text'"
		}
		columns += ",updated_at"
		values += ",now()"
		query := `INSERT INTO ` + test.translation + ` (` + test.idColumn + `,locale,translation_status,source_version,` + columns + `,text_styles) SELECT id,'en','reviewed',translation_source_version,` + values + `,$1 FROM ` + test.table + ` ORDER BY id LIMIT 1`
		if _, err := db.Exec(query, translatedStyles); err != nil {
			t.Fatal(err)
		}
	}
	for _, locale := range []i18n.Locale{i18n.LocaleZH, i18n.LocaleEN} {
		home, err := repo.GetHomeByLocale(t.Context(), locale)
		if err != nil {
			t.Fatal(err)
		}
		color := "red"
		if locale == i18n.LocaleEN {
			color = "blue"
		}
		for _, item := range []struct {
			field  string
			styles prose.Styles
		}{{"summary", home.Projects[0].TextStyles}, {"excerpt", home.Writing[0].TextStyles}, {"summary", home.Talks[0].TextStyles}, {"description", home.Experiences[0].TextStyles}} {
			span := prose.Span{From: 0, To: 4, Color: color}
			if locale == i18n.LocaleZH {
				span.Bold = true
			} else {
				span.Italic = true
			}
			if !reflect.DeepEqual(item.styles, prose.Styles{item.field: {span}}) {
				t.Fatalf("%s %s styles=%+v", locale, item.field, item.styles)
			}
		}
	}
}
