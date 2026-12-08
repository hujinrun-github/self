package journal

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type diaryNotebookRows struct{ books, entries, references, assets, grants int }

func assertDiaryNotebookRows(t *testing.T, db *sql.DB, id int64, want diaryNotebookRows) {
	t.Helper()
	var got diaryNotebookRows
	err := db.QueryRowContext(t.Context(), `SELECT
		(SELECT count(*) FROM journal_notebooks WHERE id=$1),
		(SELECT count(*) FROM diary_entries WHERE notebook_id=$1),
		(SELECT count(*) FROM diary_entry_assets WHERE notebook_id=$1),
		(SELECT count(*) FROM diary_assets WHERE notebook_id=$1),
		(SELECT count(*) FROM journal_view_sessions WHERE notebook_id=$1)`, id).
		Scan(&got.books, &got.entries, &got.references, &got.assets, &got.grants)
	if err != nil || got != want {
		t.Fatalf("notebook %d rows = %+v, want %+v, error = %v", id, got, want, err)
	}
}

func TestDeleteDiaryNotebookPurgesOnlyDeletedRecordsAndPrivateReferences(t *testing.T) {
	_, h, db := setupDiary(t)
	b := diaryBook(t, h, "Deleted diary", true)
	assets := []Asset{diaryAsset(t, h, b, "private.png"), diaryAsset(t, h, b, "diary-audio.m4a"), diaryAsset(t, h, b, "diary-video.mp4")}
	var attachments []DiaryAttachment
	for _, asset := range assets {
		kind, _, _ := strings.Cut(asset.MIMEType, "/")
		attachments = append(attachments, DiaryAttachment{AssetID: asset.ID, Kind: kind})
	}
	entries := []DiaryEntry{diaryEntry(t, h, b, attachments...), diaryEntry(t, h, b)}
	diaryAsset(t, h, b, "private.png") // Unreferenced uploads belong to the deleted book too.
	grant := diaryUnlock(t, h, b.ID, "secret-password")
	for _, entry := range entries {
		if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/diary/entries/%d", entry.ID), nil); w.Code != 204 {
			t.Fatalf("delete entry: %d %s", w.Code, w.Body.String())
		}
	}
	assertDiaryNotebookRows(t, db, b.ID, diaryNotebookRows{1, 2, 3, 4, 1})

	other := diaryBook(t, h, "Keep this diary", true)
	otherAsset := diaryAsset(t, h, other, "private.png")
	diaryEntry(t, h, other, DiaryAttachment{AssetID: otherAsset.ID, Kind: "image"})
	diaryUnlock(t, h, other.ID, "secret-password")
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/journal/notebooks/%d", b.ID), nil); w.Code != 404 {
		t.Fatalf("canvas route deleted a diary notebook: %d", w.Code)
	}
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/diary/notebooks/%d", b.ID), nil); w.Code != 204 {
		t.Fatalf("delete empty diary notebook: %d %s", w.Code, w.Body.String())
	}
	assertDiaryNotebookRows(t, db, b.ID, diaryNotebookRows{})
	assertDiaryNotebookRows(t, db, other.ID, diaryNotebookRows{1, 1, 1, 1, 1})
	var audits int
	if err := db.QueryRowContext(t.Context(), `SELECT count(*) FROM journal_audit WHERE notebook_id IS NULL AND action IN ('created','deleted')`).Scan(&audits); err != nil || audits != 2 {
		t.Fatalf("creation/deletion audit not retained: count=%d error=%v", audits, err)
	}
	for _, asset := range assets {
		path := fmt.Sprintf("/api/site/diary/notebooks/%d/assets/%d", b.ID, asset.ID)
		for _, method := range []string{"GET", "HEAD"} {
			if w := diaryMediaRequest(t, h, method, path, "bytes=0-7", grant); w.Code != 404 {
				t.Fatalf("deleted notebook media still accessible: %s %d", method, w.Code)
			}
		}
	}
}

func TestDeleteDiaryNotebookRejectsLiveRecordsDespiteEmptyFiltersAndPreservesCanvasTrash(t *testing.T) {
	_, h, db := setupDiary(t)
	b := diaryBook(t, h, "Still has a diary", true)
	asset := diaryAsset(t, h, b, "private.png")
	diaryEntry(t, h, b, DiaryAttachment{AssetID: asset.ID, Kind: "image"})
	deleted := diaryEntry(t, h, b)
	diaryUnlock(t, h, b.ID, "secret-password")
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/diary/entries/%d", deleted.ID), nil); w.Code != 204 {
		t.Fatal("soft delete failed")
	}
	path := fmt.Sprintf("/api/admin/diary/notebooks/%d", b.ID)
	filters := "?from=2099-01-01&q=does-not-match"
	list := decode[struct {
		Items []DiaryEntry `json:"items"`
		Total int          `json:"total"`
	}](t, request(t, h, "GET", path+"/entries"+filters, nil), 200)
	if list.Total != 0 || len(list.Items) != 0 {
		t.Fatal("test filter did not produce an empty view")
	}
	if w := request(t, h, "DELETE", path+filters, nil); w.Code != 409 || !strings.Contains(w.Body.String(), "notebook_not_empty") || !strings.Contains(w.Body.String(), "Remove all active diary entries before deleting this notebook") {
		t.Fatalf("filtered-out active diary was not protected: %d %s", w.Code, w.Body.String())
	}
	assertDiaryNotebookRows(t, db, b.ID, diaryNotebookRows{1, 2, 1, 1, 1})

	canvas := book(t, h, "Canvas trash", false)
	page := entry(t, h, canvas, page())
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/journal/entries/%d", page.ID), nil); w.Code != 204 {
		t.Fatal("canvas soft delete failed")
	}
	if w := request(t, h, "DELETE", fmt.Sprintf("/api/admin/journal/notebooks/%d", canvas.ID), nil); w.Code != 409 || !strings.Contains(w.Body.String(), "Remove all entries, including trash, before deleting this notebook") {
		t.Fatalf("canvas trash policy changed: %d %s", w.Code, w.Body.String())
	}
	if w := request(t, h, "POST", fmt.Sprintf("/api/admin/journal/entries/%d/restore", page.ID), nil); w.Code != 200 {
		t.Fatalf("canvas trash was no longer recoverable: %d %s", w.Code, w.Body.String())
	}
}

// Wait for an actual PostgreSQL lock dependency rather than timing a request
// with sleeps. Returning the waiter PID lets the test check the next lock edge.
func waitForNotebookLock(t *testing.T, db *sql.DB, blocker int, query string) int {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		var pid int
		err := db.QueryRowContext(ctx, `SELECT pid FROM pg_stat_activity
			WHERE datname=current_database() AND wait_event_type='Lock'
			AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE $2 LIMIT 1`, blocker, query).Scan(&pid)
		if err == nil {
			return pid
		}
		if err != sql.ErrNoRows {
			t.Fatalf("wait for blocked query %q: %v", query, err)
		}
		select {
		case <-ctx.Done():
			t.Fatalf("query %q never waited on backend %d", query, blocker)
		case <-time.After(10 * time.Millisecond):
		}
	}
}

func startNotebookRequest(t *testing.T, h http.Handler, method, path string, body any) <-chan *httptest.ResponseRecorder {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	t.Cleanup(cancel)
	r := httptest.NewRequestWithContext(ctx, method, path, bytes.NewReader(encoded(body)))
	w := httptest.NewRecorder()
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { h.ServeHTTP(w, r); done <- w }()
	return done
}

func notebookResponse(t *testing.T, done <-chan *httptest.ResponseRecorder, status int) {
	t.Helper()
	select {
	case w := <-done:
		if w.Code != status {
			t.Fatalf("concurrent response: %d, want %d, body=%s", w.Code, status, w.Body.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("concurrent request did not finish")
	}
}

func TestDiaryNotebookDeletionSerializesWithConcurrentCreation(t *testing.T) {
	for _, first := range []string{"create", "delete"} {
		t.Run(first+" wins", func(t *testing.T) {
			_, h, db := setupDiary(t)
			b := diaryBook(t, h, "Concurrent diary", false)
			asset := diaryAsset(t, h, b, "private.png")
			locker, err := db.BeginTx(t.Context(), nil)
			if err != nil {
				t.Fatal(err)
			}
			defer locker.Rollback()
			var blocker int
			var found int64
			if err = locker.QueryRowContext(t.Context(), `SELECT pg_backend_pid()`).Scan(&blocker); err != nil {
				t.Fatal(err)
			}
			if err = locker.QueryRowContext(t.Context(), `SELECT id FROM diary_assets WHERE id=$1 FOR UPDATE`, asset.ID).Scan(&found); err != nil {
				t.Fatal(err)
			}
			path := fmt.Sprintf("/api/admin/diary/notebooks/%d", b.ID)
			input := DiaryEntry{EntryDate: "2026-12-08", Body: "A concurrent entry must survive", Attachments: []DiaryAttachment{{AssetID: asset.ID, Kind: "image"}}}
			var create, remove <-chan *httptest.ResponseRecorder
			if first == "create" {
				create = startNotebookRequest(t, h, "POST", path+"/entries", input)
				creator := waitForNotebookLock(t, db, blocker, "SELECT mime_type,file_name FROM diary_assets%")
				remove = startNotebookRequest(t, h, "DELETE", path, nil)
				waitForNotebookLock(t, db, creator, "SELECT id FROM journal_notebooks%FOR UPDATE")
			} else {
				remove = startNotebookRequest(t, h, "DELETE", path, nil)
				deleter := waitForNotebookLock(t, db, blocker, "DELETE FROM journal_notebooks%")
				create = startNotebookRequest(t, h, "POST", path+"/entries", input)
				waitForNotebookLock(t, db, deleter, "SELECT id FROM journal_notebooks%FOR KEY SHARE")
			}
			if err = locker.Commit(); err != nil {
				t.Fatal(err)
			}
			if first == "create" {
				notebookResponse(t, create, 201)
				notebookResponse(t, remove, 409)
				assertDiaryNotebookRows(t, db, b.ID, diaryNotebookRows{1, 1, 1, 1, 0})
			} else {
				notebookResponse(t, remove, 204)
				notebookResponse(t, create, 404)
				assertDiaryNotebookRows(t, db, b.ID, diaryNotebookRows{})
			}
		})
	}
}
