# Tinta

Pemutar musik dengan latar cat cair. Warna sampul lagu diekstrak (OKLab), diberi pasangan warna lawan, lalu dijatuhkan ke "air" WebGL2 yang **tidak pernah kosong**: tinta hanya berpindah, melipat, dan bercampur, digerakkan oleh musik.

## Menjalankan

```bash
npm install
npm run dev      # http://localhost:5173  (tambahkan ?level=4 untuk kualitas minimum)
npm run build    # hasil: dist/index.html (satu file)
npx vitest run   # tes unit, property, dan akurasi onset
```

Tekan **Mulai** (butuh gestur untuk membuka AudioContext). Jatuhkan MP3/FLAC/WAV/M4A/OGG ke jendela untuk memutar lagumu; file `.lrc`, `.ttml`, `.srt` untuk lirik; gambar untuk cover. Pintasan: `Spasi` putar/jeda, `S` cari, `D` statistik, `F` layar penuh.

## Yang ada

* Mesin tinta: 6 konsentrasi warna (MacCormack + limiter, vorticity, tetesan dipol, buoyancy) + layer asap, blur dual-Kawase, dither blue-noise temporal.
* Mesin warna: k-means++ di OKLab, harmoni komplementer (default) / split / analog / cover saja, Soft / Vivid / Deep, tema auto.
* Audio: analisis offline di worker (pita frekuensi, onset kick/snare/hat, tempo + fase, novelty), visual mengantisipasi ketukan.
* Lirik: word-sync nyata dari LRCLIB bila ada, fallback estimasi per kata; warna adaptif dengan cek kontras.
* Pencarian: iTunes, Deezer, MusicBrainz+CAA, Audius secara paralel; Hidden Gems.

Detail keputusan: `DECISIONS.md`. Bukti terukur: `EVIDENCE.md`, `evidence/`, `docs/api-samples/`.

## Batasan yang diketahui

* Jalur tab/system-audio capture belum dibangun.
* Angka performa di `EVIDENCE.md` berasal dari Chromium headless dengan **software renderer (SwiftShader)**; itu pembanding relatif, bukan fps GPU sungguhan.
* Pemisahan instrumen memakai pita frekuensi, bukan stem separation.
* Trek nyata berlisensi bebas belum dipakai untuk uji akurasi onset.
* Sumber lirik LRCLIB, Audius, dan tag MusicBrainz adalah proyek komunitas (tidak resmi), diberi label di UI.

## Kredit dan lisensi

* Ide dan struktur solver fluida: [PavelDoGreat/WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) (MIT, © Pavel Dobryakov). Kode di sini ditulis ulang dari nol (domain periodik, konsentrasi 6 warna, MacCormack) dan tidak menyalin kodenya.
* Font: Inter Variable, SIL OFL 1.1 (Rasmus Andersson).
* Trek demo "Arus Pertama" dan liriknya dibuat khusus untuk proyek ini (CC0).
* Library: React, Vite, Tailwind CSS, music-metadata (MIT), Vitest, fast-check (MIT).
* Cover dan lagu hasil pencarian berhak cipta pemiliknya: aman untuk pemakaian pribadi, perlu dicek bila dipublikasikan. API: iTunes Search, Deezer, MusicBrainz / Cover Art Archive, Audius, LRCLIB, dipakai sesuai batas laju masing-masing.
