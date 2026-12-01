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

## Alur kerja

Bagian ini menjelaskan apa yang terjadi di balik layar, dari developer membuka dashboard sampai pipeline men-deploy.

### 1. Sehari-hari sebagai developer

1. **Buka Patok** dan masuk dengan tombol **Masuk dengan GitLab**.
2. **Cari env yang kosong** di dashboard (titik hijau "Kosong"), per group (Minerva, EVA, ...).
3. **Patok env-nya**: klik **Claim**, pilih durasi (1, 2, 4, atau 8 jam, atau **tanpa batas waktu**), isi branch dan keperluan, lalu tambahkan **anggota tim** kalau rekan setim juga akan deploy ke env itu.
4. **Deploy seperti biasa** dari GitLab. Job deploy memanggil Patok dulu; karena env sudah kamu patok, deploy jalan.
   - Langsung deploy tanpa claim juga boleh: kalau env-nya kosong, pipeline **otomatis mematok** env itu untukmu.
5. **Perlu lebih lama?** Klik **+1 jam** sebelum habis. Patok mengirim pengingat ke Teams 30 menit sebelumnya.
6. **Sudah selesai?** Klik **Lepas**, supaya env langsung bisa dipakai orang lain. Kalau lupa, claim berdurasi dilepas otomatis saat waktunya habis.

### 2. Siklus hidup claim

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Kosong
    Kosong --> Dipakai: Claim (web) atau<br/>deploy pertama (CI auto-claim)
    Dipakai --> Dipakai: +1 jam / ubah anggota tim
    Dipakai --> HampirHabis: sisa ≤ 30 menit<br/>(pengingat ke Teams)
    HampirHabis --> Dipakai: +1 jam
    HampirHabis --> Kosong: waktu habis<br/>(dilepas otomatis)
    Dipakai --> Kosong: Lepas (pemegang)<br/>atau lepas paksa (admin)
    Kosong --> Nonaktif: admin menonaktifkan
    Nonaktif --> Kosong: admin mengaktifkan
    HampirHabis: Hampir habis
```

| Aturan | Nilai default | Diatur lewat |
|---|---|---|
| Durasi claim kalau tidak dipilih (termasuk auto-claim dari CI) | 4 jam | `DEFAULT_CLAIM_MINUTES` |
| Durasi maksimal satu claim, dan batas atas saat menambah waktu | 12 jam dari sekarang | `MAX_CLAIM_MINUTES` |
| Durasi minimal | 1 menit | — |
| Claim aktif per orang per group (claim tanpa batas ikut dihitung) | 2 | `MAX_CLAIMS_PER_USER_PER_GROUP` |
| Pengingat sebelum habis | 30 menit sebelumnya, sekali per claim (di-reset kalau waktu ditambah) | `REMINDER_BEFORE_MINUTES` |
| Claim tanpa batas waktu | diizinkan; keperluan wajib diisi; pengingat setiap 24 jam; tidak bisa ditambah waktunya | `ALLOW_INDEFINITE_CLAIMS`, `INDEFINITE_REMINDER_HOURS` |

Hal yang perlu diketahui:
- **Satu env hanya bisa punya satu claim aktif.** Database menjaganya dengan unique index, jadi kalau dua orang menekan Claim bersamaan, hanya satu yang berhasil; yang lain mendapat pesan bahwa env baru saja di-claim orang lain.
- **Claim yang sudah lewat waktu dianggap selesai seketika**, walaupun sweeper (lihat nomor 4) belum sempat menutupnya. Dashboard dan pipeline sudah memperlakukan env itu sebagai kosong.
- **Pemegang** bisa menambah waktu, mengubah anggota tim, dan melepas. **Anggota tim** hanya boleh deploy. **Admin** bisa menambah waktu dan melepas paksa claim siapa pun.
- Claim tanpa batas waktu hanya berakhir kalau dilepas manual oleh pemegang atau admin.

### 3. Deploy lewat pipeline

Template `ci/patok.yml` menambahkan dua langkah ke job deploy: pengecekan **sebelum** deploy, dan pencatatan **sesudah** deploy.

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant GL as GitLab CI (job deploy)
    participant P as Patok API
    participant T as MS Teams
    Dev->>GL: 1. Jalankan pipeline (TARGET_ENV=dev-003)
    Note over GL: resource_group patok-dev-003:<br/>satu deploy per env pada satu waktu
    GL->>P: 2. before_script: POST /ci/check<br/>(env, GITLAB_USER_LOGIN, ref, sha, project)
    Note over GL,T: Hanya SATU cabang (A, B, C, atau D) yang terjadi, tergantung kondisi env
    alt A · Env kosong
        P->>P: A1. Auto-claim untuk developer (durasi default)
        P->>T: A2. "dev-003 di-claim oleh @dev"
        P-->>GL: A3. 200 allowed (auto_claimed)
    else B · Env milik developer atau timnya
        P-->>GL: B1. 200 allowed (owned)
    else C · Env milik orang lain
        P-->>GL: C1. 409 "dev-003 sedang dipakai @citra (...) sampai 18:45"
        GL-->>Dev: C2. Job gagal, tidak ada yang di-deploy (selesai di sini)
    else D · PATOK_FORCE=true dan developer adalah admin
        P->>P: D1. Catat force_deploy di audit_log (claim tetap milik pemegang)
        P->>T: D2. "FORCE deploy ke dev-003 oleh @lead"
        P-->>GL: D3. 200 allowed (forced)
    end
    Note over GL,T: Langkah 3 dan seterusnya hanya untuk cabang A, B, dan D
    GL->>GL: 3. script: deploy (helm, kubectl, ...)
    GL->>P: 4. after_script: POST /ci/deployments (status success/failed)
    P->>T: 5. "@dev deploy ke dev-003 (success)"
    opt PATOK_ANNOTATE_NS=true
        GL->>GL: 6. kubectl annotate namespace dev-003 patok/deployed-by=...
    end
```

Cabang di langkah 2:

| Cabang | Kondisi env saat dicek | Hasil |
|---|---|---|
| **A** | Kosong | Patok membuat claim baru atas nama developer (durasi default) dan mengabari Teams. Deploy lanjut. |
| **B** | Sudah dipatok developer itu sendiri, atau dia anggota tim di claim tersebut | Tidak ada perubahan; Patok hanya mengizinkan. Deploy lanjut. |
| **C** | Dipatok orang lain | Job gagal dengan pesan siapa pemegangnya dan sampai kapan. Tidak ada yang di-deploy. |
| **D** | Dipatok orang lain, tapi admin memakai `PATOK_FORCE=true` | Dicatat di audit log dan diumumkan di Teams; claim tetap milik pemegangnya. Deploy lanjut. |

- Identitas developer diambil dari `GITLAB_USER_LOGIN`, yaitu username GitLab yang sama dengan yang dipakai untuk login dashboard.
- Pipeline mengautentikasi diri ke Patok dengan `PATOK_TOKEN` (sama dengan `CI_TOKEN` di server).
- Kalau Patok tidak bisa dihubungi, job **gagal** dengan pesan yang jelas, supaya deploy tidak diam-diam melewati pengecekan.
- Langkah pencatatan di `after_script` tidak pernah membuat job gagal. Deploy yang ditolak tidak dicatat.
- Env yang **dinonaktifkan** admin tidak bisa di-claim maupun di-deploy lewat pipeline.

### 4. Proses latar (sweeper)

Setiap **1 menit**, server menjalankan sweeper yang:
1. **Melepas claim yang habis waktu** (alasan "habis waktu" di riwayat) dan mengirim notifikasi "env sekarang kosong" ke Teams.
2. **Mengirim pengingat "hampir habis"** untuk claim yang sisa waktunya ≤ 30 menit, sekali per claim.
3. **Mengirim pengingat "masih dipakai?"** untuk claim tanpa batas waktu, setiap 24 jam sejak claim dibuat (atau sejak pengingat terakhir).

Sweeper aman dijalankan di beberapa replica sekaligus, karena setiap claim hanya bisa ditandai sekali di database.

### 5. Notifikasi MS Teams

Setiap group bisa punya webhook Teams sendiri (diatur di halaman Admin). Kalau tidak ada, dipakai `TEAMS_WEBHOOK_URL`. Kalau keduanya kosong, notifikasi tidak dikirim.

| Kejadian | Kapan | Isi kartu |
|---|---|---|
| Claim | Env di-claim (web atau auto-claim CI) | Pemegang, branch, sampai kapan, keperluan, anggota |
| Dilepas | Pemegang melepas, atau admin melepas paksa | Siapa yang melepas |
| Habis waktu | Sweeper melepas claim yang habis | Env sekarang kosong |
| Hampir habis | 30 menit sebelum habis | Ajakan menambah waktu |
| Masih dipakai? | Setiap 24 jam untuk claim tanpa batas | Sejak kapan, keperluan, branch |
| Deploy | Setelah job deploy selesai | Project, ref, commit, sukses/gagal |
| Force deploy | Admin melewati claim orang lain | Pemegang claim, ref |

Setiap kartu punya tombol **Buka di Patok** ke halaman detail env, dan tombol ke pipeline kalau ada.

### 6. Login dengan GitLab

```mermaid
sequenceDiagram
    autonumber
    actor U as Pengguna
    participant B as Browser
    participant P as Patok
    participant G as GitLab (self-hosted)
    U->>B: Klik "Masuk dengan GitLab"
    B->>P: GET /auth/login
    P-->>B: Redirect ke GitLab /oauth/authorize (+ state acak di cookie)
    B->>G: Login GitLab (kalau belum) dan setujui akses read_user
    G-->>B: Redirect ke /auth/callback?code=...&state=...
    B->>P: GET /auth/callback
    P->>P: Cocokkan state (tolak kalau tidak sama)
    P->>G: Tukar code dengan access token
    P->>G: GET /api/v4/user (username, nama, avatar)
    P-->>B: Set cookie sesi (berlaku 7 hari), redirect ke dashboard
```

- Patok hanya meminta scope `read_user`, dan tidak menyimpan token GitLab setelah login.
- Status **admin** tidak disimpan di cookie. Status itu dihitung ulang di setiap request dari `ADMIN_USERS`, jadi menghapus seseorang dari daftar itu langsung berlaku.
- Semua request yang mengubah data dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF).

### 7. Siapa boleh apa

| Aksi | Siapa saja (login) | Anggota tim claim | Pemegang claim | Admin (`ADMIN_USERS`) | Pipeline (`PATOK_TOKEN`) |
|---|:-:|:-:|:-:|:-:|:-:|
| Melihat dashboard, detail, riwayat | ✓ | ✓ | ✓ | ✓ | |
| Claim env yang kosong | ✓ | ✓ | ✓ | ✓ | auto-claim |
| Deploy ke env | hanya kalau kosong | ✓ | ✓ | force | |
| Tambah waktu, lepas | | | ✓ | ✓ (lepas paksa) | |
| Ubah anggota tim | | | ✓ | ✓ | |
| Kelola env & group, aktif/nonaktif | | | | ✓ | |
| Cek deploy, catat deployment | | | | | ✓ |

### 8. Data dan jejak audit

Semua data ada di PostgreSQL; migrasi dijalankan otomatis saat server start.

| Tabel | Isi |
|---|---|
| `groups` | Project/tim (Minerva, EVA, ...) dan webhook Teams-nya |
| `environments` | Env dev, group-nya, namespace Kubernetes, URL aplikasi, aktif/nonaktif |
| `claims` | Siapa memegang env apa, branch, keperluan, anggota tim, mulai, habis (kosong = tanpa batas), kapan dan kenapa dilepas |
| `deployments` | Setiap deploy yang tercatat dari pipeline: siapa, project, ref, commit, status, force |
| `audit_log` | Jejak semua aksi: `claim`, `extend`, `release`, `update_members`, `force_deploy`, `create_env`, `update_env`, `upsert_group` |

Riwayat claim dan deploy per env bisa dilihat di halaman detail env (timeline **Aktivitas**).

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
- **Tambah preset:** tambah blok `[data-brand="nama"]` di `theme.css`, lalu daftarkan di `apps/web/src/theme/brands.ts`. Preset bawaan: Olive army (default), Biru, Teal, Jade (`#3b8b72`), Grafit. Saat Jade aktif, status "kosong" berubah dari hijau ke sian supaya tetap berbeda dari "punyamu", dan di tema terang tombol memakai jade yang sedikit lebih gelap (`#337a64`) supaya kontras teks putihnya memenuhi WCAG AA.
- **Per pengguna:** setiap orang bisa memilih mode Terang/Gelap/Sistem dan warna utama dari menu 🎨 di navbar (disimpan di browser masing-masing).
- Komponen hanya memakai warna semantik daisyUI; pemetaan status env ada di `apps/web/src/components/status.ts`: hijau = kosong, primary = punyamu, merah = dipakai, kuning = hampir habis.
- Hijau status "kosong" sengaja dibuat lebih cerah dan dingin daripada olive, supaya tetap berbeda dari "punyamu". Kalau primary diganti, jauhkan dari merah (dipakai) dan kuning (hampir habis).

![Menu tema](docs/screenshots/theme-menu.png)

## Struktur repo

```
apps/api/              Go 1.24 + Fiber v2 + pgx (Postgres); module github.com/hafidzzakky/patok/apps/api
  cmd/server/          entrypoint
  cmd/devseed/         data contoh untuk dev mode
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
Makefile, scripts/     dev mode: make dev, simulasi deploy, GitLab tiruan
```

## Menjalankan secara lokal (dev mode)

Dev mode menjalankan Patok di laptop **tanpa Kubernetes, GitLab, maupun Teams**:
- **Login** cukup mengetik username, atau memakai GitLab tiruan.
- **Notifikasi Teams** ditulis ke log terminal.
- **Pipeline** disimulasikan dengan satu perintah.

**Yang perlu terpasang:** Go 1.24+, Node 22+ dengan pnpm (`corepack enable`), Docker (untuk Postgres), dan `make`.

```bash
git clone https://github.com/hafidzzakky/patok.git
cd patok
make dev
```

Lalu buka **http://localhost:5173** dan masuk dengan username apa saja, misalnya `andi`. Username `lead` dan `andi` otomatis jadi admin, jadi halaman Admin juga bisa dicoba. Tekan **Ctrl+C** untuk berhenti.

`make dev` melakukan semua ini:
1. Menyalakan Postgres lewat `docker compose` (port 5432).
2. Mengisi **data contoh**: beberapa env sedang dipakai (citra, dimas, budi, lead), satu claim tanpa batas waktu dengan anggota tim (eka + fajar, gita), dan riwayat deploy. Langkah ini hanya berjalan kalau database masih kosong.
3. Menjalankan API di :8080 (`AUTH_MODE=dev`, `TEAMS_WEBHOOK_URL=log`) dan web Vite di :5173 dengan hot reload.

### Perintah lain

| Perintah | Kegunaan |
|---|---|
| `make dev-oauth` | Seperti `make dev`, tapi login lewat tombol **Masuk dengan GitLab** yang asli, terhubung ke GitLab tiruan di :9999 (pilih username di halamannya). Cocok untuk mencoba alur OAuth. |
| `make deploy ENV=dev-003 AS=andi` | Simulasi job deploy GitLab: cek ke Patok, "deploy", lalu catat hasilnya, sama seperti `ci/patok.yml`. Tambahkan `ARGS=--fail` untuk deploy gagal, atau `ARGS=--force` untuk force deploy (harus admin, mis. `AS=lead`). |
| `make reset-db` | Hapus semua data lokal lalu isi ulang data contoh. |
| `make seed` | Isi data contoh saja (kalau database kosong). |
| `make test` | Jalankan integration test backend (otomatis membuat database `patok_test`). |
| `make db-stop` | Matikan container Postgres (data tetap tersimpan). |
| `make build` | Build web dan binary API ke `bin/patok`. |

Contoh yang bisa langsung dicoba setelah `make dev`:

```bash
make deploy ENV=dev-003 AS=andi            # env kosong → otomatis di-claim untuk andi, deploy lanjut
make deploy ENV=dev-001 AS=andi            # dev-001 milik citra → ditolak (409)
make deploy ENV=dev-eva-002 AS=gita        # gita anggota tim claim eka → boleh deploy
make deploy ENV=dev-001 AS=lead ARGS=--force   # admin force deploy, diumumkan di "Teams" (log)
```

Notifikasi yang biasanya dikirim ke Teams muncul di terminal `make dev`, mis. `teams (dev log): 🔒 dev-003 di-claim oleh @andi`.

### Kalau port atau Postgres-nya berbeda

- **Port 5432 sudah dipakai:** `PATOK_PG_PORT=5433 make dev`.
- **Pakai Postgres sendiri tanpa Docker:** `DATABASE_URL='postgres://user:pass@localhost:5432/patok?sslmode=disable' make dev`.
- **Port API atau web lain:** `API_PORT=8081 WEB_PORT=5174 make dev`.
- **Admin lain:** `ADMIN_USERS=hafidz,lead make dev`.

Dev mode (`AUTH_MODE=dev`) dan GitLab tiruan hanya untuk laptop sendiri: siapa pun bisa masuk sebagai siapa saja. Jangan dipakai di server bersama.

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
| `TEAMS_WEBHOOK_URL` | — | Webhook default; tiap group bisa punya webhook sendiri (halaman Admin). Isi `log` untuk menulis notifikasi ke log server (dev mode) |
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
