# Tinta

Pemutar musik YouTube Music (InnerTube) dengan lirik per kata dan latar cat cair WebGL2.

- `src/engine`  fluid, warna, analisis audio, parser lirik (jalan di Web Worker)
- `src/client`  controller, player, penghubung ke worker
- `src/server`  InnerTube, resolver stream, penyedia lirik
- `src/app/api` route API

Tombol: Spasi putar/jeda, `/` cari, `n`/`p` lagu berikut/sebelumnya, `l` favorit, `f` layar penuh, `d` statistik.

Env: `DATABASE_URL` (wajib); `LYRICS_CONTACT`, `YT_VISITOR_DATA`, `YT_PO_TOKEN` (opsional).

Catatan analisis dan keterbatasan: lihat `AUDIT.md`.
