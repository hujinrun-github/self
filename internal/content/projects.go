package content

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"portfolio/internal/prose"
)

type Repository struct {
	db    *sql.DB
	clock func() time.Time
}

type ProjectInput struct {
	TextStyles     prose.Styles `json:"text_styles,omitempty"`
	Title          string       `json:"title"`
	Slug           string       `json:"slug"`
	Summary        string       `json:"summary"`
	ContentMD      string       `json:"content_md"`
	CoverMediaID   *int64       `json:"cover_media_id"`
	DemoURL        string       `json:"demo_url"`
	RepoURL        string       `json:"repo_url"`
	SEOTitle       string       `json:"seo_title"`
	SEODescription string       `json:"seo_description"`
	OGImageMediaID *int64       `json:"og_image_media_id"`
	Featured       bool         `json:"featured"`
	PublishedAt    *time.Time   `json:"published_at"`
	Techs          []string     `json:"techs"`
}

type Project struct {
	TextStyles   prose.Styles `json:"text_styles"`
	ID           int64        `json:"id"`
	Title        string       `json:"title"`
	Slug         string       `json:"slug"`
	Summary      string       `json:"summary"`
	ContentMD    string       `json:"content_md"`
	CoverMediaID *int64       `json:"cover_media_id,omitempty"`
	CoverURL     string       `json:"cover_url,omitempty"`
	DemoURL      string       `json:"demo_url"`
	RepoURL      string       `json:"repo_url"`
	Status       Status       `json:"status"`
	Featured     bool         `json:"featured"`
	SortOrder    int          `json:"sort_order"`
	PublishedAt  *time.Time   `json:"published_at"`
	Techs        []Term       `json:"techs"`
}

type Term struct {
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	SortOrder int    `json:"sort_order"`
}

func NewRepository(database *sql.DB) *Repository {
	return &Repository{db: database, clock: func() time.Time { return time.Now().UTC() }}
}

func (r *Repository) CreateProject(ctx context.Context, input ProjectInput) (Project, error) {
	if err := validateMarkdownMedia(input.ContentMD); err != nil {
		return Project{}, err
	}
	for attempt := 0; attempt < 10; attempt++ {
		project, err := r.createProjectAttempt(ctx, input)
		if err == nil {
			return project, nil
		}
		if !isSlugUniqueViolation(err, "projects") {
			return Project{}, err
		}
	}
	return Project{}, ErrSlugConflict
}

func (r *Repository) createProjectAttempt(ctx context.Context, input ProjectInput) (Project, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Project{}, err
	}
	defer tx.Rollback()

	if err := lockContentOrder(ctx, tx, "projects"); err != nil {
		return Project{}, err
	}
	slug, err := r.uniqueSlug(ctx, tx, "projects", 0, chooseSlugInput(input.Slug, input.Title))
	if err != nil {
		return Project{}, err
	}
	now := normalizeTime(r.clock())
	sortOrder, err := nextSortOrder(ctx, tx, "projects")
	if err != nil {
		return Project{}, err
	}
	if err := validateProjectCover(ctx, tx, input.CoverMediaID); err != nil {
		return Project{}, err
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO projects (title, slug, summary, content_md, cover_media_id, demo_url, repo_url, seo_title, seo_description, og_image_media_id, status, featured, sort_order, published_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
		input.Title,
		slug,
		input.Summary,
		input.ContentMD,
		input.CoverMediaID,
		input.DemoURL,
		input.RepoURL,
		input.SEOTitle,
		input.SEODescription,
		input.OGImageMediaID,
		StatusDraft,
		input.Featured,
		sortOrder,
		normalizedTimePtr(input.PublishedAt),
		now,
		now,
	).Scan(&id)
	if err != nil {
		return Project{}, err
	}
	if err := r.replaceProjectTechs(ctx, tx, id, input.Techs); err != nil {
		return Project{}, err
	}
	if err := syncProjectCoverReference(ctx, tx, id, input.CoverMediaID, now); err != nil {
		return Project{}, err
	}
	if err := saveTextStyles(ctx, tx, "projects", id, input.TextStyles, map[string]string{"summary": input.Summary}); err != nil {
		return Project{}, err
	}
	if err := tx.Commit(); err != nil {
		return Project{}, err
	}
	return r.GetProject(ctx, id)
}

func (r *Repository) UpdateProject(ctx context.Context, id int64, input ProjectInput) (Project, error) {
	if err := validateMarkdownMedia(input.ContentMD); err != nil {
		return Project{}, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Project{}, err
	}
	defer tx.Rollback()
	if err := saveTextStyles(ctx, tx, "projects", id, input.TextStyles, map[string]string{"summary": input.Summary}); err != nil {
		return Project{}, err
	}

	var currentSlug string
	var status Status
	var currentCoverID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT slug, status, cover_media_id FROM projects WHERE id = $1 FOR UPDATE`, id).Scan(&currentSlug, &status, &currentCoverID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, err
	}
	if input.CoverMediaID != nil && (!currentCoverID.Valid || *input.CoverMediaID != currentCoverID.Int64) {
		if err := validateProjectCover(ctx, tx, input.CoverMediaID); err != nil {
			return Project{}, err
		}
	}
	nextSlug := currentSlug
	if input.Slug != "" || input.Title != "" {
		candidateInput := chooseSlugInput(input.Slug, input.Title)
		if candidateInput != "" {
			candidate, err := Slugify(candidateInput)
			if err != nil {
				return Project{}, err
			}
			if status != StatusDraft && candidate != currentSlug {
				return Project{}, ErrImmutableSlug
			}
			if status == StatusDraft && candidate != currentSlug {
				nextSlug, err = r.uniqueSlug(ctx, tx, "projects", id, candidate)
				if err != nil {
					return Project{}, err
				}
			}
		}
	}

	now := normalizeTime(r.clock())
	_, err = tx.ExecContext(ctx, `UPDATE projects SET title = $1, slug = $2, summary = $3, content_md = $4, cover_media_id = $5, demo_url = $6, repo_url = $7, seo_title = $8, seo_description = $9, og_image_media_id = $10, featured = $11, published_at = COALESCE($12, published_at), updated_at = $13,
		translation_source_version = translation_source_version + CASE
			WHEN title IS DISTINCT FROM $1
			  OR slug IS DISTINCT FROM $2
			  OR summary IS DISTINCT FROM $3
			  OR content_md IS DISTINCT FROM $4
			  OR seo_title IS DISTINCT FROM $8
			  OR seo_description IS DISTINCT FROM $9
			THEN 1
			ELSE 0
		END
		WHERE id = $14`,
		input.Title,
		nextSlug,
		input.Summary,
		input.ContentMD,
		input.CoverMediaID,
		input.DemoURL,
		input.RepoURL,
		input.SEOTitle,
		input.SEODescription,
		input.OGImageMediaID,
		input.Featured,
		normalizedTimePtr(input.PublishedAt),
		now,
		id,
	)
	if err != nil {
		if isSlugUniqueViolation(err, "projects") {
			return Project{}, ErrSlugConflict
		}
		return Project{}, err
	}
	if err := r.replaceProjectTechs(ctx, tx, id, input.Techs); err != nil {
		return Project{}, err
	}
	if err := syncProjectCoverReference(ctx, tx, id, input.CoverMediaID, now); err != nil {
		return Project{}, err
	}
	if err := tx.Commit(); err != nil {
		return Project{}, err
	}
	return r.GetProject(ctx, id)
}

func (r *Repository) GetProject(ctx context.Context, id int64) (Project, error) {
	var project Project
	var publishedAt sql.NullTime
	var coverVariant string
	err := r.db.QueryRowContext(ctx, `
		SELECT p.id, p.title, p.slug, p.summary, p.content_md, p.cover_media_id,
			CASE WHEN cover.variants ? 'card' THEN 'card'
				 WHEN cover.variants ? 'content' THEN 'content'
				 WHEN cover.variants ? 'original' THEN 'original'
				 ELSE '' END,
			p.demo_url, p.repo_url, p.status, p.featured, p.sort_order, p.published_at, p.text_styles
		FROM projects p
		LEFT JOIN media_assets cover ON cover.id = p.cover_media_id
			AND cover.lifecycle_state = 'active' AND cover.media_kind = 'image'
		WHERE p.id = $1`, id).
		Scan(&project.ID, &project.Title, &project.Slug, &project.Summary, &project.ContentMD,
			&project.CoverMediaID, &coverVariant, &project.DemoURL, &project.RepoURL, &project.Status, &project.Featured, &project.SortOrder, &publishedAt, &project.TextStyles)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, err
	}
	if project.CoverMediaID != nil && coverVariant != "" {
		project.CoverURL = fmt.Sprintf("/media/%d/%s", *project.CoverMediaID, coverVariant)
	}
	if publishedAt.Valid {
		value := normalizeTime(publishedAt.Time)
		project.PublishedAt = &value
	}
	techs, err := r.projectTechs(ctx, id)
	if err != nil {
		return Project{}, err
	}
	project.Techs = techs
	return project, nil
}

func validateProjectCover(ctx context.Context, tx *sql.Tx, mediaID *int64) error {
	if mediaID == nil {
		return nil
	}
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM media_assets WHERE id = $1 AND lifecycle_state = 'active' AND media_kind = 'image' FOR KEY SHARE`, *mediaID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrInvalidProjectCover
	}
	return err
}

func syncProjectCoverReference(ctx context.Context, tx *sql.Tx, projectID int64, mediaID *int64, now time.Time) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM media_references
		WHERE resource_type = 'project' AND resource_id = $1 AND source = 'cover'
		AND media_asset_id IS DISTINCT FROM $2`, projectID, mediaID)
	if err != nil || mediaID == nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO media_references (media_asset_id, resource_type, resource_id, source, created_at)
		VALUES ($1, 'project', $2, 'cover', $3) ON CONFLICT DO NOTHING`, *mediaID, projectID, now)
	return err
}

func (r *Repository) SetProjectStatus(ctx context.Context, id int64, status Status, publishedAt *time.Time) error {
	return r.setRoutableStatus(ctx, "projects", id, status, publishedAt)
}

func (r *Repository) DeleteProject(ctx context.Context, id int64) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var status Status
	var publishedAt sql.NullTime
	if err := tx.QueryRowContext(ctx, `SELECT status, published_at FROM projects WHERE id = $1 FOR UPDATE`, id).Scan(&status, &publishedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if status != StatusDraft || publishedAt.Valid {
		return ErrDeleteBlocked
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM media_references WHERE resource_type = $1 AND resource_id = $2`, "project", id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM projects WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *Repository) PublicProjects(ctx context.Context, limit int) ([]Project, error) {
	if limit <= 0 {
		limit = 12
	}
	rows, err := r.db.QueryContext(ctx, `SELECT id FROM projects WHERE status = $1 AND published_at <= $2 ORDER BY published_at DESC, sort_order ASC LIMIT $3`, StatusPublished, normalizeTime(r.clock()), limit)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}

	projects := make([]Project, 0, len(ids))
	for _, id := range ids {
		project, err := r.GetProject(ctx, id)
		if err != nil {
			return nil, err
		}
		projects = append(projects, project)
	}
	return projects, nil
}

func (r *Repository) ReorderProjects(ctx context.Context, orderedIDs []int64) error {
	return reorder(ctx, r.db, "projects", orderedIDs)
}

func (r *Repository) uniqueSlug(ctx context.Context, tx *sql.Tx, table string, excludeID int64, input string) (string, error) {
	if !slugTableAllowed(table) {
		return "", fmt.Errorf("unknown slug table %s", table)
	}
	base, err := Slugify(input)
	if err != nil {
		return "", err
	}
	candidate := base
	for suffix := 2; ; suffix++ {
		var count int
		query := fmt.Sprintf(`SELECT COUNT(*) FROM %s WHERE slug = $1 AND id <> $2`, table)
		if err := tx.QueryRowContext(ctx, query, candidate, excludeID).Scan(&count); err != nil {
			return "", err
		}
		if count == 0 {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s-%d", base, suffix)
		if len(candidate) > 80 {
			return "", ErrSlugTooLong
		}
	}
}

func slugTableAllowed(table string) bool {
	switch table {
	case "projects", "writings", "talks":
		return true
	default:
		return false
	}
}

func chooseSlugInput(slug string, title string) string {
	if slug != "" {
		return slug
	}
	return title
}
