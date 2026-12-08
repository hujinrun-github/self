# Portfolio

React + Go personal portfolio application with PostgreSQL-backed content, admin management, media uploads, SEO metadata injection, sitemap generation, and static asset serving.

## Development

Backend tests use PostgreSQL schemas created under `TEST_DATABASE_URL`:

```powershell
$env:TEST_DATABASE_URL="postgres://postgres:<password>@localhost:5432/postgres?sslmode=disable"
go test ./cmd/server ./internal/config ./internal/db ./internal/httpserver ./internal/auth ./internal/site ./internal/profile ./internal/content ./internal/journal ./internal/media ./internal/backup ./cmd/migrate-sqlite-to-postgres -count=1
```

Frontend tests and build:

```powershell
cd web
npm test -- --run
npm run build
cd ..
```

Focused writing import frontend checks:

```powershell
npm --prefix web test -- src/components/markdown/MarkdownView.test.tsx src/features/admin/WritingImportDialog.test.tsx src/features/admin/AdminUI.test.tsx
cd web
npx tsc -b
cd ..
```

Run the combined server after building `web/dist`:

```powershell
$env:APP_ORIGIN="http://localhost:8080"
$env:APP_ORIGINS="http://127.0.0.1:8080,http://localhost:8080"
$env:PUBLIC_BASE_URL="http://localhost:8080"
$env:SITE_NAME="Portfolio"
$env:ADMIN_EMAIL="admin@example.com"
$env:ADMIN_PASSWORD="1234567890abcdef"
$env:SESSION_SECRET="0123456789abcdef0123456789abcdef"
$env:DATABASE_URL="postgres://postgres:<password>@localhost:5432/portfolio?sslmode=disable"
$env:UPLOADS_DIR="data/uploads"
$env:PRIVATE_UPLOADS_DIR="data/private_uploads"
go run ./cmd/server
```

Set `PORT` to override the default `8080`. `APP_ORIGINS` is optional and accepts a comma-separated allowlist for additional admin and journal-reader origins, such as a local preview URL plus a Tailscale Funnel URL. Include the public site's origin if it differs from `APP_ORIGIN`.

## Private Diary

Open `/admin/diary` after administrator login to create a diary notebook and record text, photos, audio, and videos. The diary uses a flowing document layout, with a timeline and a month calendar for browsing. Titles are optional, dates can be changed for past entries, and a day may have several entries. On mobile, the attachment toolbar stays within reach and audio can be recorded directly when the browser permits microphone access; uploading an existing audio file is also supported.

Each diary notebook starts private and absent from the public directory. To allow password-protected reading, set its public display name and viewing password in notebook settings, then enable public display. Visitors enter that password at `/:locale/diary/:notebookId`. Diary and canvas notebooks stay separate, while sharing the existing password-session rules: 15 minutes idle, one hour maximum, and immediate revocation for future reads after lock, password changes, or disabled public display. This is server-side access control, not end-to-end encryption.

Diary photos, audio, and video are stored privately in PostgreSQL with their notebook and entry references. They never enter the public media library or `/uploads`. Every media request, including audio/video range requests, requires the administrator session or the matching notebook's active visitor grant; responses use `private, no-store`. Database backups include the private media bytes together with the diary text. Clear `journal_view_sessions` after restoring a backup to invalidate all visitor grants.

Uploads are limited to 20 MB for images, 30 MB for audio, and 100 MB for video. File contents are validated by the server. Uploaded audio/video must use a format the reading device supports. The editor distinguishes text saving from attachment uploading, provides failed-upload retries, and only reports a completed save after the server acknowledges the entry. Unsubmitted changes stay in the current page's memory; there is no persistent offline diary cache.

## Canvas Journal

Open `/admin/journal` after the normal administrator login. Create a notebook, choose a blank, daily, or travel template, and arrange text, notes, photos, and stickers on its paper canvas. Entries support automatic saving, timeline/calendar browsing, search, filters, favorites, notebook moves, and a 30-day trash. Unsaved edits stay only in the open page's memory; they are not an offline backup. Version conflicts offer a separate copy or the latest saved version. Markdown content fields use a tall writing area and provide a clearly labeled full-window writing mode; Escape exits fullscreen without replacing the editor session. WYSIWYG and single-pane preview modes use the available width with small responsive side padding instead of a fixed narrow reading column.

Choose “扩大纸张” in the canvas settings to make more room for content. Each expansion increases the paper dimensions by 50%, up to 4000 per side, without changing existing elements' positions, sizes, or formatting. Expansion supports undo, redo, and automatic saving; existing entries keep their saved dimensions until expanded. “整页” fits larger paper on small screens.

Each notebook starts with public display disabled. In its settings, choose a public name and decorative cover, set an 8–72 UTF-8-byte viewing password, then enable public display. The homepage and `/zh/journal` (also `/en/journal` and `/ja/journal`) show only these public fields. Visitors need no account; they enter the notebook password to read saved entries. Administrators can directly view, edit, and export without this password.

Open a saved entry or choose “翻阅手帐” to read a notebook as a book, with paper, binding shadows, and page-turn animation. Desktop shows entry details beside the original canvas; mobile uses a single page. Use the previous/next buttons, arrow keys while the reader is focused, or its separate swipe strip. Canvas dragging and zooming remain independent, and reduced-motion preferences disable the animation. Administrators can open the same reader from a selected notebook and edit the current page.

Choose “分享手帐” to copy a link to a full-window, read-only book reader. A notebook link starts on its first saved page; sharing from an open entry starts on that page. The link uses `/:locale/journal/:notebookId/read?entry=:entryId`, without passwords or authorization tokens. Recipients still need the notebook viewing password, and closing public display, archiving the notebook, or changing the password revokes existing visitor access as usual. Admin sharing requires an enabled public notebook with a viewing password; sharing an editor page reads its saved content. The dedicated reader has no site navigation or editing controls and offers an optional browser full-screen button.

Visitor access expires after 15 minutes without interaction or one hour total. Changing/clearing the password, archiving, or disabling public display revokes prior grants. A password is shared access, not a per-person allowlist or end-to-end encryption. Journal APIs and private images use `private, no-store` responses; photos are stored in PostgreSQL, never the public media directories.

Admin export supports PNG, PDF (including selected/all pages), text extraction, and an editable ZIP containing `journal.json` plus normalized image attachments. Restore a ZIP into a chosen notebook to create copies with new entry/asset IDs; passwords and visitor grants are not imported. Keep exported files private. ZIP export/import is limited to 200 MB, 1,000 entries and 500 images; uploaded images are limited to 5 MB and 20 megapixels.

Migration `007_journal.sql` runs with the existing migration system. Run `go test ./internal/journal -race -count=1` with `TEST_DATABASE_URL` to exercise password revocation, authorization, attachment boundaries, moves, conflicts, and ZIP round trips.

## Writing Markdown Import

When `MEDIA_BLOB_BACKEND=hybrid`, imported writing media is stored through MinIO while legacy image uploads can continue using the local uploads directory. Set all of the following environment variables before starting the server:

- `MINIO_ENDPOINT`
- `MINIO_ACCESS_KEY`
- `MINIO_SECRET_KEY`
- `MINIO_BUCKET`
- `MINIO_USE_SSL`

The server now fails fast on startup if hybrid media mode is enabled but any required MinIO setting is missing.

Focused verification commands for the writing import slice:

```powershell
go test ./internal/config ./internal/db ./internal/media ./internal/content -count=1
npm --prefix web test -- src/components/markdown/MarkdownView.test.tsx src/features/admin/WritingImportDialog.test.tsx src/features/admin/AdminUI.test.tsx
cd web
npx tsc -b
cd ..
```

## Backup And Restore

Application backups contain:

- A PostgreSQL custom-format dump at `database.dump`, including journal scenes and private image bytes
- The public upload derivatives under `uploads/`

`PRIVATE_UPLOADS_DIR` is not served and is not backed up. If `pg_dump` is not on `PATH`, set `PG_DUMP_PATH` before running backup tooling.

Journal images live in `journal_assets.data` (`bytea`), so restoring `database.dump` restores them together with notebook settings, entries, and image references. After a database restore, clear `journal_view_sessions` to require visitors to enter the current password again, then verify an admin can open a photo entry and export its scene archive. The notebook ZIP is a portable content copy; the database dump is the complete application backup.

Restore flow:

1. Stop the app or enable maintenance mode.
2. Restore the PostgreSQL database with `pg_restore` using a credential source such as `PGPASSWORD` or a `.pgpass` entry.
3. Restore uploads into a temporary directory.
4. Rename the restored uploads directory into place after verification.
5. Start the app only after both the database and uploads are restored.

## SQLite Import

For one-time cutover from an existing SQLite database:

```powershell
go run ./cmd/migrate-sqlite-to-postgres --sqlite data/portfolio.db --postgres "$env:DATABASE_URL"
```

The target PostgreSQL database must already exist. The import command runs migrations, copies data in foreign-key order, skips active sessions, and resets PostgreSQL identity sequences after import.

## GitHub Auto Deploy

The repository now ships a GitHub Actions workflow at [.github/workflows/deploy.yml](/D:/MyGitProject/self/.github/workflows/deploy.yml) plus the remote orchestration scripts under [scripts/deploy](/D:/MyGitProject/self/scripts/deploy). The workflow runs CI first, uploads the current application source to `PORTFOLIO_APP_DIR`, then uses SSH to execute [remote-deploy.sh](/D:/MyGitProject/self/scripts/deploy/remote-deploy.sh) from that directory.

### First Deploy Prerequisites

1. Create the production app directory that will be stored in `PORTFOLIO_APP_DIR`. It may be empty; the deploy workflow uploads the application source on each run.
2. Create `runtime/uploads`, `runtime/private_uploads`, and `runtime/backups` under that app directory.
3. Create the dedicated PostgreSQL role and database by adapting [portfolio.sql](/D:/MyGitProject/self/scripts/deploy/bootstrap/portfolio.sql).
4. Create the MinIO bucket `portfolio-media`, then attach a least-privilege policy based on [minio-policy.json.example](/D:/MyGitProject/self/scripts/deploy/bootstrap/minio-policy.json.example).
5. Create a dedicated MinIO access key that can only `ListBucket`, `GetObject`, `PutObject`, and `DeleteObject` within `portfolio-media`.
6. Create the GitHub Environment `portfolio-production` and load the required `PORTFOLIO_*` secrets and variables before enabling `push`-based deploys.

### Required GitHub Environment Configuration

Variables:

| Name | Required | Meaning |
| --- | --- | --- |
| `PORTFOLIO_APP_DIR` | Yes | Absolute path of the application directory on the production host. The workflow uploads source files there, then executes the remote deploy script from that directory. |
| `PORTFOLIO_APP_ORIGIN` | Yes | Primary public origin for the app, for example `https://portfolio.example.com`. The server uses it for origin checks and runtime config. |
| `PORTFOLIO_APP_ORIGINS` | No | Extra allowed origins for admin/API requests, separated by commas or spaces. If omitted, the deploy script writes `APP_ORIGINS` from `PORTFOLIO_APP_ORIGIN`. |
| `PORTFOLIO_PUBLIC_BASE_URL` | Yes | Canonical public base URL used for public links, SEO metadata, sitemap URLs, and absolute URL generation. Usually the same as `PORTFOLIO_APP_ORIGIN`. |
| `PORTFOLIO_SITE_NAME` | Yes | Display name for the site, used by runtime config and metadata. Example: `Portfolio`. |
| `PORTFOLIO_ADMIN_EMAIL` | Yes | Bootstrap admin email. It is only used to create the first admin when the admin table is empty. |
| `PORTFOLIO_MEDIA_BLOB_BACKEND` | No | Media storage mode. Defaults to `local` when omitted. Set to `hybrid` when Markdown-imported media should use MinIO. |
| `PORTFOLIO_MINIO_ENDPOINT` | Required when `PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid` | MinIO endpoint reachable from the app container. When MinIO is exposed on the same production host through `frps`, use `http://host.docker.internal:19000`; Compose maps that name to the host gateway. |
| `PORTFOLIO_MINIO_BUCKET` | Required when `PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid` | Dedicated MinIO bucket for this project. Recommended value: `portfolio-media`. |
| `PORTFOLIO_MINIO_USE_SSL` | No | Whether the MinIO client should force TLS when the endpoint has no URL scheme. Defaults to `false`. Use `true` for HTTPS-only MinIO endpoints without an `https://` prefix. |
| `PORTFOLIO_MINIO_PREFLIGHT_NETWORK` | No | Docker network used by the temporary `minio/mc` deploy preflight container. Defaults to Docker's bridge network with `host.docker.internal:host-gateway` injected, matching the app container path. Set only for unusual network topologies. |
| `PORTFOLIO_TRANSLATION_PROVIDER` | Required only for AI translation generation | Translation provider name. Use `deepseek` when enabling automatic translation generation. Leave empty if AI translation generation is not used. |
| `PORTFOLIO_TRANSLATION_BASE_URL` | Required only for AI translation generation | Translation API base URL. For DeepSeek this is typically `https://api.deepseek.com`. |
| `PORTFOLIO_TRANSLATION_MODEL` | Required only for AI translation generation | Model name passed to the translation provider. Example: `deepseek-v4-flash`. |
| `PORTFOLIO_TRANSLATION_TIMEOUT_SECONDS` | No | Timeout for translation API calls in seconds. Defaults to `30`. |
| `PORTFOLIO_PORT_HOST` | No | Host port published by Docker Compose. Defaults to `4300`; set explicitly to avoid conflicts with other apps on the same machine. |

Secrets:

| Name | Required | Meaning |
| --- | --- | --- |
| `PORTFOLIO_SSH_HOST` | Yes | Production host used by the GitHub Actions SSH deploy step. |
| `PORTFOLIO_SSH_PORT` | No | SSH port. Use this when the server does not use the default `22`; keeping it configured explicitly is recommended. |
| `PORTFOLIO_SSH_USER` | Yes | SSH username on the production host. This user must be able to access `PORTFOLIO_APP_DIR`, run `docker compose`, and write the `runtime` directories. |
| `PORTFOLIO_SSH_PRIVATE_KEY` | Yes | Private key used by GitHub Actions to SSH into the production host. Store the private key body as the secret value. |
| `PORTFOLIO_DATABASE_URL` | Yes | PostgreSQL connection string for the `portfolio` database. When PostgreSQL is exposed on the same production host through `frps`, use `host.docker.internal`, for example `postgres://portfolio_app:<password>@host.docker.internal:19588/portfolio?sslmode=disable`. |
| `PORTFOLIO_DB_USER` | No, but recommended | Database username used by the backup commands. If omitted, the deploy script tries to parse the username from `PORTFOLIO_DATABASE_URL`. |
| `PORTFOLIO_DB_PASSWORD` | No, but recommended | Database password used by the backup commands through `PGPASSWORD`. If omitted, the deploy script tries to parse the password from `PORTFOLIO_DATABASE_URL`. |
| `PORTFOLIO_ADMIN_PASSWORD` | Yes | Bootstrap admin password. Must be at least 16 characters. After the first admin exists, changing this secret does not rotate the admin password. |
| `PORTFOLIO_SESSION_SECRET` | Yes | Secret used to sign sessions. Must be at least 32 characters and should be randomly generated. |
| `PORTFOLIO_MINIO_ACCESS_KEY` | Required when `PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid` | Dedicated MinIO access key for `portfolio-media`. It should not be a high-privilege account that can access other project buckets. |
| `PORTFOLIO_MINIO_SECRET_KEY` | Required when `PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid` | Secret key paired with `PORTFOLIO_MINIO_ACCESS_KEY`. |
| `PORTFOLIO_TRANSLATION_API_KEY` | Required only for AI translation generation | API key for the translation provider, such as DeepSeek. Leave unset if translation generation is disabled. |

The remote deploy script renders these `PORTFOLIO_*` values into the runtime `.env` file that the container actually reads. That keeps the GitHub Environment names isolated from other projects on the same machine.

### Release Types

- `app-only`: use this when `internal/db/migrations/*.sql` did not change. The deploy script skips the database backup steps.
- `migration`: use this when migration files changed, or when the production host has no recorded migration fingerprint yet. The deploy script keeps the current `portfolio-app` container running while it writes schema and full `pg_dump` backups into `runtime/backups`, validates the compose file, and builds the new image. It only cuts over after those preflight steps succeed.
- `auto`: the default. The remote deploy script compares the last recorded migration fingerprint with the uploaded source bundle; if migration files changed, it upgrades the release to `migration`.

Treat the first production rollout as `migration`, even when using `workflow_dispatch`, so the host captures a known-good backup baseline.

### Online Deploy And Backup Expectations

- Failed preflight, backup, or image build steps must not stop the currently running production container; the old version continues serving traffic.
- During cutover, the script captures the currently running image and previous `.env`. If `docker compose up` or the health check fails, it attempts to retag the previous image, restore the previous `.env`, and recreate `portfolio-app` with `--no-build`.
- The script queries the PostgreSQL server version and uses compatible `pg_dump`/`pg_restore` clients from the host or a matching-major PostgreSQL Docker image. Schema and full backups are private files (`0600`); custom-format backups must pass `pg_restore --list` before build and cutover. Partial or unreadable backups stop the release.
- `MEDIA_BLOB_BACKEND=hybrid` triggers a MinIO preflight before replacing the runtime configuration. If the pipeline settings fail, a release can reuse only the healthy container’s MinIO settings after those settings pass the same authenticated read/write/delete check. This fallback is logged and does not override database settings or apply a requested storage configuration change. If neither check succeeds, deployment stops before replacing the runtime configuration.

Build the frontend before deployment so `web/dist` is present in the image build context. Persist PostgreSQL outside the application container, persist `runtime/uploads`, and do not serve or back up `runtime/private_uploads`; it only stores processing scratch files.

Use a strong one-time `ADMIN_PASSWORD` for bootstrap. After the first admin row exists, changing `ADMIN_PASSWORD` does not rotate the password.

### Rollback Paths

1. Rollback path A: use this for `app-only` releases or backward-compatible schema changes. The deploy script first attempts to bring the previous image back automatically when cutover fails; if manual action is still needed, check out the last known-good commit on the server, rebuild, and rerun the deploy workflow.
2. Rollback path B: use this for incompatible migration failures. Prefer a forward fix if possible, and restore from the latest `runtime/backups/*-schema.sql` or `runtime/backups/*-full.dump` only when a database rollback is truly required.
