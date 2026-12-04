#!/usr/bin/env bash
# Simulates a GitLab deploy job against a local Patok, doing what ci/patok.yml does:
# ask /ci/check first, "deploy" if allowed, then report to /ci/deployments.
#
#   scripts/fake-deploy.sh dev-003 andi                 # deploy as andi
#   scripts/fake-deploy.sh dev-001 andi --fail          # deploy that fails
#   scripts/fake-deploy.sh dev-001 lead --force         # admin force deploy
#
# Env: PATOK_URL (default http://localhost:8080), PATOK_TOKEN (default dev-ci-token), REF, PROJECT,
# TICKET (Planner task link sent like $PATOK_TICKET).
set -euo pipefail

ENV_NAME="${1:?usage: fake-deploy.sh <env> <gitlab-username> [--force] [--fail]}"
USER_NAME="${2:?usage: fake-deploy.sh <env> <gitlab-username> [--force] [--fail]}"
shift 2
FORCE=false STATUS=success
for a in "$@"; do
  case "$a" in
    --force) FORCE=true ;;
    --fail) STATUS=failed ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

URL="${PATOK_URL:-http://localhost:8080}"
TOKEN="${PATOK_TOKEN:-dev-ci-token}"
REF="${REF:-feat/local-test}"
PROJECT="${PROJECT:-minerva/sample-app}"
TICKET="${TICKET:-}"
SHA="$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')"

json() { printf '{"env":"%s","user":"%s","ref":"%s","sha":"%s","project":"%s","pipelineUrl":"","force":%s,"ticket":"%s"%s}' \
  "$ENV_NAME" "$USER_NAME" "$REF" "$SHA" "$PROJECT" "$FORCE" "$TICKET" "${1:-}"; }

echo "\$ before_script (patok check) — $USER_NAME → $ENV_NAME"
resp="$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -X POST "$URL/ci/check" -d "$(json)")" || { echo "⛔ Patok tidak bisa dihubungi di $URL"; exit 1; }
code="${resp##*$'\n'}"; body="${resp%$'\n'*}"
msg="$(printf '%s' "$body" | sed -n 's/.*"message":"\([^"]*\)".*/\1/p')"

if [[ "$code" != "200" ]]; then
  echo "⛔ deploy ke $ENV_NAME DITOLAK (HTTP $code)"
  echo "   $msg"
  exit 1
fi
echo "✅ $msg"

echo "\$ script — deploy $PROJECT@$REF ke $ENV_NAME ..."
sleep 1
[[ "$STATUS" == failed ]] && echo "   deploy gagal (simulasi)" || echo "   deploy selesai"

echo "\$ after_script (patok report)"
curl -sS -o /dev/null -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -X POST "$URL/ci/deployments" -d "$(json ",\"status\":\"$STATUS\",\"forced\":$FORCE")" \
  && echo "   deployment tercatat ($STATUS)"
[[ "$STATUS" == success ]]
