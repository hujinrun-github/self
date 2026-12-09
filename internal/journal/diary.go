package journal

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"portfolio/internal/prose"
)

// Diary documents flow vertically rather than storing canvas coordinates.
// Attachment names/kinds are normalized from the private asset record on save.
type DiaryAttachment struct {
	AssetID  int64  `json:"asset_id"`
	Kind     string `json:"kind"`
	FileName string `json:"file_name"`
}
type DiaryEntry struct {
	TextStyles  prose.Styles      `json:"text_styles"`
	ID          int64             `json:"id"`
	NotebookID  int64             `json:"notebook_id"`
	Title       string            `json:"title"`
	EntryDate   string            `json:"entry_date"`
	Body        string            `json:"body"`
	Attachments []DiaryAttachment `json:"attachments"`
	Version     int64             `json:"version"`
	CreatedAt   time.Time         `json:"created_at"`
	UpdatedAt   time.Time         `json:"updated_at"`
}

const diaryEntryColumns = `id,notebook_id,title,to_char(entry_date,'YYYY-MM-DD'),body,attachments,text_styles,version,created_at,updated_at`

func scanDiaryEntry(row scanner) (DiaryEntry, error) {
	var e DiaryEntry
	var attachments []byte
	err := row.Scan(&e.ID, &e.NotebookID, &e.Title, &e.EntryDate, &e.Body, &attachments, &e.TextStyles, &e.Version, &e.CreatedAt, &e.UpdatedAt)
	if err == nil {
		err = json.Unmarshal(attachments, &e.Attachments)
	}
	if e.Attachments == nil {
		e.Attachments = []DiaryAttachment{}
	}
	return e, err
}
func (e *DiaryEntry) validate() error {
	if err := prose.ValidateStyles(e.TextStyles, map[string]string{"body": e.Body}); err != nil {
		return err
	}
	if _, err := time.Parse("2006-01-02", e.EntryDate); err != nil {
		return errors.New("Choose a valid diary date")
	}
	if !validText(e.Title, 300) || !validText(e.Body, 100000) || len(e.Attachments) > 30 {
		return errors.New("Diary is too long or contains more than 30 attachments")
	}
	if e.Attachments == nil {
		e.Attachments = []DiaryAttachment{}
	}
	if strings.TrimSpace(e.Title) == "" && strings.TrimSpace(e.Body) == "" && len(e.Attachments) == 0 {
		return errors.New("Write something or add an attachment")
	}
	seen := map[int64]bool{}
	for _, a := range e.Attachments {
		if a.AssetID < 1 || seen[a.AssetID] || (a.Kind != "image" && a.Kind != "audio" && a.Kind != "video") {
			return errors.New("Invalid diary attachment")
		}
		seen[a.AssetID] = true
	}
	return nil
}
func normalizeDiaryAttachments(ctx context.Context, tx *sql.Tx, book int64, items []DiaryAttachment) error {
	for i := range items {
		var mime, name string
		if err := tx.QueryRowContext(ctx, `SELECT mime_type,file_name FROM diary_assets WHERE id=$1 AND notebook_id=$2 FOR KEY SHARE`, items[i].AssetID, book).Scan(&mime, &name); err != nil {
			return errors.New("Attachments must belong to this diary notebook")
		}
		kind, _, _ := strings.Cut(mime, "/")
		if kind != items[i].Kind {
			return errors.New("Attachment type does not match its file")
		}
		items[i].FileName = name
	}
	return nil
}
func saveDiaryReferences(ctx context.Context, tx *sql.Tx, e DiaryEntry) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM diary_entry_assets WHERE entry_id=$1`, e.ID); err != nil {
		return err
	}
	for _, a := range e.Attachments {
		if _, err := tx.ExecContext(ctx, `INSERT INTO diary_entry_assets(entry_id,asset_id,notebook_id) VALUES($1,$2,$3)`, e.ID, a.AssetID, e.NotebookID); err != nil {
			return err
		}
	}
	return nil
}
func (s *Service) listAdminDiaryEntries(w http.ResponseWriter, r *http.Request) {
	s.cleanup(r.Context())
	s.listDiaryEntries(w, r, idParam(r, "id"))
}
func (s *Service) listPublicDiaryEntries(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authorize(w, r)
	if !ok {
		return
	}
	s.listDiaryEntries(w, r, id)
}
func (s *Service) listDiaryEntries(w http.ResponseWriter, r *http.Request, book int64) {
	q := r.URL.Query()
	where := []string{"notebook_id=$1", "deleted_at IS NULL"}
	args := []any{book}
	for _, key := range []string{"from", "to"} {
		if value := q.Get(key); value != "" {
			if _, err := time.Parse("2006-01-02", value); err != nil {
				bad(w, "Invalid date filter")
				return
			}
			op := ">="
			if key == "to" {
				op = "<="
			}
			args = append(args, value)
			where = append(where, fmt.Sprintf("entry_date %s $%d::date", op, len(args)))
		}
	}
	if term := q.Get("q"); term != "" {
		if !validText(term, 200) {
			bad(w, "Search is too long")
			return
		}
		args = append(args, term)
		where = append(where, fmt.Sprintf(`strpos(lower(title || E'\n' || body),lower($%d))>0`, len(args)))
	}
	limit, offset := 100, 0
	for key, target := range map[string]*int{"limit": &limit, "offset": &offset} {
		if raw := q.Get(key); raw != "" {
			value, err := strconv.Atoi(raw)
			if err != nil {
				bad(w, "Invalid pagination")
				return
			}
			*target = value
		}
	}
	if limit < 1 || limit > 500 || offset < 0 || offset > 1000000 {
		bad(w, "Invalid pagination")
		return
	}
	clause := strings.Join(where, " AND ")
	var total int
	if err := s.db.QueryRowContext(r.Context(), `SELECT count(*) FROM diary_entries WHERE `+clause, args...).Scan(&total); err != nil {
		internal(w)
		return
	}
	args = append(args, limit, offset)
	rows, err := s.db.QueryContext(r.Context(), `SELECT `+diaryEntryColumns+` FROM diary_entries WHERE `+clause+fmt.Sprintf(` ORDER BY entry_date DESC,id DESC LIMIT $%d OFFSET $%d`, len(args)-1, len(args)), args...)
	if err != nil {
		internal(w)
		return
	}
	defer rows.Close()
	items := []DiaryEntry{}
	for rows.Next() {
		e, err := scanDiaryEntry(rows)
		if err != nil {
			internal(w)
			return
		}
		items = append(items, e)
	}
	if rows.Err() != nil {
		internal(w)
		return
	}
	writeJSON(w, 200, map[string]any{"items": items, "total": total})
}
func (s *Service) getAdminDiaryEntry(w http.ResponseWriter, r *http.Request) {
	s.getDiaryEntry(w, r, idParam(r, "id"), 0)
}
func (s *Service) getPublicDiaryEntry(w http.ResponseWriter, r *http.Request) {
	book, ok := s.authorize(w, r)
	if !ok {
		return
	}
	s.getDiaryEntry(w, r, idParam(r, "entryId"), book)
}
func (s *Service) getDiaryEntry(w http.ResponseWriter, r *http.Request, id, book int64) {
	query := `SELECT ` + diaryEntryColumns + ` FROM diary_entries WHERE id=$1 AND deleted_at IS NULL`
	args := []any{id}
	if book > 0 {
		query += ` AND notebook_id=$2`
		args = append(args, book)
	}
	e, err := scanDiaryEntry(s.db.QueryRowContext(r.Context(), query, args...))
	if err != nil {
		dbError(w, err)
		return
	}
	writeJSON(w, 200, e)
}
func (s *Service) createDiaryEntry(w http.ResponseWriter, r *http.Request) {
	var e DiaryEntry
	if !readJSON(w, r, &e) {
		return
	}
	e.NotebookID = idParam(r, "id")
	if err := e.validate(); err != nil {
		bad(w, err.Error())
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		internal(w)
		return
	}
	defer tx.Rollback()
	// Lock the notebook before its assets, matching notebook deletion's order.
	var found int64
	if err = tx.QueryRowContext(r.Context(), `SELECT id FROM journal_notebooks WHERE id=$1 AND kind=$2 FOR KEY SHARE`, e.NotebookID, s.namespace()).Scan(&found); err != nil {
		dbError(w, err)
		return
	}
	if err = normalizeDiaryAttachments(r.Context(), tx, e.NotebookID, e.Attachments); err != nil {
		bad(w, err.Error())
		return
	}
	e, err = scanDiaryEntry(tx.QueryRowContext(r.Context(), `INSERT INTO diary_entries(notebook_id,title,entry_date,body,attachments,text_styles) VALUES($1,$2,$3,$4,$5,$6) RETURNING `+diaryEntryColumns, e.NotebookID, e.Title, e.EntryDate, e.Body, encoded(e.Attachments), encoded(e.TextStyles)))
	if err != nil {
		internal(w)
		return
	}
	if err = saveDiaryReferences(r.Context(), tx, e); err != nil {
		internal(w)
		return
	}
	if err = tx.Commit(); err != nil {
		internal(w)
		return
	}
	writeJSON(w, 201, e)
}
func (s *Service) updateDiaryEntry(w http.ResponseWriter, r *http.Request) {
	var in DiaryEntry
	if !readJSON(w, r, &in) {
		return
	}
	if in.Version < 1 {
		bad(w, "Version is required")
		return
	}
	if err := in.validate(); err != nil {
		bad(w, err.Error())
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		internal(w)
		return
	}
	defer tx.Rollback()
	current, err := scanDiaryEntry(tx.QueryRowContext(r.Context(), `SELECT `+diaryEntryColumns+` FROM diary_entries WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, idParam(r, "id")))
	if err != nil {
		dbError(w, err)
		return
	}
	styles, err := prose.Merge(in.TextStyles, current.TextStyles, map[string]string{"body": current.Body}, map[string]string{"body": in.Body})
	if err != nil {
		bad(w, err.Error())
		return
	}
	in.TextStyles = styles
	if in.Version != current.Version {
		conflict(w)
		return
	}
	if in.NotebookID != 0 && in.NotebookID != current.NotebookID {
		bad(w, "Moving a diary to another notebook is not supported")
		return
	}
	in.NotebookID = current.NotebookID
	if err = normalizeDiaryAttachments(r.Context(), tx, in.NotebookID, in.Attachments); err != nil {
		bad(w, err.Error())
		return
	}
	e, err := scanDiaryEntry(tx.QueryRowContext(r.Context(), `UPDATE diary_entries SET title=$2,entry_date=$3,body=$4,attachments=$5,text_styles=$6,version=version+1,updated_at=now() WHERE id=$1 RETURNING `+diaryEntryColumns, current.ID, in.Title, in.EntryDate, in.Body, encoded(in.Attachments), encoded(in.TextStyles)))
	if err != nil {
		internal(w)
		return
	}
	if err = saveDiaryReferences(r.Context(), tx, e); err != nil {
		internal(w)
		return
	}
	if err = tx.Commit(); err != nil {
		internal(w)
		return
	}
	writeJSON(w, 200, e)
}
func (s *Service) deleteDiaryEntry(w http.ResponseWriter, r *http.Request) {
	result, err := s.db.ExecContext(r.Context(), `UPDATE diary_entries SET deleted_at=now(),version=version+1,updated_at=now() WHERE id=$1 AND deleted_at IS NULL`, idParam(r, "id"))
	if err != nil {
		internal(w)
		return
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		notFound(w)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
