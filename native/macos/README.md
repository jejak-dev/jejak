# Cangkang native macOS Jejak

Jendela tipis Swift 6 + AppKit + WKWebView yang menjalankan sidecar
`jejak serve --desktop` dan memuat UI web yang sama dengan Tauri. Pola mengikuti
cangkang Kabmo (`packages/macos`): tanpa runtime tertanam, tanpa kerangka
tengah. Pengganti `src-tauri` di macOS; Windows dan Linux menyusul.

## Isi

- `Sources/JejakShellCore`: logika murni (baris `JEJAK_READY`, token, daftar
  putih navigasi, pelacak biner, `SidecarProcess` dengan process group sendiri).
- `Sources/jejak-desktop`: AppKit (jendela, splash/galat, menu, jembatan).
- Jembatan halaman: `window.__TAURI_INTERNALS__.invoke` dipenuhi cangkang
  (info versi, notifikasi native); klien web tidak diubah.
- `desktop_stats` (tab Kinerja): memori (`ri_phys_footprint`, sama dengan
  `footprint`) dan CPU (selisih waktu CPU, persen satu inti, `null` pada sampel
  pertama) untuk cangkang, sidecar, dan proses WebContent. Logika hitung di
  `ProcessStats` inti. Uji: `JEJAK_DEBUG=1 JEJAK_STATS_SELFTEST=1` memanggilnya
  dua kali dari halaman dan mencatat hasilnya ke stderr.
- Dikte native (`DictationService.swift`, logika di `SpeechPolicy` inti):
  `dikte_status({ lang? })` → `{ tersedia, onDevice, izin }` (tanpa meminta
  izin); `dikte_mulai({ lang })` → `{ sesi, locale }`, meminta izin pengenalan
  ucapan dan mikrofon saat pertama; `dikte_berhenti`. `SFSpeechRecognizer`
  dengan `requiresOnDeviceRecognition` (galat bila tak ada model di perangkat,
  tak pernah ke server Apple) + `AVAudioEngine`. Hasil berupa event
  `jejak-dikte` di `window`, `detail = { jenis: sementara|final|galat|selesai,
  teks?, pesan?, sesi }`. Satu sesi sekaligus; berhenti saat jendela ditutup,
  halaman dimuat ulang, proses render mati, atau diam 60 detik.
- Bacakan native (`SpeechService.swift`, logika di `SpeechPolicy`/`VoicePicker`
  inti): `bacakan_status({ lang? })` → `{ tersedia, suara, kualitas }`;
  `bacakan({ teks, lang? })` → `{ id, suara }`; `bacakan_berhenti`. Memakai
  `AVSpeechSynthesizer` dengan suara terbaik terpasang (premium > enhanced >
  default). Satu ucapan sekaligus (ucapan baru menghentikan yang lama); status
  dikirim lewat event `jejak-bacakan` (`{ jenis: mulai|selesai|batal, id }`).
  Uji: `JEJAK_DEBUG=1 JEJAK_SPEECH_SELFTEST=1` menguji `dikte_status` dan alur
  `bacakan` tanpa meminta izin mikrofon.

## Build dan uji

```bash
bun run build:binary && bun run stage:sidecar   # sidecar segar (jangan pakai yang usang)
bash scripts/build-core.sh test                 # build core + tes harness mini
bash scripts/build-app.sh                       # build/Jejak.app (ad-hoc signed)
open build/Jejak.app
```

Skrip memakai `swiftc` langsung, bukan `swift build`: pada Command Line Tools
yang tak serasi (SDK lebih baru dari compiler) `swift-package` gagal dimuat dan
`swiftc` perlu `SDKROOT` lama; `scripts/env.sh` memilihnya otomatis. swift-testing
juga tak bisa dipakai di sana, jadi tes memakai harness mini (`Tests/.../Harness.swift`).
`Package.swift` dipertahankan untuk mesin dengan toolchain yang sehat.

## Identitas dan macOS minimum

Bundle id sama dengan Tauri: `io.github.jejak-dev.jejak` (dibaca `build-app.sh`
dari `identifier` di `src-tauri/tauri.conf.json`), supaya data WebKit
(localStorage, cookie), izin notifikasi/mikrofon, dan preferensi ikut terbawa
saat peralihan. Akibatnya `build/Jejak.app` lokal berbagi data itu dengan
Jejak terpasang, dan cek satu instans menganggap keduanya aplikasi yang sama.
Untuk uji lokal tanpa menyentuh Jejak terpasang dan datanya di `~/Library`,
jalankan dengan `JEJAK_DEBUG=1 JEJAK_ISOLATED=1` (dan `JEJAK_HOME` ke folder
sementara).

macOS minimum 12.0, sama dengan Tauri (`JEJAK_MACOS_MIN` di `scripts/env.sh`,
dipakai untuk `-target` swiftc dan `LSMinimumSystemVersion`). `build-app.sh`
gagal bila minos biner berbeda, dan memperingatkan bila minos sidecar lebih
tinggi. API yang lebih baru wajib dipagari `if #available`.

## Bahasa (id/en)

Teks tampilan lewat `L("kunci", "teks bawaan Indonesia")` (`Localization.swift`);
tabelnya di `Resources/{id,en}.lproj/Localizable.strings`, mengikuti bahasa
sistem (coba: `open build/Jejak.app --args -AppleLanguages "(en)"`). Menambah
teks = tambah kunci di KEDUA tabel; `scripts/check-strings.sh` (dijalankan
`build-app.sh`) gagal bila kunci tak sama atau ada kunci kode yang tak
terdaftar. Teks bawaan di kode menjaga pesan tetap terbaca bila tabel tak
ada (mis. tes di luar bundel .app).

## Unduhan

Tautan `a[download]` (ekspor Design lewat blob/data URL, `?download=1`) dan
respons `Content-Disposition: attachment` atau ber-MIME yang tak bisa
ditampilkan menjadi `WKDownload` (`DownloadController.swift`). Berkas disimpan
ke `~/Downloads` dengan nama bersih dan unik (`nama (1).ext`, ...; logikanya di
`DownloadPolicy` inti), lalu ditampilkan di Finder; galat tampil sebagai dialog.
Blob/data URL hanya diterima sebagai unduhan, daftar putih navigasi tak berubah.
Uji: `JEJAK_DEBUG=1 JEJAK_DOWNLOAD_DIR=<folder>` mengganti folder tujuan.

## Pembaru otomatis

Dibangun sendiri (`Updater.swift`), memakai kunci dan format manifest yang sama
dengan Tauri (`latest.json`, tanda tangan minisign `tauri signer`, kunci publik
dari `tauri.conf.json` yang ditanam ke Info.plist). Alur: periksa manifest kanal
(stabil/beta) → unduh `.app.tar.gz` → verifikasi minisign (BLAKE2b-512 + Ed25519,
varian "ED") → ekstrak aman → cek bundle id, versi, dan `codesign` → ganti `.app`
secara atomik → mulai ulang setelah proses lama keluar. Cek otomatis 15 detik
setelah mulai lalu tiap 6 jam (bila `autoCheck`).

- Manifest HARUS memuat platform `darwin-<arch>-native`; kunci Tauri
  (`darwin-aarch64`) sengaja diabaikan agar artefak Tauri tak pernah menimpa
  cangkang native. Membuat artefaknya: `scripts/package-update.sh <url>`.
  CI (`native-gabung`) menggabungkannya ke `latest.json` rilis lewat
  `scripts/merge-latest.sh`.
- Peralihan dari Tauri: `merge-latest.sh` juga mengisi `darwin-<arch>` dan
  `darwin-<arch>-app` dengan arsip native yang sama. Pembaru Tauri yang terpasang
  mengganti bundel `.app` di tempatnya dengan cangkang Swift, lalu
  `app.restart()` membukanya lewat `open -n` (nama executable sama). Satu arah:
  cangkang Swift tak pernah membaca kunci Tauri.
- Debug (`JEJAK_DEBUG=1`): `JEJAK_UPDATE_ENDPOINT` dan `JEJAK_UPDATE_PUBKEY`
  menimpa endpoint (boleh http/file) dan kunci; `JEJAK_UPDATE_SELFTEST=1`
  menjalankan alur periksa→pasang→mulai ulang otomatis dan melapor ke stderr.
  Rilis biasa selalu https dan kunci bawaan.

## Installer dmg

`scripts/package-dmg.sh build/Jejak.app <keluaran.dmg>` membuat dmg (volume
`Jejak`, berisi Jejak.app dan tautan `/Applications`) dengan `hdiutil`. CI
(`native-macos`) mengunggahnya sebagai `Jejak_<versi>_aarch64.dmg` dan
`Jejak_<versi>_x64.dmg`, nama yang sama dengan dmg Tauri dulu; job Tauri kini
hanya membangun Windows.

## Belum ada

Notarisasi dan ikon/menu lanjutan.
