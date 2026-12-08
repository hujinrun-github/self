package content

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestTermSlugsKeepExistingASCIIAndFallbackForChinese(t *testing.T) {
	cases := []struct {
		name string
		want string
	}{
		{"任务调度", "任务调度"},
		{" 任务 / 调度 ", "任务-调度"},
		{"Go", "go"},
		{"Developer's Notes", "developers-notes"},
		{"中文 Go", "go"},
		{"任务调度2", "2"},
		{strings.Repeat("中", 80), strings.Repeat("中", 80)},
		{strings.Repeat("a", 80), strings.Repeat("a", 80)},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			terms, err := uniqueTermInputs([]string{test.name}, "技术栈")
			if err != nil || len(terms) != 1 || terms[0].name != test.name || terms[0].slug != test.want {
				t.Fatalf("terms = %+v, error = %v, want slug %q", terms, err, test.want)
			}
		})
	}
	if _, err := Slugify("任务调度"); !errors.Is(err, ErrEmptySlug) {
		t.Fatalf("public content slug must remain ASCII: %v", err)
	}
	terms, err := uniqueTermInputs([]string{"任务调度", "Go", " 任务调度 ", "go", "数据库"}, "技术栈")
	want := []termInput{{name: "任务调度", slug: "任务调度"}, {name: "Go", slug: "go"}, {name: "数据库", slug: "数据库"}}
	if err != nil || !reflect.DeepEqual(terms, want) {
		t.Fatalf("deduplicated terms = %+v, error = %v, want %+v", terms, err, want)
	}
}

func TestTermErrorsIdentifyFieldAndPreserveValidationCause(t *testing.T) {
	cases := []struct {
		name string
		want error
	}{
		{"!!!", ErrEmptySlug},
		{" \t", ErrEmptySlug},
		{"🔒", ErrEmptySlug},
		{"Admin", ErrReservedSlug},
		{strings.Repeat("中", 81), ErrSlugTooLong},
		{strings.Repeat("a", 81), ErrSlugTooLong},
	}
	for _, field := range []string{"技术栈", "文章标签"} {
		for _, test := range cases {
			t.Run(field+"/"+test.name, func(t *testing.T) {
				terms, err := uniqueTermInputs([]string{"Go", test.name}, field)
				if terms != nil || !errors.Is(err, test.want) {
					t.Fatalf("terms = %+v, error = %v, want %v", terms, err, test.want)
				}
				if !strings.Contains(err.Error(), field) || !strings.Contains(err.Error(), "无法生成有效标识") {
					t.Fatalf("error does not identify the invalid field: %v", err)
				}
			})
		}
	}
}
