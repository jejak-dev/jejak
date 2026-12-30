# Changelog

Semua perubahan penting pada Jejak dicatat di berkas ini.

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/), dan nomor versi mengikuti [SemVer](https://semver.org/lang/id/).

## [Belum dirilis]

## [0.2.0-beta.14] - 2026-12-30

### Ditambahkan

- Browser: agent bisa membaca pesan console (`browser_console`) dan permintaan jaringan (`browser_network`) halaman yang diuji, dan diberi tahu bila klik, ketikan, atau navigasi memunculkan galat baru. Header, cookie, dan isi kiriman tidak disimpan; rahasia disamarkan.
- Browser: agent bisa menunggu teks, elemen, alamat, atau jaringan tenang (`browser_wait`) dan mengarahkan kursor untuk membuka menu atau tooltip (`browser_hover`, lewat izin).
- Browser: agent bisa mengunggah berkas ke halaman (`browser_upload`, lewat izin yang menampilkan daftar berkasnya). Hanya berkas di folder kerja sesi; berkas rahasia dan data Jejak ditolak.
- Berkas `.env`: agent kini bisa membuat, menambah, dan mengubah `.env` lewat Bash, juga di server lewat `ssh`. Nilai rahasianya tetap tidak ditampilkan, dan `.env` lokal yang sudah ada tidak bisa ditimpa utuh. Lewat `ssh`, Jejak tidak bisa memeriksa apakah berkasnya sudah ada.

### Diperbaiki

- Memory: ringkasan sesi tidak lagi terpotong di 2000 karakter; batas isi memory kini 8000. Jejak beta.13 dan yang lebih lama tidak bisa membaca memory yang lebih panjang dari 2000 karakter.
- Memory: jawaban yang lebih dari satu baris kini ikut masuk saat ringkasan sesi disatukan menjadi ringkasan proyek.
- Memory: satu memory panjang tidak lagi menyingkirkan hasil lain saat agent mencari.
- Perintah pembuat nilai acak seperti `$(openssl rand -hex 32)` tidak lagi ikut disamarkan di jawaban, sehingga bisa disalin utuh.
- Browser: tombol "Layar penuh" di aplikasi macOS kini benar-benar memenuhi jendela Jejak. Sebelumnya hanya ikonnya yang berubah. Escape atau tombol yang sama mengembalikannya.
- Panel: tombol "Perbesar jendela" hanya tampil bila ada lebih dari satu jendela; pada jendela tunggal tombol itu tidak berpengaruh.

## [0.2.0-beta.13] - 2026-12-27

### Ditambahkan

- Linux (.deb): pembaruan bisa dipasang dari dalam Jejak. Sistem meminta sandi lewat jendelanya sendiri; bila gagal, tersedia perintah terminal yang bisa disalin. Dari beta.12 atau yang lebih lama, versi ini masih perlu dipasang manual sekali.
- Linux (.deb): paket memasang izin sandbox (AppArmor) untuk Jejak di Ubuntu 23.10+, tanpa langkah manual.

## [0.2.0-beta.12] - 2026-12-27

### Ditambahkan

- Panel: tab Terminal dan Berkas bisa dibuka lebih dari satu lewat menu "+" ("Terminal baru", "Berkas baru"). Berkas yang dibuka, pencarian, suntingan yang belum disimpan, dan layar terminal tetap ada saat pindah tab.
- Perintah dari tab Perintah berjalan di tab Terminal baru, sehingga terminal yang sedang dipakai tidak terganggu.
- Kecepatan model: tiap jawaban menampilkan token per detik (hanya waktu model menulis), dan halaman Pemakaian membandingkannya per provider dan model, termasuk model tanpa tarif.

### Diperbaiki

- Tab Berkas: berkas terbuka dan suntingan yang belum disimpan tidak lagi hilang saat tab dipindah, panel ditutup, sesi berganti, atau halaman dimuat ulang. Menutup tab yang berisi suntingan kini bertanya dulu, dan tabnya diberi titik penanda.
- Tab Berkas: nama berkas tetap terlihat saat menyunting di panel yang sempit.
- Garis hitam tipis di bawah terminal tidak muncul lagi.
- Aplikasi macOS: bertanya dulu sebelum keluar, menutup jendela, atau memuat ulang bila ada suntingan berkas yang akan hilang.
- Jawaban yang gagal di sisi provider kini menyebut sebabnya, misalnya "Saldo atau kuota provider tidak cukup (402)", bukan "eksekusi gagal (success)".
- Terminal tidak lagi hilang saat pindah tab atau sesi, menutup panel, atau memuat ulang halaman: shell tetap hidup dan tersambung lagi beserta layarnya. Shell berhenti saat tabnya ditutup, sesinya dihapus, atau 8 jam tidak dipakai.

## [0.2.0-beta.11] - 2026-12-27

### Ditambahkan

- Browser: pilihan ukuran tampilan (ikuti panel, Desktop 1280, Tablet 768, HP 390), dan bentuk kursor mengikuti halaman (tangan di tautan, balok di teks).
- Sidebar: kotak cari kini juga mencari isi percakapan semua sesi (termasuk arsip dan proyek tersembunyi); memilih cuplikan membuka sesinya dan melompat ke pesan itu dengan kata yang dicari disorot.
- Pesan commit: gaya bisa dipilih di Pengaturan > Fitur (ikuti repo, Conventional Commits, gitmoji, ringkas, rinci, nomor tiket, atau templat sendiri) dengan contoh, bahasa, dan atribusi; tab Git punya tombol "Buat pesan" yang menyusun draf dari perubahan yang di-stage tanpa meng-commit.
- Sidebar: bagian "Perlu perhatian" berisi sesi yang menunggu kamu, gagal, atau selesai dan belum dibuka (juga di daftar ponsel), dengan "Tandai dibaca", pintasan `a`, dan perintah palet. Penanda "izin dilewati" kini berupa ikon perisai.
- Tab Android di panel kanan: layar emulator atau HP asli tampil dan bisa dikendalikan (sentuh, gulir, ketik, tombol sistem), emulator bisa dinyalakan dari daftar AVD, dan tangkapan layar bisa dilampirkan ke chat. Mati secara bawaan (Pengaturan > Fitur), memakai adb dan scrcpy yang terpasang.
- Bilah teks terpilih: tombol "Salin MD" dan "Salin WA" menyalin potongan sebagai Markdown atau berformat WhatsApp.
- Chat samping: tombol "Kirim ke chat utama" mengirim pertanyaan dan jawabannya sebagai acuan; pesan masuk antrean bila agent sedang bekerja.
- Sidebar: proyek dapat dilipat dan disembunyikan; proyek tersembunyi tampil di bagian "Proyek tersembunyi" untuk ditampilkan lagi, dan pencarian sesi tetap mencakup semua proyek.

### Diperbaiki

- Browser: alamat IP, port khusus, dan nama jaringan lokal bisa diketik tanpa skema. Bila skema tebakan gagal atau server diam, skema satunya dicoba; port yang biasa diblokir Chrome (1024 ke atas) dibuka; dan kegagalan memuat kini menampilkan penyebabnya.
- Browser: tangkapan layar untuk agent tidak lagi putih kosong saat halaman sudah digulir.
- Browser: menggulir dan menggerakkan mouse lebih mulus. Input dikirim lewat WebSocket dan gulir yang beruntun digabung, jadi tidak lagi ditolak karena terlalu cepat; di HP kolom alamat mendapat baris sendiri.
- Browser: halaman yang bergerak (gulir, animasi) kini setajam layar Retina; sebelumnya frame bergerak dikirim setengah resolusi dan baru tajam setelah diam 2 detik.
- Commit, PR, dan MR buatan agent tidak lagi otomatis membawa "Co-Authored-By: Claude" atau "Generated with Claude Code"; bawaannya kini tanpa nama AI.
- Teks yang belum terkirim di kolom balasan, chat samping, dan prompt sesi baru tidak lagi hilang saat pindah sesi, memuat ulang, atau membuka ulang aplikasi; baris sesi yang punya draf ditandai "Draf".
- Mengirim pesan antrean di tengah giliran tidak lagi menyembunyikan jawaban sebelumnya di balik "Bekerja", dan teks yang sedang mengalir saat giliran dihentikan kini tersimpan.
- Aplikasi desktop mempertahankan pengaturan tampilan antar peluncuran dengan memakai ulang port server yang sama.
- Chat samping: perintah tidak lagi bocor sebagai jawaban (alat tetap terdeklarasi tetapi selalu ditolak), status menjawab, selesai, dan dihentikan selalu terlihat beserta tombol "Hentikan", dan pertanyaan lanjutan ingat tanya-jawab samping sebelumnya.

## [0.2.0-beta.10] - 2026-12-27

### Ditambahkan

- Tiap jawaban menampilkan lama eksekusi prompt, dan jawaban terakhir menampilkan total durasi sesi. Sesi lama tidak punya data durasi.
- Pengaturan > Tampilan: pilihan Mode, 12 keluarga palet warna (terang dan gelap) selain warna Jejak, dan gaya permukaan Classic atau Glass. Data palet diambil dari Kabmo (MIT).
- Pengaturan > Tampilan: pilihan font untuk antarmuka, teks jawaban dan judul, serta kode dan terminal (font bundel latin atau font kustom yang terpasang di perangkat).

### Diperbaiki

- Warna terang di terminal (kuning, sian, putih) kini terbaca pada tema terang.
- Layar HP: tab Berkas menampilkan daftar berkas lagi.

## [0.2.0-beta.9] - 2026-12-26

### Diperbaiki

- Linux: deteksi sandbox mencoba menjalankan `bwrap`, bukan hanya mengecek apakah terpasang. Di Ubuntu 23.10+ yang memblokirnya lewat AppArmor, `jejak doctor` dan Pengaturan kini menjelaskan penyebab dan cara memperbaikinya (langkahnya juga ada di README).

## [0.2.0-beta.8] - 2026-12-25

### Diubah

- Chat samping tampil seperti percakapan: pertanyaan dalam gelembung di kanan, kutipan sebagai kartu "Cuplikan", tabel bergaris horizontal, baris salin/bacakan/waktu, dan kolom tanya berbentuk kapsul dengan dikte.

## [0.2.0-beta.7] - 2026-12-25

### Ditambahkan

- Menu model punya kolom cari bila modelnya lebih dari delapan, dan daftarnya bergulir pendek, baik di sesi baru maupun di kolom balasan.

### Diperbaiki

- Windows: akar drive bisa ditelusuri di pemilih folder, penjaga jalur tulis sandbox mengenali pemisah jalur Windows, dan proyek memory Claude tetap dikenali lewat nama pendek 8.3.
- Windows: indeks memory bisa dibangun ulang karena kunci berkasnya dilepas saat ditutup, ringkasan sesi memakai garis miring untuk jalur berkas, dan doctor tidak lagi memperingatkan izin gaya Unix.
- Galat folder yang tak terbaca kini membawa sebab aslinya.

## [0.2.0-beta.6] - 2026-12-18

### Diubah

- Jejak untuk macOS kini memakai cangkang native Swift, menggantikan Tauri. Pemakaian memori webview jauh lebih rendah dan stabil selama pemakaian panjang. Ada menu View > Reload (Cmd+R), dan halaman dimuat ulang otomatis bila proses render mati (dengan jeda bertahap; setelah empat kali mati dalam semenit, tampil layar galat dengan tombol Coba lagi). Installer dmg macOS kini berisi cangkang Swift. Windows tetap memakai Tauri.
- Pengguna Jejak Tauri di macOS otomatis pindah ke cangkang Swift lewat pembaruan biasa. Data, sesi, dan login tetap; pengaturan pembaru dibawa sekali dari pengaturan Tauri.
- Notifikasi dari cangkang Swift tidak berbunyi kecuali diminta.

### Ditambahkan

- Mode suara narator ("Bicara dengan Jejak"): tombol gelombang di sebelah ikon mikrofon membuka percakapan suara bolak-balik untuk menanyakan progres sesi, izin yang menunggu, antrean, dan status tim. Narator memfokuskan jawaban pada sesi yang sedang dibuka dan memakai model sesi itu bila model narator di Pengaturan > Fitur dikosongkan.
- Dikte dan tombol Bacakan memakai pengenal dan suara native macOS di cangkang Swift. Suara Bacakan bisa dipilih di Pengaturan > Fitur > Suara narator.
- Tab Kinerja di panel kanan menampilkan pemakaian CPU dan memori Jejak.
- Nada notifikasi bisa diunggah sendiri (Pengaturan > Fitur > Nada notifikasi, maksimal 1 MB).
- Seleksi baris di penampil kode atau teks di pratinjau Markdown bisa disematkan ke konteks sebagai `@berkas#L4-19`.
- Lebar kolom chat bisa digeser dari kedua tepinya, dan pemisah penampil dengan pohon di panel Berkas bisa digeser.
- Usulan "Gabungkan ringkasan sesi" di Memory bisa diabaikan.
- Unduhan dari halaman Jejak (berkas di panel Berkas, ekspor Design) tersimpan di folder Downloads lalu ditampilkan di Finder.

### Diperbaiki

- Bundle id cangkang Swift disamakan dengan Tauri (`io.github.jejak-dev.jejak`), sehingga keduanya berbagi data dan izin.
- Koreksi otomatis macOS tidak lagi mengubah ketikan di kolom pesan.

## [0.2.0-beta.5] - 2026-12-16

### Diubah

- Chat samping (`/btw`) pindah ke tab Samping di panel kanan: kolom pesan langsung kosong setelah bertanya, jawaban tampil mengalir, dan riwayat tanya-jawab sesi tersimpan selama halaman terbuka.

### Diperbaiki

- Pertanyaan samping tidak lagi gagal saat model butuh lebih dari 30 detik membaca percakapan panjang.

## [0.2.0-beta.4] - 2026-12-16

### Ditambahkan

- Tab Berkas punya pilihan "Semua berkas (folder sesi)" bila folder sesi bukan repo git tetapi berisi beberapa repo, sehingga folder di luar repo bisa dibuka. Tab Git dan Perubahan tetap per repo.

### Diperbaiki

- Tes di Windows tidak lagi gagal saat membersihkan folder sementara yang berkasnya masih terbuka.

## [0.2.0-beta.3] - 2026-12-15

### Ditambahkan

- Rel navigasi pesan di tepi kiri timeline: satu titik per pesan pengguna, titik pesan yang sedang dibaca disorot. Arahkan kursor ke titik untuk melihat cuplikan prompt, awal jawaban, urutan pesan, dan waktunya; klik untuk melompat ke pesan itu. Rel disembunyikan di layar sempit dan perangkat sentuh.

## [0.2.0-beta.2] - 2026-12-14

### Ditambahkan

- Sesi agy bisa memakai mode lewati izin, dengan peringatan bahwa sandbox Jejak tidak berlaku. Penjaga rahasia tetap menahan akses ke berkas rahasia. Anak tim yang dijalankan agy tetap tidak boleh memakai mode ini.
- Sesi agy bisa memakai skill Jejak: daftar skill dikirim ke agy, dan menu slash di sesi agy menampilkannya. Skill yang berkasnya ada di folder aplikasi (misalnya ego-browser di /Applications) disalin ke `~/.jejak/agy-skills` karena agy tidak bisa membaca folder itu.
- Sesi agy bisa membaca memory Claude Code proyek lewat indeks `MEMORY.md` bila pengaturan pengguna Claude aktif.

### Diubah

- Kartu Agent eksternal di Pengaturan menjelaskan bahwa agent dipilih sebagai mesin lewat menu provider di kotak Sesi baru.

## [0.2.0-beta.1] - 2026-12-14

### Ditambahkan

- Laporan akhir sesi: ringkasan berkas yang diubah, perintah dan hasil tes, tindakan yang tersisa (centang tersimpan), dan catatan agent lewat tool `report_note`. Tampil sebagai tab Laporan di panel kanan dan kartu di timeline, bisa diekspor ke Markdown. Butir laporan bisa diserahkan ke agent ("Minta agent kerjakan") atau dilompati ke buktinya di timeline.
- Deteksi multi-repo otomatis: repo git bersarang di folder kerja dikenali tanpa perlu workspace, dan repo yang ditampilkan bisa dipilih.
- Antigravity (`agy`) bisa dipilih sebagai mesin sesi biasa di bagian "Agent eksternal" pada pemilih provider, lengkap dengan pilihan model dan upaya yang bisa diganti di tengah sesi. Tool agy tampil seperti tool Claude (Bash, Edit, Write, Read), token per giliran dicatat, memory Jejak dan MCP eksternal tersedia lewat MCP, dan sesi dilanjutkan setelah server restart.
- Penjaga rahasia menahan perintah dan penulisan berkas agy ke berkas rahasia; agy tetap bisa membaca berkas tanpa kartu izin, dan Jejak memberi peringatan bila itu menyentuh berkas rahasia.

### Diperbaiki

- Repo git bersarang yang belum dilacak tak lagi dihitung sebagai berkas repo induk.
- Tautan `file://` dari agent eksternal tampil sebagai kode jalur, bukan teks Markdown mentah.
- Lencana sesi agent eksternal menampilkan nama model yang benar-benar dipakai, termasuk model bawaan.
- Panel kanan kembali bisa diklik saat sidebar tersembunyi di layar sempit.

## [0.1.0] - 2026-12-14

### Diubah

- Rilis resmi pertama. Isinya sama dengan 0.1.0-beta.33, yang sudah dipakai sehari-hari tanpa masalah; tidak ada perubahan kode sejak beta itu.

## [0.1.0-beta.33] - 2026-12-11

### Diperbaiki

- Pencarian `agy` di lokasi umum kini mencoba `.exe` dan `.cmd` di Windows. Tes pencarian tak lagi bergantung pada pemisah path sehingga lulus di CI Windows (rilis beta.32 gagal di gerbang CI karena itu).

## [0.1.0-beta.32] - 2026-12-11

### Ditambahkan

- `team_spawn` dengan `harness` kini boleh memakai `model` untuk memilih model agent eksternal (Antigravity: `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-pro-orchestrator`, `claude-sonnet-5-5`, dst). Model yang tak dikenal memberi peringatan berisi daftar yang tersedia dan agent memakai bawaannya. Kombinasi dengan `profile` tetap ditolak.

### Diperbaiki

- Penampil berkas menampilkan gambar (png, jpg, gif, webp) dan memutar video (mp4, webm, mov), tidak lagi hanya "Berkas biner tidak ditampilkan".
- Pohon berkas di sisi kanan penampil berkas kini selalu bisa digulir di cangkang macOS (WebKit): tingginya tak lagi bergantung pada `height: 100%`.
- Ringkasan akhir yang panjang tak lagi terkubur di blok "Bekerja" bila agent masih memanggil satu tool kecil sesudahnya; yang terlipat hanya narasi sebelumnya, sedangkan ringkasan dan kalimat penutup tetap tampil.
- Agent diberi tahu bahwa tugas latar (`run_in_background`, `&`, nohup) mati begitu giliran selesai, supaya tidak lagi menjanjikan "aku kabari saat selesai" untuk worker yang sudah terhenti.

## [0.1.0-beta.31] - 2026-12-11

### Ditambahkan

- Jendela konteks terdeteksi otomatis dari `/v1/models` provider kustom bila profil belum mengisinya (llama.cpp, vLLM, OpenRouter, dll). Auto compact kini mengikuti jendela model sebenarnya, bukan tebakan 1 juta token. Angka yang diisi di profil tetap didahulukan.

### Diperbaiki

- Agent eksternal ACP (Antigravity) kini ditemukan di aplikasi desktop walau `agy` ada di `~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`, atau Homebrew. Sebelumnya aplikasi yang dibuka dari Finder hanya memakai PATH sistem sehingga anak tim gagal dengan "Antigravity tidak terpasang".

## [0.1.0-beta.30] - 2026-12-09

### Diperbaiki

- Profil provider dengan base URL kustom tetapi tanpa API key (misalnya server lokal tanpa autentikasi) tak lagi jatuh ke login OAuth Claude dan gagal dengan "OAuth session expired". Jejak kini mengirim kunci pengganti ke CLI.

## [0.1.0-beta.29] - 2026-12-07

### Diperbaiki

- Server MCP baru kini selalu punya waktu dibuat dan diubah yang sama. Selisih satu milidetik di sini menggagalkan build 0.1.0-beta.28, jadi isi versi itu terbit di versi ini.

## [0.1.0-beta.28] - 2026-12-07

### Ditambahkan

- Pilihan "Upaya" (reasoning effort) di menu model: Rendah, Sedang, Tinggi, Ekstra, Maks, atau Bawaan. Berlaku untuk sesi baru dan sesi berjalan (mulai giliran berikutnya). Bawaan tidak mengirim apa pun ke provider.
- Blok teks di percakapan memunculkan bilah "Tanyakan di chat sampingan", "Kutip", dan mikrofon. Hasilnya masuk kolom balasan; tidak ada yang terkirim otomatis.

## [0.1.0-beta.27] - 2026-12-03

### Diperbaiki

- Galat "Claude Code terlalu lama" dari SDK Agent kini dijelaskan dalam Bahasa Indonesia beserta saran perbaikan, dan Pengaturan bagian SDK memperingatkan CLI `claude` yang lebih lama dari syarat SDK terpasang.

## [0.1.0-beta.26] - 2026-12-03

### Diperbaiki

- Aplikasi desktop tak lagi membeku (tidak bisa diklik) saat pembaruan sudah tersedia tetapi belum dipasang dan pemeriksaan berkala berjalan lagi. Bila versi lama sudah terlanjur macet, tutup paksa, buka lagi, lalu pasang pembaruan ini.

## [0.1.0-beta.25] - 2026-12-03

### Ditambahkan

- Menu klik kanan pada daftar berkas dan tab Perubahan: "Lampirkan sebagai konteks" dan "Salin" (path relatif atau nama).
- Menyeret folder ke komposer memasukkan jalurnya sebagai mention.
- Panel kanan tanpa tab menampilkan peluncur alat, lengkap dengan pintasan untuk Perubahan, Browser, Berkas, dan Terminal. Tab terakhir kini boleh ditutup.

### Diubah

- Tab Berkas berupa pohon dengan satu kotak filter (awalan `?` mencari isi repo), ikon per jenis berkas, dan berkas yang diabaikan git tampil redup. Filter ikut menampilkan folder induk.

## [0.1.0-beta.24] - 2026-11-27

### Ditambahkan

- Tab "Tugas latar" di panel kanan: tugas latar belakang sesi (Bash latar, Monitor, subagent) dengan lama berjalan, tombol Berhenti (saat giliran berjalan), dan bagian terlipat "Selesai". Tugas yang tersisa saat giliran berakhir ditandai "dihentikan saat giliran berakhir".
- Tombol "Tambah ke konteks" di penampil berkas, daftar, pohon, dan tab Perubahan.

### Diperbaiki

- Pesan pertama setelah giliran dengan tugas latar tak lagi gagal "Giliran kosong".
- Judul kartu laporan anak tim tidak lagi ganda dengan labelnya.

## [0.1.0-beta.23] - 2026-11-27

### Ditambahkan

- Tim agent: sesi induk membagi pekerjaan ke sesi anak paralel lewat tool `team_spawn`, `team_list`, `team_status`, `team_result`, `team_message`, dan `team_stop`. Anak memakai worktree sendiri, mode tak pernah lebih longgar dari induk, dan hasilnya kembali ke induk sebagai pesan terbingkai. `JEJAK_TEAM=0` mematikan fitur.
- UI tim: sidebar bersarang, tab Tim, kartu laporan anak di timeline, pita sesi anak, dan konfirmasi menghentikan anak bersama induk.
- Biaya tim: anggaran dan Goal induk menghitung biaya anak, plafon opsional `JEJAK_TEAM_COST_CAP_USD`, dan halaman Usage mengelompokkan per tim.
- Preset peran `peneliti`, `pengulas` (baca-saja), dan `pelaksana` pada `team_spawn`.
- Anak tim bisa dijalankan agent eksternal ACP; daftar dan status agent eksternal ada di Pengaturan.

### Diperbaiki

- Auto compact model non-Claude tidak lagi terpicu di 200 rb token; batas mengikuti jendela konteks provider.

### Diubah

- CI rilis beta membersihkan aset versi lama otomatis: hanya dua versi terbaru yang tersisa di rilis `beta`.

## [0.1.0-beta.22] - 2026-11-23

### Diperbaiki

- Dialog "Pilih folder" di macOS: klik Batal menutup dialog, tidak lagi membuka dialog kedua.
- Cangkang native (macOS, Windows, Linux): klik kanan tak lagi menampilkan menu peramban bawaan (Back, Reload, dst.); item penyuntingan tetap ada.

## [0.1.0-beta.21] - 2026-11-23

### Diperbaiki

- CI rilis membaca semua aset rilis (paginasi), sehingga potongan pembaruan native macOS Intel dan Linux masuk ke `latest.json`.
- Cangkang native Linux mencoba lagi menjalankan sidecar saat biner masih "busy" (ETXTBSY); tes Linux arm64 tidak lagi gagal acak.

## [0.1.0-beta.20] - 2026-11-23

### Ditambahkan

- Cangkang native (pratinjau, di samping aplikasi Tauri): jendela tipis dengan WebView sistem yang memuat UI web yang sama, untuk macOS (AppKit + WKWebView), Windows (WPF + WebView2), dan Linux (GTK3 + WebKitGTK; paket .deb dan tar.gz). Server berjalan sebagai sidecar dan berhenti bersih saat jendela ditutup.
- Pembaru otomatis cangkang native di tiga sistem operasi: manifest `latest.json` yang sama, tanda tangan minisign diverifikasi sebelum arsip dibuka, kunci platform `*-native` terpisah dari artefak Tauri.
- Teks cangkang native dua bahasa (Indonesia dan Inggris).
- CI rilis membangun, menandatangani, dan melampirkan artefak native macOS, Windows, dan Linux; kegagalan build native tidak memblokir rilis.

## [0.1.0-beta.19] - 2026-11-20

### Ditambahkan

- Plugin: marketplace plugin bisa ditambah dari URL GitHub lewat panel plugin.
- Memory: detail memory tampil di modal, dan baris daftar menjadi tombol ringkas.
- Provider: tombol "Muat model" kini juga membaca jendela konteks tiap model dari `/v1/models` provider (`context_length`, `context_window`, `max_context_length`, `max_model_len`, `max_input_tokens`) dan mengisi kolom jendela yang masih kosong.

### Diperbaiki

- Model non-Claude tidak lagi auto compact di 200 rb token: jendela konteks profil diteruskan ke CLI lewat `CLAUDE_CODE_MAX_CONTEXT_TOKENS`.
- Tunnel menjalankan `cloudflared` lewat jalur lengkap sehingga jalan di aplikasi desktop tanpa PATH Homebrew.
- Judul dan deskripsi baris memory membungkus, tidak lagi terpotong elipsis.
- Saklar plugin memakai switch, bukan kotak centang.
- Tautan web di app desktop dibuka di browser sistem.
- Ringkasan sesi memory memakai sisa anggaran dan menjaga baris markdown jawaban akhir.

## [0.1.0-beta.18] - 2026-11-20

### Diperbaiki

- Build binary: impor `?raw` dari @open-pencil/kiwi (skema Figma) kini dikenali saat kompilasi, sehingga binary desktop kembali terbangun.

## [0.1.0-beta.17] - 2026-11-20

### Ditambahkan

- Design (D1): tab Desain dan kanvas frame. Desain berupa HTML biasa di folder `design/` repo (`design.json`, `pages/`, `tokens.css`); tiap halaman tampil sebagai frame iframe tersandbox (tanpa jaringan, CSP ketat) dengan preset desktop, tablet, dan mobile, zoom, geser, dan tata letak tersimpan. Alat Pilih menampilkan info elemen (selector, gaya, HTML) dan menyisipkannya ke pesan untuk diubah agent. Mode lebar menyempitkan sidebar agar kanvas leluasa.
- Design (D2): agent mengubah desain dari kanvas. Alat `design_patch` (perubahan terarah per elemen dengan `baseMtime`), `design_screenshot` (tangkapan frame dari kanvas yang terbuka), `design_comments` dan `design_comment_resolve`. Pengguna menambah komentar pada elemen terpilih, pin bernomor tampil di frame, dan daftar komentar bisa dikirim ke agent. Mode Fokus (tombol atau F) membuat kanvas memenuhi jendela dengan baris pesan melayang.
- Design (D3): sistem desain. Panel Token menyunting variabel `design/tokens.css` (warna, ukuran, font) dan frame memuat ulang setelah disimpan. `design/DESIGN.md` memuat blok otomatis berisi token dan halaman terkini yang dibaca agent. Halaman bisa dibuat varian (mis. gelap, kosong, galat) dan halaman sekelompok digambar dalam satu kotak berlabel. Catatan tempel bebas di kanvas disimpan di `design.json`.
- Design: `DESIGN.md` bawaan kini memuat bagian "Kualitas visual (anti-slop)" agar agent merancang halaman dari subjek, bukan template (rencana palet/font/tata letak, isi teks nyata, penanda khas generator, tipografi, dan kualitas dasar seperti responsif 390 px serta `prefers-reduced-motion`).
- Design: skill `design-antislop` dipasang otomatis ke `.claude/skills/` proyek saat Mulai desain, sehingga agent memakainya tanpa langkah tambahan.
- Design: ekspor desain lewat rute `design/export` — satu halaman diekspor sebagai HTML mandiri (CSS dan aset sudah di-inline, tanpa runtime frame), dan folder `design/` diekspor sebagai satu arsip ZIP.
- Design: ekspor PNG dari kanvas. Menu `⋯` frame mengunduh satu halaman sebagai PNG (1x atau 2x), dan chip Ekspor mengunduh seluruh kanvas sebagai satu PNG (semua frame ditangkap berurutan lalu disusun dengan margin; komposisi diperkecil bila sisi terpanjang melebihi 8192 px).
- Design: ekspor desain sebagai proyek React (Vite + TypeScript) berdiri sendiri lewat `design/export?format=react`; tiap halaman dikonversi mekanis menjadi satu komponen.
- Design: menu Ekspor lengkap (HTML per frame, ZIP folder, proyek React, prompt pemecahan komponen).
- Design: penulis berkas Figma (.fig) di server dari scene graph (`POST design/export-fig`); frame, teks, warna, garis tepi, sudut bulat. Dependensi baru `@open-pencil/fig`, `@open-pencil/kiwi` (MIT) dan `fflate` supaya skema biner Figma tidak ditulis ulang.
- Design: menu Ekspor memuat "Berkas Figma (.fig)": runtime frame menangkap kotak, warna, garis tepi, sudut, dan teks dari DOM (pesan `scene`), server menulis .fig; gambar, svg, dan background-image dirasterisasi (maks 800 px) jadi isi kotak, bayangan menjadi efek Figma.
- Design: ekspor Figma memperbaiki ikon svg yang kosong (style inline membuang gambar dari kanvas) dan teks satu baris tidak lagi menumpuk karena font pengganti lebih lebar (ukuran otomatis).
- Design: ekspor Figma tidak lagi menaruh kotak abu-abu di bawah gambar dan svg yang berhasil dirasterisasi.
- Design: ekspor Figma membawa gradien linear (`linear-gradient`) dan auto layout untuk flex satu baris; auto layout hanya dipakai bila hitungan tata letak Figma cocok dengan posisi DOM (selain itu posisi mutlak).
- Browser: situs `http://` (misalnya IP server tanpa HTTPS) kini terbuka; Chrome headless tidak lagi menaikkan ke https lalu gagal tanpa turun balik.

### Diperbaiki

- Tes menu slash dan e2e mode fokus tidak lagi flaky di runner CI yang sibuk (menunggu kondisi, bukan jeda tetap).

## [0.1.0-beta.15] - 2026-11-18

### Diubah

- Terminal memakai emulator xterm.js (mendukung vim, htop, kursor, warna penuh, seleksi/salin) dan soket WebSocket dua arah yang menyambung ulang otomatis dengan layar dipulihkan dari riwayat terbaru; memperbaiki layar terminal yang kadang gantung tanpa prompt. Menambah dependensi @xterm/xterm dan @xterm/addon-fit.

## [0.1.0-beta.14] - 2026-11-18

### Ditambahkan

- Gambar dan video buatan agent di folder kerja sesi (png, jpg, gif, webp, mp4, webm, mov) tampil sebagai thumbnail di timeline, termasuk berkas yang dibaca lewat Read; klik membuka pratinjau besar dengan navigasi, video bisa diputar. URL luar tidak dirender.
- Gambar lampiran di komposer dan pesan terkirim bisa dipratinjau (lightbox).

### Diperbaiki

- `/compact` tak lagi menampilkan galat "Giliran kosong" padahal kompaksi berhasil.
- Menu "/" di komposer langsung memuat ulang daftar perintah setelah pengaturan Claude, skill, atau plugin diubah (sebelumnya basi sampai halaman dimuat ulang).
- Tab Skills memperingatkan bila skill pengguna (~/.claude) belum dipakai sesi karena "Muat pengaturan pengguna" mati (penyebab skill tak muncul di menu "/").
- Nama folder di sidebar dan label path di Windows kini hanya nama foldernya (bukan path penuh `C:\...`).
- Pilihan Proyek di halaman Instruksi dan skills kini mengutamakan folder sesi, bukan folder data aplikasi.
- Halaman Instruksi dan skills (CLAUDE.md, Skills, Subagent, Hooks) di Windows tidak lagi menolak cwd bergaya `C:\...` dengan "cwd harus berupa path absolut".

## [0.1.0-beta.13] - 2026-11-18

### Diperbaiki

- Tes kode QR tidak lagi gagal acak di CI lambat (menunggu tombol muncul, bukan jeda tetap 60 ms); ini yang menggagalkan gerbang rilis beta.12.

## [0.1.0-beta.12] - 2026-11-18

### Diperbaiki

- Browser: popup atau tab yang tertutup sebelum sempat diaktifkan tidak lagi mematikan server ("Server Jejak berhenti", `Tab tidak ditemukan`).

## [0.1.0-beta.11] - 2026-11-18

### Ditambah

- Windows: tombol "Pilih folder" membuka dialog folder Explorer (lewat PowerShell), seperti Finder di macOS.

### Diperbaiki

- Windows: sesi baru tanpa pilihan sandbox eksplisit dibuat tanpa sandbox, sehingga prompt pertama tidak lagi gagal dengan "Sandbox required but unavailable".

## [0.1.0-beta.10] - 2026-11-18

### Diperbaiki

- Tes PTY env tersaring tidak lagi balapan dengan gema perintah (menggagalkan gerbang rilis beta.9; beta.9 tidak terbit).

## [0.1.0-beta.9] - 2026-11-18

### Diperbaiki

- Windows: CLI `claude` yang ditemukan sebagai shim npm (`claude.cmd`) diganti target aslinya (`claude.exe` atau `cli.js`), sehingga sesi tidak lagi gagal dengan `spawn ... EINVAL`.
- Popover "Pilih folder" muncul di bawah baris opsi komposer, bukan di pojok halaman.

## [0.1.0-beta.8] - 2026-11-18

### Ditambah

- Akses dari mana saja lewat Cloudflare Tunnel: hostname, token, dan saklar di Pengaturan, Jejak menjalankan `cloudflared` sendiri. Token tersimpan 0600, perubahan hanya dari komputer server.
- Tempel JSON konfigurasi (`mcpServers`) untuk menambah server MCP sekaligus, dengan pratinjau sebelum disimpan; nilai rahasia tidak ditampilkan.
- Tab Terminal bergaya Claude: permukaan polos, langsung terbuka, kursor blok berkedip.

### Diubah

- Pratinjau Markdown berkas dan dokumen Rencana/PRD dirapikan seperti Claude: tipografi, warna, tabel berlebar alami dengan scroll, dan tombol perbesar ke modal.

### Diperbaiki

- Warna seleksi di penyunting berkas kini transparan sehingga teks yang diblok tetap terbaca.

## [0.1.0-beta.7] - 2026-11-17

### Ditambah

- APK Android klien tipis yang membuka server Jejak lewat WebView; dibangun dengan `bun run build:apk` dan dilampirkan ke rilis GitHub bila rahasia keystore diisi.
- Tata letak mobile satu kolom: layar sesi, chat, dan panel terpisah dengan tombol kembali, bukan laci.

## [0.1.0-beta.6] - 2026-11-17

### Ditambah

- Agent boleh membaca `.env` dengan nilai rahasia disamarkan (host, port, dan nama basis data tetap terlihat; kata sandi, token, dan kredensial dalam URL disembunyikan).
- Env untuk perintah: kredensial dari berkas `.env` dipasang ke semua perintah Bash tanpa pernah dilihat agent; diatur di bagian "Env untuk perintah" pada tab Rahasia.
- Agent boleh membuat berkas `.env` baru atau menyalin dari `.env.sample`, tanpa menimpa yang sudah ada.

### Diperbaiki

- Drop berkas dan gambar ke komposer berfungsi di app desktop.
- Giliran kosong dan kompaksi yang gagal tampil sebagai gagal, bukan "selesai" tanpa hasil.
- Angka konteks yang tak masuk akal (melewati jendela, mis. 100% palsu) dikoreksi dari ringkasan usage giliran.
- Pesan "data lebih baru" menyebut lokasi aplikasi yang sedang berjalan.

## [0.1.0-beta.5] - 2026-11-16

### Ditambah

- Atur sandi akses dari Pengaturan (Akses & sandi); Keluar tampil setelah sandi dibuat.
- Akses dari perangkat lain: Pengaturan (Akses & sandi) bisa menyalakan listener kedua di jaringan (port 4747, bisa diubah) supaya Jejak dibuka dari HP atau laptop lain; hanya menyala bila sandi tersimpan ada.
- Kode QR untuk tiap alamat akses jaringan di Pengaturan, supaya HP tinggal memindai.
- Arahkan pesan antrean ke giliran yang sedang berjalan (steering) tanpa menghentikannya.
- Pencarian teks di tab Files memakai `git grep` (menghormati `.gitignore`), dengan regex PCRE, kata utuh, glob sertakan/kecualikan, sorotan kecocokan, dan hasil per berkas.
- Prompt tertahan: sesi baru bisa menunggu sesi lain selesai ("Tunggu sesi" di komposer), daftar "Tertahan" di sidebar, dan Batal memulihkan draf.
- Tugas terjadwal: halaman Schedules untuk sesi otomatis sekali, berulang, atau harian (waktu lokal server); mode tanpa izin tidak diizinkan.
- Tab Konteks di panel kanan: pemakaian jendela konteks, token, biaya, hitungan alat, dan giliran per sesi.
- Saran prompt berikutnya sebagai chip di atas komposer; konsolidasi ringkasan sesi di halaman Memory.
- Tes e2e Playwright (`bun run test:e2e`) dan job CI-nya.
- Plugin Claude Code: tab Plugin di halaman Instruksi (daftar terpasang, saklar per plugin) dan sub-tab Jelajahi untuk memasang atau mencopot plugin dari marketplace.
- Beranda menampilkan daftar "Lanjutkan sesi"; keadaan kosong Jadwal punya tombol "Buat tugas pertama".

### Diubah

- Pengaturan dipecah jadi bagian Provider, Keamanan, Biaya, Fitur, dan Sistem; footer sidebar dikelompokkan.
- Proses kerja giliran yang selesai dilipat jadi satu blok "Bekerja, N langkah"; tombol Hentikan pindah ke komposer.
- Label antarmuka diseragamkan ke bahasa Indonesia; tab dan saklar halaman Instruksi lebih jelas; pertanyaan agent yang sudah dijawab dilipat; header sesi lebih ringkas, terutama di HP.
- Tipografi memakai skala token (jawaban agen serif 15.5px, dasar 14px, teks terkecil 12px); lencana header tidak terpotong dan persen konteks tampil.

### Diperbaiki

- Tombol Keluar tidak lagi tampil di aplikasi desktop (sandi internalnya tidak dikenal pengguna, sehingga keluar berarti terkunci sampai restart).
- Kartu Akses dari jaringan langsung menyegarkan status setelah sandi dibuat atau dihapus.
- Sandi lama yang salah di kartu Akses & sandi kini menampilkan galat, tidak lagi memantulkan ke layar login.

## [0.1.0-beta.4] - 2026-11-15

### Ditambah

- Panel Browser: Chromium terpisah dengan tampilan langsung, banyak tab, riwayat, ukuran tampilan, kontrol klik, gulir, ketik, salin, tempel, dan layar penuh. Bisa dinyalakan dari kartu Fitur di Pengaturan tanpa restart.
- Agen memakai browser yang sama dengan panel lewat tool `browser_*` (navigasi, snapshot, klik, ketik, tab, dan `browser_screenshot`). Tool baca berjalan otomatis, aksi lewat modal izin, dan isi halaman diperlakukan sebagai data tak tepercaya.
- Panel kanan berupa jendela bertumpuk dengan strip tab dan rel ikon vertikal berkelompok; lebarnya bisa digeser 280–1400 px mengikuti ukuran jendela.
- Mode plan dengan kartu rencana ringkas di chat dan dokumen lengkap di panel Rencana.
- Memory Claude Code per proyek tampil di panel Memory (baca-saja), dengan sinkron opsional memory proyek aktif Jejak ke folder memory Claude Code (hanya berkas `jejak_*`, dengan deteksi konflik).
- Revisi memory lewat `replaces` dengan blok Sebelum/Sesudah dan tombol Terapkan revisi; berkas memory bernama terbaca dengan judul H1 dan `INDEX.md` otomatis.
- Antrean pesan terlihat di bawah komposer, dengan Kirim sekarang dan hapus per pesan.
- Sesi yang terputus (aplikasi berhenti) bisa dilanjutkan; Approve, Revisi, dan jawaban pertanyaan tetap aktif setelah pemulihan.
- Komponen Select bersama menggantikan semua `<select>` bawaan peramban.
- Konfirmasi modal untuk hapus provider, memory, worktree, checkpoint, perubahan, MCP, workspace, runner, mundur percakapan, mulai tujuan, rollback SDK, dan restart pembaruan.

### Diubah

- Mengganti mode izin di tengah giliran langsung berlaku untuk izin berikutnya dan yang sedang menunggu.
- Mengganti sandbox saat sesi berjalan menghentikan giliran lalu melanjutkannya otomatis dengan mode baru.
- Jarak antara ringkasan langkah dan teks agen dirapatkan; baris tombol salin tidak lagi memakai ruang di layout.
- Tampilan panel Browser tajam di layar Retina (render 2×, kualitas JPEG 80, kanvas memakai rasio piksel layar).
- Profil tanpa model bawaan memakai model pertamanya, dan catatan identitas model ditambahkan di system prompt untuk penyedia non-Claude.
- Nama bawaan profil baru menjadi Provider dengan penomoran.

### Diperbaiki

- Browser menyingkirkan Chrome yatim yang menahan profil dan mencoba ulang sekali; port DevTools usang dibuang sebelum Chrome dijalankan, dan peluncuran gagal cepat bila Chrome berhenti.
- Browser tidak meninggalkan Chrome yatim saat Jejak berhenti atau server berhenti di tengah peluncuran.
- Back, forward, dan reload browser menunggu navigasi selesai.
- Penjaga rahasia memory tidak lagi menolak jalur berkas panjang; ringkasan sesi memakai jalur relatif dan galat penyimpanannya dicatat.
- Pemulihan setelah restart menutup permintaan izin yang menggantung sebagai sesi dihentikan.
- Entitlement JIT untuk sidecar Bun agar Claude Agent SDK dapat dimuat di Jejak.app.
- Pemutaran ulang event sesi lama dibatch agar antarmuka tidak membeku.
- Isi memory dirender sebagai Markdown.

## [0.1.0-beta.3] - 2026-11-14

### Diubah

- Workflow GitHub memakai `actions/checkout` v5 (Node 24).

## [0.1.0-beta.2] - 2026-11-14

### Diperbaiki

- Tes proses versi data tidak lagi gagal pada versi pra-rilis, sehingga gerbang rilis lolos.

## [0.1.0-beta.1] - 2026-11-14

### Ditambah

- CLI dan server Jejak: perintah `serve`, `doctor`, `--version`, serta autentikasi opsional dengan sandi tunggal.
- Panel klien: sidebar sesi, timeline percakapan, komposer bergaya chip, panel kanan, mode terang/gelap, dan palet perintah.
- Sesi paralel dengan buffer event berurutan, streaming SSE, persistensi SQLite, sambung ulang, dan mundur percakapan.
- Panel Git dan worktree terisolasi per sesi: status, stage, commit draf, riwayat, hapus, dan pulihkan.
- Panel Berkas dan Perubahan: penjelajah folder, editor berkas, pencarian teks, diff per hunk, tolak, dan urungkan hunk.
- Memory lapis 1 dan 2 dengan berkas Markdown sebagai sumber, halaman Memory, dan jembatan MCP (`memory_search`, `memory_propose`).
- Workspace multi-repo: daftar workspace, repo tambahan per sesi, danIkhtisar layanan repo untuk agent.
- Server MCP eksternal dan internal: halaman pengelolaan, tes koneksi, dan pemasangan ke sesi.
- Indexer repo GitLab dan folder lokal dengan klon dangkal hanya-baca, tool pengindeksan, dan antarmuka pengindeksan.
- Mode Goal: perintah `/goal`, batas giliran, penanda di timeline, dan notifikasi tujuan.
- Peluncur perintah proyek: skrip package dan perintah kustom dengan konfirmasi berhash, tab Commands, dan terminal PTY.
- Audit log append-only dengan penyamaran rahasia, retensi, dan halaman log audit.
- Mode izin per tool, mode bypass dengan kill switch, sandbox Bash terarah, dan pemblokiran akses berkas rahasia.
- Halaman penggunaan, anggaran, instruksi, penyedia, dan pengindeksan.
- Dikte suara di komposer dengan persetujuan privasi dan pilihan bahasa.
- PWA: service worker, manifest, ikon, dan area aman notch untuk layar mobile.
- Tab Wiki GitLab: pohon halaman, tautan antarhalaman, penyegaran, dan kutip ke komposer.

### Diubah

- Tampilan jawaban dan langkah agent dirapikan menjadi timeline ringkas ala Claude.
- Jendela konteks dihitung per model, termasuk tarif per model dan estimasi biaya.
- Penyimpanan lampiran pesan memakai folder lampiran terpisah yang boleh dibaca agent.
- Penyedia dan model dapat diganti langsung dari bar balasan, berlaku untuk giliran berikutnya.
- Provider punya profil cadangan yang dipakai otomatis bila giliran gagal sebelum ada output.

### Diperbaiki

- Pencarian memory untuk agent memakai OR antar kata, sehingga kueri model tidak lagi sering kosong.
- Ukuran konteks mengikuti batas pemadatan (compact) terbaru, bukan angka dari giliran lama.
- Jalur `/tmp` dan `/private/tmp` dianggap sama, dan sesi worktree dikelompokkan di bawah repo asal.
- `/btw` memisahkan blok teks dengan paragraf baru.
- Popover konteks dan panel geser menutup saat klik di luar atau tekan Esc.

## [0.0.1]
