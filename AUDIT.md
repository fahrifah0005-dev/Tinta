# Audit Tinta: kelebihan, kekurangan, dan perbaikannya

## Kelebihan versi asli (dipertahankan)

- Fluid 6 warna yang persisten (MacCormack + limiter, vorticity confinement, asap, blur dual-Kawase, dithering blue-noise). **Shader warna, asap, gloss, dan blur tidak diubah.**
- Palet OKLab/OKLCH dari sampul, dengan anti-lumpur dan warna jembatan.
- Warna lirik adaptif yang menjaga kontras terhadap latar.
- Analisis beat offline sehingga tetesan jatuh pas di ketukan.
- Animasi lirik imperatif tanpa re-render React per frame.

## Penyebab lag dan gerakan bikin pusing

| # | Masalah | Perbaikan |
|---|---------|-----------|
| 1 | Simulasi dan render berjalan di main thread, jadi React, layout lirik, dan decode audio ikut menahan cat | Engine pindah ke **Web Worker + OffscreenCanvas** (fallback ke main thread) |
| 2 | Frame dilewati saat GPU sibuk, lalu `dt` difilter, sehingga kecepatan gerak tidak rata | **Tick tetap** 30/24/20 Hz dengan langkah konstan |
| 3 | Seluruh pipeline berat dijalankan dalam satu frame | Tick dipecah **dua fase** pada frame berbeda |
| 4 | Frekuensi layar = frekuensi simulasi | **Interpolasi terkompensasi gerak**: tiap refresh, dua frame di-warp mengikuti medan kecepatan lalu dicampur |
| 5 | Dorongan stirrer tidak dikali `dt`, sehingga layar 144 Hz mengaduk jauh lebih kencang | Semua dorongan bebas frame rate |
| 6 | Tetesan berupa impuls instan, sampai 7 per detik, dengan pasangan vortex kuat | "Bloom" yang mekar 1,7 detik, maksimal sekitar 1,6 per detik |
| 7 | Tidak ada batas kecepatan | Pembatas kecepatan lembut di shader, slider "Kecepatan arus" dan "Kekuatan gerak" |
| 8 | Governor tidak bisa naik kualitas lagi tanpa GPU timer; layar 30 Hz turun ke level terendah | Governor berbasis frame yang terlewat, dengan backoff agar tidak bolak-balik |

## Bug lain yang ditemukan

- TTML bersuku kata terpecah ("is n't"), dan vokal latar tercampur ke baris utama.
- Tag `[offset:]` pada LRC diabaikan.
- Pencarian bisa menampilkan skeleton selamanya kalau kata kunci dihapus saat memuat.
- Ctrl+S dibajak untuk membuka pencarian.
- Scrub bar bisa macet karena `pointercancel` tidak ditangani.
- "Reduced motion" menimpa pengaturan pengguna secara permanen.
- Sampul lagu lama bisa menimpa lagu baru (race condition).
- Seluruh file harus diunduh, di-decode, dan dianalisis sebelum lagu berbunyi.
- Deezer memakai JSONP (menyuntik skrip pihak ketiga).

## Fitur baru

- InnerTube: beranda, pencarian dengan saran dan filter, halaman album/artis/playlist, radio otomatis, stream, sampul.
- Lirik word-level dari BetterLyrics, lrc.red, LyricsPlus, LRCLIB, KuGou, dan YouTube Music (cadangan per baris). Ada pemilih sumber, offset per lagu, duet, vokal latar, dan cache di PostgreSQL.
- Favorit dan riwayat (PostgreSQL), antrean, shuffle/repeat, Media Session, normalisasi loudness, tampilan mobile.

## Keterbatasan yang perlu diketahui

- **Stream InnerTube bisa ditolak YouTube (403 atau "confirm you're not a bot")** tergantung IP server. IP sandbox pengembangan diblokir untuk hampir semua lagu. Saat ditolak, aplikasi memakai player resmi YouTube yang tertanam. Lagu dan lirik tetap jalan, tetapi cat tidak bereaksi terhadap beat karena audionya tidak bisa dibaca.
  - Di server dengan IP rumahan, stream langsung kemungkinan berhasil (belum diuji).
  - Env opsional: `YT_VISITOR_DATA`, `YT_PO_TOKEN`.
- Client InnerTube berubah dari waktu ke waktu. Daftarnya ada di `src/server/stream.ts`.
- Sumber lirik adalah layanan komunitas pihak ketiga yang bisa mati atau berubah. lrc.red meminta email kontak di User-Agent: isi env `LYRICS_CONTACT`.
- Tidak semua lagu punya lirik per kata. Lirik per baris diberi label "kata diestimasi".
- InnerTube adalah API privat. Perhatikan Ketentuan Layanan YouTube sebelum dipublikasikan.

## Pengukuran

Chromium headless dengan GPU software (SwiftShader), 1280×720, kualitas dikunci di level 1, 12 detik:

| | fps | median jeda frame | p95 |
|---|---|---|---|
| Lama | 2,1 | 467 ms | 517 ms |
| Baru | 24,6 | 16,7 ms | 224 ms |

Ini bukan angka GPU asli dan hanya berguna sebagai perbandingan relatif. Lonjakan p95 terjadi saat tick simulasi dirender oleh CPU.
