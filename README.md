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

| Situasi saat pipeline project `CI_PROJECT_PATH` deploy ke `TARGET_ENV` | Hasil |
|---|---|
| Service itu belum dipakai siapa pun di env tersebut | **Otomatis di-claim** untuk `GITLAB_USER_LOGIN` (default 4 jam), hanya untuk service itu; deploy lanjut |
| Service itu dipegang orang yang sama, atau kamu **anggota tim** di claim itu | Deploy lanjut |
| Service itu dipegang orang lain | **Job gagal**: *"dev-002 (cart-svc) sedang dipakai @andi (feat/promo-banner) sampai 18:45"* |
| Seluruh env dipegang orang lain | **Job gagal**: *"dev-001 sedang dipakai @citra (feat/onboarding-v2) sampai 18:45"* |
| `PATOK_FORCE=true` oleh admin | Deploy lanjut, tercatat di audit log + diumumkan di Teams |

Aturan claim:
- **Per service atau seluruh env.** Satu env bisa dipakai beberapa orang sekaligus selama service-nya berbeda, mis. @budi memegang `cart-svc` dan @dimas memegang `payment-svc` di `dev-003`. Claim **seluruh env** mengunci semua service; hanya bisa dibuat kalau env sedang tidak dipakai sama sekali.
- **Beberapa service sekaligus**: fitur BE yang menyentuh beberapa service (mis. `payment-svc` + `order-svc`) cukup satu claim. Semua yang dipegang satu orang di satu env jadi satu **sesi**: anggota tim sama, berakhir di jam yang sama, dan diperpanjang atau dilepas bersamaan (tiap service tetap bisa dilepas sendiri). Deploy service lain lewat pipeline ikut bergabung ke sesi itu.
- **Service = project GitLab** (`minerva/backend/payment-svc`). Admin mendaftarkannya per group di halaman Admin (satu per satu, atau sekaligus lewat **Import JSON**), atau service **terdaftar otomatis** saat project itu pertama kali di-deploy lewat pipeline. Service tidak wajib terdaftar untuk claim Backend.
- Claim biasa punya batas waktu (default 4 jam, maksimal 12 jam) dan **dilepas otomatis** saat habis.
- **Tanpa batas waktu**: untuk tim yang sedang intens di satu env dan tidak mau ditimpa. Env hanya lepas kalau dilepas manual oleh pemegang atau admin. Pengamannya:
  - keperluan wajib diisi, dan ditampilkan ke siapa pun yang pipeline-nya ditolak;
  - pengingat "masih dipakai?" ke Teams setiap 24 jam;
  - tetap dihitung dalam batas claim per orang;
  - bisa dimatikan dengan `ALLOW_INDEFINITE_CLAIMS=false`.
- **Anggota tim**: pemegang claim bisa menambahkan username GitLab rekan setim, saat claim atau lewat halaman detail env. Anggota boleh deploy ke env itu; orang lain tetap ditolak.
- Pengingat ke Teams dikirim 30 menit sebelum habis. Waktu bisa ditambah dengan tombol **+1 jam**.
- Maksimal 2 env aktif per orang per group, supaya tidak ada yang menimbun env. Beberapa service di env yang sama dihitung satu.
- Admin bisa melepas paksa claim orang lain. Semua aksi tercatat di `audit_log`.
- Env dan group disimpan di database. Env atau project baru (selain Minerva/EVA) ditambah dari halaman **Admin**, tanpa perlu deploy ulang.

Identitas yang dipakai adalah **username GitLab**: login dashboard memakai GitLab OAuth, dan pipeline mengirim `GITLAB_USER_LOGIN`. Karena sama, tidak perlu mapping user.

## Halaman

- **Foto profil**: avatar dan nama diambil dari GitLab saat login, dan diperbarui otomatis setiap hari untuk semua orang yang tampil di Patok (pemegang claim, anggota tim, antrean, deploy), termasuk akun lama yang belum login ulang atau hanya pernah deploy lewat CI. Ganti foto di GitLab akan terlihat di Patok paling lambat sehari kemudian.
- **Login**: satu tombol **Masuk dengan GitLab** (OAuth), tanpa mengetik username atau password. Kalau dibuka dari link (mis. `/env/dev-003` dari Teams), judulnya *"Masuk untuk membuka dev-003"* dan setelah login langsung kembali ke halaman itu. Kalau login gagal (sesi kedaluwarsa, akses ditolak, GitLab tidak bisa dihubungi), muncul halaman dengan desain Patok berisi penjelasan dan tombol masuk lagi, bukan teks polos. Mode dev (`AUTH_MODE=dev`, hanya untuk lokal) menggantinya dengan kolom username.
- **Dashboard**: kartu per env, dikelompokkan per group, dengan status (kosong, punyamu, **sebagian dipakai**, dipakai, hampir habis), pemegang per service, branch, sisa waktu, deploy terakhir, dan peringatan kalau ada service yang tertinggal di branch fitur; ringkasan angka, filter group, pencarian (env, service, user, branch, termasuk **branch yang sedang jalan**, mis. "di env mana `feat/refund` sudah ter-deploy?"), dan tombol claim/extend/lepas langsung di kartu. Kalau env dipegang orang lain, tombol **Antre** muncul di kartu, dan kartu menampilkan siapa saja yang mengantre. Dialog claim mengelompokkan service jadi **Backend** dan **Frontend**; kalau Backend atau Frontend env itu dipegang orang lain, tombol **Antre** untuk jalur itu muncul di dialog.
- **Dialog claim**: pilih satu atau beberapa service sekaligus (yang sedang dipakai tidak bisa dipilih) atau seluruh env, durasi, **branch dengan saran dari GitLab** (repo service yang dipilih), keperluan, dan **anggota tim yang dicari dari GitLab** lengkap dengan avatar.
- **Detail env**: hero berisi status, pemegang (atau daftar sesi per orang: service-nya, branch, sisa waktu, **+1 jam semua** / **Lepas semua**, dan lepas per service), hitung mundur, dan aksi; ringkasan deploy dan claim; **Versi yang jalan**: per service, branch dan commit dari deploy sukses terakhir, siapa yang deploy, dan siapa yang memegangnya sekarang, ditandai **Belum dikembalikan** kalau masih di branch fitur padahal claim-nya sudah selesai; timeline aktivitas per hari yang bisa difilter dan di-scroll; panel info dengan tombol salin; panel **Antrean** (urutan, siapa, service apa, sejak kapan; batal oleh pemiliknya atau admin); anggota tim per claim. Tiap service di **Versi yang jalan** diberi label **BE**/**FE**.
- **Admin** (khusus `ADMIN_USERS`): panel per group dengan status webhook Teams; per env: URL yang bisa diedit langsung, pemegang saat ini (per service), dan toggle aktif; **daftar service** per group (tambah/hapus, tanda **CI** untuk yang terdaftar otomatis, dan pilihan tipe **BE/FE/Lainnya**); dialog tambah environment dan tambah/edit group; pencarian.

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

Bagian ini menjelaskan apa yang terjadi di balik layar, dari developer membuka dashboard sampai pipeline men-deploy.

### 1. Sehari-hari sebagai developer

1. **Buka Patok** dan masuk dengan tombol **Masuk dengan GitLab**.
2. **Cari env yang kosong** di dashboard (titik hijau "Kosong"), per group (Minerva, EVA, ...).
3. **Patok env-nya**: klik **Claim**, pilih yang di-claim: **Backend** (centang service BE yang akan kamu deploy, atau biarkan kosong untuk memegang semua service BE env itu), **Frontend** (FE env itu), atau **Seluruh env**, lalu durasi (1, 2, 4, atau 8 jam, atau **tanpa batas waktu**), cari branch dan isi keperluan, lalu tambahkan **anggota tim** (dicari dari GitLab) kalau rekan setim juga akan deploy ke sana.
   - Fitur lintas service? Centang semua service-nya dalam satu claim.
   - **Frontend hanya satu per env**: kalau FE env itu sudah di-claim orang lain, kamu tidak bisa claim FE di sana (tombol Claim nonaktif) dan bisa **Antre**.
   - **Backend juga hanya satu pemegang per env**, karena service BE biasanya menjalankan migrasi database dan migrasi dari dua orang di DB yang sama bisa bentrok. Pemegang Backend boleh memegang beberapa service BE sekaligus (centang semua yang dibutuhkan, atau tambahkan lagi nanti; claim-nya digabung ke sesinya), dan anggota timnya ikut boleh deploy. Orang lain tidak bisa claim service BE apa pun di env itu (termasuk auto-claim CI) dan bisa **Antre** untuk Backend. Frontend tetap bisa dipakai orang lain.
   - Env yang **sebagian dipakai** (titik biru) masih bisa di-claim untuk service lain lewat tombol **Claim service**.
   - Developer FE: buka **Versi yang jalan** di detail env untuk melihat branch BE apa yang sedang jalan di sana sebelum testing.
4. **Deploy seperti biasa** dari GitLab. Job deploy memanggil Patok dulu; karena service-nya sudah kamu patok, deploy jalan.
   - Kalau token Patok tidak bisa dipasang di job deploy, cukup claim **manual** dari web seperti langkah 3; template CI hanya pelengkap.
   - Langsung deploy tanpa claim juga boleh: kalau service itu belum dipakai di env tersebut, pipeline **otomatis mematok** service itu untukmu.
5. **Perlu lebih lama?** Klik **+1 jam** sebelum habis. Patok mengirim pengingat ke Teams 30 menit sebelumnya.
6. **Gantian dengan orang lain?** Di detail env, klik **Serahkan** dan pilih penerimanya (orang yang antre untuk claim-mu muncul paling atas). Claim langsung pindah tangan tanpa jeda, jadi Frontend atau service itu tidak bisa diserobot di antaranya.
7. **Sudah selesai?** Klik **Lepas**, supaya env langsung bisa dipakai orang lain. Kalau lupa, claim berdurasi dilepas otomatis saat waktunya habis.

### 2. Siklus hidup claim

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Kosong
    Kosong --> Dipakai: Claim (web) atau<br/>deploy pertama (CI auto-claim service)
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
| Env aktif per orang per group (claim tanpa batas ikut dihitung; beberapa service di satu env dihitung satu) | 2 | `MAX_CLAIMS_PER_USER_PER_GROUP` |
| Pengingat sebelum habis | 30 menit sebelumnya, sekali per claim (di-reset kalau waktu ditambah) | `REMINDER_BEFORE_MINUTES` |
| Claim tanpa batas waktu | diizinkan; keperluan wajib diisi; pengingat setiap 24 jam; tidak bisa ditambah waktunya | `ALLOW_INDEFINITE_CLAIMS`, `INDEFINITE_REMINDER_HOURS` |

Hal yang perlu diketahui:
- Diagram di atas berlaku untuk **setiap claim**: satu claim seluruh env, atau satu claim per service.
- **Sesi**: claim service baru milik orang yang sudah memegang service lain di env yang sama (dari web maupun auto-claim CI) bergabung ke sesinya: anggota tim digabung, dan semua claim berdurasi diselaraskan ke jam berakhir yang paling akhir. **+1 jam** dan **Lepas** di kartu/detail berlaku untuk seluruh sesi, dengan satu notifikasi Teams.
- **Backend, Frontend, seluruh env.** Setiap claim punya jalur (`lane`): `be` (satu pemegang per env, boleh beberapa service), `fe` satu per env, atau seluruh env. Claim Frontend tidak wajib memilih service: kalau group env punya tepat satu service FE, Patok memakainya; kalau ada beberapa, pilih salah satu; kalau belum ada, claim tetap tercatat sebagai "Frontend". Claim Backend juga tidak wajib memilih service: tanpa centang, claim tercatat sebagai "Backend" dan memegang semua service BE env itu, termasuk yang belum terdaftar. Cocok untuk tim dengan banyak service BE. Pemegang dan anggota timnya bebas deploy service BE apa pun; deploy pemegang dari pipeline ikut mendaftarkan dan mencatat service-nya di sesi. Orang lain tetap ditolak, karena Backend satu pemegang per env.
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
- **Claim yang sudah lewat waktu dianggap selesai seketika**, walaupun sweeper (lihat nomor 4) belum sempat menutupnya. Dashboard dan pipeline sudah memperlakukan env itu sebagai kosong.
- **Pemegang** bisa menambah waktu, mengubah anggota tim, dan melepas. **Anggota tim** hanya boleh deploy. **Admin** bisa menambah waktu dan melepas paksa claim siapa pun.
- Claim tanpa batas waktu hanya berakhir kalau dilepas manual oleh pemegang atau admin.
- **Serahkan claim**: pemegang (atau admin) bisa memindahkan seluruh sesinya, atau sebagian saja, ke orang lain dalam satu langkah. Service Backend diserahkan sekaligus (semua service BE pemegang itu), karena Backend hanya boleh satu pemegang per env. Penerima mendapat sisa waktu atau durasi baru (1/2/4 jam); branch dikosongkan, tiket dan anggota tim ikut. Kalau penerima sudah memegang sesuatu di env itu, claim yang diterima bergabung ke sesinya. Batas env per orang tetap berlaku untuk penerima. Antrean tidak dikabari karena target tidak pernah kosong, dan entri antrean penerima untuk target itu tertutup sendiri. Riwayat dan Teams mencatat *"🤝 @gita menyerahkan dev-003 (web-portal) ke @hana"*.
- **Dilepas otomatis saat MR di-merge**: kalau webhook GitLab dipasang (lihat [Memasang di GitLab](#memasang-di-gitlab-self-hosted)), claim service yang branch-nya sama dengan source branch MR yang baru di-merge langsung dilepas (alasan "MR di-merge" di riwayat), tanpa menunggu habis waktu.
- **Tiket**: saat claim, isi **kode tiket** (mis. `ITSM-1234`) dan, kalau ada, link-nya (task Planner: `⋯` → *Salin link ke tugas*, atau halaman ITSM). Kode tampil di kartu, detail env, riwayat, dan notifikasi Teams, dan bisa diklik siapa saja untuk membuka tiketnya: ke link yang diisi, atau, kalau link kosong dan `TICKET_URL_TEMPLATE` diatur, ke halaman tiket yang dibentuk dari kodenya. Tiket bisa dicari di dashboard. Satu tiket per sesi: claim service berikutnya (termasuk auto-claim CI) ikut tiket sesi itu. Claim tanpa tiket (mis. auto-claim dari pipeline) bisa dilengkapi belakangan oleh pemegangnya lewat tombol **+ Tiket** di kartu dashboard atau di detail env; admin juga bisa mengubahnya di detail env.
- **Tipe service (BE/FE)**: ditebak dari path GitLab (`.../backend/...`, `-svc`, `-api` → BE; `.../frontend/...`, `-web`, `-portal` → FE), dan bisa diubah admin. Service FE hanya bisa di-claim lewat pilihan **Frontend** (dan ikut aturan satu FE per env, termasuk auto-claim CI), service BE lewat **Backend**.

#### Antrean

Kalau Backend, Frontend, atau seluruh env yang kamu butuhkan sedang dipegang orang lain, klik **Antre**. Antrean Backend berlaku untuk env itu, bukan per service: kamu dikabari saat Backend env itu kosong. Saat dilepas (manual, habis waktu, atau MR di-merge), orang **pertama** di antrean dikabari di Teams (*"🔔 @budi, dev-001 sudah kosong dan kamu antrean pertama"*) dan punya **giliran 15 menit**; kalau belum di-claim, orang berikutnya dikabari. Antrean hanya memberi kabar, tidak memesan: siapa pun yang lebih dulu claim tetap mendapatkannya. Entri antreanmu tertutup sendiri kalau kamu meng-claim target itu, dan bisa dibatalkan kapan saja.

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
    P->>P: Cari service dari project (daftarkan otomatis kalau baru)
    alt A · Service belum dipakai di env ini
        P->>P: A1. Auto-claim service untuk developer (durasi default)
        P->>T: A2. "dev-003 (payment-svc) di-claim oleh @dev"
        P-->>GL: A3. 200 allowed (auto_claimed)
    else B · Service atau seluruh env milik developer atau timnya
        P-->>GL: B1. 200 allowed (owned)
    else C · Service atau seluruh env milik orang lain
        P-->>GL: C1. 409 "dev-003 (payment-svc) sedang dipakai @citra (...) sampai 18:45"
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
| **A** | Service itu belum dipakai di env ini, dan seluruh env tidak sedang di-claim | Patok membuat claim **untuk service itu** atas nama developer (durasi default) dan mengabari Teams. Deploy lanjut. Service lain di env yang sama tetap bisa dipakai orang lain. |
| **B** | Service itu (atau seluruh env) sudah dipatok developer itu sendiri, atau dia anggota tim di claim tersebut | Tidak ada perubahan; Patok hanya mengizinkan. Deploy lanjut. |
| **C** | Service itu, atau seluruh env, dipatok orang lain | Job gagal dengan pesan siapa pemegangnya dan sampai kapan. Tidak ada yang di-deploy. |
| **D** | Dipatok orang lain, tapi admin memakai `PATOK_FORCE=true` | Dicatat di audit log dan diumumkan di Teams; claim tetap milik pemegangnya. Deploy lanjut. |

- Auto-claim untuk developer yang sudah memegang service lain di env itu **bergabung ke sesinya** (jam berakhir dan anggota tim sama).
- Service ditentukan dari `CI_PROJECT_PATH` (sudah dikirim template). Project yang belum terdaftar otomatis jadi service baru di group env tersebut (tanda **CI** di halaman Admin). Kalau project tidak dikirim, pengecekan berlaku untuk seluruh env seperti sebelumnya.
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
4. **Memproses antrean**: mengabari orang pertama yang menunggu service/env yang kosong, atau orang berikutnya kalau giliran 15 menit sebelumnya lewat.

Sweeper aman dijalankan di beberapa replica sekaligus, karena setiap claim hanya bisa ditandai sekali di database.

### 5. Notifikasi MS Teams

Setiap group bisa punya webhook Teams sendiri (diatur di halaman Admin). Kalau tidak ada, dipakai `TEAMS_WEBHOOK_URL`. Kalau keduanya kosong, notifikasi tidak dikirim. Cara memasangnya: [Tutorial: mengaktifkan notifikasi Teams](#tutorial-mengaktifkan-notifikasi-teams).

| Kejadian | Kapan | Isi kartu |
|---|---|---|
| Claim | Env di-claim (web atau auto-claim CI) | Pemegang, branch, sampai kapan, keperluan, anggota, kode tiket + tombol **Buka tiket** |
| Dilepas | Pemegang melepas, atau admin melepas paksa | Siapa yang melepas |
| Habis waktu | Sweeper melepas claim yang habis | Env sekarang kosong |
| Hampir habis | 30 menit sebelum habis | Ajakan menambah waktu |
| Masih dipakai? | Setiap 24 jam untuk claim tanpa batas | Sejak kapan, keperluan, branch |
| Deploy | Setelah job deploy selesai | Project, ref, commit, sukses/gagal |
| Force deploy | Admin melewati claim orang lain | Pemegang claim, ref |
| Giliran antrean | Service/env yang diantre kosong | Mention orang pertama di antrean, giliran 15 menit |
| MR di-merge | Webhook GitLab: MR yang branch-nya sedang di-claim di-merge | Service yang dilepas, pemegang, siapa yang merge, tombol **Lihat MR** |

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
- Kalau token tidak ada atau ditolak GitLab (mis. login sebelum scope `read_api` ditambahkan), pencarian jatuh ke data Patok sendiri (pengguna yang pernah login, branch dari deploy dan claim sebelumnya) dan dialog menyarankan login ulang.
- Halaman asal disimpan di cookie `patok_next` saat login; hanya path internal yang diterima (bukan URL luar).
- Kegagalan login (state tidak cocok, akses ditolak, tukar token atau ambil profil gagal) ditampilkan sebagai halaman HTML bergaya Patok, lengkap dengan petunjuk untuk admin (mis. redirect URI yang harus didaftarkan).
- Status **admin** tidak disimpan di cookie. Status itu dihitung ulang di setiap request dari `ADMIN_USERS`, jadi menghapus seseorang dari daftar itu langsung berlaku.
- Semua request yang mengubah data dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF).

### 7. Siapa boleh apa

| Aksi | Siapa saja (login) | Anggota tim claim | Pemegang claim | Admin (`ADMIN_USERS`) | Pipeline (`PATOK_TOKEN`) |
|---|:-:|:-:|:-:|:-:|:-:|
| Melihat dashboard, detail, riwayat | ✓ | ✓ | ✓ | ✓ | |
| Claim service/env yang kosong | ✓ | ✓ | ✓ | ✓ | auto-claim service |
| Deploy ke env | hanya kalau service-nya kosong | ✓ | ✓ | force | |
| Tambah waktu, lepas | | | ✓ | ✓ (lepas paksa) | |
| Ubah anggota tim | | | ✓ | ✓ | |
| Kelola env, group & service, aktif/nonaktif | | | | ✓ | daftar service otomatis |
| Cek deploy, catat deployment | | | | | ✓ |

### 8. Data dan jejak audit

Semua data ada di PostgreSQL; migrasi dijalankan otomatis saat server start.

| Tabel | Isi |
|---|---|
| `groups` | Project/tim (Minerva, EVA, ...) dan webhook Teams-nya |
| `environments` | Env dev, group-nya, namespace Kubernetes, URL aplikasi, aktif/nonaktif |
| `services` | Project GitLab per group (`source` = `admin`, atau `ci` kalau terdaftar otomatis), `kind` = `be`/`fe`/`other` |
| `queue` | Antrean per env, Backend (`be`), atau Frontend (`fe`): siapa, sejak kapan, kapan dikabari atau dibatalkan |
| `claims` | Siapa memegang env apa (jalur `lane`: seluruh env, `be` satu pemegang per env dengan satu baris per service, atau `fe` satu per env), branch, keperluan, tiket, anggota tim, mulai, habis (kosong = tanpa batas), kapan dan kenapa dilepas, dan dari/ke siapa claim diserahkan |
| `users` | Profil GitLab yang pernah dilihat (nama, avatar) untuk avatar dan pencarian cadangan |
| `gitlab_tokens` | Token OAuth GitLab per pengguna, terenkripsi |
| `deployments` | Setiap deploy yang tercatat dari pipeline: siapa, project, ref, commit, status, force |
| `audit_log` | Jejak semua aksi: `claim`, `extend`, `release`, `update_members`, `force_deploy`, `create_env`, `update_env`, `upsert_group`, `update_service`, `queue_join`, `queue_leave`, `update_ticket` |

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
2. Mengisi **data contoh**: service per group (`minerva/backend/payment-svc`, `cart-svc`, `order-svc`, `minerva/frontend/web-portal`, `eva/backend/ledger-service`, `eva/frontend/eva-web`), claim seluruh env (citra, lead), `dev-003` dengan Backend dipegang dimas (dua service sekaligus) dan Frontend oleh gita, auto-claim CI budi di `dev-005`, `dev-002` yang kosong tapi `payment-svc`-nya masih di branch fitur, satu claim tanpa batas dengan anggota tim (eka + fajar, gita), profil pengguna, dan riwayat deploy. Langkah ini hanya berjalan kalau database masih kosong.
3. Menjalankan API di :8080 (`AUTH_MODE=dev`, `TEAMS_WEBHOOK_URL=log`) dan web Vite di :5173 dengan hot reload.

### Perintah lain

| Perintah | Kegunaan |
|---|---|
| `make dev-oauth` | Seperti `make dev`, tapi login lewat tombol **Masuk dengan GitLab** yang asli, terhubung ke GitLab tiruan di :9999 (pilih username di halamannya). GitLab tiruan juga melayani pencarian user, branch, dan avatar. Cocok untuk mencoba alur OAuth dan pencarian. |
| `make deploy ENV=dev-003 AS=andi` | Simulasi job deploy GitLab: cek ke Patok, "deploy", lalu catat hasilnya, sama seperti `ci/patok.yml`. Project (= service) diatur dengan `PROJECT=minerva/backend/cart-svc`. Tambahkan `ARGS=--fail` untuk deploy gagal, atau `ARGS=--force` untuk force deploy (harus admin, mis. `AS=lead`). |
| `make merge BRANCH=feat/x PROJECT=minerva/backend/cart-svc` | Simulasi webhook GitLab "MR di-merge": claim service dengan branch itu langsung dilepas dan orang di antrean dikabari. `AS=lead` mengatur siapa yang merge. |
| `make reset-db` | Hapus semua data lokal lalu isi ulang data contoh. |
| `make seed` | Isi data contoh saja (kalau database kosong). |
| `make test` | Jalankan integration test backend (otomatis membuat database `patok_test`). |
| `make db-stop` | Matikan container Postgres (data tetap tersimpan). |
| `make build` | Build web dan binary API ke `bin/patok`. |

Contoh yang bisa langsung dicoba setelah `make dev`:

```bash
make deploy ENV=dev-004 AS=andi            # env kosong → service otomatis di-claim untuk andi, deploy lanjut
make deploy ENV=dev-003 AS=andi PROJECT=minerva/backend/cart-svc     # Backend dev-003 dipegang dimas → ditolak (409), BE satu pemegang per env
make deploy ENV=dev-003 AS=dimas PROJECT=minerva/backend/cart-svc    # dimas pemegang Backend → service lain ikut di-claim, boleh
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
| `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` | — | Dari GitLab → Admin → Applications (scope `read_user` + `read_api`, callback `PUBLIC_URL/auth/callback`) |
| `SESSION_SECRET` | — | String acak panjang (`openssl rand -hex 32`). Juga kunci enkripsi token GitLab; kalau diganti, semua orang perlu login ulang agar pencarian GitLab jalan lagi |
| `CI_TOKEN` | — | Token yang dikirim pipeline; simpan juga sebagai `PATOK_TOKEN` di GitLab |
| `ADMIN_USERS` | — | Username GitLab dipisah koma; boleh force deploy, lepas paksa, kelola env |
| `TEAMS_WEBHOOK_URL` | — | Webhook default; tiap group bisa punya webhook sendiri (halaman Admin). Isi `log` untuk menulis notifikasi ke log server (dev mode) |
| `DEFAULT_CLAIM_MINUTES` / `MAX_CLAIM_MINUTES` | `240` / `720` | |
| `MAX_CLAIMS_PER_USER_PER_GROUP` | `2` | |
| `REMINDER_BEFORE_MINUTES` | `30` | |
| `ALLOW_INDEFINITE_CLAIMS` | `true` | Izinkan claim tanpa batas waktu |
| `INDEFINITE_REMINDER_HOURS` | `24` | Interval pengingat Teams untuk claim tanpa batas |
| `BASE_BRANCHES` | `main,master,develop,development,staging` | Branch bersama. Service yang masih di branch lain (selain tag rilis seperti `v2.3.0`) setelah claim-nya selesai ditandai **Belum dikembalikan** |
| `GITLAB_WEBHOOK_SECRET` | — | Secret token webhook GitLab untuk melepas claim otomatis saat MR di-merge. Kosong = endpoint `/webhooks/gitlab` mati |
| `TICKET_URL_TEMPLATE` | — | Link tiket dari kodenya, mis. `https://itsm.kantor.internal/browse/{code}`. Kalau diisi, kode tiket tanpa link tetap bisa diklik |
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

## Pembaruan: claim per service

- **Tambahkan scope `read_api`** di OAuth application GitLab, lalu semua orang **login ulang sekali**. Sebelum itu, pencarian anggota dan branch tetap jalan dari data Patok sendiri.
- Migrasi `0004` berjalan otomatis: claim yang sudah ada menjadi claim **seluruh env**, jadi perilakunya tidak berubah.
- Template CI **tidak perlu diubah**: `CI_PROJECT_PATH` sudah dikirim, dan service terdaftar otomatis saat deploy pertama. Admin bisa merapikan nama atau menghapus service di halaman Admin.

## Memasang di GitLab (self-hosted)

1. **Buat OAuth application** di GitLab (Admin Area → Applications, atau di group): scope `read_user` dan `read_api`, redirect URI `https://<patok-host>/auth/callback`. Centang **Trusted** supaya GitLab melewati halaman persetujuan, sehingga login cukup satu klik. Isi `GITLAB_CLIENT_ID` dan `GITLAB_CLIENT_SECRET` dari aplikasi ini, dengan `AUTH_MODE=gitlab` (default).
2. **Deploy** image ini ke cluster (lihat `deploy/k8s/patok.yaml`) dengan Postgres yang sudah ada.
3. **Pasang auto-claim di pipeline** setiap repo aplikasi: ikuti [tutorial di bawah](#tutorial-auto-claim-dari-pipeline-gitlab).
3. **(Opsional) Lepas otomatis saat MR di-merge.** Isi `GITLAB_WEBHOOK_SECRET` dengan string acak, lalu di group Minerva & EVA (atau per project): **Settings → Webhooks → Add new webhook**:
   - URL: `https://<patok-host>/webhooks/gitlab`
   - Secret token: nilai `GITLAB_WEBHOOK_SECRET`
   - Trigger: centang **Merge request events** saja

   Patok hanya bereaksi pada MR yang di-merge, dan hanya melepas claim yang **project**-nya sama dengan project MR dan **branch**-nya sama dengan source branch MR. Kalau `GITLAB_WEBHOOK_SECRET` kosong, endpoint ini mati (404); token yang salah ditolak (401).

### Tutorial: auto-claim dari pipeline GitLab

Dengan ini, setiap job deploy bertanya ke Patok dulu sebelum deploy: env/service yang kosong otomatis di-claim atas nama orang yang menjalankan pipeline, dan deploy ke service yang dipegang orang lain ditolak.

#### Langkah 1 — Simpan template di GitLab (sekali saja)

`include:` di GitLab hanya bisa membaca file dari project GitLab, sedangkan repo Patok ada di GitHub. Salin [`ci/patok.yml`](ci/patok.yml) ke satu project GitLab yang bisa dibaca semua repo, misalnya `platform/ci-templates` (path file `/patok.yml`). Kalau template di repo ini berubah, salin ulang ke sana.

#### Langkah 2 — Siapkan token dan variable (sekali per group)

1. Buat token acak, misalnya `openssl rand -hex 32`, lalu isi ke env server Patok sebagai **`CI_TOKEN`**.
2. Di GitLab, buka group **Minerva** (lalu ulangi untuk **EVA**) → **Settings → CI/CD → Variables → Add variable**:

| Key | Value | Flag |
|---|---|---|
| `PATOK_URL` | `https://patok.kantor.internal` (tanpa `/` di akhir) | **Protected: jangan dicentang** |
| `PATOK_TOKEN` | sama persis dengan `CI_TOKEN` di server | **Masked: centang**, **Protected: jangan dicentang** |

> ⚠️ Variable yang dicentang **Protected** hanya terbaca di branch/tag protected. Branch fitur biasanya tidak protected, jadi auto-claim diam-diam tidak jalan. Ini penyebab paling sering.

#### Langkah 3 — Ubah job deploy di `.gitlab-ci.yml` setiap repo

```yaml
include:
  - project: 'platform/ci-templates'   # project tempat patok.yml disimpan (langkah 1)
    ref: main
    file: '/patok.yml'

deploy:dev:
  extends: .patok-deploy               # ← ini yang memicu cek + auto-claim
  stage: deploy
  when: manual
  variables:
    TARGET_ENV: dev-003                # nama env persis seperti di Patok; bisa diganti saat "Run pipeline"
  script:
    - helm upgrade --install my-app ./chart -n "$TARGET_ENV"
```

Kalau job sudah punya `before_script`/`after_script` sendiri, milik template tertimpa. Sisipkan bagiannya secara manual:

```yaml
  before_script:
    - !reference [.patok-scripts, check]    # cek + auto-claim; taruh paling atas
    - ...langkah kamu
  after_script:
    - !reference [.patok-scripts, report]   # catat hasil deploy ke Patok
```

Syarat lain:
- Image job harus punya **`curl`**.
- Runner harus bisa mengakses `PATOK_URL` (DNS / network policy).
- `.patok-deploy` juga memasang `resource_group: patok-$TARGET_ENV`, sehingga GitLab tidak menjalankan dua deploy ke env yang sama secara bersamaan.

Service tidak perlu didaftarkan dulu: project GitLab (`CI_PROJECT_PATH`) otomatis terdaftar sebagai service saat pertama kali deploy (tanda **CI** di halaman Admin).

#### Langkah 4 — Coba jalankan

Jalankan job deploy, lalu lihat baris paling atas di log job:

| Log | Artinya |
|---|---|
| `✅ patok: dev-003 (cart-svc) kosong, otomatis di-claim untuk @andi sampai …` | Service di-claim atas nama orang yang menjalankan pipeline (durasi `DEFAULT_CLAIM_MINUTES`, default 4 jam). Kalau kamu sudah memegang service lain di env itu, claim ini bergabung ke sesimu. Deploy lanjut. |
| `✅ patok: dev-003 (cart-svc) dipegang @andi sampai …, lanjut deploy` atau `@budi anggota tim di claim @andi …` | Kamu sudah memegangnya, atau kamu anggota tim claim itu. Deploy lanjut. |
| `⛔ patok: deploy ke dev-003 DITOLAK (HTTP 409)` + `dev-003 (cart-svc) sedang dipakai @citra …` | Dipegang orang lain; log menyebut siapa, branch-nya, dan sampai kapan. Pilih env lain, antre, atau minta dilepas. |

Setelah ter-claim otomatis, tambahkan kode tiket dari kartu di dashboard lewat **+ Tiket**.

#### Kalau tidak ter-claim otomatis

| Yang terlihat di log job | Penyebab | Perbaikan |
|---|---|---|
| Tidak ada baris `patok:` sama sekali | Job tidak memakai template | Pastikan `include` + `extends: .patok-deploy`, atau `!reference [.patok-scripts, check]` kalau punya `before_script` sendiri |
| `set PATOK_URL…` / `set PATOK_TOKEN…` | Variable tidak terbaca | Pasang di level group, dan **hapus centang Protected** |
| `set TARGET_ENV…` | Nama env kosong | Isi `TARGET_ENV` di job atau saat *Run pipeline* |
| `DITOLAK (HTTP 401)` | `PATOK_TOKEN` ≠ `CI_TOKEN` di server | Samakan nilainya |
| `DITOLAK (HTTP 404)` | `TARGET_ENV` tidak ada di Patok | Pakai nama persis seperti di dashboard (mis. `dev-003`) |
| `DITOLAK (HTTP 403)` | Env sedang dinonaktifkan admin | Aktifkan di halaman Admin, atau pilih env lain |
| `DITOLAK (HTTP 000)` | Runner tidak bisa menghubungi Patok | Cek `PATOK_URL` (`https://`, tanpa `/` di akhir) dan akses jaringan runner |
| `this job image needs curl` | Image tanpa curl | Pakai image yang ada curl, atau install dulu |

Untuk mencoba alurnya di laptop tanpa GitLab, pakai `make deploy ENV=dev-004 AS=andi PROJECT=minerva/backend/cart-svc` (lihat [Menjalankan secara lokal](#menjalankan-secara-lokal-dev-mode)).

## Notifikasi MS Teams

### Tutorial: mengaktifkan notifikasi Teams

Patok mengirim kartu ke channel Teams lewat **Workflows**. Konektor *Incoming Webhook* (Office 365 Connector) yang lama sudah dipensiunkan Microsoft, jadi jangan dipakai.

**1. Buat webhook di channel Teams**

1. Buka channel tujuan (mis. `#minerva-dev`), klik **`⋯`** di samping nama channel → **Workflows**.
2. Pilih template **"Post to a channel when a webhook request is received"** (di beberapa versi Teams: *"Send webhook alerts to a channel"*).
3. Beri nama (mis. `Patok`), pastikan Team dan channel-nya benar, lalu **Add workflow**.
4. **Salin URL** yang muncul (panjang, berawalan `https://...logic.azure.com/...` atau `https://...powerplatform.com/...`).

> URL itu berisi kunci rahasia. Jangan disebar atau di-commit ke repo; simpan di halaman Admin atau di secret server.

**2. Pasang URL-nya di Patok** (salah satu, atau keduanya)

| Cara | Langkah | Dipakai untuk |
|---|---|---|
| **Per group** (disarankan) | Login sebagai admin → **Admin** → edit group (Minerva / EVA) → tempel URL di kolom webhook Teams → simpan. Panel group menampilkan status webhook terpasang. | Group itu saja; Minerva dan EVA bisa ke channel berbeda |
| **Default** | Isi `TEAMS_WEBHOOK_URL=<url>` di environment server, lalu restart Patok | Group yang tidak punya webhook sendiri |

Kalau keduanya kosong, notifikasi tidak dikirim.

**3. Cek konfigurasi server**

- `PUBLIC_URL` berisi alamat Patok yang bisa dibuka tim (mis. `https://patok.kantor`); link di kartu Teams memakai alamat ini.
- `TZ=Asia/Jakarta` supaya jam di pesan sesuai WIB.
- Server Patok harus bisa keluar ke internet, ke host webhook tadi. Kalau server di jaringan internal dengan proxy/firewall, minta tim infra membuka akses keluar ke host tersebut.

**4. Coba**

Claim sebuah env dari web. Dalam beberapa detik kartu *"🔒 dev-001 di-claim oleh @kamu"* muncul di channel. Kalau tidak muncul, cek log server Patok:

| Log | Artinya | Solusi |
|---|---|---|
| `teams: post failed` | Server tidak bisa menghubungi webhook | Periksa jaringan/proxy keluar dari server |
| `teams: non-2xx status=...` | URL salah, atau workflow dimatikan/dihapus | Buat ulang workflow dan pasang URL barunya |
| Tidak ada log Teams sama sekali | Webhook group dan `TEAMS_WEBHOOK_URL` kosong | Pasang URL (langkah 2) |

Untuk mencoba di laptop tanpa Teams, isi `TEAMS_WEBHOOK_URL=log`: pesan ditulis ke log server, mis. `teams (dev log): 🔒 dev-003 di-claim oleh @andi`.

### Yang dikirim

Claim, lepas, claim habis, pengingat 30 menit sebelum habis, pengingat harian claim tanpa batas, deploy (sukses/gagal), force deploy, giliran antrean, claim yang diserahkan, dan claim yang dilepas karena MR di-merge. Rinciannya ada di [Notifikasi MS Teams](#5-notifikasi-ms-teams) pada alur kerja.

> `@username` di kartu adalah teks biasa, bukan mention Teams: orangnya tidak mendapat ping pribadi, hanya pesan di channel.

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
| POST | `/ci/check`, `/ci/deployments` | `Authorization: Bearer $CI_TOKEN` |
| POST | `/webhooks/gitlab` (event Merge request) | `X-Gitlab-Token: $GITLAB_WEBHOOK_SECRET` |

Request `POST/PUT/PATCH` dari browser wajib membawa header `X-Requested-With: patok` (proteksi CSRF; sudah ditangani `apps/web/src/api/client.ts`).

## Rencana berikutnya

- Tombol **Reset ke main** untuk service yang belum dikembalikan (butuh token GitLab ber-scope `api` untuk memicu pipeline).
- Panel **Claim-ku** lintas env, pengingat yang digabung per orang, dan statistik pemakaian env.
- Integrasi penuh dengan Planner lewat Microsoft Graph (pilih task dari daftar, judul & status task tampil di Patok, task dipindah ke *Selesai* saat MR di-merge). Butuh app registration di Microsoft Entra ID dengan izin `Tasks.ReadWrite` dan persetujuan admin tenant.
- Bot Teams interaktif (`@patok claim dev-003 3h`), butuh registrasi Azure Bot.
- Sinkronisasi daftar env dari label namespace Kubernetes.
- Ephemeral environment per merge request.
