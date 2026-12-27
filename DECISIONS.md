# DECISIONS

Setiap keputusan ditulis dengan alasan dan alternatif yang ditolak. Angka bukti ada di `EVIDENCE.md`.

## Arsitektur kehalusan (Langkah 1)

| Butir | Keputusan | Status |
|---|---|---|
| 1.1 Jam master | `AudioContext.currentTime - (outputLatency + baseLatency)` dibaca lewat `AudioEngine.songTime()`. Fitur audio, lirik, dan visual memakai `visualTime()` (jam yang sama + kalibrasi user). dt di-filter (spike dibatasi 2.2x dt terfilter, clamp 0.1 s), simulasi memakai substep (maks 3, tiap ≤ 25 ms). Seed acak (`Rng` mulberry32). Kecepatan dalam satuan sel/detik dan radius dalam tinggi layar, jadi tampilan sama di 60/120/144 Hz. | Dipakai |
| 1.2 Governor | `QualityGovernor`: EMA waktu frame (atau waktu GPU dari `EXT_disjoint_timer_query_webgl2`), histeresis (turun setelah 1.8 s melewati 1.22x anggaran, naik setelah 9 s di bawah 0.62x), satu level per kali. Saat level berubah, semua target di-resample bilinear (`copyInto`), bukan dibuat kosong. Opsi cap frame 30/60/auto dan mode hemat daya. Pause saat tab tersembunyi (`setPaused` mereset `lastNow` sehingga tidak ada lonjakan dt). Frame baru tidak di-submit selama GPU masih mengerjakan frame sebelumnya (fence), supaya antrean tidak menumpuk. | Dipakai |
| 1.3 Hot path | Semua program dikompilasi paralel (`KHR_parallel_shader_compile` bila ada) dan semua FBO dibuat di muka di balik layar "Menyiapkan air". Render target RGBA16F, blur di cahaya linear, dither blue-noise temporal (void-and-cluster 64x64 dibuat saat start). Readback asinkron lewat PBO + `fenceSync` (stats palet dan probe latar lirik). Splat digabung per pass (maks 16 momentum, 8 vortex, 8 tinta, 12 asap) lewat antrean yang di-prealokasi. Sisa alokasi kecil di jalur per-frame diakui di `EVIDENCE.md` (bukan nol mutlak). | Sebagian |
| 1.4 Thread | Analisis audio offline dan sintesis trek demo ada di Web Worker; ekstraksi warna di Web Worker. Render **tetap di main thread**: OffscreenCanvas+WebGL2 di worker didukung Chromium, tetapi UI/lirik/slider butuh sinkron dengan frame yang sama dan fallback-nya menambah kompleksitas; GPU yang mengerjakan beban berat sehingga main thread hanya submit command. SharedArrayBuffer ditolak: butuh COOP/COEP yang tidak bisa dijamin di hosting preview, dan transferable sudah cukup. AudioWorklet tidak dipakai karena jalur utama adalah analisis offline (lookahead). | Ditolak (dengan alasan) |
| 1.5 Smoother | Palet (18 nilai + 9 asap), blur, dan warna lirik semuanya `SpringArray`/`Spring` critically damped (omega 2.1, 7, 7 rad/s). Band audio: attack 35 ms / release 420 ms di domain dB-ternormalisasi. Ganti lagu: audio crossfade 1.6 s, palet morph lewat spring plus rentetan tetesan warna baru. **Catatan jujur**: ini morph warna pada layout tinta yang sama, bukan dua tinta yang saling menggeser. | Sebagian |
| 1.6 UI | Hanya transform/opacity/filter. Highlight kata lewat custom property `--p` (`@property`), ditulis satu kali per frame di satu hook rAF; geometri dibaca sekali per pergantian baris. Scroll lirik pakai spring + `translate3d`. Pointer listener passive. | Dipakai |
| 1.7 Metrik | `FrameMetrics` (ring buffer, p50/p95/p99, jank% = frame > 1.5x median), `PerformanceObserver` untuk longtask/LoAF/CLS. Overlay statistik (tombol `d`). Ambang: jank ≤ 10%, p99 ≤ 2.5x p50, longtask 0, CLS < 0.01 (di perangkat nyata; headless hanya relatif). | Dipakai |

## Mesin tinta (Langkah 2-3)

* **Representasi**: 6 konsentrasi warna (RGBA16F x2, MRT) yang selalu berjumlah 1 per piksel; tidak ada dissipation. Warna akhir dicampur di OKLCH saat display. Alternatif ditolak: advect RGB (jadi lumpur dan memudar).
* **Domain periodik** (REPEAT): tinta tidak pernah keluar dari layar, tidak ada lapisan batas. Konsekuensi: gerakan yang keluar di satu tepi muncul di tepi seberang.
* **Advection**: MacCormack dengan limiter min/max (2 pass), lalu *sharpening* `c^(1+k dt)` dan renormalisasi. Sharpening ini melawan difusi numerik yang kalau tidak akan membuat 6 warna lama-lama jadi abu rata. Diukur: entropi hue dan kerapatan tepi tidak turun selama 60 s.
* **Tetesan**: blob tinta + dipol vortex (pasangan Gaussian vortex berlawanan) + momentum awal, jadi muncul bentuk jamur/ubur-ubur lalu melipat. Buoyancy: tiap warna punya "berat" (lebih gelap = lebih berat), nol-rata-rata terhadap proporsi target.
* **Arus dasar**: fungsi alir (stream function) periodik dari 6 gelombang dengan bilangan gelombang bulat dan frekuensi tak-komensurabel (tidak berulang). Pengaduk: 3 lintasan Lissajous. Vorticity confinement 16.
* **Asap**: layer RGBA terpisah, dissipation 0.55/s, 6 emitter Lissajous, turbulensi curl halus hanya untuk asap. Pelengkap tinta, bukan pengganti.
* **Palette governor**: statistik 16x16 dibaca async tiap 0.5 s; warna yang kurang dari target diberi tetesan di sel paling kosong (tidak pernah menghapus tinta).
* **Blur**: piramida dual-Kawase (down 5 tap, up 8 tap, dicampur dengan level yang lebih tajam). Level kontinu: dua level bersebelahan di-crossfade, level di atasnya selalu dibangun sehingga tidak ada pop di batas integer.
* **Cat basah ("gloss")**: sorot spekular dari gradien medan warna, default 12 (rendah).

## Warna (Langkah 4)

* OKLab/OKLCH ditulis sendiri (matriks Ottosson, ±70 baris), bukan `culori` (1.1 MB tidak dipakai, shader harus punya matriks identik).
* Ekstraksi: k-means++ (8 klaster, 64x64). Skor = `area^0.4 x (chroma + 0.02) x keunikan hue`, jadi aksen kecil tetap terambil (diuji: teks merah ±1% piksel di cover hitam).
* **Harmoni default: Complementary**, gaya default **Soft**. Alasan: pada tiga cover uji (koral/navy, hitam+merah, warna-warni) komplementer menghasilkan kontras hue paling jelas tanpa tampak norak, sedangkan Split dan Analogous lebih datar. Opsi lain tersedia di panel.
* **Anti-lumpur lewat busur hue**: hue di-*unwrap* ke satu sumbu relatif ke warna utama; entri "lawan" ditempatkan di sisi jembatan (sisi yang tidak melewati zona 55-150 derajat atau yang dekat warna ketiga cover). Campuran = rata-rata L, C, dan hue berbobot chroma, jadi tengah campuran tetap berkroma (diuji dengan property test, 200 run).
* Zona lumpur (kuning-zaitun-cokelat): L dinaikkan dan chroma minimum 0.085 (hanya untuk warna berkroma ≥ 0.06; property test menemukan bug di mana grayscale ikut tertinggi).
* Cover gelap: base ditint ke hue aksen (L 0.17, C 0.05); lawan dibuat redup. Grayscale: tint dingin/hangat dari bias cover dan satu pasangan lawan lembut (C ≈ 0.03).
* Ditolak: **Mixbox** (lisensi CC-BY-NC-4.0, non-komersial) dan **Essentia.js** (AGPL-3.0).

## Audio (Langkah 5-6)

* Jalur utama: dekode penuh lalu analisis offline di worker (STFT 2048/hop 512, pita 20-60, 60-250, 250-500, 500-4k, 4k-16k Hz). Onset per kelas dari spectral flux log-magnitudo di pita rendah (kick), 1.5-6 kHz (snare), 7-16 kHz (hat), dengan ambang adaptif (rata-rata + k x simpangan baku, jendela 0.6 s). Kick dibedakan dari not bass dengan laju peluruhan energi 90 ms setelah onset.
* Tempo: autokorelasi + pencarian sisir (comb) halus periode/fase; grid tetap (tidak melacak perubahan tempo).
* **Kalibrasi menurut tes**: bias waktu onset terukur −13 s/d −15 ms, dikoreksi dengan konstanta `ONSET_LATENCY_WINDOW_FRACTION`. Parameter disetel pada trek sintetis yang sama dengan tes, jadi ada risiko overfit; trek nyata belum diuji (lihat EVIDENCE).
* Jalur B (tab capture real-time) **belum dibangun**. `getDisplayMedia` audio hanya dukungan Chromium desktop (tab) dan tanpa lookahead; diputuskan menunda sampai jalur A stabil.
* Spotify/Apple Music/YouTube embed tidak memberi akses sampel audio (DRM), jadi tidak dibangun di atasnya. Tidak ada sumber bajakan.
* Sumber audio yang berfungsi: file lokal (tag + cover tertanam lewat `music-metadata`, lazy-loaded), Audius (stream penuh, CORS `*`, diverifikasi), preview iTunes 30 detik (CORS `*`, diverifikasi), trek sintetis buatan sendiri.
* Mapping: kick = tetesan besar + dipol; snare = goresan memanjang + geser + tetesan kecil, sering warna lawan; hat = riak halus + kilau asap; bass = gyre global pasang-surut; mid/vokal = kecepatan/radius pengaduk dan vorticity; novelty tinggi = rotasi palet ±16° dan rasio warna lawan naik.

## Lirik (Langkah 7)

* **LRCLIB punya word-sync nyata**: respons `/api/get` memuat `hasWordSync` dan `lyricsfile` (YAML dengan `start_ms/end_ms` per kata) untuk beberapa lagu (diverifikasi pada Rick Astley). Rantai fallback: word-sync asli → LRC baris + estimasi per kata (suku kata) → statis → kosong. Juga LRC enhanced, SRT, TTML lewat drag & drop.
* LRCLIB adalah proyek komunitas, bukan sumber resmi; adapter bisa dimatikan (`lyricSourceEnabled`). Sumber tak resmi lain (NetEase/QQ/Musixmatch richsync) **tidak** dibangun: risiko legal dan stabilitas, dan LRCLIB sudah cukup.
* Font: Inter Variable (OFL-1.1), subset latin di-inline; aksara non-Latin lewat fallback sistem (Noto). SF Pro tidak boleh dipakai.
* Warna lirik adaptif: kandidat accent-tint → flow-tint → neutral-tint → hitam/putih, scrim radial lembut bila perlu, hysteresis (kandidat sebelumnya dicoba dulu), spring 7 rad/s. Cek silang di screenshot nyata menemukan kontras sebenarnya bisa sampai 10-25% lebih rendah dari aproksimasi probe, sehingga ditambah headroom 12% dan persentil probe dilebarkan ke p4/p96.

## Pencarian (Langkah 8)

Sumber terverifikasi dengan request nyata (`docs/api-samples`): iTunes (CORS `*`, cover hingga 3000 px), Deezer (tanpa CORS, hanya JSONP, cover_xl 1000 px), MusicBrainz + Cover Art Archive (CORS `*`, 1 req/detik, kadang 503), Audius (CORS `*`, audio penuh). Last.fm (butuh API key), Jamendo (butuh client_id), TheAudioDB (key) dilewati. Dedupe pada artis+album/judul ternormalisasi, ranking Dice-bigram (toleran typo) + resolusi + jumlah sumber. Kegagalan satu sumber tidak menjatuhkan yang lain. Hidden Gems: Audius (play < 4000) dan tag MusicBrainz, berlabel komunitas.

## Library

| Library | Keputusan | Alasan |
|---|---|---|
| @fontsource-variable/inter | Dipakai (OFL-1.1) | Karakter dekat SF, subset latin saja |
| music-metadata 13 (MIT) | Dipakai, lazy | Baca ID3/FLAC/M4A + cover tertanam |
| vitest, fast-check (MIT) | Dipakai (dev) | Tes unit dan property |
| culori, Meyda, Tweakpane, GSAP/Motion | Ditolak | Fungsi yang dibutuhkan kecil dan ditulis sendiri; kontrol ukuran dan kesamaan dengan shader |
| web-audio-beat-detector | Ditolak | Analisis sendiri sudah memberi tempo + fase + onset per kelas |
| Mixbox | Ditolak | CC-BY-NC-4.0 |
| Essentia.js | Ditolak | AGPL-3.0, 10 MB |
| Playwright | Alat uji di luar proyek | Bukan dependensi aplikasi |
