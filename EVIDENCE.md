# EVIDENCE

Semua angka berasal dari skrip di `scripts/` yang dijalankan di sesi ini. Lingkungan: **Chromium headless dengan software renderer (SwiftShader)**, jadi waktu frame absolut (±130 ms/frame di level kualitas terendah) **bukan** representasi GPU nyata. Angka di bawah dipakai sebagai pembanding relatif dan sebagai bukti perilaku (persistensi, kehalusan, kontras), bukan klaim fps. Cek di perangkat nyata: BELUM.

## Verifikasi alat dan sumber (Langkah 0)

* Tool tersedia: terminal, file, git, web search/fetch, generator gambar, pembaca gambar. Browser otomatis tidak tersedia awalnya; Playwright Chromium dipasang di luar proyek (library sistem diambil manual dari mirror Debian tanpa root). Sub-agent paralel: tidak ada. Audio di browser otomatis: AudioContext jalan (null sink), tapi suara tidak bisa didengar.
* `anthropics/skills`: [VERIFIED] 212k bintang, push terakhir 2026-12-22, skill `frontend-design` commit terakhir 2026-09-03. Lisensi: dirujuk `LICENSE.txt` di folder skill (API GitHub tidak mendeteksi lisensi repo). Aturannya diterapkan: tanpa label huruf kapital tracking lebar, tanpa "A · B · C", tanpa ikon emoji, satu momen gerak utama (tinta), tipografi dengan skala jelas. Repo lain ([VERIFIED] ada): `h3nryprod01/design-taste` (125 bintang, MIT), `Melinda-Mel/anti-slop-design` (10 bintang, MIT); tidak dipakai (bintang rendah, isinya tidak dibaca).
* `PavelDoGreat/WebGL-Fluid-Simulation`: [VERIFIED] MIT, 17k bintang, push terakhir 2024-11-12. **Tidak** dibandingkan side-by-side secara visual (BELUM).
* Sampel API di `docs/api-samples/`: iTunes (CORS `*`), Deezer (tanpa CORS, JSONP berhasil), Audius (CORS `*`, stream 302 → creatornode, `audio/mpeg`), LRCLIB (CORS `*`, `hasWordSync` + `lyricsfile` per kata untuk Rick Astley), MusicBrainz (503 saat dites; kadang sibuk), Cover Art Archive (CORS `*`), preview iTunes (CORS `*`), Last.fm (403 tanpa key), Jamendo (butuh client_id), Internet Archive (CORS `*`, tidak dipakai).

## Tes otomatis (`npx vitest run`: 12 lulus)

Akurasi onset pada trek sintetis (ground truth, toleransi ±30 ms, `tests/audio.test.ts`):

| Kelas | Precision | Recall | F-measure | Bias waktu rata-rata |
|---|---|---|---|---|
| kick (96) | 0.98 | 0.88 | 0.92 | −1.2 ms |
| snare (78) | 0.85 | 1.00 | 0.92 | +0.8 ms |
| hat (448) | 1.00 | 0.91 | 0.95 | +1.1 ms |

Tempo 99.98 BPM (benar: 100), galat fase beat 9.2 ms. **Catatan**: parameter disetel pada trek yang sama (overfit mungkin), dan sebelum dikalibrasi bias −13…−15 ms serta presisi kick 0.55 (not bass terbaca kick). Trek nyata berlisensi bebas: BELUM diuji.

Warna (`tests/color.test.ts`, fast-check): aksen merah ~1% piksel di cover hitam tetap terambil; grayscale tanpa hue kuat (menemukan dan memperbaiki bug anti-lumpur); campuran warna dan lawannya tetap berkroma (200 run, tiap hue); anti-lumpur zona 55-150; kontras lirik aktif ≥ 4.5 dan non-aktif ≥ 3 terhadap p10 dan p90 (300 run, dihitung ulang independen di tes).

## Persistensi tinta, 60 detik tanpa audio (`scripts/measure_persist.mjs`, `evidence/persistence.json`)

| Metrik | 10 s pertama | 10 s terakhir | Minimum |
|---|---|---|---|
| Cakupan tinta (% piksel non-base, ΔOKLab > 0.06) | 99.0% | 98.0% | 96.6% |
| Kerapatan tepi (Sobel pada L) | 0.4286 | 0.4883 | 0.3343 |
| Entropi hue (bit, maks 3.58) | 2.808 | 2.713 | 2.609 |

* Total konsentrasi tinta per piksel (rata-rata, dibaca dari GPU tiap ±10 s): [1, 1, 1, 1, 1], yaitu tepat 1.
* Anti-pengulangan: jarak Hamming pHash 8x8 minimum antar frame yang berjarak ≥ 10 s = **19/64** (loop sempurna akan ≈ 0); antar-sampel berurutan 12/64. Bukti terbatas: 60 sampel dan hash kasar.
* Selisih rata-rata antar-sampel (±1 s): 0.0681 (maks 0.0745), tidak ada loncatan/kedip.
* Kehalusan frame (headless, estimasi relatif): 480 frame, rata-rata 129 ms, p50 133, p95 200, p99 250, jank (>1.5x median) 6.5%. Frame lambat karena SwiftShader; fence pacing menjaga antrean GPU tidak menumpuk.
* Long task > 50 ms di main thread: **0**; CLS: **0**; long-animation-frame tercatat 51 (di software render, kerjaan GPU/compositor ikut terhitung).
* Heap JS: 40.4-43.7 MB; 9 penurunan > 1 MB dalam 60 s. **Jadi masih ada sawtooth GC kecil (±3 MB); klaim "nol alokasi per frame" TIDAK terbukti.** Sumber yang dicurigai: iterator `Set` untuk frame hook dan array sementara di `GpuTimer.collect`.
* Console: 0 error/warning dari aplikasi (satu peringatan performa Chrome soal PBO muncul 3x saat start, dibuang dari hitungan; HTTP 503 dari MusicBrainz di tes pencarian).
* Screenshot: `evidence/ink_t0.png`, `ink_t6.png`, `ink_t20.png`, `ink_t40.png`, `ink_after60s.png`, dan tanpa blur `ui_blur0.png`.

## Cover uji: palet, tema, warna lirik, kontras (`scripts/measure_covers.mjs`, `evidence/covers.json`)

Format palet: `peran:L/C/hue` (OKLCH; hue dari sumbu unwrapped, di-mod 360). Kontras "app" = angka yang dilaporkan aplikasi (kasus terburuk terhadap p4/p96 latar); "piksel nyata" = dihitung skrip terpisah dari screenshot area lirik tanpa teks (termasuk scrim), terhadap p10/p90 luminans piksel sesungguhnya. Kolom kontras: aktif / non-aktif.

| Cover | Jenis / tema | 3 warna terambil | Palet (base, flow, flow, accent, lawan, lawan) | Kandidat lirik | Kontras app | Kontras piksel nyata |
|---|---|---|---|---|---|---|
| demo | chromatic / dark | h32/C0.17/17%, h266/C0.071/26%, h67/C0.122/5% | bas:0.24/0.05/32 flo:0.68/0.13/32 flo:0.38/0.058/266 acc:0.74/0.1/67 opp:0.7/0.119/212 opp:0.38/0.057/86 | accent-tint (scrim 0.66) | 5.07 / 3.4 | 4.25 / 2.76 |
| black | grayscale / dark | h90/C0/100% | bas:0.24/0.02/255 flo:0.5/0.041/255 flo:0.6/0.029/277 acc:0.42/0.033/237 opp:0.56/0.032/75 opp:0.64/0.032/53 | accent-tint (scrim 0.66) | 5.6 / 3.4 | 6.57 / 4.38 |
| black-red-text | dark / dark | h25/C0.211/1%, h18/C0/98%, h17/C0.03/0% | bas:0.17/0.05/25 flo:0.56/0.13/25 flo:0.38/0.047/20 acc:0.38/0.082/23 opp:0.6/0.103/205 opp:0.38/0.04/211 | accent-tint (scrim 0.34) | 5.06 / 3.37 | 5.74 / 3.83 |
| white | grayscale / light | h90/C0/100% | bas:0.94/0.01/255 flo:0.84/0.041/255 flo:0.92/0.029/277 acc:0.76/0.033/237 opp:0.83/0.032/75 opp:0.91/0.032/53 | accent-tint (scrim 0.18) | 5.07 / 3.42 | 9.5 / 6.44 |
| pastel | grayscale / light | h84/C0.038/24%, h10/C0.034/6%, h199/C0.015/8% | bas:0.94/0.01/79 flo:0.84/0.041/79 flo:0.92/0.029/101 acc:0.76/0.033/61 opp:0.83/0.032/259 opp:0.91/0.032/237 | accent-tint (scrim 0.18) | 5.73 / 3.39 | 9.64 / 5.76 |
| grayscale | grayscale / dark | h90/C0/31%, h90/C0/14%, h90/C0/14% | bas:0.24/0.02/255 flo:0.57/0.041/255 flo:0.67/0.029/277 acc:0.49/0.033/237 opp:0.62/0.032/75 opp:0.69/0.032/53 | accent-tint (scrim 0.8) | 5.24 / 3.39 | 5.68 / 3.62 |
| colorful | chromatic / dark | h22/C0.208/16%, h315/C0.17/17%, h92/C0.169/16% | bas:0.24/0.05/22 flo:0.61/0.13/22 flo:0.53/0.13/315 acc:0.74/0.13/92 opp:0.64/0.13/202 opp:0.66/0.119/135 | accent-tint (scrim 0.66) | 5.05 / 3.4 | 5.28 / 3.57 |

Hasil cek silang: kontras piksel nyata ≥ 4.5 (aktif) dan ≥ 3 (non-aktif) pada 6 dari 7 cover. **Cover "demo" masih gagal tipis** (4.25 / 2.76 pada run terakhir; run sebelumnya 4.22–4.41) walau aplikasi melaporkan ~5.1; selisihnya dugaan dari probe 32x18 yang meratakan bintik terang pada tinta yang bergerak cepat. Sebelum margin 12% dan perlebaran persentil, 4 dari 7 cover gagal (mis. pastel 4.05, demo 4.22).

Dithering: ON vs OFF pada blur 100 (25907 vs 17482 warna unik; panjang rata-rata run piksel identik **2.52 px vs 4.25 px**): step gradasi lebih sempit dan lebih tersebar saat dither hidup.

Slider blur melompat 0 → 100 sekaligus: selisih antar-sampel (tiap 250 ms) [0.0427, 0.0361, 0.0118, 0.0147, 0.0077, 0.0102, 0.0092, 0.0046, 0.0049, 0.0104, 0.0082, 0.0085, 0.0121, 0.0068]. Tidak ada satu lompatan: transisi lewat spring.

Kebocoran: heap setelah GC paksa sebelum dan sesudah 20x ganti cover: **41.4 MB → 41.5 MB**. (Tekstur GL tidak diukur langsung.)

Screenshot: `evidence/cover_<jenis>.png` (7 cover), `final_desktop.png`, `final_desktop_search.png`, `final_mobile.png` (390x844), `final_reduced_motion.png` (prefers-reduced-motion).

## Bukti sebelum/sesudah (perbaikan yang berasal dari pengukuran)

| Temuan | Sebelum | Sesudah |
|---|---|---|
| Presisi kick | 0.55 | 0.98 (filter peluruhan 90 ms) |
| Bias waktu onset | −13…−15 ms | ≈ ±1 ms |
| Kontras aktif tercatat 4.378 (< 4.5) karena margin hysteresis | pelanggaran | margin dihapus, tes property lulus 300 run |
| Grayscale mendapat chroma 0.085 | gagal tes | anti-lumpur hanya untuk C ≥ 0.06 |
| Scroll lirik meleset | `content-visibility` mengubah `offsetTop` | dihapus; offset diukur ulang tiap pergantian baris |
| CLS | 0.005 | 0 (placeholder cover) |
| Scrim bertepi keras di x=34vw | terlihat di screenshot | gradien radial lembut |
| Kontras piksel nyata vs app | 4.05-4.22 pada 2 cover | 6/7 lolos |

## Yang SUDAH, BELUM, GAGAL diuji

* SUDAH: persistensi tinta, anti-pengulangan (terbatas), kehalusan antar-sampel, long task, CLS, heap, kebocoran 20x cover, banding dither, slider blur, kontras silang, 7 cover, viewport 1280x720 / 390x844 / 1366x768 reduced-motion (screenshot), pencarian nyata (iTunes+Deezer+Audius jalan, MusicBrainz 503), akurasi onset sintetis, tes warna.
* BELUM: perangkat/GPU nyata, side-by-side dengan demo Pavel, 1920x1080 dan 1366x768 non-reduced, uji trek nyata, lirik nyata word-sync di UI (parser teruji lewat tes manual terhadap sampel LRCLIB di `docs/api-samples`, belum otomatis), pemutaran file lokal + cover tertanam di UI, Hidden Gems di UI, tab capture (tidak dibangun), WebGL2 tidak ada (fallback gradien ada, tidak diuji otomatis), API timeout (kode ada, tidak diuji), profil memori GPU.
* GAGAL DIJALANKAN: tidak ada rekaman video/GIF (tidak ada tool perekam); bukti gerak berupa deret screenshot dan metrik.
