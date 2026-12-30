# Patok

> **patok** (n.) — tanda batas yang ditancapkan untuk menandai "ini punyaku". Patok env dev sebelum deploy.

Tahu siapa yang sedang memakai environment dev (`dev-001`…`dev-005`, `dev-eva-001`…`dev-eva-005`, dan yang menyusul), supaya tidak ada yang **deploy saling timpa**. Patok bekerja sendiri: tidak terhubung ke pipeline GitLab dan tidak mengirim notifikasi ke Teams. Patok env-nya di dashboard sebelum deploy, lepas setelah selesai.

![Dashboard](docs/screenshots/dashboard-light.png)

## Cara kerjanya

```
Browser ──► Dashboard (Vite + React + TanStack Query) ──► Patok API (Go + Fiber) ──► PostgreSQL
                                                              └─► GitLab API (login OAuth, cari user & branch)
```

1. Sebelum deploy, **claim** env (atau Backend/Frontend-nya) di dashboard.
2. Orang lain melihat env itu dipakai siapa, untuk apa, dan sampai kapan; mereka bisa **antre**.
3. Selesai? **Lepas**, atau biarkan dilepas otomatis saat waktunya habis.

Patok **tidak memblokir deploy**: aturan ini disepakati tim, dan Patok yang mencatatnya. Siapa yang sedang memegang env selalu terlihat di dashboard.

Aturan claim:
- **Per service atau seluruh env.** Satu env bisa dipakai beberapa orang sekaligus selama service-nya berbeda, mis. @budi memegang `cart-svc` dan @dimas memegang `payment-svc` di `dev-003`. Claim **seluruh env** mengunci semua service; hanya bisa dibuat kalau env sedang tidak dipakai sama sekali.
- **Beberapa service sekaligus**: fitur BE yang menyentuh beberapa service (mis. `payment-svc` + `order-svc`) cukup satu claim. Semua yang dipegang satu orang di satu env jadi satu **sesi**: anggota tim sama, berakhir di jam yang sama, dan diperpanjang atau dilepas bersamaan (tiap service tetap bisa dilepas sendiri).
- **Service = project GitLab** (`minerva/backend/payment-svc`). Admin mendaftarkannya per group di halaman Admin (satu per satu, atau sekaligus lewat **Import JSON**). Service tidak wajib terdaftar untuk claim Backend.
- Claim biasa punya batas waktu (default 4 jam, maksimal 12 jam) dan **dilepas otomatis** saat habis.
- **Tanpa batas waktu**: untuk tim yang sedang intens di satu env dan tidak mau ditimpa. Env hanya lepas kalau dilepas manual oleh pemegang atau admin. Pengamannya:
  - keperluan wajib diisi, dan ditampilkan di kartu env;
  - tetap dihitung dalam batas claim per orang;
  - bisa dimatikan dengan `ALLOW_INDEFINITE_CLAIMS=false`.
- **Anggota tim**: pemegang claim bisa menambahkan username GitLab rekan setim, saat claim atau lewat halaman detail env. Anggota boleh deploy ke env itu; orang lain menunggu atau antre.
- Kartu menandai claim yang **hampir habis** (sisa ≤ 30 menit). Waktu bisa ditambah dengan tombol **+1 jam**.
- Maksimal 2 env aktif per orang per group, supaya tidak ada yang menimbun env. Beberapa service di env yang sama dihitung satu.
- Admin bisa melepas paksa claim orang lain. Semua aksi tercatat di `audit_log`.
- Env dan group disimpan di database. Env atau project baru (selain Minerva/EVA) ditambah dari halaman **Admin**, tanpa perlu deploy ulang.

Identitas yang dipakai adalah **username GitLab**: login dashboard memakai GitLab OAuth.

## Halaman

- **Foto profil**: avatar dan nama diambil dari GitLab saat login, dan diperbarui otomatis setiap hari untuk semua orang yang tampil di Patok (pemegang claim, anggota tim, antrean), termasuk akun lama yang belum login ulang. Ganti foto di GitLab akan terlihat di Patok paling lambat sehari kemudian.
- **Login**: satu tombol **Masuk dengan GitLab** (OAuth), tanpa mengetik username atau password. Kalau dibuka dari link (mis. `/env/dev-003` yang dibagikan rekan), judulnya *"Masuk untuk membuka dev-003"* dan setelah login langsung kembali ke halaman itu. Kalau login gagal (sesi kedaluwarsa, akses ditolak, GitLab tidak bisa dihubungi), muncul halaman dengan desain Patok berisi penjelasan dan tombol masuk lagi, bukan teks polos. Mode dev (`AUTH_MODE=dev`, hanya untuk lokal) menggantinya dengan kolom username.
- **Dashboard**: kartu per env, dikelompokkan per group, dengan status (kosong, punyamu, **sebagian dipakai**, dipakai, hampir habis), pemegang per service, branch, sisa waktu, dan antrean; ringkasan angka, filter group, pencarian (env, service, user, branch, tiket), dan tombol claim/extend/lepas langsung di kartu. Kalau env dipegang orang lain, tombol **Antre** muncul di kartu, dan kartu menampilkan siapa saja yang mengantre. Dialog claim mengelompokkan service jadi **Backend** dan **Frontend**; kalau Backend atau Frontend env itu dipegang orang lain, tombol **Antre** untuk jalur itu muncul di dialog.
- **Dialog claim**: pilih satu atau beberapa service sekaligus (yang sedang dipakai tidak bisa dipilih) atau seluruh env, durasi, **branch dengan saran dari GitLab** (repo service yang dipilih), keperluan, dan **anggota tim yang dicari dari GitLab** lengkap dengan avatar.
- **Detail env**: hero berisi status, pemegang (atau daftar sesi per orang: service-nya, branch, sisa waktu, **+1 jam semua** / **Lepas semua**, dan lepas per service), hitung mundur, dan aksi; ringkasan claim (berapa kali di-claim, berapa orang, claim terakhir, antrean); timeline aktivitas claim per hari yang bisa di-scroll; panel info dengan tombol salin; panel **Antrean** (urutan, siapa, untuk apa, sejak kapan; batal oleh pemiliknya atau admin); anggota tim per claim.
- **Admin** (khusus `ADMIN_USERS`): panel per group; per env: URL yang bisa diedit langsung, pemegang saat ini (per service), dan toggle aktif; **daftar service** per group (tambah/hapus, **Import JSON**, tanda **CI** untuk yang dulu terdaftar lewat pipeline, dan pilihan tipe **BE/FE/Lainnya**); dialog tambah environment dan tambah/edit group; pencarian.

Avatar di seluruh aplikasi sama dengan avatar GitLab: disimpan saat seseorang login, atau saat muncul di hasil pencarian anggota.

<details><summary>Screenshot lain</summary>

| Dark mode | Detail env |
|---|---|
| ![](docs/screenshots/dashboard-dark.png) | ![](docs/screenshots/detail.png) |
| **Claim** | **Admin** |
| ![](docs/screenshots/claim-dialog.png) | ![](docs/screenshots/admin.png) |
| **Login** | **Login gagal** |
| ![](docs/screenshots/login.png) | ![](docs/screenshots/auth-error.png) |

</details>

## Alur kerja

Bagian ini menjelaskan apa yang terjadi di balik layar, dari developer membuka dashboard sampai melepas env.

### 1. Sehari-hari sebagai developer

1. **Buka Patok** dan masuk dengan tombol **Masuk dengan GitLab**.
2. **Cari env yang kosong** di dashboard (titik hijau "Kosong"), per group (Minerva, EVA, ...).
3. **Patok env-nya**: klik **Claim**, pilih yang di-claim: **Backend** (centang service BE yang akan kamu deploy, atau biarkan kosong untuk memegang semua service BE env itu), **Frontend** (FE env itu), atau **Seluruh env**, lalu durasi (1, 2, 4, atau 8 jam, atau **tanpa batas waktu**), cari branch dan isi keperluan, lalu tambahkan **anggota tim** (dicari dari GitLab) kalau rekan setim juga akan deploy ke sana.
   - Fitur lintas service? Centang semua service-nya dalam satu claim.
   - **Frontend hanya satu per env**: kalau FE env itu sudah di-claim orang lain, kamu tidak bisa claim FE di sana (tombol Claim nonaktif) dan bisa **Antre**.
   - **Backend juga hanya satu pemegang per env**, karena service BE biasanya menjalankan migrasi database dan migrasi dari dua orang di DB yang sama bisa bentrok. Pemegang Backend boleh memegang beberapa service BE sekaligus (centang semua yang dibutuhkan, atau tambahkan lagi nanti; claim-nya digabung ke sesinya), dan anggota timnya ikut boleh deploy. Orang lain tidak bisa claim service BE apa pun di env itu dan bisa **Antre** untuk Backend. Frontend tetap bisa dipakai orang lain.
   - Env yang **sebagian dipakai** (titik biru) masih bisa di-claim untuk service lain lewat tombol **Claim service**.
4. **Deploy seperti biasa** dari GitLab, setelah env-nya kamu patok. Patok tidak terhubung ke pipeline, jadi claim dulu sebelum deploy.
5. **Perlu lebih lama?** Klik **+1 jam** sebelum habis. Kartu menandai claim yang tinggal 30 menit.
6. **Gantian dengan orang lain?** Di detail env, klik **Serahkan** dan pilih penerimanya (orang yang antre untuk claim-mu muncul paling atas). Claim langsung pindah tangan tanpa jeda, jadi Frontend atau service itu tidak bisa diserobot di antaranya.
7. **Sudah selesai?** Klik **Lepas**, supaya env langsung bisa dipakai orang lain. Kalau lupa, claim berdurasi dilepas otomatis saat waktunya habis.

### 2. Siklus hidup claim

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Kosong
    Kosong --> Dipakai: Claim
    Dipakai --> Dipakai: +1 jam / ubah anggota tim
    Dipakai --> HampirHabis: sisa ≤ 30 menit
    HampirHabis --> Dipakai: +1 jam
    HampirHabis --> Kosong: waktu habis<br/>(dilepas otomatis)
    Dipakai --> Kosong: Lepas (pemegang)<br/>atau lepas paksa (admin)
    Kosong --> Nonaktif: admin menonaktifkan
    Nonaktif --> Kosong: admin mengaktifkan
    HampirHabis: Hampir habis
```

| Aturan | Nilai default | Diatur lewat |
|---|---|---|
| Durasi claim kalau tidak dipilih | 4 jam | `DEFAULT_CLAIM_MINUTES` |
| Durasi maksimal satu claim, dan batas atas saat menambah waktu | 12 jam dari sekarang | `MAX_CLAIM_MINUTES` |
| Durasi minimal | 1 menit | — |
| Env aktif per orang per group (claim tanpa batas ikut dihitung; beberapa service di satu env dihitung satu) | 2 | `MAX_CLAIMS_PER_USER_PER_GROUP` |
| Claim tanpa batas waktu | diizinkan; keperluan wajib diisi; tidak bisa ditambah waktunya | `ALLOW_INDEFINITE_CLAIMS` |

Hal yang perlu diketahui:
- Diagram di atas berlaku untuk **setiap claim**: satu claim seluruh env, atau satu claim per service.
- **Sesi**: claim service baru milik orang yang sudah memegang service lain di env yang sama bergabung ke sesinya: anggota tim digabung, dan semua claim berdurasi diselaraskan ke jam berakhir yang paling akhir. **+1 jam** dan **Lepas** di kartu/detail berlaku untuk seluruh sesi.
- **Backend, Frontend, seluruh env.** Setiap claim punya jalur (`lane`): `be` (satu pemegang per env, boleh beberapa service), `fe` satu per env, atau seluruh env. Claim Frontend tidak wajib memilih service: kalau group env punya tepat satu service FE, Patok memakainya; kalau ada beberapa, pilih salah satu; kalau belum ada, claim tetap tercatat sebagai "Frontend". Claim Backend juga tidak wajib memilih service: tanpa centang, claim tercatat sebagai "Backend" dan memegang semua service BE env itu, termasuk yang belum terdaftar. Cocok untuk tim dengan banyak service BE. Pemegang dan anggota timnya bebas deploy service BE apa pun; pemegang tetap bisa mencentang service untuk mencatat yang dikerjakan. Orang lain tetap ditolak, karena Backend satu pemegang per env.
- **Import service (JSON)**: di halaman Admin, tiap group punya tombol **Import JSON** (tempel teks atau pilih file `.json`). Isinya daftar path project GitLab, atau objek dengan `name`/`kind`:

  ```json
  [
    "minerva/backend/payment-svc",
    "minerva/backend/cart-svc",
    { "project": "minerva/core/ledger", "kind": "be", "name": "ledger" }
  ]
  ```

  Untuk beberapa group sekaligus pakai `{"minerva": [...], "eva": [...]}`. Tanpa `kind`, tipe ditebak dari path. Service yang sudah ada tidak diduplikasi; `name`/`kind` yang diisi memperbaruinya, dan service yang tidak disebut dibiarkan. Satu entri salah membatalkan seluruh import.
- **Satu service hanya bisa punya satu claim aktif per env, Frontend hanya satu per env, dan claim seluruh env tidak bisa berdampingan dengan claim lain.** Database menjaganya dengan unique index, dan baris env dikunci saat claim dibuat, jadi kalau dua orang menekan Claim bersamaan, hanya satu yang berhasil; yang lain mendapat pesan bahwa env atau service itu baru saja di-claim orang lain.
- **Claim yang sudah lewat waktu dianggap selesai seketika**, walaupun sweeper (lihat nomor 4) belum sempat menutupnya. Dashboard sudah memperlakukan env itu sebagai kosong.
- **Pemegang** bisa menambah waktu, mengubah anggota tim, dan melepas. **Anggota tim** hanya boleh deploy. **Admin** bisa menambah waktu dan melepas paksa claim siapa pun.
- Claim tanpa batas waktu hanya berakhir kalau dilepas manual oleh pemegang atau admin.
- **Serahkan claim**: pemegang (atau admin) bisa memindahkan seluruh sesinya, atau sebagian saja, ke orang lain dalam satu langkah. Service Backend diserahkan sekaligus (semua service BE pemegang itu), karena Backend hanya boleh satu pemegang per env. Penerima mendapat sisa waktu atau durasi baru (1/2/4 jam); branch dikosongkan, tiket dan anggota tim ikut. Kalau penerima sudah memegang sesuatu di env itu, claim yang diterima bergabung ke sesinya. Batas env per orang tetap berlaku untuk penerima. Entri antrean penerima untuk target itu tertutup sendiri, dan riwayat mencatat dari siapa claim itu diserahkan.
- **Tiket**: saat claim, isi **kode tiket** (mis. `ITSM-1234`) dan, kalau ada, link-nya (task Planner: `⋯` → *Salin link ke tugas*, atau halaman ITSM). Kode tampil di kartu, detail env, dan riwayat, dan bisa diklik siapa saja untuk membuka tiketnya: ke link yang diisi, atau, kalau link kosong dan `TICKET_URL_TEMPLATE` diatur, ke halaman tiket yang dibentuk dari kodenya. Tiket bisa dicari di dashboard. Satu tiket per sesi: claim service berikutnya ikut tiket sesi itu. Claim tanpa tiket bisa dilengkapi belakangan oleh pemegangnya lewat tombol **+ Tiket** di kartu dashboard atau di detail env; admin juga bisa mengubahnya di detail env.
- **Tipe service (BE/FE)**: ditebak dari path GitLab (`.../backend/...`, `-svc`, `-api` → BE; `.../frontend/...`, `-web`, `-portal` → FE), dan bisa diubah admin. Service FE hanya bisa di-claim lewat pilihan **Frontend** (dan ikut aturan satu FE per env), service BE lewat **Backend**.

#### Antrean

Kalau Backend, Frontend, atau seluruh env yang kamu butuhkan sedang dipegang orang lain, klik **Antre**. Antrean Backend berlaku untuk env itu, bukan per service. Antrean menunjukkan urutan di kartu dan detail env; Patok tidak mengirim kabar, jadi cek dashboard. Antrean tidak memesan: siapa pun yang lebih dulu claim tetap mendapatkannya. Entri antreanmu tertutup sendiri kalau kamu meng-claim target itu, dan bisa dibatalkan kapan saja.

### 3. Proses latar (sweeper)

Setiap **1 menit**, server menjalankan sweeper yang **melepas claim yang habis waktu** (alasan "habis waktu" di riwayat).

Sweeper aman dijalankan di beberapa replica sekaligus, karena setiap claim hanya bisa ditandai sekali di database.

### 4. Login dengan GitLab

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
    B->>G: Login GitLab (kalau belum) dan setujui akses read_user + read_api
    G-->>B: Redirect ke /auth/callback?code=...&state=...
    B->>P: GET /auth/callback
    P->>P: Cocokkan state (tolak kalau tidak sama)
    P->>G: Tukar code dengan access token
    P->>G: GET /api/v4/user (username, nama, avatar)
    P->>P: Simpan profil + token (terenkripsi)
    P-->>B: Set cookie sesi (berlaku 7 hari), redirect ke halaman asal
```

- Patok meminta scope `read_user` dan `read_api`. `read_api` dipakai untuk **mencari anggota** (`/api/v4/users`) dan **branch** (`/api/v4/projects/:id/repository/branches`) atas nama pengguna, jadi hasilnya mengikuti hak akses GitLab orang itu.
- Token GitLab disimpan di tabel `gitlab_tokens`, dienkripsi AES-GCM dengan kunci turunan `SESSION_SECRET`, dan diperbarui otomatis (refresh token) saat kedaluwarsa.
- Kalau token tidak ada atau ditolak GitLab (mis. login sebelum scope `read_api` ditambahkan), pencarian jatuh ke data Patok sendiri (pengguna yang pernah login, branch dari claim sebelumnya) dan dialog menyarankan login ulang.
- Halaman asal disimpan di cookie `patok_next` saat login; hanya path internal yang diterima (bukan URL luar).
- Kegagalan login (state tidak cocok, akses ditolak, tukar token atau ambil profil gagal) ditampilkan sebagai halaman HTML bergaya Patok, lengkap dengan petunjuk untuk admin (mis. redirect URI yang harus didaftarkan).
- Status **admin** tidak disimpan di cookie. Status itu dihitung ulang di setiap request dari `ADMIN_USERS`, jadi menghapus seseorang dari daftar itu langsung berlaku.
- Semua request yang mengubah data dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF).

### 5. Siapa boleh apa

| Aksi | Siapa saja (login) | Anggota tim claim | Pemegang claim | Admin (`ADMIN_USERS`) |
|---|:-:|:-:|:-:|:-:|
| Melihat dashboard, detail, riwayat | ✓ | ✓ | ✓ | ✓ |
| Claim service/env yang kosong, antre | ✓ | ✓ | ✓ | ✓ |
| Deploy ke env (kesepakatan tim) | hanya kalau kosong | ✓ | ✓ | ✓ |
| Tambah waktu, lepas, serahkan | | | ✓ | ✓ (lepas paksa) |
| Ubah anggota tim dan tiket | | | ✓ | ✓ |
| Kelola env, group & service, aktif/nonaktif | | | | ✓ |

### 6. Data dan jejak audit

Semua data ada di PostgreSQL; migrasi dijalankan otomatis saat server start.

| Tabel | Isi |
|---|---|
| `groups` | Project/tim (Minerva, EVA, ...) |
| `environments` | Env dev, group-nya, namespace Kubernetes, URL aplikasi, aktif/nonaktif |
| `services` | Project GitLab per group (`source` = `admin`, atau `ci` untuk yang dulu terdaftar lewat pipeline), `kind` = `be`/`fe`/`other` |
| `queue` | Antrean per env, Backend (`be`), atau Frontend (`fe`): siapa, sejak kapan, kapan dibatalkan |
| `claims` | Siapa memegang env apa (jalur `lane`: seluruh env, `be` satu pemegang per env dengan satu baris per service, atau `fe` satu per env), branch, keperluan, tiket, anggota tim, mulai, habis (kosong = tanpa batas), kapan dan kenapa dilepas, dan dari/ke siapa claim diserahkan |
| `users` | Profil GitLab yang pernah dilihat (nama, avatar) untuk avatar dan pencarian cadangan |
| `gitlab_tokens` | Token OAuth GitLab per pengguna, terenkripsi |
| `deployments` | Riwayat deploy dari integrasi pipeline lama; tidak lagi ditulis atau ditampilkan |
| `audit_log` | Jejak semua aksi: `claim`, `extend`, `release`, `update_members`, `transfer`, `create_env`, `update_env`, `upsert_group`, `create_service`, `update_service`, `import_services`, `queue_join`, `queue_leave`, `update_ticket` |

Riwayat claim per env bisa dilihat di halaman detail env (timeline **Aktivitas**).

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
  internal/patok/      logika domain: claim, extend, release, antrean, serahkan, sweeper (+ integration test)
  internal/auth/       GitLab OAuth, session cookie (JWT), CSRF guard
  internal/httpapi/    route HTTP
  internal/db/         migrasi SQL (embedded, dijalankan otomatis saat start)
apps/web/              Vite + React 19 + TanStack Query v5 + React Router + Tailwind v4 + daisyUI v5
  src/pages/           Login, Dashboard, EnvDetail, Admin
  src/components/      kartu env, ornamen, dialog, toast, dll.
  src/theme/           tema terpusat (warna brand, light/dark, preset)
deploy/k8s/patok.yaml  contoh manifest Kubernetes
Dockerfile             satu image: API sekaligus menyajikan web
Makefile, scripts/     dev mode: make dev, GitLab tiruan
```

## Menjalankan secara lokal (dev mode)

Dev mode menjalankan Patok di laptop **tanpa Kubernetes maupun GitLab**: login cukup mengetik username, atau memakai GitLab tiruan.

**Yang perlu terpasang:** Go 1.24+, Node 22+ dengan pnpm (`corepack enable`), Docker (untuk Postgres), dan `make`.

```bash
git clone https://github.com/hafidzzakky/patok.git
cd patok
make dev
```

Lalu buka **http://localhost:5173** dan masuk dengan username apa saja, misalnya `andi`. Username `lead` dan `andi` otomatis jadi admin, jadi halaman Admin juga bisa dicoba. Tekan **Ctrl+C** untuk berhenti.

`make dev` melakukan semua ini:
1. Menyalakan Postgres lewat `docker compose` (port 5432).
2. Mengisi **data contoh**: service per group (`minerva/backend/payment-svc`, `cart-svc`, `order-svc`, `minerva/frontend/web-portal`, `eva/backend/ledger-service`, `eva/frontend/eva-web`), claim seluruh env (citra, lead), `dev-003` dengan Backend dipegang dimas (dua service sekaligus) dan Frontend oleh gita, Backend `dev-005` dipegang budi tanpa memilih service, satu claim tanpa batas dengan anggota tim (eka + fajar, gita), dan profil pengguna. Langkah ini hanya berjalan kalau database masih kosong.
3. Menjalankan API di :8080 (`AUTH_MODE=dev`) dan web Vite di :5173 dengan hot reload.

### Perintah lain

| Perintah | Kegunaan |
|---|---|
| `make dev-oauth` | Seperti `make dev`, tapi login lewat tombol **Masuk dengan GitLab** yang asli, terhubung ke GitLab tiruan di :9999 (pilih username di halamannya). GitLab tiruan juga melayani pencarian user, branch, dan avatar. Cocok untuk mencoba alur OAuth dan pencarian. |
| `make reset-db` | Hapus semua data lokal lalu isi ulang data contoh. |
| `make seed` | Isi data contoh saja (kalau database kosong). |
| `make test` | Jalankan integration test backend (otomatis membuat database `patok_test`). |
| `make db-stop` | Matikan container Postgres (data tetap tersimpan). |
| `make build` | Build web dan binary API ke `bin/patok`. |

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
| `PUBLIC_URL` | `http://localhost:8080` | URL publik; dipakai untuk callback OAuth |
| `AUTH_MODE` | `gitlab` | `gitlab` atau `dev` (**jangan dipakai di server bersama**) |
| `GITLAB_URL` | — | URL GitLab self-hosted, mis. `https://gitlab.kantor.internal` |
| `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` | — | Dari GitLab → Admin → Applications (scope `read_user` + `read_api`, callback `PUBLIC_URL/auth/callback`) |
| `SESSION_SECRET` | — | String acak panjang (`openssl rand -hex 32`). Juga kunci enkripsi token GitLab; kalau diganti, semua orang perlu login ulang agar pencarian GitLab jalan lagi |
| `ADMIN_USERS` | — | Username GitLab dipisah koma; boleh lepas paksa, serahkan claim orang lain, kelola env |
| `DEFAULT_CLAIM_MINUTES` / `MAX_CLAIM_MINUTES` | `240` / `720` | |
| `MAX_CLAIMS_PER_USER_PER_GROUP` | `2` | |
| `ALLOW_INDEFINITE_CLAIMS` | `true` | Izinkan claim tanpa batas waktu |
| `TICKET_URL_TEMPLATE` | — | Link tiket dari kodenya, mis. `https://itsm.kantor.internal/browse/{code}`. Kalau diisi, kode tiket tanpa link tetap bisa diklik |
| `TZ` | — | Set `Asia/Jakarta` supaya jam di pesan sesuai WIB |
| `WEB_DIR` | — | Folder hasil build web (sudah diset di Docker image) |

## Pindah dari Env Lock

Aplikasi ini sebelumnya bernama **Env Lock**, dan repo-nya `hafidzzakky/hantam`. Yang lama tetap jalan:

- Repo GitHub sekarang **`hafidzzakky/patok`**. Link, clone, dan PR lama di `hafidzzakky/hantam` dialihkan otomatis oleh GitHub. Untuk clone yang sudah ada, perbarui remote-nya:
  ```bash
  git remote set-url origin https://github.com/hafidzzakky/patok.git
  ```
- Path module Go berganti menjadi `github.com/hafidzzakky/patok/apps/api`.

- Annotation namespace Kubernetes kini `patok/*` (sebelumnya `envlock/*`).
- Cookie sesi berganti nama, jadi semua orang perlu login ulang sekali setelah deploy versi ini.
- Header CSRF lama (`X-Requested-With: envlock`) masih diterima, supaya tab yang terbuka sebelum deploy tidak error; bisa dihapus di rilis berikutnya.
- Pilihan tema per pengguna (mode dan warna) dibaca dari kunci lama bila belum ada yang baru.

## Pembaruan: claim per service

- **Tambahkan scope `read_api`** di OAuth application GitLab, lalu semua orang **login ulang sekali**. Sebelum itu, pencarian anggota dan branch tetap jalan dari data Patok sendiri.
- Migrasi `0004` berjalan otomatis: claim yang sudah ada menjadi claim **seluruh env**, jadi perilakunya tidak berubah.

## Memasang di GitLab (self-hosted)

1. **Buat OAuth application** di GitLab (Admin Area → Applications, atau di group): scope `read_user` dan `read_api`, redirect URI `https://<patok-host>/auth/callback`. Centang **Trusted** supaya GitLab melewati halaman persetujuan, sehingga login cukup satu klik. Isi `GITLAB_CLIENT_ID` dan `GITLAB_CLIENT_SECRET` dari aplikasi ini, dengan `AUTH_MODE=gitlab` (default).
2. **Deploy** image ini ke cluster (lihat `deploy/k8s/patok.yaml`) dengan Postgres yang sudah ada.

Patok tidak butuh apa pun di repo aplikasi: tidak ada template CI, token pipeline, atau webhook GitLab.

## Integrasi pipeline dan Teams dihapus

Patok tidak lagi mengirim notifikasi ke MS Teams dan tidak lagi menerima panggilan dari pipeline GitLab maupun webhook MR. Yang dihapus:

- Endpoint `/ci/check`, `/ci/deployments` (auto-claim dan penolakan deploy) dan `/webhooks/gitlab` (lepas otomatis saat MR di-merge), beserta template `ci/patok.yml` dan `ci/envlock.yml`.
- Semua notifikasi Teams: claim, lepas, habis waktu, pengingat, deploy, force deploy, giliran antrean, serahkan, MR di-merge. Webhook Teams per group ikut dihapus dari database (migrasi `0013`).
- Tampilan yang bergantung pada data deploy: deploy terakhir di kartu, **Versi yang jalan**, statistik deploy, dan deploy di timeline aktivitas.
- Variabel `CI_TOKEN`, `TEAMS_WEBHOOK_URL`, `GITLAB_WEBHOOK_SECRET`, `REMINDER_BEFORE_MINUTES`, `INDEFINITE_REMINDER_HOURS`, `BASE_BRANCHES` tidak dipakai lagi dan boleh dihapus dari secret/manifest.

**Yang perlu dilakukan di GitLab:** di setiap repo, hapus `include` ke `ci/patok.yml` (atau `ci/envlock.yml`) dan `extends: .patok-deploy` dari job deploy; hapus variable `PATOK_URL`, `PATOK_TOKEN`, `PATOK_FORCE`, `PATOK_ANNOTATE_NS`, `PATOK_NAMESPACE`; dan hapus webhook `…/webhooks/gitlab` di Settings → Webhooks. Pipeline yang belum dibersihkan akan gagal memanggil Patok (endpoint-nya sudah tidak ada). Template itu juga memasang `resource_group: $TARGET_ENV` supaya dua pipeline tidak deploy ke env yang sama bersamaan; kalau masih butuh, tulis `resource_group` itu langsung di job deploy.

Riwayat deploy lama tetap tersimpan di tabel `deployments`, tetapi tidak ditampilkan lagi.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/api/me`, `/api/groups`, `/api/environments[?group=]`, `/api/environments/:name[/history]` | session |
| POST | `/api/environments/:name/claim` `{serviceId, durationMinutes, branch, purpose, ticket, ticketUrl, members}` (satu service) | session |
| POST | `/api/environments/:name/claim` `{wholeEnv: true, indefinite: true, purpose}` (seluruh env, tanpa batas) | session |
| POST | `/api/environments/:name/claim` `{serviceIds: [1, 2], durationMinutes, branch}` (beberapa service, satu sesi) | session |
| POST | `/api/environments/:name/claim` `{lane: "fe", serviceId?, durationMinutes, branch}` (Frontend, satu per env; `lane: "be"` untuk service BE) | session |
| POST | `/api/environments/:name/session/extend` `{durationMinutes, holder?}` · `/session/release` `{holder?}` | session (pemilik/admin) |
| POST | `/api/environments/:name/session/transfer` `{to, holder?, claimIds?, durationMinutes}` (0 = sisa waktu) | session (pemilik/admin) |
| PUT | `/api/environments/:name/session/members` `{members, holder?}` · `/session/ticket` `{ticket, ticketUrl, holder?}` | session (pemilik/admin) |
| POST | `/api/claims/:id/extend` `{durationMinutes}` · `/api/claims/:id/release` (satu claim saja) | session (pemilik/admin) |
| PUT | `/api/claims/:id/members` `{members: ["budi"]}` | session (pemilik/admin) |
| POST | `/api/environments/:name/queue` `{lane: "be"}`, `{lane: "fe"}`, atau `{wholeEnv: true}` (`{serviceId}` lama otomatis jadi jalur service itu) · DELETE `/api/queue/:id` | session (batal: pemilik/admin) |
| GET | `/api/services?group=`, `/api/users` | session |
| GET | `/api/gitlab/users?search=`, `/api/gitlab/branches?project=&search=` → `{items, source: "gitlab"\|"patok", needsRelogin}` | session |
| PUT/POST/PATCH/DELETE | `/api/admin/groups/:slug`, `/api/admin/environments[/:name]`, `/api/admin/services[/:id]` (PATCH `{name?, kind?}`) | session admin |
| POST | `/api/admin/services/import` `{"<group>": ["path/project", {project, name?, kind?}]}` → status per service (`created`/`updated`/`unchanged`) | session admin |

Request `POST/PUT/PATCH` dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF; sudah ditangani `apps/web/src/api/client.ts`).

## Rencana berikutnya

- Panel **Claim-ku** lintas env dan statistik pemakaian env.
- Integrasi penuh dengan Planner lewat Microsoft Graph (pilih task dari daftar, judul & status task tampil di Patok). Butuh app registration di Microsoft Entra ID dengan izin `Tasks.ReadWrite` dan persetujuan admin tenant.
- Sinkronisasi daftar env dari label namespace Kubernetes.
- Ephemeral environment per merge request.
