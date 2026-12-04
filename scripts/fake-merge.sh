#!/usr/bin/env bash
# Simulates GitLab's "Merge request events" webhook for a merged MR against a local Patok:
# claims on that project's service held for the MR's source branch are released.
#
#   scripts/fake-merge.sh minerva/backend/payment-svc feat/refund-flow [merged-by]
#
# Env: PATOK_URL (default http://localhost:8080), GITLAB_WEBHOOK_SECRET (default dev-webhook-secret).
set -euo pipefail

PROJECT="${1:?usage: fake-merge.sh <project-path> <source-branch> [merged-by]}"
BRANCH="${2:?usage: fake-merge.sh <project-path> <source-branch> [merged-by]}"
BY="${3:-lead}"
URL="${PATOK_URL:-http://localhost:8080}"
IID=$((RANDOM % 900 + 100))

echo "\$ GitLab: MR !$IID ($BRANCH → main) di $PROJECT di-merge oleh @$BY"
curl -sS -X POST "$URL/webhooks/gitlab" \
  -H "X-Gitlab-Token: ${GITLAB_WEBHOOK_SECRET:-dev-webhook-secret}" -H 'Content-Type: application/json' \
  -d "$(printf '{"object_kind":"merge_request","user":{"username":"%s"},"project":{"path_with_namespace":"%s"},"object_attributes":{"action":"merge","state":"merged","source_branch":"%s","iid":%d,"url":"https://gitlab.example/%s/-/merge_requests/%d"}}' \
    "$BY" "$PROJECT" "$BRANCH" "$IID" "$PROJECT" "$IID")"
echo
