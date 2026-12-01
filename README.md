# Patok

> **patok** (n.) — tanda batas yang ditancapkan untuk menandai "ini punyaku". Patok env dev sebelum deploy.

Tahu siapa yang sedang memakai environment dev (`dev-001`…`dev-005`, `dev-eva-001`…`dev-eva-005`, dan yang menyusul), dan **cegah deploy saling timpa** langsung di pipeline GitLab.

![Dashboard](docs/screenshots/dashboard-light.png)

## Cara kerjanya

```
GitLab CI deploy job ──► /ci/check ──► Patok API (Go + Fiber) ◄── Dashboard (Vite + React + TanStack Query)
        │                                  │        │
        └─► /ci/deployments ───────────────┘   PostgreSQL     └──► MS Teams (Workflows webhook)
```

| Situasi saat pipeline deploy ke `TARGET_ENV` | Hasil |
|---|---|
| Env kosong | **Otomatis di-claim** untuk `GITLAB_USER_LOGIN` (default 4 jam), deploy lanjut |
| Env dipegang orang yang sama, atau kamu **anggota tim** di claim itu | Deploy lanjut |
| Env dipegang orang lain | **Job gagal**: *"dev-001 sedang dipakai @citra (feat/onboarding-v2) sampai 18:45"* |
| `PATOK_FORCE=true` oleh admin | Deploy lanjut, tercatat di audit log + diumumkan di Teams |

Aturan claim:
- Claim biasa punya batas waktu (default 4 jam, maksimal 12 jam) dan **dilepas otomatis** saat habis.
- **Tanpa batas waktu**: untuk tim yang sedang intens di satu env dan tidak mau ditimpa. Env hanya lepas kalau dilepas manual oleh pemegang atau admin. Pengamannya:
  - keperluan wajib diisi, dan ditampilkan ke siapa pun yang pipeline-nya ditolak;
  - pengingat "masih dipakai?" ke Teams setiap 24 jam;
  - tetap dihitung dalam batas claim per orang;
  - bisa dimatikan dengan `ALLOW_INDEFINITE_CLAIMS=false`.
- **Anggota tim**: pemegang claim bisa menambahkan username GitLab rekan setim, saat claim atau lewat halaman detail env. Anggota boleh deploy ke env itu; orang lain tetap ditolak.
- Pengingat ke Teams dikirim 30 menit sebelum habis. Waktu bisa ditambah dengan tombol **+1 jam**.
- Maksimal 2 env aktif per orang per group, supaya tidak ada yang menimbun env.
- Admin bisa melepas paksa claim orang lain. Semua aksi tercatat di `audit_log`.
- Env dan group disimpan di database. Env atau project baru (selain Minerva/EVA) ditambah dari halaman **Admin**, tanpa perlu deploy ulang.

Identitas yang dipakai adalah **username GitLab**: login dashboard memakai GitLab OAuth, dan pipeline mengirim `GITLAB_USER_LOGIN`. Karena sama, tidak perlu mapping user.

## Halaman

- **Login**: satu tombol **Masuk dengan GitLab** (OAuth), tanpa mengetik username atau password. Mode dev (`AUTH_MODE=dev`, hanya untuk lokal) menggantinya dengan kolom username.
- **Dashboard**: kartu per env, dikelompokkan per group, dengan status (kosong, punyamu, dipakai, hampir habis), pemegang, branch, sisa waktu, dan deploy terakhir; ringkasan angka, filter group, pencarian, dan tombol claim/extend/lepas langsung di kartu.
- **Detail env**: hero berisi status, pemegang, hitung mundur, dan aksi; ringkasan deploy dan claim; timeline aktivitas (deploy, claim, dilepas, habis waktu) per hari yang bisa difilter dan di-scroll; panel info dengan tombol salin; anggota tim sebagai chip.
- **Admin** (khusus `ADMIN_USERS`): panel per group dengan status webhook Teams; per env: URL yang bisa diedit langsung, pemegang saat ini, dan toggle aktif; dialog tambah environment dan tambah/edit group; pencarian.

<details><summary>Screenshot lain</summary>

| Dark mode | Detail env |
|---|---|
| ![](docs/screenshots/dashboard-dark.png) | ![](docs/screenshots/detail.png) |
| **Claim** | **Admin** |
| ![](docs/screenshots/claim-dialog.png) | ![](docs/screenshots/admin.png) |
| **Login** | |
| ![](docs/screenshots/login.png) | |

</details>

## Tema & warna

UI memakai **daisyUI v5**, dengan arah desain yang diadaptasi dari prinsip [Taste Skill](https://www.tasteskill.dev/) (skill-nya sendiri tidak dipasang, karena ditujukan untuk landing page):

- **Satu sistem.** Satu resep kartu (border 1px, tanpa bayangan saat diam, naik 2px saat hover), satu gaya tombol utama dan satu tombol sekunder (outline).
- **Tanpa dekorasi generik.** Tidak ada garis warna di tepi kartu atau emoji. Warna hanya dipakai untuk makna: status env (titik dan kata), dan ikon di timeline aktivitas mengikuti jenis kejadiannya.
- **Lembut, tidak kaku.** Background bergradasi halus (semburat olive dan pasir), kartu dan panel memakai satu gaya permukaan (`.surface`: kilau tipis, bayangan berlapis), dan tiap kartu env diberi semburat warna statusnya di pojok kanan atas. Halaman login memakai versi gradien yang lebih kuat, dengan kontur topografi besar dan tulisan "patok" outline di latar.
- **Ornamen kartu** (`apps/web/src/components/CardOrnaments.tsx`): garis kontur topografi yang unik per env (dibuat dari nama env, warna mengikuti status), nomor env besar sebagai watermark outline, takik tiket di garis pemisah, bar sisa waktu claim, dan cincin warna status di avatar pemegang.
- **Teks panjang tidak merusak layout.** Nama env, branch, username, anggota, project, dan URL dipotong dengan elipsis; teks lengkap muncul sebagai tooltip (`src/components/Truncate.tsx`).
- **Warna utama hijau olive army**, dipakai seperlunya; tidak memakai violet/lavender.
- **Gerak yang punya tujuan** (`apps/web/src/index.css`, bagian motion): tombol naik 1px saat hover dan menekan saat diklik; kartu naik 2px; kartu berkilat sekali dengan warna status barunya saat di-claim/dilepas (juga saat perubahan dari rekan masuk lewat refresh); titik "hampir habis" berdenyut; halaman masuk sekali saat dibuka, angka ringkasan berhitung; indikator tab bergeser; toast setelah claim/extend/lepas. Semua dimatikan untuk pengguna dengan *reduced motion*.

Semua warna diatur di satu file: [`apps/web/src/theme/theme.css`](apps/web/src/theme/theme.css).

- **Ganti warna primary untuk semua orang:** ubah `--brand-primary` (dan `--brand-primary-content`) di blok `:root`. Tema light dan dark sama-sama mengambil warna dari sini.
- **Tambah preset:** tambah blok `[data-brand="nama"]` di `theme.css`, lalu daftarkan di `apps/web/src/theme/brands.ts`. Preset bawaan: Olive army (default), Biru, Teal, Grafit.
- **Per pengguna:** setiap orang bisa memilih mode Terang/Gelap/Sistem dan warna utama dari menu 🎨 di navbar (disimpan di browser masing-masing).
- Komponen hanya memakai warna semantik daisyUI; pemetaan status env ada di `apps/web/src/components/status.ts`: hijau = kosong, primary = punyamu, merah = dipakai, kuning = hampir habis.
- Hijau status "kosong" sengaja dibuat lebih cerah dan dingin daripada olive, supaya tetap berbeda dari "punyamu". Kalau primary diganti, jauhkan dari merah (dipakai) dan kuning (hampir habis).

![Menu tema](docs/screenshots/theme-menu.png)

## Struktur repo

```
apps/api/              Go 1.24 + Fiber v2 + pgx (Postgres); module github.com/hafidzzakky/patok/apps/api
  cmd/server/          entrypoint
  internal/patok/      logika domain: claim, extend, release, CI check, sweeper (+ integration test)
  internal/auth/       GitLab OAuth, session cookie (JWT), CI token, CSRF guard
  internal/httpapi/    route HTTP
  internal/notify/     kartu Adaptive Card ke MS Teams
  internal/db/         migrasi SQL (embedded, dijalankan otomatis saat start)
apps/web/              Vite + React 19 + TanStack Query v5 + React Router + Tailwind v4 + daisyUI v5
  src/pages/           Login, Dashboard, EnvDetail, Admin
  src/components/      kartu env, ornamen, dialog, toast, dll.
  src/theme/           tema terpusat (warna brand, light/dark, preset)
ci/patok.yml           template GitLab CI untuk di-include repo aplikasi
ci/envlock.yml         jembatan untuk repo yang masih memakai nama lama
deploy/k8s/patok.yaml  contoh manifest Kubernetes
Dockerfile             satu image: API sekaligus menyajikan web
```

## Menjalankan secara lokal

```bash
git clone https://github.com/hafidzzakky/patok.git
cd patok
docker compose up -d                       # Postgres di :5432

# API (mode dev: login cukup dengan username, tanpa GitLab)
cd apps/api
AUTH_MODE=dev CI_TOKEN=dev-ci-token ADMIN_USERS=andi TZ=Asia/Jakarta go run ./cmd/server

# Web (terminal lain), proxy /api & /auth ke :8080
cd apps/web
pnpm install
pnpm dev                                   # http://localhost:5173
```

Menjalankan test (butuh Postgres):

```bash
cd apps/api
TEST_DATABASE_URL='postgres://patok:patok@localhost:5432/patok_test?sslmode=disable' go test -p 1 ./...
```

Simulasi pipeline:

```bash
curl -H 'Authorization: Bearer dev-ci-token' -H 'Content-Type: application/json' \
  localhost:8080/ci/check -d '{"env":"dev-001","user":"budi","ref":"feat/x"}'
```

## Konfigurasi API

| Variabel | Default | Keterangan |
|---|---|---|
| `DATABASE_URL` | `postgres://patok:patok@localhost:5432/patok?sslmode=disable` | |
| `PUBLIC_URL` | `http://localhost:8080` | URL publik; dipakai untuk callback OAuth dan link di Teams |
| `AUTH_MODE` | `gitlab` | `gitlab` atau `dev` (**jangan dipakai di server bersama**) |
| `GITLAB_URL` | — | URL GitLab self-hosted, mis. `https://gitlab.kantor.internal` |
| `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` | — | Dari GitLab → Admin → Applications (scope `read_user`, callback `PUBLIC_URL/auth/callback`) |
| `SESSION_SECRET` | — | String acak panjang (`openssl rand -hex 32`) |
| `CI_TOKEN` | — | Token yang dikirim pipeline; simpan juga sebagai `PATOK_TOKEN` di GitLab |
| `ADMIN_USERS` | — | Username GitLab dipisah koma; boleh force deploy, lepas paksa, kelola env |
| `TEAMS_WEBHOOK_URL` | — | Webhook default; tiap group bisa punya webhook sendiri (halaman Admin) |
| `DEFAULT_CLAIM_MINUTES` / `MAX_CLAIM_MINUTES` | `240` / `720` | |
| `MAX_CLAIMS_PER_USER_PER_GROUP` | `2` | |
| `REMINDER_BEFORE_MINUTES` | `30` | |
| `ALLOW_INDEFINITE_CLAIMS` | `true` | Izinkan claim tanpa batas waktu |
| `INDEFINITE_REMINDER_HOURS` | `24` | Interval pengingat Teams untuk claim tanpa batas |
| `TZ` | — | Set `Asia/Jakarta` supaya jam di pesan CI/Teams sesuai WIB |
| `WEB_DIR` | — | Folder hasil build web (sudah diset di Docker image) |

## Pindah dari Env Lock

Aplikasi ini sebelumnya bernama **Env Lock**, dan repo-nya `hafidzzakky/hantam`. Yang lama tetap jalan:

- Repo GitHub sekarang **`hafidzzakky/patok`**. Link, clone, dan PR lama di `hafidzzakky/hantam` dialihkan otomatis oleh GitHub. Untuk clone yang sudah ada, perbarui remote-nya:
  ```bash
  git remote set-url origin https://github.com/hafidzzakky/patok.git
  ```
- Path module Go berganti menjadi `github.com/hafidzzakky/patok/apps/api`.

- Repo yang meng-include `/ci/envlock.yml` dan memakai `.envlock-deploy` tetap berfungsi; file itu sekarang hanya meneruskan ke `/ci/patok.yml`. Ganti ke nama baru kapan saja.
- Variabel CI lama (`ENVLOCK_URL`, `ENVLOCK_TOKEN`, `ENVLOCK_FORCE`, ...) masih dibaca; variabel `PATOK_*` dipakai kalau keduanya ada.
- Annotation namespace Kubernetes kini `patok/*` (sebelumnya `envlock/*`).
- Cookie sesi berganti nama, jadi semua orang perlu login ulang sekali setelah deploy versi ini.
- Header CSRF lama (`X-Requested-With: envlock`) masih diterima, supaya tab yang terbuka sebelum deploy tidak error; bisa dihapus di rilis berikutnya.
- Pilihan tema per pengguna (mode dan warna) dibaca dari kunci lama bila belum ada yang baru.

## Memasang di GitLab (self-hosted)

1. **Buat OAuth application** di GitLab (Admin Area → Applications, atau di group): scope `read_user`, redirect URI `https://<patok-host>/auth/callback`. Centang **Trusted** supaya GitLab melewati halaman persetujuan, sehingga login cukup satu klik. Isi `GITLAB_CLIENT_ID` dan `GITLAB_CLIENT_SECRET` dari aplikasi ini, dengan `AUTH_MODE=gitlab` (default).
2. **Deploy** image ini ke cluster (lihat `deploy/k8s/patok.yaml`) dengan Postgres yang sudah ada.
3. **Pasang CI/CD variable di level group** (Minerva & EVA): `PATOK_URL` dan `PATOK_TOKEN` (masked).
4. **Di setiap repo aplikasi**, include template lalu extend job deploy:

```yaml
include:
  - project: 'platform/patok'
    ref: main
    file: '/ci/patok.yml'

deploy:dev:
  extends: .patok-deploy
  stage: deploy
  when: manual
  variables:
    TARGET_ENV: dev-003            # bisa diganti saat "Run pipeline"
  script:
    - helm upgrade --install my-app ./chart -n "$TARGET_ENV"
```

Kalau job sudah punya `before_script`/`after_script` sendiri, sisipkan bagiannya:

```yaml
  before_script:
    - !reference [.patok-scripts, check]
    - ...langkah kamu
  after_script:
    - !reference [.patok-scripts, report]
```

`.patok-deploy` juga memasang `resource_group: patok-$TARGET_ENV`, sehingga GitLab tidak menjalankan dua deploy ke env yang sama secara bersamaan.

## Notifikasi MS Teams

Office 365 Connector (Incoming Webhook lama) sudah dipensiunkan Microsoft. Gunakan **Workflows**:
di channel Teams → `…` → **Workflows** → *"Post to a channel when a webhook request is received"*, lalu salin URL-nya ke `TEAMS_WEBHOOK_URL` atau ke group terkait di halaman Admin.

Event yang dikirim: claim, release, claim habis, pengingat hampir habis, pengingat harian claim tanpa batas, deploy (sukses/gagal), dan force deploy.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/api/me`, `/api/groups`, `/api/environments[?group=]`, `/api/environments/:name[/history]` | session |
| POST | `/api/environments/:name/claim` `{durationMinutes, branch, purpose}` | session |
| POST | `/api/environments/:name/claim` `{indefinite: true, purpose, members}` (tanpa batas) | session |
| POST | `/api/environments/:name/extend` `{durationMinutes}` · `/release` | session (pemilik/admin) |
| PUT | `/api/environments/:name/members` `{members: ["budi"]}` | session (pemilik/admin) |
| PUT/POST/PATCH | `/api/admin/groups/:slug`, `/api/admin/environments[/:name]` | session admin |
| POST | `/ci/check`, `/ci/deployments` | `Authorization: Bearer $CI_TOKEN` |

Request `POST/PUT/PATCH` dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF; sudah ditangani `apps/web/src/api/client.ts`).

## Rencana berikutnya

- Antrean: masuk antrean saat semua env di satu group penuh, lalu dapat notifikasi saat ada yang kosong.
- Bot Teams interaktif (`@patok claim dev-003 3h`), butuh registrasi Azure Bot.
- Sinkronisasi daftar env dari label namespace Kubernetes.
- Ephemeral environment per merge request.
