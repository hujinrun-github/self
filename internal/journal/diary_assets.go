package journal

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"
)

const maxDiaryImageBytes = 20 << 20
const maxDiaryAudioBytes = 30 << 20
const maxDiaryVideoBytes = 100 << 20
const diaryReadAheadBytes = 512 << 10

func prepareDiaryMedia(data []byte, name string) (Asset, []byte, error) {
	a := Asset{FileName: cleanFileName(name), SizeBytes: int64(len(data))}
	detected := http.DetectContentType(data)
	if strings.HasPrefix(detected, "image/") {
		if len(data) > maxDiaryImageBytes {
			return a, nil, errors.New("Image must be at most 20 MB")
		}
		return prepareImage(data, name)
	}
	kind, contentType, err := detectDiaryMedia(data)
	if err != nil {
		return a, nil, err
	}
	maximum := maxDiaryVideoBytes
	if kind == "audio" {
		maximum = maxDiaryAudioBytes
	}
	if len(data) == 0 || len(data) > maximum {
		return a, nil, errors.New("Audio must be at most 30 MB; video at most 100 MB")
	}
	a.MIMEType = contentType
	return a, data, nil
}
func (s *Service) uploadDiaryAsset(w http.ResponseWriter, r *http.Request) {
	select {
	case s.mediaUploads <- struct{}{}:
		defer func() { <-s.mediaUploads }()
	default:
		w.Header().Set("Retry-After", "2")
		writeError(w, 429, "upload_busy", "Another upload is in progress. Please retry shortly.")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxDiaryVideoBytes+(1<<20))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		bad(w, "File must be at most 100 MB")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		bad(w, "Choose an image, audio or video file")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxDiaryVideoBytes+1))
	if err != nil || len(data) > maxDiaryVideoBytes {
		bad(w, "File must be at most 100 MB")
		return
	}
	a, data, err := prepareDiaryMedia(data, header.Filename)
	if err != nil {
		bad(w, err.Error())
		return
	}
	a.NotebookID = idParam(r, "id")
	if err = s.db.QueryRowContext(r.Context(), `INSERT INTO diary_assets(notebook_id,mime_type,width,height,file_name,size_bytes,data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, a.NotebookID, a.MIMEType, a.Width, a.Height, a.FileName, a.SizeBytes, data).Scan(&a.ID); err != nil {
		internal(w)
		return
	}
	writeJSON(w, http.StatusCreated, a)
}
func (s *Service) getAdminDiaryAsset(w http.ResponseWriter, r *http.Request) {
	s.serveDiaryAsset(w, r, idParam(r, "id"), 0)
}
func (s *Service) getPublicDiaryAsset(w http.ResponseWriter, r *http.Request) {
	book, ok := s.authorize(w, r)
	if !ok {
		return
	}
	s.serveDiaryAsset(w, r, idParam(r, "assetId"), book)
}

// ServeContent provides standard byte ranges and HEAD without making media
// public. The body reader fetches only the requested chunks from PostgreSQL,
// avoiding a 100 MB allocation each time a browser seeks inside a video.
func (s *Service) serveDiaryAsset(w http.ResponseWriter, r *http.Request, id, book int64) {
	query := `SELECT a.mime_type,a.file_name,a.size_bytes FROM diary_assets a WHERE a.id=$1`
	args := []any{id}
	if book > 0 {
		query += ` AND a.notebook_id=$2 AND EXISTS(SELECT 1 FROM diary_entry_assets ref JOIN diary_entries e ON e.id=ref.entry_id WHERE ref.asset_id=a.id AND e.notebook_id=$2 AND e.deleted_at IS NULL)`
		args = append(args, book)
	}
	var contentType, name string
	var size int64
	if err := s.db.QueryRowContext(r.Context(), query, args...).Scan(&contentType, &name, &size); err != nil {
		dbError(w, err)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": name}))
	reader := &diaryBlobReader{ctx: r.Context(), db: s.db, id: id, size: size}
	http.ServeContent(privateMediaWriter{w}, r, name, time.Time{}, reader)
}

type privateMediaWriter struct{ http.ResponseWriter }

func (w privateMediaWriter) WriteHeader(status int) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Pragma", "no-cache")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.ResponseWriter.WriteHeader(status)
}

type diaryBlobReader struct {
	ctx              context.Context
	db               *sql.DB
	id, size, offset int64
	buffer           []byte
	bufferOffset     int64
}

func (b *diaryBlobReader) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	// Check even when bytes are already buffered: an abandoned request must not
	// keep streaming or start another database query after cancellation.
	if err := b.ctx.Err(); err != nil {
		return 0, err
	}
	if b.offset >= b.size {
		return 0, io.EOF
	}
	if b.offset < b.bufferOffset || b.offset-b.bufferOffset >= int64(len(b.buffer)) {
		// ServeContent copies with small buffers. Fetch one bounded window and
		// reuse it across those reads instead of paying one SQL round trip per
		// 32 KiB. The cache belongs only to this authorized HTTP request.
		length := int64(diaryReadAheadBytes)
		if len(p) < diaryReadAheadBytes/16 {
			// Tiny Range reads should not pull a full window. Cap before the
			// multiplication so even a very large caller buffer cannot overflow.
			length = int64(len(p)) * 16
		}
		length = min(length, b.size-b.offset)
		var chunk []byte
		if err := b.db.QueryRowContext(b.ctx, `SELECT substring(data FROM $2::integer FOR $3::integer) FROM diary_assets WHERE id=$1`, b.id, b.offset+1, length).Scan(&chunk); err != nil {
			return 0, err
		}
		if err := b.ctx.Err(); err != nil {
			return 0, err
		}
		if int64(len(chunk)) != length {
			return 0, io.ErrUnexpectedEOF
		}
		b.buffer, b.bufferOffset = chunk, b.offset
	}
	n := copy(p, b.buffer[b.offset-b.bufferOffset:])
	b.offset += int64(n)
	return n, nil
}
func (b *diaryBlobReader) Seek(offset int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		offset += b.offset
	case io.SeekEnd:
		offset += b.size
	default:
		return 0, errors.New("invalid seek")
	}
	if offset < 0 {
		return 0, errors.New("invalid seek")
	}
	b.offset = offset
	return offset, nil
}

var _ io.ReadSeeker = (*diaryBlobReader)(nil)
