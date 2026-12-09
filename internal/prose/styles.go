package prose

import (
	"bytes"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"unicode/utf8"
)

var ErrInvalidStyles = errors.New("Invalid text styles")

type Span struct {
	From      int    `json:"from"`
	To        int    `json:"to"`
	Bold      bool   `json:"bold,omitempty"`
	Italic    bool   `json:"italic,omitempty"`
	Underline bool   `json:"underline,omitempty"`
	Strike    bool   `json:"strike,omitempty"`
	Code      bool   `json:"code,omitempty"`
	Color     string `json:"color,omitempty"`
	Highlight string `json:"highlight,omitempty"`
}

func (s *Span) UnmarshalJSON(data []byte) error {
	type plain Span
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode((*plain)(s)); err != nil {
		return fmt.Errorf("%w: %v", ErrInvalidStyles, err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return ErrInvalidStyles
	}
	if fields["from"] == nil || fields["to"] == nil || string(bytes.TrimSpace(fields["from"])) == "null" || string(bytes.TrimSpace(fields["to"])) == "null" {
		return fmt.Errorf("%w: missing range", ErrInvalidStyles)
	}
	for _, key := range []string{"bold", "italic", "underline", "strike", "code"} {
		if raw, ok := fields[key]; ok && string(bytes.TrimSpace(raw)) != "true" {
			return fmt.Errorf("%w: marks must be true", ErrInvalidStyles)
		}
	}
	return nil
}

type Styles map[string][]Span

func (s Styles) MarshalJSON() ([]byte, error) {
	if s == nil {
		return []byte("{}"), nil
	}
	type plain Styles
	return json.Marshal(plain(s))
}

func (s *Styles) UnmarshalJSON(data []byte) error {
	if len(bytes.TrimSpace(data)) == 0 || bytes.TrimSpace(data)[0] != '{' {
		return fmt.Errorf("%w: expected an object", ErrInvalidStyles)
	}
	type plain Styles
	if err := json.Unmarshal(data, (*plain)(s)); err != nil {
		return err
	}
	for _, spans := range *s {
		if spans == nil {
			return fmt.Errorf("%w: expected span array", ErrInvalidStyles)
		}
	}
	return nil
}

func (s Styles) Value() (driver.Value, error) { data, err := s.MarshalJSON(); return string(data), err }
func (s *Styles) Scan(value any) error {
	switch data := value.(type) {
	case []byte:
		return s.UnmarshalJSON(data)
	case string:
		return s.UnmarshalJSON([]byte(data))
	case nil:
		*s = Styles{}
		return nil
	default:
		return fmt.Errorf("%w: unsupported stored styles", ErrInvalidStyles)
	}
}

// Offsets use JavaScript UTF-16 code units, and cannot split a surrogate pair.
func Validate(text string, spans []Span) error {
	if len(spans) == 0 {
		return nil
	}
	if len(spans) > 2000 || !utf8.ValidString(text) {
		return ErrInvalidStyles
	}
	boundaries := map[int]bool{0: true}
	length := 0
	for _, r := range text {
		length++
		if r > 0xffff {
			length++
		}
		boundaries[length] = true
	}
	previous := 0
	for _, span := range spans {
		if span.From < previous || span.From >= span.To || !boundaries[span.From] || !boundaries[span.To] {
			return fmt.Errorf("%w: invalid or overlapping range", ErrInvalidStyles)
		}
		if !span.Bold && !span.Italic && !span.Underline && !span.Strike && !span.Code && span.Color == "" && span.Highlight == "" {
			return fmt.Errorf("%w: empty span", ErrInvalidStyles)
		}
		if span.Color != "" && span.Color != "red" && span.Color != "orange" && span.Color != "green" && span.Color != "blue" && span.Color != "purple" && span.Color != "gray" {
			return fmt.Errorf("%w: invalid color", ErrInvalidStyles)
		}
		if span.Highlight != "" && span.Highlight != "yellow" && span.Highlight != "green" && span.Highlight != "blue" && span.Highlight != "pink" {
			return fmt.Errorf("%w: invalid highlight", ErrInvalidStyles)
		}
		previous = span.To
	}
	return nil
}

func ValidateStyles(styles Styles, fields map[string]string) error {
	for field, spans := range styles {
		text, ok := fields[field]
		if !ok {
			return fmt.Errorf("%w: unsupported field %q", ErrInvalidStyles, field)
		}
		if err := Validate(text, spans); err != nil {
			return fmt.Errorf("%s: %w", field, err)
		}
	}
	return nil
}

// An old client can omit styles safely: unchanged prose keeps its styles, while
// replacement text never inherits ranges belonging to a different string.
func Merge(input, previous Styles, before, after map[string]string) (Styles, error) {
	if input != nil {
		if err := ValidateStyles(input, after); err != nil {
			return nil, err
		}
		return input, nil
	}
	result := Styles{}
	for field, text := range after {
		if old, ok := before[field]; ok && old == text && len(previous[field]) > 0 {
			result[field] = previous[field]
		}
	}
	return result, ValidateStyles(result, after)
}
