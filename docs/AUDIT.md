# AUDIT Tinta

Basis: clone `fahrifah0005-dev/Tinta@219a28a`, dibaca seluruhnya (±14.000 baris), dibangun, dijalankan, dan diuji terhadap InnerTube dan penyedia lirik sungguhan dari sandbox ini. Setiap angka di dokumen ini berasal dari skrip di `scripts/` dan data mentah di `docs/data/`.

Skill/tool yang dipakai: environment ini tidak menyediakan skill frontend-design/anti-ai-slop/a11y, jadi checklist anti-AI-slop dari brief diterapkan manual (token desain, satu bahasa, target sentuh 44px, kontras, reduced-motion, tanpa emoji sebagai ikon). Verifikasi visual memakai Playwright + Chromium headless (`scripts/shots.mjs`).

Status: `Selesai` = diperbaiki dan diverifikasi, `Sebagian` = ada perbaikan tapi belum tuntas, `Belum` = belum dikerjakan (dijelaskan di README bagian "Sisa pekerjaan").

## Peta arsitektur yang ditemukan (bukan seperti yang diasumsikan brief)

| Brief mengasumsikan | Kenyataan di repo | Keputusan |
|---|---|---|
| Shader fbm/domain-warp | **Simulasi fluida Navier-Stokes penuh** (MacCormack, vorticity, tekanan, asap, blur dual-Kawase) di `src/engine/fluid`, sudah berjalan di Web Worker + OffscreenCanvas, tick tetap + interpolasi bergerak-terkompensasi, governor kualitas | Tidak ditulis ulang. Lihat ADR-002 |
| pnpm workspace | Satu paket Next.js; lapisan sudah terpisah per folder (`engine` murni, `client`, `server`) | Tidak dipecah jadi workspace. Lihat ADR-001 |
| Stream dari sumber lama | Repo **sudah** memakai InnerTube (`src/server/stream.ts`), tidak ada sumber audio lain di jalur aktif | Tidak ada yang perlu dihapus selain kode mati. Lihat bagian C |
| Vite SPA | Repo berisi **dua** aplikasi: Next.js aktif dan salinan Vite lama yang mati | Salinan mati dihapus (di bawah) |

## Temuan

| # | Sev | Temuan | Bukti | Perbaikan | Status |
|---|---|---|---|---|---|
| 1 | High | ~40 file kode mati: `src/App.tsx`, `main.tsx`, `index.css`, `src/{audio,color,core,fluid,gl,lyrics,search,ui,utils}`, `src/app/controller.ts` (salinan Vite). Mengimpor `music-metadata`, `clsx`, `tailwind-merge` yang tak ada di dependency; `tsc` gagal | `tsc --noEmit` di clone: 8 error | Dihapus, tes diarahkan ke `src/engine` | Selesai |
| 2 | High | `next.config.ts` memakai `typescript.ignoreBuildErrors: true`, menyembunyikan error #1 | file | Dihapus; `next build` kini menjalankan type-check | Selesai |
| 3 | High | `@font-face` Inter menunjuk `https://jsdelivr.net` (URL tidak valid): font tidak pernah dimuat, semua perangkat jatuh ke `Noto Sans/system-ui` | `globals.css` baris 3-9 | Font self-host `/fonts/inter-latin.woff2` (subset Latin, variable, `font-display: swap`); stack mengutamakan SF di perangkat Apple | Selesai |
| 4 | High | Chip teknis (pemilih sumber, +0.1/0.0s/−0.1, "Cari ulang") overflow horizontal di atas lirik | screenshot + `LyricsColumn` lama | Dipindah ke `LyricsSheet` (bottom sheet "Pengaturan lirik"); tombol tunggal 44px di pojok pane lirik | Selesai |
| 5 | High | Pill "Lirik/Sampul" ambigu (label = tujuan atau mode?), ikon toolbar terdorong ke kanan | `.topbar` fixed `right:` | `SegmentedControl` bertab (`Sampul`/`Lirik`, yang aktif ter-highlight) di kiri, aksi di kanan, dalam satu header grid | Selesai |
| 6 | High | Cover menabrak header; ukuran cover `min(100%, 44vh)` tidak tahu tinggi header/kontrol | CSS lama | Cover = `min(lebar tersedia, tinggi tersedia − meta)` lewat container query unit; grid `header · main · transport` | Selesai |
| 7 | High | Layout memakai viewport tinggi statis, kontrol bawah tidak aman terhadap safe-area dan browser bar dinamis | CSS lama | `100dvh` (fallback `vh`), `env(safe-area-inset-*)` di shell, `viewport-fit=cover` | Selesai |
| 8 | Medium | Area lirik: baris non-aktif opacity 0.28 + blur 2px (kontras buruk di latar terang), mask 16/76% | CSS lama | Opacity 0.4/0.52/0.68 per jarak, blur lebih kecil, mask 12/80%, ukuran font berbasis token, `text-wrap: pretty` | Selesai (kontras AA terhadap latar bergerak belum diukur) |
| 9 | Medium | Scrubber 5px tanpa thumb, tanpa feedback drag, keyboard hanya ±5s | `Player.tsx` lama | Target 44px, track 6→10px saat hover/drag/fokus, thumb (transform-only), `aria-valuetext`, Home/End/PageUp/PageDown | Selesai |
| 10 | Medium | Ikon campur (fill dan outline, ukuran berbeda), tombol favorit tidak sejajar blok judul | `icons.tsx` lama | Satu sistem ikon 24px/stroke 1.75; favorit berada dalam grid `track-info` sejajar vertikal | Selesai |
| 11 | Medium | Label "Reaktif · 125 BPM" tak jelas | `NowPlaying` | Dihapus dari area utama; tempo dijelaskan di Pengaturan → Reaksi audio ("Tempo terbaca: 125 BPM") | Selesai |
| 12 | Medium | Campur Indonesia/Inggris | seluruh UI | Semua string baru di `src/i18n/id.ts`. String lama di `Explore.tsx` dan sebagian `Panels.tsx` masih inline (sudah Indonesia) | Sebagian |
| 13 | Medium | Panel drawer tanpa focus trap, tanpa `inert` di belakang, tanpa pengembalian fokus | `Panels.tsx` | Primitive `Sheet`: `role=dialog`, `aria-modal`, focus trap, Esc, backdrop, drag-to-dismiss, `inert` pada `#app-shell`, fokus kembali ke pembuka | Selesai (Explore belum memakai Sheet) |
| 14 | Medium | Tidak ada token desain; z-index, radius, durasi tersebar | CSS lama | `tokens.css`: spacing 4/8, tipografi, radius, elevasi, motion, z-index, safe-area | Sebagian (CSS Explore lama masih memakai angka mentah) |
| 15 | Medium | Stream: kegagalan hanya string bebas, tanpa circuit breaker, tanpa refresh saat URL kedaluwarsa di tengah lagu | `stream.ts` lama | Enum `FailCode`, breaker per client (3 gagal → buka 5 menit), refresh transparan di proxy (403/410 → resolve ulang, lanjut dari byte yang sama), klien memutar ulang dari detik yang sama sekali, pesan error Indonesia | Selesai |
| 16 | Medium | Proxy stream tanpa rate limit; abort klien tidak merambat | route lama | Rate limit 90 req/menit/IP, `req.signal` → abort upstream | Selesai |
| 17 | Medium | BetterLyrics membalas HTTP 401 untuk lagu yang tidak ada di cache-nya (86 dari 118 lagu), dihitung sebagai provider gagal | probe | 401 dari host itu diperlakukan sebagai "tidak ada" | Selesai |
| 18 | Low | `console.warn` di server dan klien | grep | Logger terstruktur `src/server/log.ts` dengan redaksi; log klien dihapus | Selesai |
| 19 | Low | Tes (`tests/`) mengimpor path lama dan tak bisa jalan (`vitest`, `fast-check` tak terpasang) | `tsc` | Terpasang, path diperbaiki: 12 tes lulus | Selesai |
| 20 | Low | Tak ada manifest PWA, ikon, `lang`, theme-color | `layout.tsx` | `manifest.webmanifest`, `icon.svg`, `appleWebApp` | Sebagian (tanpa service worker/offline) |
| 21 | Medium | Tidak ada PlaybackClock terpisah, rAF scheduler global, FSM eksplisit | `player.ts`, `controller.ts` | Sudah ada interpolasi jam (prediksi + snap 120 ms) di `Player.time()`; satu loop rAF `frameHooks`. FSM eksplisit dan race guard hanya berupa `trackToken` | Belum (hanya terdokumentasi) |
| 22 | Medium | Tidak ada IndexedDB, service worker, offline, preload lagu berikutnya | kode | Persistensi masih localStorage + PostgreSQL (favorit, riwayat, cache lirik) | Belum |
| 23 | Medium | Tidak ada egress router (HomeNode/EdgeWorker) | kode | Proxy berjalan di proses Next.js yang sama dengan resolve; ini sudah menjamin IP konsisten. Adapter lain belum dibuat | Belum |
| 24 | Low | Tidak ada CI, tidak ada boundary lint, tidak ada knip | repo | Belum | Belum |
| 25 | Low | Pengujian visual regression Playwright otomatis, golden-frame SSIM fluid | repo | `scripts/shots.mjs` (manual, dengan asersi geometri); golden frame fluid belum | Belum |
| 26 | Medium | Penilaian "probe lirik" lama mengklaim LRCLIB punya data per kata paling lengkap | probe 118 lagu | Data membantah: lihat `LYRICS_PROBE.md` (LyricsPlus 83% per kata, LRCLIB ±20%) | Selesai (didokumentasikan) |

## Kelebihan yang dipertahankan

- Simulasi fluida dan seluruh shader (warna, asap, gloss, blur) **tidak disentuh**. Karena itu tampilan cat identik dengan sebelumnya; golden frame sebelum/sesudah tidak diperlukan untuk perubahan ini (kodenya byte-identik: `git diff --stat src/engine/fluid` kosong terhadap clone).
- Render lirik imperatif: satu hook rAF, `--p` per kata, transform + spring, tanpa re-render React per frame.
- Palet OKLab, warna lirik adaptif, analisis beat offline, Media Session, normalisasi loudness.
- Parser lirik multi-format (LRC, TTML, KRC, LRCLIB `lyricsfile`) dan cache lirik di PostgreSQL.

## Risiko yang diketahui

- InnerTube adalah API privat; versi client berubah. Daftar client mengikuti Metrolist (lihat `STREAM_BLOCK_ANALYSIS.md`).
- Provider lirik adalah layanan komunitas; BetterLyrics dan LRCLIB membatasi laju (LRCLIB membalas 429 bila dipanggil paralel).
- Ketentuan Layanan YouTube: proyek pribadi non-komersil, jangan dipublikasikan sebagai layanan.
