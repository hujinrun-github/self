package content

import (
	"reflect"
	"testing"
	"time"

	"portfolio/internal/prose"
)

func TestImportExcerptStylesPersistAndOverwriteClearsMismatchedRanges(t *testing.T) {
	repo := newContentRepo(t)
	service := NewWritingImportService(repo, newPreparedImportMediaService(t, repo), time.Now)
	preview, err := service.PreparePreview(t.Context(), PreviewRequest{AdminSessionID: 11, Mode: ImportModeCreate, MarkdownFileName: "styled.md", MarkdownContents: []byte("# Styled\nBody")})
	if err != nil {
		t.Fatal(err)
	}
	payload := preview.Parsed
	payload.Title = "Styled"
	payload.Slug = "styled"
	payload.Excerpt = "Text"
	payload.TextStyles = prose.Styles{"excerpt": {{From: 0, To: 4, Bold: true, Color: "green"}}}
	committed, err := service.Commit(t.Context(), CommitRequest{ImportToken: preview.ImportToken, Mode: ImportModeCreate, Payload: payload})
	if err != nil {
		t.Fatal(err)
	}
	fresh, err := repo.GetWriting(t.Context(), committed.Writing.ID)
	if err != nil || !reflect.DeepEqual(fresh.TextStyles, payload.TextStyles) {
		t.Fatalf("import styles=%+v error=%v", fresh.TextStyles, err)
	}
	id := fresh.ID
	preview, err = service.PreparePreview(t.Context(), PreviewRequest{AdminSessionID: 11, Mode: ImportModeOverwrite, TargetWritingID: &id, MarkdownFileName: "styled.md", MarkdownContents: []byte("# Replaced\nBody")})
	if err != nil {
		t.Fatal(err)
	}
	payload = preview.Parsed
	payload.Title = "Replaced"
	payload.Slug = "styled"
	payload.Excerpt = "Replacement"
	payload.TextStyles = nil
	_, err = service.Commit(t.Context(), CommitRequest{ImportToken: preview.ImportToken, Mode: ImportModeOverwrite, TargetID: &id, Payload: payload})
	if err != nil {
		t.Fatal(err)
	}
	fresh, err = repo.GetWriting(t.Context(), id)
	if err != nil || len(fresh.TextStyles) != 0 {
		t.Fatalf("overwrite retained mismatched styles=%+v error=%v", fresh.TextStyles, err)
	}
}
