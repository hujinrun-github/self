package prose

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestStylesUseUTF16OffsetsAndRejectUnsafeRangesAndMarks(t *testing.T) {
	const text = "中😀文"
	for name, spans := range map[string][]Span{
		"valid":           {{From: 0, To: 1, Bold: true}, {From: 1, To: 3, Italic: true, Color: "red", Highlight: "yellow"}},
		"surrogate start": {{From: 2, To: 3, Bold: true}}, "surrogate end": {{From: 1, To: 2, Bold: true}},
		"negative": {{From: -1, To: 1, Bold: true}}, "outside": {{From: 0, To: 5, Bold: true}},
		"empty": {{From: 1, To: 1, Bold: true}}, "no marks": {{From: 0, To: 1}},
		"css color": {{From: 0, To: 1, Color: "url(javascript:bad)"}}, "bad highlight": {{From: 0, To: 1, Highlight: "red"}},
		"overlap": {{From: 0, To: 3, Bold: true}, {From: 1, To: 4, Italic: true}},
	} {
		t.Run(name, func(t *testing.T) {
			err := Validate(text, spans)
			if (name == "valid") != (err == nil) {
				t.Fatalf("validation=%v", err)
			}
		})
	}
	spans := make([]Span, 2001)
	if !errors.Is(Validate(text, spans), ErrInvalidStyles) {
		t.Fatal("span count not bounded")
	}
	for _, value := range []string{`{"body":null}`, `{"body":[{"from":0,"to":1,"bold":false}]}`, `{"body":[{"to":1,"bold":true}]}`, `{"body":[{"from":0,"to":1,"style":"color:red"}]}`} {
		var styles Styles
		if json.Unmarshal([]byte(value), &styles) == nil {
			t.Fatalf("unsafe JSON accepted: %s", value)
		}
	}
}

func TestLegacyOmissionsKeepOnlyStylesForUnchangedProse(t *testing.T) {
	previous := Styles{"body": {{From: 0, To: 1, Bold: true}}}
	for _, changed := range []bool{false, true} {
		text := "original"
		if changed {
			text = "replacement"
		}
		got, err := Merge(nil, previous, map[string]string{"body": "original"}, map[string]string{"body": text})
		if err != nil || (len(got["body"]) > 0) == changed {
			t.Fatalf("merge changed=%v: %+v %v", changed, got, err)
		}
	}
	got, err := Merge(Styles{}, previous, map[string]string{"body": "original"}, map[string]string{"body": "original"})
	if err != nil || len(got) != 0 {
		t.Fatal("explicit clearing ignored")
	}
	if ValidateStyles(Styles{"title": {{From: 0, To: 1, Bold: true}}}, map[string]string{"body": "original"}) == nil {
		t.Fatal("unsupported field accepted")
	}
	data, err := json.Marshal(Styles(nil))
	if err != nil || strings.TrimSpace(string(data)) != "{}" {
		t.Fatalf("default=%s %v", data, err)
	}
}
