# Local development shortcuts. Run `make` for the list.
.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash

PATOK_PG_PORT ?= 5432
export PATOK_PG_PORT

help: ## Tampilkan daftar perintah
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "} {printf "  \033[1mmake %-11s\033[0m %s\n", $$1, $$2}'

dev: ## Jalankan Postgres + API + web (login dev: ketik username apa saja)
	@scripts/dev.sh dev

dev-oauth: ## Seperti dev, tapi login lewat tombol GitLab (GitLab tiruan di :9999)
	@scripts/dev.sh oauth

deploy: ## Simulasi deploy pipeline: make deploy ENV=dev-003 AS=andi [ARGS=--force|--fail]
	@scripts/fake-deploy.sh "$(or $(ENV),dev-003)" "$(or $(AS),andi)" $(ARGS)

merge: ## Simulasi MR di-merge (webhook GitLab): make merge BRANCH=feat/x PROJECT=minerva/backend/payment-svc
	@scripts/fake-merge.sh "$(or $(PROJECT),minerva/backend/payment-svc)" "$(or $(BRANCH),feat/local-test)" "$(or $(AS),lead)"

seed: ## Isi data contoh (hanya kalau database kosong)
	@cd apps/api && DATABASE_URL="$${DATABASE_URL:-postgres://patok:patok@localhost:$(PATOK_PG_PORT)/patok?sslmode=disable}" go run ./cmd/devseed

reset-db: ## Hapus semua data lokal lalu isi ulang data contoh
	@docker compose down -v
	@docker compose up -d --wait postgres >/dev/null
	@$(MAKE) --no-print-directory seed

db-stop: ## Matikan container Postgres lokal (data tetap tersimpan)
	@docker compose stop postgres

test: ## Jalankan test backend (membuat database patok_test kalau belum ada)
	@docker compose up -d --wait postgres >/dev/null
	@docker compose exec -T postgres sh -c "psql -U patok -tc \"SELECT 1 FROM pg_database WHERE datname='patok_test'\" | grep -q 1 || createdb -U patok patok_test"
	@cd apps/api && TEST_DATABASE_URL="postgres://patok:patok@localhost:$(PATOK_PG_PORT)/patok_test?sslmode=disable" go test -p 1 ./...

build: ## Build web dan binary API
	@cd apps/web && pnpm install --frozen-lockfile && pnpm build
	@cd apps/api && go build -o ../../bin/patok ./cmd/server
	@echo "bin/patok siap (WEB_DIR=apps/web/dist)"

.PHONY: help dev dev-oauth deploy merge seed reset-db db-stop test build
