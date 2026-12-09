#!/usr/bin/env bash
# Runs Patok locally: Postgres (Docker), the API and the web dev server, all in one terminal.
# Ctrl+C stops everything (the database container keeps running; `make db-stop` stops it).
#
#   scripts/dev.sh          dev login: type any username, no GitLab needed
#   scripts/dev.sh oauth    real "Masuk dengan GitLab" button against a mock GitLab on :9999
#
# Overridable: DATABASE_URL (skip Docker and use your own Postgres), PATOK_PG_PORT, API_PORT,
# WEB_PORT, ADMIN_USERS.
set -euo pipefail

MODE="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
API_PORT="${API_PORT:-8080}"
WEB_PORT="${WEB_PORT:-5173}"
PG_PORT="${PATOK_PG_PORT:-5432}"
ADMIN_USERS="${ADMIN_USERS:-lead,andi}"

say() { printf '\033[1;32m▸\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 tidak ditemukan. $2"; }

need go "Install Go 1.24+: https://go.dev/dl/"
need node "Install Node 22+: https://nodejs.org/"
need pnpm "Aktifkan dengan: corepack enable"

# ---------------------------------------------------------------- database
if [[ -z "${DATABASE_URL:-}" ]]; then
  need docker "Install Docker, atau set DATABASE_URL ke Postgres yang sudah ada."
  say "Menyalakan Postgres di port $PG_PORT (docker compose)"
  (cd "$ROOT" && PATOK_PG_PORT="$PG_PORT" docker compose up -d --wait postgres >/dev/null)
  export DATABASE_URL="postgres://patok:patok@localhost:${PG_PORT}/patok?sslmode=disable"
else
  say "Memakai DATABASE_URL yang sudah di-set"
fi

say "Build API"
(cd "$ROOT/apps/api" && go build -o "$ROOT/bin/patok-dev" ./cmd/server && go build -o "$ROOT/bin/patok-devseed" ./cmd/devseed)

say "Mengisi data contoh (hanya kalau database masih kosong)"
"$ROOT/bin/patok-devseed"

# ---------------------------------------------------------------- web deps
if [[ ! -d "$ROOT/apps/web/node_modules" ]]; then
  say "Memasang dependency web (sekali saja)"
  (cd "$ROOT/apps/web" && pnpm install --frozen-lockfile)
fi

# ---------------------------------------------------------------- processes
pids=()
cleanup() {
  trap - INT TERM EXIT
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  say "Berhenti. Database tetap jalan; matikan dengan: make db-stop"
}
trap cleanup INT TERM EXIT

common_env=(
  DATABASE_URL="$DATABASE_URL"
  PORT="$API_PORT"
  PUBLIC_URL="http://localhost:${WEB_PORT}"
  CI_TOKEN="dev-ci-token"
  ADMIN_USERS="$ADMIN_USERS"
  TEAMS_WEBHOOK_URL="log"
  GITLAB_WEBHOOK_SECRET="dev-webhook-secret"
  TICKET_URL_TEMPLATE="${TICKET_URL_TEMPLATE:-https://itsm.example.internal/browse/{code}}"
  TZ="${TZ:-Asia/Jakarta}"
)

if [[ "$MODE" == "oauth" ]]; then
  say "Menyalakan GitLab tiruan di http://localhost:9999"
  (exec node "$ROOT/scripts/mock-gitlab.mjs") &
  pids+=($!)
  auth_env=(AUTH_MODE=gitlab GITLAB_URL=http://localhost:9999 GITLAB_CLIENT_ID=patok-dev
    GITLAB_CLIENT_SECRET=patok-dev-secret SESSION_SECRET=dev-only-insecure-secret-0123456789)
else
  auth_env=(AUTH_MODE=dev)
fi

say "Menyalakan API di http://localhost:${API_PORT} (AUTH_MODE=${auth_env[0]#AUTH_MODE=})"
(cd "$ROOT/apps/api" && exec env "${common_env[@]}" "${auth_env[@]}" "$ROOT/bin/patok-dev") &
pids+=($!)

say "Menyalakan web di http://localhost:${WEB_PORT}"
(cd "$ROOT/apps/web" && exec env PATOK_API_URL="http://localhost:${API_PORT}" ./node_modules/.bin/vite --port "$WEB_PORT" --strictPort --clearScreen false) &
pids+=($!)

cat <<EOF

  ┌───────────────────────────────────────────────────────────────┐
    Patok dev siap:   http://localhost:${WEB_PORT}
    Login           : $( [[ "$MODE" == oauth ]] && echo 'tombol "Masuk dengan GitLab" (GitLab tiruan)' || echo 'ketik username apa saja, mis. andi' )
    Admin           : ${ADMIN_USERS}
    Notifikasi Teams: tampil di log terminal ini
    Simulasi deploy : make deploy ENV=dev-003 AS=andi
  └───────────────────────────────────────────────────────────────┘

EOF

# Stop everything as soon as one process exits (e.g. the API fails to start). macOS ships bash
# 3.2, which has no `wait -n`; there we simply wait for all of them.
if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 3) )); then
  wait -n
else
  wait
fi
