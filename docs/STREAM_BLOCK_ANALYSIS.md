# Analisis pemblokiran stream (InnerTube)

Bukti mentah: `docs/data/stream-probe.jsonl` (dibuat `scripts/probe-stream.mjs`), plus pemanggilan langsung ke proxy Tinta yang berjalan (`curl`, di bawah). Dijalankan dari sandbox dengan IP datacenter Google Cloud `34.105.78.35`, 4 video × 4 client.

## Batas kejujuran

Saya **tidak bisa mereproduksi 403 di Vercel** dari sandbox ini (tidak ada akses deploy ke `tinta-9e3k.vercel.app`). Yang terbukti di sini adalah perilaku YouTube terhadap IP datacenter pada waktu pengujian. Penyebab kegagalan di Vercel di bawah ditandai **Terbukti** (diamati langsung), **Konsisten dengan bukti** (didukung kode Metrolist/respons tapi tak diuji di Vercel), atau **Tidak terbukti**. Untuk menutup celah itu, endpoint `GET /api/yt/stream/<id>?check=1` sekarang mengembalikan kode kegagalan per client, jadi satu request ke deploy Vercel sudah cukup untuk menentukan penyebab sebenarnya (lihat "Cara mendiagnosis di Vercel").

## Hasil probe

| Client | `/player` | playability | URL audio | Media (`Range: 0-1`) |
|---|---|---|---|---|
| ANDROID_VR 1.65.10 | 200 | OK (4/4 video) | langsung (`url`), itag 139/140/249/251 | **206** `audio/mp4` (4/4) |
| IOS 21.03.1 | 200 | OK (4/4) | langsung, itag 139/140/249/250/251 | **206** (4/4) |
| WEB_REMIX 1.20250310 | 200 | **UNPLAYABLE** "The page needs to be reloaded." (4/4) | tidak ada | - |
| TVHTML5 embedded | **403** (4/4) | - | - | - |
| VISIONOS 1.02 (diuji lewat proxy Tinta) | 200 | OK | langsung | **206** |

Pengamatan pada URL yang didapat:

- Tidak ada `pot=` (PO Token) dan tidak ada parameter `n=` pada client ANDROID_VR/IOS/VISIONOS → tidak perlu decipher n-param atau signature. Semua `adaptiveFormats` audio punya `url` langsung, bukan `signatureCipher`.
- URL memuat `ip=34.105.78.35`, yaitu **IP pemanggil `/player`** (sama dengan hasil `api.ipify.org` dari sandbox). URL googlevideo terikat IP peminta.
- Proxy Tinta, request nyata:
  - `GET /api/yt/stream/J7p4bzqLvCw?check=1` → `{"ok":true,"client":"VISIONOS","mime":"audio/mp4","expiresInSec":21539,"attempts":[{"client":"VISIONOS","code":"OK"}]}`
  - `Range: bytes=0-99` → `206`, `content-range: bytes 0-99/3264188`, `accept-ranges: bytes`, 100 byte diterima.
  - `Range: bytes=3000000-3000999` (seek) → `206`, `content-range: bytes 3000000-3000999/3264188`.
  - Di browser headless: lagu "Negoro Angin" diputar lewat proxy (waktu berjalan 0:09 → 0:10 di screenshot `docs/screens/after/390x844-1-cover.png`), lirik per kata tampil.

## Sebab per hipotesis

| | Hipotesis | Status | Dasar |
|---|---|---|---|
| a | `/player` menolak (LOGIN_REQUIRED/bot/UNPLAYABLE/umur/wilayah) | **Terbukti untuk WEB_REMIX** (`UNPLAYABLE: The page needs to be reloaded`, karena client web butuh sesi/PO token/versi sah). Tidak terjadi untuk VISIONOS/ANDROID_VR/IOS dari IP ini | probe |
| b | URL didapat tapi 403 saat diputar | **Tidak terjadi** dari IP ini (206 di semua client OK). Resolver tetap memprobe rentang awal dan akhir sebelum memakai URL | probe |
| c | URL terikat IP peminta; resolve di server A, putar di browser IP B → 403 | **Terbukti sebagai mekanisme** (`ip=` di URL). Arsitektur Tinta sudah menghindarinya: resolve dan pipe byte terjadi di proses yang sama, browser hanya bicara ke `/api/yt/stream`. Bila URL mentah dikirim ke browser, ini akan 403 | `ip=` di URL; kode proxy |
| d | Reputasi IP datacenter diblokir / bot-check | **Tidak terbukti hari ini** (IP GCP lolos). Catatan lama repo bilang sandbox diblokir hampir semua lagu; itu tidak terulang, jadi sifatnya tidak stabil per waktu dan per IP. Konsisten dengan bukti: Vercel (AWS) bisa berbeda | probe vs `AUDIT.md` lama |
| e | Client web butuh PO Token, client lain tidak | **Terbukti** untuk WEB_REMIX (gagal). Metrolist mencantumkan WEB/WEB_REMIX dengan PO token; VISIONOS/ANDROID_VR/IOS dipakai tanpa token | probe; kode `innertubex` |
| f | n-param tidak di-decipher → throttling | **Tidak berlaku** untuk client yang dipakai (tidak ada `n=`). Akan berlaku bila client web dipakai | probe |
| g | `signatureCipher` tidak di-decipher | **Tidak berlaku** (semua `url` langsung). Bila ditemui, resolver kini melaporkan `SIG_FAIL` | probe, kode |
| h | URL kedaluwarsa / header / Range / CORS / batas durasi serverless | URL kedaluwarsa: `expire=` ≈ 6 jam (`expiresInSec` 21539). Mid-stream 403/410 kini ditangani (refresh sekali). **Batas durasi/bandwidth Vercel: tidak terukur.** Konsisten dengan bukti sebagai penyebab bila gagal setelah beberapa detik di Vercel: invokasi yang memipa audio berjalan selama lagu (menit); `maxDuration = 300` kini diminta pada route, tapi plan Hobby dapat membatasi | kode, dokumentasi platform |

**Root cause default yang saya pegang**: untuk IP datacenter, yang menentukan adalah (1) client mana yang dipakai (tokenless mobile/VR/visionOS lolos, web tidak) dan (2) apakah YouTube sedang memberi bot-check pada rentang IP itu. Urutan client di `stream.ts` sudah memprioritaskan client tokenless. Bila Vercel tetap gagal, kandidat paling mungkin adalah (d) atau (h), dan keduanya dapat dibedakan dengan endpoint diagnosis di bawah.

## Studi Metrolist (dibaca langsung dari kode)

Repo `MetrolistGroup/Metrolist@ffe8406` memakai pustaka terpisah `MetrolistGroup/innertubex@9470423`. Dari `models/YouTubeClient.kt` dan `strategy/PlaybackClientCatalog.kt`:

- `VISIONOS` 1.02, clientId 101, UA Safari 26, `deviceModel RealityDevice17,1`, `loginSupported=false`, `useSignatureTimestamp=false`, `useMusicPlayerEndpoint=true`, priority **100** (tertinggi). Persis sama dengan entri pertama di `stream.ts`.
- `ANDROID_VR` 1.65.10 (priority 40), 1.61.48 (64), 1.43.32 (82) dan varian `NO_AUTH`. Tinta memakai 1.65.10 dan 1.43.32.
- `TVHTML5` 7.x (75), `TVHTML5_SAMSUNG` (72), `TVHTML5_SIMPLY_EMBEDDED_PLAYER` 2.0, `WEB_REMIX` 1.2026…, `WEB_CREATOR`, `WEB`, `MWEB`, `WEB_EMBEDDED_PLAYER`. Client web butuh `poTokens` (player/gvs); TVHTML5 menandai PO token player "tidak wajib", GVS "opsional".
- Ada `signatureTimestamp` dan modul `cipher` (`RemotePlayerConfigParser`) untuk client web, serta SABR. Catatan di `DefaultStreamResolver.kt`: `CUTOFF_PROFILES = VISIONOS_SABR__nopo`, yaitu "YouTube mengakhiri media client ini setelah sekitar semenit untuk beberapa visitor ID". Itu risiko nyata bagi Tinta (VISIONOS didahulukan). Mitigasi yang ada: refresh/resume saat error; belum ada deteksi "terpotong 60 detik" khusus.
- Penanganan gagal: `ClientHealthTracker` per client, kategori `CDN_FORBIDDEN`, `SABR_ATTESTATION`, cooldown ekstraksi. Tinta meniru ini dengan breaker per client dan enum `FailCode`.

**Tidak diport**: deobfuscation signature/n-param, PO Token minting, SABR. Alasan: dari IP ini client tokenless sudah cukup dan port penuh adalah proyek tersendiri. Ini batas yang diakui.

## Perubahan kode

- `FailCode`: `LOGIN_REQUIRED, BOT_CHECK, UNPLAYABLE, GEO, HTTP_403, HTTP_410, HTTP_ERROR, NO_URL, SIG_FAIL, TIMEOUT` (+ `RATE_LIMITED` di proxy).
- Circuit breaker per client: 3 kegagalan beruntun → dilewati 5 menit (kegagalan khusus video, `UNPLAYABLE`/`GEO`, tidak menghitung).
- Proxy: 403/410 di tengah lagu → `forgetStream` + resolve ulang + lanjut dari byte yang sama; `req.signal` membatalkan fetch upstream; rate limit 90 permintaan/menit/IP; host upstream berasal dari respons InnerTube, bukan dari input pengguna (tidak ada open proxy). Proxy gambar memakai allowlist host (`googleusercontent`, `ggpht`, `ytimg`, `gstatic`) dan `redirect: "error"`.
- Klien: error audio → minta URL baru (`?refresh=1`) sekali dan lanjutkan dari detik yang sama → baru jatuh ke embed YouTube. Toast menjelaskan alasan (Indonesia).

## Cara mendiagnosis di Vercel

```
curl -s "https://tinta-9e3k.vercel.app/api/yt/stream/J7p4bzqLvCw?check=1"
```

- `ok:true` + `client` terisi: resolve berhasil; lanjut uji `-H "Range: bytes=0-99"` dan lihat status 206. Bila 206 benar tetapi musik putus di tengah → batas durasi/bandwidth (h).
- `ok:false` + `attempts[].code` = `BOT_CHECK`/`LOGIN_REQUIRED` untuk semua client → reputasi IP (d). Solusi: HomeNode di belakang Cloudflare Tunnel (IP rumahan), atau menjalankan proxy di VPS.
- `HTTP_403` pada probe media → URL terikat IP/bot-check di CDN (c/d).

## Batasan jujur proxy di Vercel

Setiap pemutaran menahan satu invokasi serverless selama lagu (menit) dan menghabiskan bandwidth keluar. Hobby punya batas durasi/transfer; bila terlampaui, solusi realistis adalah memindahkan **hanya** `/api/yt/stream` ke HomeNode (server kecil/Raspberry Pi/Termux + Cloudflare Tunnel) atau Cloudflare Worker, sementara UI dan metadata tetap di Vercel. Adapter egress tersebut **belum dibuat**; proxy kini satu implementasi yang mudah dipindah karena seluruhnya ada di satu route.
