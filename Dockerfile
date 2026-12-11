# One image: the Go API also serves the built web app.

FROM node:22-alpine AS web
WORKDIR /web
RUN corepack enable
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/web/ ./
RUN pnpm build

FROM golang:1.24-alpine AS api
WORKDIR /src
COPY apps/api/go.mod apps/api/go.sum ./
RUN go mod download
COPY apps/api/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /patok ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=api /patok /patok
COPY --from=web /web/dist /web
ENV WEB_DIR=/web PORT=8080 TZ=Asia/Jakarta
EXPOSE 8080
USER nonroot
ENTRYPOINT ["/patok"]
