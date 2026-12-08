#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_trace_contains() {
  local trace_file="$1"
  local needle="$2"
  if ! grep -Fq -- "$needle" "$trace_file"; then
    fail "expected trace to contain: $needle"
  fi
}

line_number() {
  local trace_file="$1"
  local needle="$2"
  local line
  line="$(grep -nF -- "$needle" "$trace_file" | head -n1 | cut -d: -f1)"
  if [[ -z "$line" ]]; then
    fail "expected trace line for: $needle"
  fi
  printf '%s\n' "$line"
}

run_remote_deploy() {
  local app_dir="$1"
  local trace_file="$2"

  (
    cd "$app_dir"
    PATH="$SCRIPT_DIR/test-bin:$PATH" \
    TRACE_FILE="$trace_file" \
    GITHUB_SHA="deadbeef" \
    RELEASE_TYPE="${RELEASE_TYPE:-migration}" \
    DRY_RUN="${DRY_RUN:-1}" \
    PORTFOLIO_APP_ORIGIN="https://portfolio.example.com" \
    PORTFOLIO_APP_ORIGINS="https://portfolio.example.com" \
    PORTFOLIO_PUBLIC_BASE_URL="https://portfolio.example.com" \
    PORTFOLIO_SITE_NAME="Portfolio" \
    PORTFOLIO_ADMIN_EMAIL="admin@example.com" \
    PORTFOLIO_ADMIN_PASSWORD="1234567890abcdef" \
    PORTFOLIO_SESSION_SECRET="0123456789abcdef0123456789abcdef" \
    PORTFOLIO_DATABASE_URL="postgres://portfolio_app:secret@127.0.0.1:19588/portfolio?sslmode=disable" \
    PORTFOLIO_DB_USER="portfolio_app" \
    PORTFOLIO_DB_PASSWORD="secret" \
    PORTFOLIO_MEDIA_BLOB_BACKEND="${PORTFOLIO_MEDIA_BLOB_BACKEND:-local}" \
    PORTFOLIO_MINIO_ENDPOINT="http://127.0.0.1:19000" \
    PORTFOLIO_MINIO_ACCESS_KEY="minio-user" \
    PORTFOLIO_MINIO_SECRET_KEY="minio-secret" \
    PORTFOLIO_MINIO_BUCKET="portfolio-media" \
    PORTFOLIO_MINIO_USE_SSL="false" \
    PORTFOLIO_MINIO_PREFLIGHT_NETWORK="${PORTFOLIO_MINIO_PREFLIGHT_NETWORK:-}" \
    PORTFOLIO_TRANSLATION_PROVIDER="deepseek" \
    PORTFOLIO_TRANSLATION_API_KEY="deepseek-key" \
    PORTFOLIO_TRANSLATION_BASE_URL="https://api.deepseek.com" \
    PORTFOLIO_TRANSLATION_MODEL="deepseek-v4-flash" \
    PORTFOLIO_TRANSLATION_TIMEOUT_SECONDS="30" \
    PORTFOLIO_PORT_HOST="4300" \
    MOCK_DOCKER_HELP="${MOCK_DOCKER_HELP:---wait}" \
    MOCK_DOCKER_PS="${MOCK_DOCKER_PS:-}" \
    MOCK_DOCKER_FAIL_MATCH="${MOCK_DOCKER_FAIL_MATCH:-}" \
    MOCK_DOCKER_FAIL_EXIT="${MOCK_DOCKER_FAIL_EXIT:-1}" \
    MOCK_DOCKER_INSPECT_IMAGE="${MOCK_DOCKER_INSPECT_IMAGE:-sha256:previous-image}" \
    MOCK_DOCKER_INSPECT_CONFIG_IMAGE="${MOCK_DOCKER_INSPECT_CONFIG_IMAGE:-self-portfolio-app:latest}" \
    MOCK_PG_DUMP_EXIT="${MOCK_PG_DUMP_EXIT:-0}" \
    MOCK_PG_RESTORE_EXIT="${MOCK_PG_RESTORE_EXIT:-0}" \
    MOCK_PG_DUMP_VERSION="${MOCK_PG_DUMP_VERSION:-16.10}" \
    MOCK_PG_RESTORE_VERSION="${MOCK_PG_RESTORE_VERSION:-16.10}" \
    MOCK_SERVER_VERSION_NUM="${MOCK_SERVER_VERSION_NUM:-160000}" \
    MOCK_PSQL_EXIT="${MOCK_PSQL_EXIT:-0}" \
    MOCK_SS_OUTPUT="${MOCK_SS_OUTPUT:-}" \
    MOCK_GIT_HEAD="${MOCK_GIT_HEAD:-current-sha}" \
      bash "$SCRIPT_DIR/remote-deploy.sh"
  )
}

test_migration_release_keeps_old_service_until_cutover() {
  local app_dir trace_file schema_line full_line config_line build_line up_line
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"

  run_remote_deploy "$app_dir" "$trace_file"

  assert_trace_contains "$trace_file" "pg_dump -h 127.0.0.1 -p 19588 -U portfolio_app -d portfolio --schema-only"
  assert_trace_contains "$trace_file" "pg_dump -h 127.0.0.1 -p 19588 -U portfolio_app -d portfolio -Fc"
  assert_trace_contains "$trace_file" "docker compose config"
  assert_trace_contains "$trace_file" "docker compose build"
  assert_trace_contains "$trace_file" "docker compose up -d --remove-orphans --wait"
  if grep -Fq "docker compose stop portfolio-app" "$trace_file"; then
    fail "migration release should not stop the old service before backup/build succeeds"
  fi

  schema_line="$(line_number "$trace_file" "pg_dump -h 127.0.0.1 -p 19588 -U portfolio_app -d portfolio --schema-only")"
  full_line="$(line_number "$trace_file" "pg_dump -h 127.0.0.1 -p 19588 -U portfolio_app -d portfolio -Fc")"
  config_line="$(line_number "$trace_file" "docker compose config")"
  build_line="$(line_number "$trace_file" "docker compose build")"
  up_line="$(line_number "$trace_file" "docker compose up -d --remove-orphans --wait")"

  [[ "$schema_line" -lt "$full_line" ]] || fail "expected schema backup before full backup"
  [[ "$full_line" -lt "$config_line" ]] || fail "expected backups before compose config"
  [[ "$config_line" -lt "$build_line" ]] || fail "expected config before build"
  [[ "$build_line" -lt "$up_line" ]] || fail "expected build before up"

  grep -F "DATABASE_URL=postgres://portfolio_app:secret@host.docker.internal:19588/portfolio?sslmode=disable" "$app_dir/.env" >/dev/null || fail "expected .env to be rendered with a container-reachable database host"
}

test_backup_failure_exits_before_build_or_cutover() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"

  if output="$(DRY_RUN=0 MOCK_PG_DUMP_EXIT=1 run_remote_deploy "$app_dir" "$trace_file" 2>&1)"; then
    fail "expected backup failure to stop deploy"
  fi

  assert_trace_contains "$trace_file" "pg_dump -h 127.0.0.1 -p 19588 -U portfolio_app -d portfolio --schema-only"
  if grep -Fq "docker compose stop portfolio-app" "$trace_file"; then
    fail "backup failure should not stop the old service"
  fi
  if grep -Fq "docker compose build" "$trace_file"; then
    fail "backup failure should not build a new image"
  fi
  if grep -Fq "docker compose up -d" "$trace_file"; then
    fail "backup failure should not cut over containers"
  fi
  grep -Fxq "OLD_ENV=1" "$app_dir/.env" || fail "backup failure should restore the old environment"
  [[ "$output" != *"Container portfolio-app Stopping"* ]] || fail "backup failure output should not stop service"
}

test_unreadable_container_backup_exits_before_build_or_cutover() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"
  if output="$(DRY_RUN=0 MOCK_SERVER_VERSION_NUM=180004 MOCK_PG_DUMP_VERSION=14.23 \
    MOCK_PG_RESTORE_VERSION=14.23 MOCK_PG_RESTORE_EXIT=1 \
    run_remote_deploy "$app_dir" "$trace_file" 2>&1)"; then
    fail "expected unreadable custom backup to stop deploy"
  fi
  assert_trace_contains "$trace_file" 'postgres:18-alpine pg_dump -Fc'
  assert_trace_contains "$trace_file" 'postgres:18-alpine pg_restore --list'
  [[ "$output" == *"restore inventory validation"* ]] || fail "archive validation failure should be explained"
  grep -Fxq 'OLD_ENV=1' "$app_dir/.env" || fail "invalid backup should restore the old environment"
  if grep -Fq 'docker compose build' "$trace_file" || grep -Fq 'docker compose up -d' "$trace_file"; then
    fail "invalid backup must not build or cut over containers"
  fi
  [[ -z "$(find "$app_dir/runtime/backups" -name '*-full.dump' -o -name '*.partial')" ]] || fail "unreadable custom backup must not be published"
  if grep -Fq 'secret' "$trace_file"; then fail "container backup must not leak credentials into trace"; fi
}

test_cutover_failure_rolls_back_previous_image() {
  local app_dir trace_file output build_line up_line tag_line rollback_rm_line rollback_up_line
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"

  if output="$(
    DRY_RUN=0 \
    MOCK_DOCKER_FAIL_MATCH="compose up -d --remove-orphans --wait" \
      run_remote_deploy "$app_dir" "$trace_file" 2>&1
  )"; then
    fail "expected cutover failure to fail deploy after rollback attempt"
  fi

  assert_trace_contains "$trace_file" "docker compose build"
  assert_trace_contains "$trace_file" "docker compose up -d --remove-orphans --wait"
  assert_trace_contains "$trace_file" "docker tag"
  assert_trace_contains "$trace_file" "docker compose rm -sf portfolio-app"
  assert_trace_contains "$trace_file" "docker compose up -d --no-build --force-recreate --wait portfolio-app"
  [[ "$output" == *"attempting to keep the previous portfolio-app version online"* ]] || fail "rollback output should explain the fallback"

  build_line="$(line_number "$trace_file" "docker compose build")"
  up_line="$(line_number "$trace_file" "docker compose up -d --remove-orphans --wait")"
  tag_line="$(line_number "$trace_file" "docker tag")"
  rollback_rm_line="$(line_number "$trace_file" "docker compose rm -sf portfolio-app")"
  rollback_up_line="$(line_number "$trace_file" "docker compose up -d --no-build --force-recreate --wait portfolio-app")"

  [[ "$build_line" -lt "$up_line" ]] || fail "expected build before cutover"
  [[ "$up_line" -lt "$tag_line" ]] || fail "expected rollback tag after failed cutover"
  [[ "$tag_line" -lt "$rollback_rm_line" ]] || fail "expected rollback tag before removing failed container"
  [[ "$rollback_rm_line" -lt "$rollback_up_line" ]] || fail "expected rollback recreate after removing failed container"
  grep -F "OLD_ENV=1" "$app_dir/.env" >/dev/null || fail "rollback should restore previous .env"
}

test_app_only_release_skips_backup_and_stop() {
  local app_dir trace_file
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'current-sha\n' > "$app_dir/runtime/.last_deployed_sha"
  printf 'none\n' > "$app_dir/runtime/.last_migrations_fingerprint"

  RELEASE_TYPE="app-only" run_remote_deploy "$app_dir" "$trace_file"

  if grep -Fq "docker compose stop portfolio-app" "$trace_file"; then
    fail "app-only release should not stop the app"
  fi
  if grep -Fq "pg_dump" "$trace_file"; then
    fail "app-only release should not take database backups"
  fi
  assert_trace_contains "$trace_file" "docker compose up -d --remove-orphans --wait"
}

test_wait_fallback_polls_health_when_wait_not_supported() {
  local app_dir trace_file up_line health_line
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"

  MOCK_DOCKER_HELP="Usage: docker compose up" run_remote_deploy "$app_dir" "$trace_file"

  assert_trace_contains "$trace_file" "docker compose up -d --remove-orphans"
  assert_trace_contains "$trace_file" "curl -fsS http://127.0.0.1:4300/api/health"

  up_line="$(line_number "$trace_file" "docker compose up -d --remove-orphans")"
  health_line="$(line_number "$trace_file" "curl -fsS http://127.0.0.1:4300/api/health")"
  [[ "$up_line" -lt "$health_line" ]] || fail "expected health poll after non-wait compose up"
}

test_dry_run_prints_planned_steps() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'current-sha\n' > "$app_dir/runtime/.last_deployed_sha"
  printf 'none\n' > "$app_dir/runtime/.last_migrations_fingerprint"

  output="$(RELEASE_TYPE="app-only" run_remote_deploy "$app_dir" "$trace_file")"

  [[ "$output" == *"docker compose config"* ]] || fail "expected dry run to print compose config"
  [[ "$output" == *"docker compose up -d --remove-orphans --wait"* ]] || fail "expected dry run to print compose up"
}

test_hybrid_release_uses_host_gateway_for_minio_preflight() {
  local app_dir trace_file
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"

  PORTFOLIO_MEDIA_BLOB_BACKEND="hybrid" run_remote_deploy "$app_dir" "$trace_file"

  assert_trace_contains "$trace_file" "docker run --rm --add-host host.docker.internal:host-gateway --entrypoint /bin/sh minio/mc -lc minio preflight"
}

test_app_only_release_revalidates_running_minio_after_pipeline_failure() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'none\n' > "$app_dir/runtime/.last_migrations_fingerprint"

  output="$(DRY_RUN=0 RELEASE_TYPE=app-only PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid \
    MOCK_MINIO_REJECT_BUCKET=portfolio-media run_remote_deploy "$app_dir" "$trace_file" 2>&1)"

  [[ "$output" == *"Using the verified MinIO configuration"* ]] || fail "expected successful running MinIO fallback"
  [[ "$(grep -c 'minio preflight' "$trace_file")" == 2 ]] || fail "expected both configurations to be probed"
  grep -Fxq "MINIO_BUCKET=running-bucket" "$app_dir/.env" || fail "expected verified running bucket"
  grep -Fxq "MINIO_SECRET_KEY=running-secret" "$app_dir/.env" || fail "expected verified running secret"
  assert_trace_contains "$trace_file" "docker compose up -d --remove-orphans --wait"
  if grep -Fq "running-secret" "$trace_file"; then
    fail "secret value should never be written to the deploy trace"
  fi
}

test_migration_release_revalidates_running_minio_before_compatible_backups() {
  local app_dir trace_file output preflight_line backup_line validation_line build_line
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"

  output="$(DRY_RUN=0 RELEASE_TYPE=migration PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid \
    MOCK_MINIO_REJECT_BUCKET=portfolio-media MOCK_SERVER_VERSION_NUM=180004 \
    MOCK_PG_DUMP_VERSION=14.23 MOCK_PG_RESTORE_VERSION=14.23 \
    run_remote_deploy "$app_dir" "$trace_file" 2>&1)"

  [[ "$output" == *"Using the verified MinIO configuration"* ]] || fail "migration should reuse only verified running storage"
  [[ "$(grep -c 'minio preflight' "$trace_file")" == 2 ]] || fail "migration must authenticate both candidate storage configurations"
  grep -Fxq 'MINIO_BUCKET=running-bucket' "$app_dir/.env" || fail "expected authenticated running bucket"
  grep -Fxq 'DATABASE_URL=postgres://portfolio_app:secret@host.docker.internal:19588/portfolio?sslmode=disable' "$app_dir/.env" || fail "storage fallback must not override database configuration"
  preflight_line="$(grep -nF 'minio preflight' "$trace_file" | tail -n1 | cut -d: -f1)"
  backup_line="$(line_number "$trace_file" 'postgres:18-alpine pg_dump --schema-only')"
  validation_line="$(line_number "$trace_file" 'postgres:18-alpine pg_restore --list')"
  build_line="$(line_number "$trace_file" 'docker compose build')"
  [[ "$preflight_line" -lt "$backup_line" ]] || fail "verified storage preflight must precede migration backups"
  [[ "$validation_line" -lt "$build_line" ]] || fail "compatible backup validation must precede build"
  assert_trace_contains "$trace_file" 'docker compose up -d --remove-orphans --wait'
  [[ -z "$(find "$app_dir/runtime/backups" -type f ! -perm 0600)" ]] || fail "schema and custom backups must both be private"
  if grep -Fq 'secret' "$trace_file"; then fail "migration fallback must not expose storage or database credentials in trace"; fi
}

test_migration_storage_failure_preserves_environment_and_skips_backups() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"

  if output="$(DRY_RUN=0 RELEASE_TYPE=migration PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid \
    MOCK_DOCKER_FAIL_MATCH=minio/mc run_remote_deploy "$app_dir" "$trace_file" 2>&1)"; then
    fail "migration must fail when candidate and running storage both fail authentication"
  fi
  [[ "$output" == *"Running service MinIO configuration failed preflight"* ]] || fail "expected running storage authentication failure"
  grep -Fxq 'OLD_ENV=1' "$app_dir/.env" || fail "failed migration preflight must preserve existing environment"
  if grep -Eq 'pg_dump|pg_restore|psql|docker compose build|docker compose up -d' "$trace_file"; then
    fail "failed storage preflight must precede all database, build and cutover operations"
  fi
  [[ ! -d "$app_dir/runtime/backups" ]] || fail "failed storage preflight must not start backup preparation"
}

test_minio_preflight_failure_preserves_existing_env() {
  local app_dir trace_file output
  app_dir="$(mktemp -d)"
  trace_file="$(mktemp)"
  mkdir -p "$app_dir/runtime"
  printf 'none\n' > "$app_dir/runtime/.last_migrations_fingerprint"
  printf 'OLD_ENV=1\n' > "$app_dir/.env"

  if output="$(DRY_RUN=0 RELEASE_TYPE=app-only PORTFOLIO_MEDIA_BLOB_BACKEND=hybrid \
    MOCK_DOCKER_FAIL_MATCH="minio/mc" run_remote_deploy "$app_dir" "$trace_file" 2>&1)"; then
    fail "expected deploy to fail when both MinIO configurations fail"
  fi

  [[ "$output" == *"Running service MinIO configuration failed preflight"* ]] || fail "expected a clear preflight error"
  grep -Fxq "OLD_ENV=1" "$app_dir/.env" || fail "preflight failure should preserve the existing environment"
  if grep -Fq "docker compose build" "$trace_file"; then
    fail "preflight failure should stop the deploy before building or cutting over"
  fi
}

test_missing_app_dir_fails_clearly() {
  local missing_dir trace_file output
  missing_dir="/tmp/portfolio-missing-$RANDOM"
  trace_file="$(mktemp)"

  if output="$(
    PATH="$SCRIPT_DIR/test-bin:$PATH" \
    TRACE_FILE="$trace_file" \
    GITHUB_SHA="deadbeef" \
    RELEASE_TYPE="app-only" \
    DRY_RUN=1 \
    PORTFOLIO_APP_DIR="$missing_dir" \
      bash "$SCRIPT_DIR/remote-deploy.sh" 2>&1
  )"; then
    fail "expected missing PORTFOLIO_APP_DIR path to fail"
  fi
  [[ "$output" == *"remote app dir does not exist"* ]] || fail "expected clear missing app dir error, got: $output"
}

main() {
  test_migration_release_keeps_old_service_until_cutover
  test_backup_failure_exits_before_build_or_cutover
  test_unreadable_container_backup_exits_before_build_or_cutover
  test_cutover_failure_rolls_back_previous_image
  test_app_only_release_skips_backup_and_stop
  test_wait_fallback_polls_health_when_wait_not_supported
  test_dry_run_prints_planned_steps
  test_hybrid_release_uses_host_gateway_for_minio_preflight
  test_app_only_release_revalidates_running_minio_after_pipeline_failure
  test_migration_release_revalidates_running_minio_before_compatible_backups
  test_migration_storage_failure_preserves_environment_and_skips_backups
  test_minio_preflight_failure_preserves_existing_env
  test_missing_app_dir_fails_clearly
  echo "PASS: remote-deploy.sh contract tests passed"
}

main "$@"
