# Pasang Ponica dalam 3 minit · Install Ponica in 3 minutes

Panduan bergambar ringkas untuk menaikkan Ponica ke akaun Cloudflare anda sendiri. Tiada Git CLI,
tiada pelayan sendiri, tiada langganan. · A short visual guide to putting Ponica on your own
Cloudflare account (no Git CLI, no server, no subscription).

> Bahasa Melayu dahulu, English selepas itu. · BM first, then English.

---

## Bahasa Melayu

### Langkah 0 — Apa yang anda perlukan

| Perkara | Kos | Masa |
|---|---|---|
| Akaun GitHub | percuma | 1 minit |
| Akaun Cloudflare | percuma | 1 minit |
| Nama projek untuk URL (contoh: `ponica-balkoni`) | — | — |

### Langkah 1 — Salin projek ke GitHub anda

1. Buka halaman projek Ponica di GitHub.
2. Klik **Fork** (atau **Use this template → Create a new repository**).
3. Namakan repo anda, contohnya `ponica`, dan klik **Create**.

Sekarang anda ada salinan sendiri di `github.com/<nama-anda>/ponica`.

### Langkah 2 — Cipta sumber Cloudflare

Pilih **satu** daripada dua jalan.

**Jalan A — Butang Deploy (paling cepat).** Kembali ke README projek, klik butang
**Deploy to Cloudflare**. Cloudflare akan minta kebenaran untuk mencipta:

- 1 Worker (`ponica`) — API + PWA
- 1 pangkalan data D1 (`ponica-db`) — sistem, batch, log
- 1 baldi R2 (`ponica-photos`) — gambar AI
- 1 KV namespace — kunci VAPID + cache versi
- 1 cron harian (08:00 MYT)
- Workers AI — imbasan gambar (had percuma)

Klik **Deploy** dan tunggu kira-kira seminit.

**Jalan B — Terminal (kawalan penuh).**

```bash
git clone https://github.com/<nama-anda>/ponica.git
cd ponica
pnpm install
pnpm --filter @ponica/worker exec wrangler login

pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV
```

Setiap arahan mencetak satu **id**. Salin tiga nilai itu ke `apps/worker/wrangler.jsonc`:

| Tempat dalam fail | Nilai yang disalin |
|---|---|
| `d1_databases[0].database_id` | id pangkalan data D1 |
| `kv_namespaces[0].id` | id KV namespace |
| `r2_buckets[0].bucket_name` | `ponica-photos` (nama yang anda pilih) |

```bash
pnpm deploy
```

### Langkah 3 — Buka dan daftar

1. Buka `https://ponica.<subdomain>.workers.dev` (URL dicetak selepas deploy).
2. Skrin **Masuk** muncul dalam Bahasa Melayu.
3. Pilih **Cipta akaun** — akaun pertama menjadi **pemilik** instance. Selepas itu tiada
   pendaftaran awam: pemilik menambah ahli keluarga di **Tetapan → Akaun**, dan setiap ahli
   menetapkan kata laluan sendiri semasa log masuk pertama.
4. Masukkan emel + kata laluan (minimum 8 aksara) dan masuk.

### Langkah 4 — Cipta sistem pertama

1. Klik **Sistem** → **Sistem baharu**.
2. Isi nama (contoh: `Rak Balkoni`), pilih kaedah (Kratky / DWC / NFT / Wick), dan jumlah slot.
3. Klik **Tanam** → **Batch baharu** untuk menanam tanaman pertama.

### Langkah 5 — Pasang di telefon (disyorkan)

- **iPhone / iPad (Safari):** Kongsi → **Add to Home Screen**.
- **Android (Chrome):** Menu → **Install app** / **Add to Home screen**.

Selepas dipasang, buka **Tetapan → Peringatan → Hidupkan peringatan** untuk menerima peringatan
semai, AB dan tuai pada 8:00 pagi. Pada iPhone, notifikasi hanya berfungsi untuk aplikasi yang
sudah dipasang di skrin utama (iOS 16.4 ke atas).

### Selesai — semak senarai ini

- [ ] URL produksi dibuka dan skrin Masuk berbahasa Melayu kelihatan
- [ ] Akaun pemilik dicipta; tiada pendaftaran awam (ahli ditambah di **Tetapan → Akaun**)
- [ ] Satu sistem + satu batch berjaya dicipta dan muncul di **Hari Ini**
- [ ] Tarikh tuaian dan tarikh semai seterusnya dipaparkan pada kad hijau Zero-Gap
- [ ] Aplikasi dipasang di telefon dan peringatan dihidupkan

### Jika ada masalah

| Gejala | Punca biasa | Penyelesaian |
|---|---|---|
| `401` atau sentiasa kembali ke skrin masuk | Kuki disekat / domain salah | Guna HTTPS (`workers.dev` disediakan), benarkan kuki pihak pertama |
| Halaman putih selepas deploy | PWA belum dibina sebelum deploy | Jalankan `pnpm build` semula, kemudian `pnpm deploy` |
| Imbasan AI gagal `429` | Kuota percuma Workers AI harian habis | Tunggu 08:00 MYT esok; log manual masih boleh |
| AI gagal `503` | Model tidak tersedia / respons tidak sah | Semak `AI_VISION_MODEL` dalam `wrangler.jsonc` |
| Push tidak tiba | Kebenaran belum diberi atau PWA belum dipasang (iOS) | Tetapan → Peringatan → Hidupkan; pasang di skrin utama |
| Migrasi gagal semasa deploy | Nama binding D1 berubah | Kekalkan binding `DB`; hanya tukar `database_id` |
| "Versi baharu tersedia" berulang | `UPSTREAM_REPO` menunjuk ke repo yang salah | Tetapkan `UPSTREAM_REPO` dalam `wrangler.jsonc` |

---

## English

### Step 0 — What you need

| Item | Cost | Time |
|---|---|---|
| GitHub account | free | 1 minute |
| Cloudflare account | free | 1 minute |
| A project name for the URL (e.g. `ponica-balcony`) | — | — |

### Step 1 — Copy the project to your GitHub

1. Open the Ponica project page on GitHub.
2. Click **Fork** (or **Use this template → Create a new repository**).
3. Name your repo, e.g. `ponica`, and click **Create**.

You now own a copy at `github.com/<your-name>/ponica`.

### Step 2 — Create the Cloudflare resources

Pick **one** path.

**Path A — Deploy button (fastest).** Go back to the project README and click
**Deploy to Cloudflare**. Cloudflare asks to create:

- 1 Worker (`ponica`) — API + PWA
- 1 D1 database (`ponica-db`) — systems, batches, logs
- 1 R2 bucket (`ponica-photos`) — AI photos
- 1 KV namespace — VAPID keys + version cache
- 1 daily cron (08:00 MYT)
- Workers AI — photo scans (free tier)

Click **Deploy** and wait about a minute.

**Path B — Terminal (full control).**

```bash
git clone https://github.com/<your-name>/ponica.git
cd ponica
pnpm install
pnpm --filter @ponica/worker exec wrangler login

pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV
```

Each command prints an **id**. Copy the three values into `apps/worker/wrangler.jsonc`:

| Field in the file | Value to copy |
|---|---|
| `d1_databases[0].database_id` | the D1 database id |
| `kv_namespaces[0].id` | the KV namespace id |
| `r2_buckets[0].bucket_name` | `ponica-photos` (the name you chose) |

```bash
pnpm deploy
```

### Step 3 — Open and register

1. Open `https://ponica.<subdomain>.workers.dev` (the URL printed after deploy).
2. The **Masuk / Sign in** screen appears (BM by default — switch to EN at the top).
3. Choose **Create account** — the first account becomes the instance **owner**. After that there is
   no public sign-up: the owner adds household members in **Tetapan → Akaun**, and each member sets
   their own password on first sign-in.
4. Enter an email + password (8 characters minimum) and sign in.

### Step 4 — Create your first system

1. Tap **Sistem** → **Sistem baharu**.
2. Name it (e.g. `Balcony Rack`), pick a method (Kratky / DWC / NFT / Wick) and the number of slots.
3. Tap **Tanam** → **Batch baharu** to plant your first batch.

### Step 5 — Install on your phone (recommended)

- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** Menu → **Install app** / **Add to Home screen**.

Once installed, open **Tetapan → Peringatan → Hidupkan peringatan** to get sow / AB / harvest
reminders at 08:00. On iPhone, notifications only work for the PWA installed to the home screen
(iOS 16.4+).

### Done — check this list

- [ ] Production URL opens with the BM sign-in screen
- [ ] Owner account created; no public sign-up (members are added in **Tetapan → Akaun**)
- [ ] One system + one batch created and visible on **Hari Ini**
- [ ] Harvest date and next sow date shown on the deep-navy Zero-Gap ink card
- [ ] App installed on the phone and reminders enabled

### Troubleshooting

| Symptom | Usual cause | Fix |
|---|---|---|
| `401` or bounced back to sign-in | Cookies blocked / wrong origin | Use HTTPS (`workers.dev` provides it), allow first-party cookies |
| Blank page after deploy | PWA not built before deploy | Run `pnpm build`, then `pnpm deploy` |
| AI scan `429` | Daily free Workers AI quota spent | Wait until 08:00 MYT; manual logging still works |
| AI scan `503` | Model unavailable / invalid response | Check `AI_VISION_MODEL` in `wrangler.jsonc` |
| No push notifications | Permission not granted or PWA not installed (iOS) | Tetapan → Peringatan → enable; install to home screen |
| Migration fails on deploy | D1 binding renamed | Keep the binding `DB`; only change `database_id` |
| "Update available" repeats | `UPSTREAM_REPO` points at the wrong repo | Set `UPSTREAM_REPO` in `wrangler.jsonc` |
