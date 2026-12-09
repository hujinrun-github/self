package content

import (
	"context"
	"database/sql"
	"fmt"

	"portfolio/internal/prose"
)

func saveTextStyles(ctx context.Context, tx *sql.Tx, table string, id int64, input prose.Styles, after map[string]string) error {
	field := ""
	switch table {
	case "projects", "talks":
		field = "summary"
	case "writings":
		field = "excerpt"
	case "experiences":
		field = "description"
	default:
		return prose.ErrInvalidStyles
	}
	var text string
	var previous prose.Styles
	if err := tx.QueryRowContext(ctx, fmt.Sprintf(`SELECT %s,text_styles FROM %s WHERE id=$1 FOR UPDATE`, field, table), id).Scan(&text, &previous); err != nil {
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		return err
	}
	styles, err := prose.Merge(input, previous, map[string]string{field: text}, after)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, fmt.Sprintf(`UPDATE %s SET text_styles=$2 WHERE id=$1`, table), id, styles)
	return err
}

// SQL NULL distinguishes an omitted legacy field from an explicit empty map.
func translationTextStyles(input prose.Styles, fields map[string]string) (any, error) {
	if input == nil {
		return nil, nil
	}
	if err := prose.ValidateStyles(input, fields); err != nil {
		return nil, err
	}
	return input, nil
}
