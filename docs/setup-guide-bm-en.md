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

**Jalan B — Terminal (kawalan penuh, masih automatik).**

```bash
git clone https://github.com/<nama-anda>/ponica.git
cd ponica
pnpm install
pnpm --filter @ponica/worker exec wrangler login

# bina PWA, cipta D1/KV/R2 secara automatik pada deploy pertama,
# mohon migrasi, kemudian deploy
pnpm deploy
```

Anda **tidak perlu** mencipta sumber atau menyalin id: `apps/worker/wrangler.jsonc` sengaja tidak
mengandungi id akaun, dan Wrangler (≥ 4.45) mencipta serta memautkan D1/KV/R2 pada deploy pertama.
Jika anda mahu guna sumber sedia ada, cipta dahulu dan masukkan id ke `apps/worker/wrangler.jsonc`:

```bash
pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV
```

### Langkah 2b — Deploy automatik melalui Workers Builds (pilihan)

Jika anda menyambungkan repo GitHub ke **Workers Builds** (bukan deploy manual), tetapkan dalam
**Settings → Build**:

- **Build command:** `pnpm build`
- **Deploy command:** `pnpm run deploy:ci`
- **Root directory:** akar repo (bukan `apps/worker`)

Jangan guna arahan lalai `npx wrangler deploy`: `wrangler` hanya dipasang di dalam `apps/worker`
dalam monorepo pnpm ini, jadi arahan itu gagal dengan `wrangler: not found` walaupun build berjaya.
`pnpm run deploy:ci` memohon migrasi D1 remote dahulu, kemudian deploy Worker.

### Langkah 3 — Buka dan daftar

1. Buka `https://ponica.<subdomain>.workers.dev` (URL dicetak selepas deploy).
2. Skrin **Masuk** muncul dalam Bahasa Melayu.
3. Pilih **Cipta akaun** — akaun pertama menjadi **pemilik** instance. Selepas itu tiada
   pendaftaran awam: pemilik menambah ahli keluarga di **Tetapan → Akaun**. Aplikasi memaparkan
   **pautan/token jemputan sekali sahaja** (sah 7 hari; berbentuk
   `https://<domain>/masuk?email=…&invite=…`) — salin dan berikan kepada ahli melalui saluran
   peribadi. Ahli membuka pautan itu (atau memasukkan token pada skrin masuk) dan
   menetapkan kata laluan sendiri. Jika token tamat atau sudah digunakan, buang ahli itu dan
   tambah semula untuk menjana token baharu.
4. Masukkan emel + kata laluan (minimum **12 aksara**) dan masuk.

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

### Langkah 6 — Naik taraf instance sedia ada (dari versi sebelum 6 Disember 2026)

Versi baharu membawa migrasi `0003_security_hardening.sql` (token jemputan, jadual `rate_limits` dan
`audit_events`, indeks unik `batches.parent_batch_id`). Pada kebiasaannya `pnpm deploy` atau Cloudflare
Workers Builds akan memohon migrasi secara automatik. **Sebelum** menaik taraf fork lama, semak data
lama seperti berikut.

1. **Sandarkan pangkalan data** (wajib jika anda tidak pasti):

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 export DB --remote --output=ponica-backup.sql
   ```

2. **Semak batch pengganti berganda** (satu batch induk hanya boleh ada satu anak selepas migrasi):

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "SELECT parent_batch_id, COUNT(*) AS children FROM batches WHERE parent_batch_id IS NOT NULL GROUP BY parent_batch_id HAVING COUNT(*) > 1;"
   ```

   Jika ada baris, lihat anak-anak itu dan pilih satu untuk dikekalkan:

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "SELECT id, parent_batch_id, status, created_at FROM batches WHERE parent_batch_id = '<id-induk>';"
   ```

   Selesaikan pendua sebelum deploy. Cara paling selamat ialah **lepaskan pautan** anak berlebihan
   supaya ia kekal sebagai batch biasa:

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "UPDATE batches SET parent_batch_id = NULL WHERE id = '<id-anak>';";
   ```

   Jika anda benar-benar mahu memadam anak itu, `DELETE FROM batches WHERE id = '<id-anak>';` — log
   berkaitan dipadam melalui *foreign-key cascade*, tetapi objek R2 batch itu tidak dipadam oleh SQL
   (aplikasi hanya membersihkan R2 semasa padam sistem/akaun). Jangan edit data secara manual tanpa
   sandaran.

3. **Deploy seperti biasa** — migrasi akan berjalan sekali sahaja:

   ```bash
   pnpm deploy
   ```

4. **Semak persekitaran:** tiada rahsia baharu diperlukan. `SESSION_SECRET` sudah **tidak digunakan**
   — jika anda pernah menetapkannya, buang sahaja
   (`pnpm --filter @ponica/worker exec wrangler secret delete SESSION_SECRET`). `PASSWORD_ITERATIONS`
   kekal pilihan (lalai **100000**, iaitu had maksimum WebCrypto Workers; minimum **10000** untuk
   QA/pembangunan); jangan turunkan di produksi. `DEV_MOCK_AI`
   hanya untuk pembangunan tempatan.

5. **Pilihan: lapisan pertahanan tambahan Cloudflare.** Di hadapan Worker anda boleh menambah
   **Cloudflare Access** (Zero Trust) untuk mengehadkan akses kepada ahli keluarga, atau **WAF rate
   limiting rule** untuk `/api/auth/*`. Uji dahulu pada staging/`workers.dev`: kuki Access mesti
   dibenarkan untuk PWA dan API, dan notifikasi push tidak melalui Access.

6. **Pemantauan selepas naik taraf:**
   - Lihat log Worker (`pnpm --filter @ponica/worker exec wrangler tail` atau Workers Logs): baris
     `cron reminder job complete` menunjukkan `reminders`, `sent`, `pruned`, `skipped` dan `truncated`;
     `truncated: true` bermaksud lebih banyak peringatan daripada bajet 40 hantar setiap larian.
   - Tugas harian juga membersihkan baris `rate_limits` selepas tetingkapnya tamat (~1 jam) dan
     `audit_events` selepas 90 hari — jangan tangguh pembersihan ini secara manual.
   - Ralat D1 `too many SQL variables` / *bound parameter* sepatutnya tidak lagi berlaku (kueri
     `IN (…)` kini dipecahkan ≤ 90 parameter); jika muncul, laporkan.
   - Semak `audit_events` untuk jejak keselamatan (tanpa kata laluan/token):
     `wrangler d1 execute DB --remote --command "SELECT event, COUNT(*) FROM audit_events GROUP BY event;"`
   - **R2:** objek foto kini dipadam secara berkumpulan apabila sistem/akaun dipadam. Anda boleh
     menambah *lifecycle rule* R2 untuk kawalan kos sahaja jika dasar penyimpanan anda membenarkannya;
     elakkan pemadaman berasaskan umur kerana pautan foto dalam log akan rosak.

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
| Migrasi gagal: `UNIQUE constraint failed: batches.parent_batch_id` | Fork lama ada dua batch pengganti bagi satu batch induk | Jalankan SQL pra-semak di Langkah 6, selesaikan pendua, kemudian deploy semula |
| Ahli nampak "No claimable invitation" / token tamat | Token salah, sudah digunakan, atau tamat 7 hari | Buang ahli itu di Tetapan → Akaun, tambah semula dan kongsi token baharu |
| `429` semasa log masuk | Had cubaan D1 (10/5 min setiap IP+emel, 60/5 min setiap IP) | Tunggu beberapa minit; elak cubaan berulang cepat |
| Push `409` "already registered to another account" | Endpoint peranti terikat pada akaun lain | Log keluar akaun lama dan matikan peringatan, atau guna peranti lain |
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

**Path B — Terminal (full control, still automatic).**

```bash
git clone https://github.com/<your-name>/ponica.git
cd ponica
pnpm install
pnpm --filter @ponica/worker exec wrangler login

# build the PWA, auto-provision D1/KV/R2 on the first deploy,
# apply migrations, then deploy
pnpm deploy
```

You do **not** need to create resources or copy ids: `apps/worker/wrangler.jsonc` intentionally
contains no account-specific ids, and Wrangler (≥ 4.45) creates and links D1/KV/R2 on the first deploy.
To reuse existing resources instead, create them first and add the ids to
`apps/worker/wrangler.jsonc`:

```bash
pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV
```

### Step 2b — Automatic deploy with Workers Builds (optional)

If you connect the GitHub repo to **Workers Builds** (instead of deploying manually), set:

- **Build command:** `pnpm build`
- **Deploy command:** `pnpm run deploy:ci`
- **Root directory:** repository root (not `apps/worker`)

Do not keep the default `npx wrangler deploy`: in this pnpm monorepo `wrangler` is installed inside
`apps/worker`, so the default command fails with `wrangler: not found` even though the build
succeeds. `pnpm run deploy:ci` applies the remote D1 migrations first, then deploys the Worker.

### Step 3 — Open and register

1. Open `https://ponica.<subdomain>.workers.dev` (the URL printed after deploy).
2. The **Masuk / Sign in** screen appears (BM by default — switch to EN at the top).
3. Choose **Create account** — the first account becomes the instance **owner**. After that there is
   no public sign-up: the owner adds household members in **Tetapan → Akaun**. The app shows the
   **invite link/token exactly once** (valid 7 days; shaped like
   `https://<domain>/masuk?email=…&invite=…`) — copy it and pass it to the member privately. The
   member opens that link (or enters the token on the sign-in screen) and sets their own password.
   If the token expires or is already used, remove the member and add them again for a fresh token.
4. Enter an email + password (at least **12 characters**) and sign in.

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

### Step 6 — Upgrading an existing instance (from a pre-6 December 2026 version)

This version introduces migration `0003_security_hardening.sql` (invite tokens, the `rate_limits` and
`audit_events` tables, and the unique index on `batches.parent_batch_id`). Normally `pnpm deploy` or
Cloudflare Workers Builds applies it automatically. **Before** upgrading an older fork, check the
existing data.

1. **Back up the database** (required if you are unsure):

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 export DB --remote --output=ponica-backup.sql
   ```

2. **Check for duplicate successor batches** (after the migration each parent may have only one child):

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "SELECT parent_batch_id, COUNT(*) AS children FROM batches WHERE parent_batch_id IS NOT NULL GROUP BY parent_batch_id HAVING COUNT(*) > 1;"
   ```

   If rows come back, inspect the children and pick one to keep:

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "SELECT id, parent_batch_id, status, created_at FROM batches WHERE parent_batch_id = '<parent-id>';"
   ```

   Resolve the duplicates before deploying. The safest option is to **detach** the extra child so it
   stays a normal batch:

   ```bash
   pnpm --filter @ponica/worker exec wrangler d1 execute DB --remote --command \
     "UPDATE batches SET parent_batch_id = NULL WHERE id = '<child-id>';";
   ```

   If you really want to delete that child, `DELETE FROM batches WHERE id = '<child-id>';` — its logs
   are removed by the foreign-key cascade, but the batch's R2 photo objects are not deleted by SQL
   (the app only purges R2 through the system/account deletion flows). Never hand-edit data without a
   backup.

3. **Deploy as usual** — the migration runs once:

   ```bash
   pnpm deploy
   ```

4. **Check the environment:** no new secrets are required. `SESSION_SECRET` is **no longer used** —
   delete it if you had set one
   (`pnpm --filter @ponica/worker exec wrangler secret delete SESSION_SECRET`). `PASSWORD_ITERATIONS`
   stays optional (default **100000**, the Workers Web Crypto maximum; minimum **10000** for
   local/QA); do not lower it in production. `DEV_MOCK_AI` is local-only.

5. **Optional: extra Cloudflare defence layers.** You may put the Worker behind **Cloudflare Access**
   (Zero Trust) to restrict access to the household, or add a **WAF rate-limiting rule** for
   `/api/auth/*`. Test on staging/`workers.dev` first: Access cookies must be allowed for the PWA and
   API, and push notifications do not travel through Access.

6. **Post-upgrade monitoring:**
   - Watch Worker logs (`pnpm --filter @ponica/worker exec wrangler tail` or Workers Logs): the
     `cron reminder job complete` line reports
     `reminders`, `sent`, `pruned`, `skipped` and `truncated`; `truncated: true` means more reminders
     were due than the 40-sends-per-run budget.
   - The daily job also purges `rate_limits` rows after their window (~1 hour) and `audit_events` after
     90 days — do not disable that housekeeping.
   - D1 `too many SQL variables` / bound-parameter errors should no longer occur (`IN (…)` queries are
     chunked to ≤ 90 parameters); report them if they do.
   - Inspect `audit_events` for the security trail (no passwords/tokens):
     `wrangler d1 execute DB --remote --command "SELECT event, COUNT(*) FROM audit_events GROUP BY event;"`
   - **R2:** photo objects are now purged in bounded batches when a system/account is deleted. You may
     add an R2 lifecycle rule for cost control only if your retention policy allows it; avoid age-based
     deletion because photo links in old logs would break.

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
| Migration fails: `UNIQUE constraint failed: batches.parent_batch_id` | An older fork has two successor batches for one parent | Run the pre-check SQL in Step 6, resolve duplicates, then deploy again |
| Member sees "No claimable invitation" / token expired | Wrong, already-used or 7-day-expired invite token | Remove the member in Tetapan → Akaun, add them again and share the new token |
| `429` during sign-in | D1 attempt limits (10/5 min per IP+email, 60/5 min per IP) | Wait a few minutes; do not retry rapidly |
| Push `409` "already registered to another account" | The device endpoint is bound to another account | Sign out of the old account and turn its reminders off, or use another device |
| "Update available" repeats | `UPSTREAM_REPO` points at the wrong repo | Set `UPSTREAM_REPO` in `wrangler.jsonc` |
