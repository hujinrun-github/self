package journal

import (
	"bytes"
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"portfolio/internal/config"
	"portfolio/internal/testutil/postgres"
)

func setupDiary(t *testing.T) (*Service, http.Handler, *sql.DB) {
	t.Helper()
	db, _ := postgres.OpenPostgres(t)
	cfg := config.Config{AppOrigin: "http://localhost:5173", PublicBaseURL: "https://example.test"}
	s := NewDiaryService(db, cfg)
	router := chi.NewRouter()
	s.RegisterAdminRoutes(router)
	s.RegisterPublicRoutes(router)
	canvas := NewService(db, cfg)
	canvas.RegisterAdminRoutes(router)
	canvas.RegisterPublicRoutes(router)
	return s, router, db
}
func diaryBook(t *testing.T, h http.Handler, name string, enabled bool) Notebook {
	t.Helper()
	input := map[string]any{"name": name, "public_title": "Public " + name, "public_enabled": enabled, "paper": "plain", "cover_color": "#305f56"}
	if enabled {
		input["password"] = "secret-password"
	}
	return decode[Notebook](t, request(t, h, "POST", "/api/admin/diary/notebooks", input), 201)
}
func diaryEntry(t *testing.T, h http.Handler, b Notebook, attachments ...DiaryAttachment) DiaryEntry {
	t.Helper()
	return decode[DiaryEntry](t, request(t, h, "POST", fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", b.ID), DiaryEntry{Title: "Private diary", EntryDate: "2026-12-08", Body: "Private body with personal details", Attachments: attachments}), 201)
}
func diaryUnlock(t *testing.T, h http.Handler, id int64, password string) *http.Cookie {
	t.Helper()
	w := request(t, h, "POST", fmt.Sprintf("/api/site/diary/notebooks/%d/unlock", id), map[string]string{"password": password})
	decode[map[string]any](t, w, 200)
	for _, c := range w.Result().Cookies() {
		if c.Name == "diary_view_"+strconv.FormatInt(id, 10) {
			if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != fmt.Sprintf("/api/site/diary/notebooks/%d", id) {
				t.Fatalf("incorrect diary cookie: %+v", c)
			}
			return c
		}
	}
	t.Fatal("missing diary grant")
	return nil
}
func diaryUpdateBook(t *testing.T, h http.Handler, b Notebook, fields map[string]any) Notebook {
	t.Helper()
	input := map[string]any{"name": b.Name, "public_title": b.PublicTitle, "public_enabled": b.PublicEnabled, "paper": b.Paper, "cover_color": b.CoverColor, "version": b.Version, "archived": b.Archived}
	for k, v := range fields {
		input[k] = v
	}
	return decode[Notebook](t, request(t, h, "PUT", fmt.Sprintf("/api/admin/diary/notebooks/%d", b.ID), input), 200)
}
func diaryAsset(t *testing.T, h http.Handler, b Notebook, name string) Asset {
	t.Helper()
	var data []byte
	var err error
	if name == "private.png" {
		data = testImage()
	} else {
		data, err = os.ReadFile("testdata/" + name)
		if err != nil {
			t.Fatal(err)
		}
	}
	return decode[Asset](t, multipartRequest(t, h, fmt.Sprintf("/api/admin/diary/notebooks/%d/assets", b.ID), "file", name, data), 201)
}
func diaryMediaRequest(t *testing.T, h http.Handler, method, path, byteRange string, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, nil)
	if cookie != nil {
		r.AddCookie(cookie)
	}
	if byteRange != "" {
		r.Header.Set("Range", byteRange)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("media missing no-store: %d %v", w.Code, w.Header())
	}
	return w
}
func TestDiaryIsolatedFromCanvasAndVersioned(t *testing.T) {
	_, h, _ := setupDiary(t)
	b := diaryBook(t, h, "diary secret name", true)
	private := diaryBook(t, h, "never listed", false)
	canvas := book(t, h, "canvas", true)
	entries := []DiaryEntry{diaryEntry(t, h, b), diaryEntry(t, h, b)}
	for _, path := range []string{fmt.Sprintf("/api/admin/journal/notebooks/%d/entries", b.ID), fmt.Sprintf("/api/site/journal/notebooks/%d/session", b.ID), fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", canvas.ID), fmt.Sprintf("/api/site/diary/notebooks/%d/session", canvas.ID)} {
		if w := request(t, h, "GET", path, nil); w.Code != 404 {
			t.Fatalf("cross-module route accepted: %s %d", path, w.Code)
		}
	}
	journalBooks := request(t, h, "GET", "/api/admin/journal/notebooks", nil)
	if strings.Contains(journalBooks.Body.String(), b.Name) {
		t.Fatal("diary leaked into canvas list")
	}
	diaryBooks := request(t, h, "GET", "/api/admin/diary/notebooks", nil)
	if strings.Contains(diaryBooks.Body.String(), canvas.Name) {
		t.Fatal("canvas leaked into diary list")
	}
	directory := request(t, h, "GET", "/api/site/diary/notebooks", nil)
	for _, secret := range []string{private.Name, "Private diary", "Private body", "entry_date", "created_at", "has_password", "attachments"} {
		if strings.Contains(directory.Body.String(), secret) {
			t.Fatalf("directory leaked %s", secret)
		}
	}
	if w := request(t, h, "GET", fmt.Sprintf("/api/site/diary/notebooks/%d/entries", b.ID), nil); w.Code != 401 {
		t.Fatal("locked diary listed entries")
	}
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	list := decode[struct {
		Items []DiaryEntry `json:"items"`
		Total int          `json:"total"`
	}](t, request(t, h, "GET", fmt.Sprintf("/api/site/diary/notebooks/%d/entries?from=2026-12-08&to=2026-12-08&q=personal&limit=1&offset=1", b.ID), nil, grant), 200)
	if list.Total != 2 || len(list.Items) != 1 {
		t.Fatalf("incorrect pagination %+v", list)
	}
	e := entries[0]
	e.Body = "Edited private body"
	updated := decode[DiaryEntry](t, request(t, h, "PUT", fmt.Sprintf("/api/admin/diary/entries/%d", e.ID), e), 200)
	if updated.Version != e.Version+1 || updated.Body != e.Body {
		t.Fatal("update not persisted")
	}
	if w := request(t, h, "PUT", fmt.Sprintf("/api/admin/diary/entries/%d", e.ID), e); w.Code != 409 {
		t.Fatalf("stale update accepted: %d", w.Code)
	}
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/diary/notebooks/%d", b.ID), nil); w.Code != 409 {
		t.Fatalf("nonempty diary deleted: %d", w.Code)
	}
	canvasEntry := entry(t, h, canvas, page())
	canvasEntry.NotebookID = b.ID
	if w := request(t, h, "PUT", fmt.Sprintf("/api/admin/journal/entries/%d", canvasEntry.ID), canvasEntry); w.Code != 404 {
		t.Fatalf("canvas moved into diary: %d %s", w.Code, w.Body.String())
	}
	if w := request(t, h, "POST", fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", b.ID), DiaryEntry{EntryDate: "2026-12-08"}); w.Code != 400 {
		t.Fatal("empty diary accepted")
	}
}
func TestDiaryAllMediaProtectedIncludingRangeAndHead(t *testing.T) {
	_, h, _ := setupDiary(t)
	b := diaryBook(t, h, "Media", true)
	other := diaryBook(t, h, "Other", true)
	assets := []Asset{diaryAsset(t, h, b, "private.png"), diaryAsset(t, h, b, "diary-audio.m4a"), diaryAsset(t, h, b, "diary-video.mp4")}
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	otherGrant := diaryUnlock(t, h, other.ID, "secret-password")
	var attachments []DiaryAttachment
	for _, a := range assets {
		kind, _, _ := strings.Cut(a.MIMEType, "/")
		attachments = append(attachments, DiaryAttachment{AssetID: a.ID, Kind: kind, FileName: "untrusted name"})
		path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, a.ID)
		if w := diaryMediaRequest(t, h, "GET", path, "", grant); w.Code != 404 {
			t.Fatalf("unreferenced upload public: %d", w.Code)
		}
	}
	e := diaryEntry(t, h, b, attachments...)
	if e.Attachments[0].FileName != "private.png" {
		t.Fatal("file name not normalized")
	}
	for _, a := range assets {
		path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, a.ID)
		for _, method := range []string{"GET", "HEAD"} {
			for _, byteRange := range []string{"", "bytes=0-7"} {
				for _, cookie := range []*http.Cookie{nil, otherGrant} {
					if w := diaryMediaRequest(t, h, method, path, byteRange, cookie); w.Code != 401 {
						t.Fatalf("unauthorized %s %s media: %d", method, byteRange, w.Code)
					}
				}
			}
		}
		full := diaryMediaRequest(t, h, "GET", path, "", grant)
		if full.Code != 200 || full.Body.Len() != int(a.SizeBytes) {
			t.Fatalf("authorized full media failed: %d %s", full.Code, full.Body.String())
		}
		partial := diaryMediaRequest(t, h, "GET", path, "bytes=2-9", grant)
		if partial.Code != 206 || !bytes.Equal(partial.Body.Bytes(), full.Body.Bytes()[2:10]) || partial.Header().Get("Content-Range") != fmt.Sprintf("bytes 2-9/%d", a.SizeBytes) {
			t.Fatalf("range failed: %d %v", partial.Code, partial.Header())
		}
		head := diaryMediaRequest(t, h, "HEAD", path, "", grant)
		if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Length") != strconv.FormatInt(a.SizeBytes, 10) {
			t.Fatalf("head failed: %d %v", head.Code, head.Header())
		}
		if invalid := diaryMediaRequest(t, h, "GET", path, "bytes=9999999-", grant); invalid.Code != 416 {
			t.Fatalf("invalid range accepted: %d", invalid.Code)
		}
		wrongPath := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", other.ID, a.ID)
		if w := diaryMediaRequest(t, h, "GET", wrongPath, "bytes=0-7", otherGrant); w.Code != 404 {
			t.Fatalf("cross-notebook asset leaked: %d", w.Code)
		}
	}
	badEntry := DiaryEntry{EntryDate: "2026-12-08", Body: "Other diary", Attachments: attachments}
	if w := request(t, h, "POST", fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", other.ID), badEntry); w.Code != 400 {
		t.Fatalf("foreign attachments accepted: %d", w.Code)
	}
	badEntry.Attachments = []DiaryAttachment{{AssetID: assets[0].ID, Kind: "video"}}
	if w := request(t, h, "POST", fmt.Sprintf("/api/admin/diary/notebooks/%d/entries", b.ID), badEntry); w.Code != 400 {
		t.Fatal("spoofed attachment kind accepted")
	}
	if w := request(t, h, "POST", fmt.Sprintf("/api/site/diary/notebooks/%d/lock", b.ID), nil, grant); w.Code != 204 {
		t.Fatal("lock failed")
	}
	for _, a := range assets {
		path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, a.ID)
		for _, method := range []string{"GET", "HEAD"} {
			if w := diaryMediaRequest(t, h, method, path, "bytes=0-7", grant); w.Code != 401 {
				t.Fatalf("media after lock: %d", w.Code)
			}
		}
	}
	grant = diaryUnlock(t, h, b.ID, "secret-password")
	b = diaryUpdateBook(t, h, b, map[string]any{"password": "new-secret-password"})
	path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, assets[2].ID)
	if w := diaryMediaRequest(t, h, "GET", path, "bytes=0-7", grant); w.Code != 401 {
		t.Fatal("old password grant retained range access")
	}
	grant = diaryUnlock(t, h, b.ID, "new-secret-password")
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/diary/entries/%d", e.ID), nil); w.Code != 204 {
		t.Fatal("delete failed")
	}
	for _, a := range assets {
		path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, a.ID)
		if w := diaryMediaRequest(t, h, "GET", path, "bytes=0-7", grant); w.Code != 404 {
			t.Fatal("deleted diary media still readable")
		}
	}
	b = diaryUpdateBook(t, h, b, map[string]any{"public_enabled": false})
	if w := diaryMediaRequest(t, h, "HEAD", path, "", grant); w.Code != 404 {
		t.Fatal("disabled diary still readable")
	}
}
func TestDiaryGrantExpiresAndCleanupPreservesSavedAssets(t *testing.T) {
	s, h, db := setupDiary(t)
	b := diaryBook(t, h, "Expiry", true)
	a := diaryAsset(t, h, b, "diary-audio.wav")
	diaryEntry(t, h, b, DiaryAttachment{AssetID: a.ID, Kind: "audio"})
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	now := s.clock()
	s.clock = func() time.Time { return now.Add(16 * time.Minute) }
	path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, a.ID)
	if w := diaryMediaRequest(t, h, "GET", path, "bytes=0-7", grant); w.Code != 401 {
		t.Fatal("idle grant did not expire")
	}
	s.clock = func() time.Time { return now }
	grant = diaryUnlock(t, h, b.ID, "secret-password")
	if _, err := db.Exec(`UPDATE journal_view_sessions SET expires_at=$1,last_seen_at=$2 WHERE notebook_id=$3`, now.Add(-time.Second), now, b.ID); err != nil {
		t.Fatal(err)
	}
	if w := diaryMediaRequest(t, h, "HEAD", path, "", grant); w.Code != 401 {
		t.Fatal("absolute expiry did not revoke HEAD")
	}
	if _, err := db.Exec(`UPDATE diary_assets SET created_at=$1`, now.Add(-48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	s.lastCleanup = time.Time{}
	s.cleanup(t.Context())
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM diary_assets WHERE id=$1`, a.ID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("cleanup deleted referenced media: %d %v", count, err)
	}
}
func TestDiaryMediaFormatsAndContentValidation(t *testing.T) {
	formats := map[string]string{"diary-audio.wav": "audio/wav", "diary-audio.mp3": "audio/mpeg", "diary-audio.m4a": "audio/mp4", "diary-audio.ogg": "audio/ogg", "diary-audio.webm": "audio/webm", "diary-video.mp4": "video/mp4", "diary-video.mov": "video/quicktime", "diary-video.webm": "video/webm"}
	for name, want := range formats {
		t.Run(name, func(t *testing.T) {
			data, err := os.ReadFile("testdata/" + name)
			if err != nil {
				t.Fatal(err)
			}
			a, prepared, err := prepareDiaryMedia(data, "misleading.png")
			if err != nil || a.MIMEType != want || !bytes.Equal(prepared, data) {
				t.Fatalf("detect: %+v %v want %s", a, err, want)
			}
		})
	}
	for _, fake := range [][]byte{[]byte("<html>fake movie</html>"), []byte("OggS fake audio"), {0x1a, 0x45, 0xdf, 0xa3, 0x81, 0x00}, []byte("RIFFxxxxWAVE"), []byte("ID3xxxx")} {
		if _, _, err := prepareDiaryMedia(fake, "private.mp4"); err == nil {
			t.Fatal("spoofed media accepted")
		}
	}
	// A valid image's filename cannot turn it into executable content.
	a, _, err := prepareDiaryMedia(testImage(), "../../unsafe\r\n.html")
	if err != nil || a.MIMEType != "image/png" || strings.ContainsAny(a.FileName, "/\r\n") {
		t.Fatalf("image normalization: %+v %v", a, err)
	}
}
