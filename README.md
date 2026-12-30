# IFL Event × Proton Academy Pontianak

Website event futsal dengan tampilan hitam-emas mengikuti logo yang diberikan. Termasuk halaman publik, jadwal dan hasil pertandingan, kalender event, profil academy, tautan Instagram, kontak panitia yang dapat diubah, dan panel admin dengan autentikasi server.

## Persyaratan
- Node.js 18 atau lebih baru
- npm
- VS Code (disarankan)

## Menjalankan di VS Code
1. Ekstrak ZIP, lalu buka folder `ifl-futsal-website` di VS Code.
2. Buka terminal pada folder proyek.
3. Install dependensi:
   ```bash
   npm install
   ```
4. Salin `.env.example` menjadi `.env`.
   - Windows CMD: `copy .env.example .env`
   - PowerShell: `Copy-Item .env.example .env`
   - macOS/Linux: `cp .env.example .env`
5. Edit `.env`. Ganti `SESSION_SECRET` dengan string acak minimal 32 karakter. Isi `ADMIN_USERNAME` dan `ADMIN_PASSWORD` dengan akun milik Anda. Jangan gunakan password contoh atau membagikan file `.env`. Password harus minimal 8 karakter.
6. Siapkan akun admin:
   ```bash
   npm run init-admin
   ```
   Jika `ADMIN_USERNAME` dan `ADMIN_PASSWORD` di `.env` telah diisi, skrip akan menggunakannya. Perintah ini membuat atau memperbarui hash password akun tersebut.
7. Jalankan server:
   ```bash
   npm start
   ```
8. Buka `http://localhost:3000` untuk website dan `http://localhost:3000/admin` untuk panel admin.

Database SQLite dibuat otomatis pada folder `data/` saat server dijalankan. Data event, pertandingan, hasil, kontak dan sesi login disimpan di server, bukan hanya di browser.

## Pasang seperti aplikasi
Website ini dapat dipasang sebagai aplikasi web (PWA) di Android, iPhone/iPad, dan desktop tanpa melalui Play Store atau App Store. Buka website melalui HTTPS:
- **Android:** ketuk **Pasang Aplikasi** atau buka menu Chrome (⋮) → **Install app / Tambahkan ke layar utama**.
- **iPhone/iPad:** buka di Safari, ketuk **Bagikan** → **Tambahkan ke Layar Utama**.
- **Desktop:** pilih ikon install di bilah alamat Chrome/Edge. Di Safari macOS, pilih **File → Add to Dock**.

Jika tombol **Pasang Aplikasi** tidak membuka dialog, tombol tersebut menampilkan petunjuk sesuai perangkat. Beranda dan aset statisnya dapat dibuka kembali saat offline setelah pernah dimuat; fitur yang memerlukan server tetap memerlukan koneksi internet.

## Fitur panel admin
- Login menggunakan username dan password yang diverifikasi server dengan bcrypt.
- Membuat, mengedit, dan menghapus event.
- Membuat, mengedit, dan menghapus jadwal pertandingan; daftar jadwal dan hasil dapat dicari berdasarkan nama tim home atau away. Nama tim yang pernah dimasukkan manual dapat dipilih kembali pada event/kategori yang sama, dengan logo terakhir ikut digunakan.
- Mengunggah logo PNG, JPG, atau WEBP untuk tim home dan away pada setiap pertandingan.
- Menampilkan profil skuad tiap peserta per kategori, termasuk foto pemain, nomor punggung, posisi, foto pelatih, dan jabatan ofisial.
- Menghubungkan peserta yang dipilih di form pertandingan dengan logo tim, roster pemain, dan pencatat gol.
- Mengimpor daftar peserta setiap event dari Excel, termasuk nama dan logo tim; halaman event menampilkan jumlah serta daftar logo peserta dengan navigasi khusus.
- Membuka jadwal dan hasil khusus event dari tombol **DETAIL PERTANDINGAN**. Setiap jadwal/hasil dapat dibuka untuk melihat pencetak gol dan kartu tanpa menampilkan pencetak gol di daftar pertandingan.
- Membuat beberapa kategori/divisi untuk satu event, menetapkan kategori pada tiap pertandingan, dan menampilkan fixture per kategori pada halaman event tersendiri.
- Mengisi atau mengosongkan skor; skor yang diisi akan tampil pada bagian hasil.
- Mencatat pencetak gol pertandingan selesai dari roster pemain tim dan menampilkan leaderboard top scorer per event/kategori dari fase liga dan babak gugur, tanpa fase grup; gol bunuh diri menambah skor lawan, ditandai OG pada detail pertandingan, dan tidak dihitung sebagai gol pemain.
- Mencatat kartu kuning dan merah dari roster pemain pada pertandingan selesai.
- Mengisi babak dan menit setiap gol/kartu serta memilih Man of the Match dari roster kedua tim; detail pertandingan memisahkan kejadian Babak 1 dan Babak 2, dan pemain dapat dicatat mencetak gol lebih dari sekali.
- Mengatur fase pertandingan (grup, gugur, atau lainnya), skor, dan adu penalti.
- Menyimpan otomasi klasemen, kelolosan, dan bagan gugur untuk konfigurasi kompetisi yang sudah tersimpan; pengaturan klasemen sementara disembunyikan dari panel admin.
- Mengatur status pertandingan, babak, lapangan, dan event terkait. Nama grup tidak lagi wajib; pertandingan fase grup tanpa nama grup dihitung bersama dalam satu klasemen "Liga".
- Mengatur dua nomor WhatsApp admin, email, lokasi, dan deskripsi; tombol kontak Admin 1 dan Admin 2 ditampilkan pada halaman publik.
- Mengelola sponsor melalui panel admin dengan nama, peran/keterangan, logo, dan link tujuan; logo sponsor pada halaman publik dapat membuka Instagram atau situs web.
- Membuat akun peserta dari tab **Akun Peserta** di panel admin, mengubah username, dan mereset password.
- Mengelola voting pemain per event/kategori: QRIS, buka/tutup voting, verifikasi voucher, leaderboard, dan riwayat aktivitas.
- Mengganti username dan password admin melalui panel, dengan verifikasi password saat ini.
- Batas percobaan login, hash password bcrypt, cookie sesi HttpOnly/SameSite, validasi Origin pada permintaan perubahan data, dan sesi tersimpan di SQLite.
- Database disimpan di server; API penambahan, perubahan, dan penghapusan memerlukan sesi admin yang valid.

Logo tim dapat ditambahkan atau diganti melalui form tambah/edit pertandingan. Setelah event dipilih, pilih peserta dari daftar tim terdaftar untuk mengisi nama dan memasang logo peserta secara otomatis; tim yang tidak terdaftar tetap bisa dimasukkan manual. Logo otomatis disesuaikan ke kotak dengan mempertahankan rasio aslinya, jadi tidak terpotong atau berubah bentuk. Pilih file pada bagian **LOGO TIM HOME** dan **LOGO TIM AWAY** untuk mengganti logo pertandingan secara manual. Format yang diterima PNG, JPG, dan WEBP, maksimal 1 MB per logo. File logo disimpan di folder `team-logos/` dalam `DATA_DIR`, jadi gunakan penyimpanan persisten pada hosting agar logo tetap tersedia setelah restart atau deploy.

### Event, kategori, dan halaman jadwal
1. Saat menambah atau mengedit event, masukkan nama kategori/divisi seperti `U-12`, `U-15`, dan `Umum` pada kolom **KATEGORI PERTANDINGAN / DIVISI** (pisahkan dengan koma atau baris baru).
2. Pada form pertandingan pilih event, kategori, dan isi jadwal, tim, serta skor seperti biasa.
3. Tampilan publik klasemen/bagan dan pengaturan klasemen di admin untuk sementara disembunyikan. Otomasi serta konfigurasi kompetisi yang sudah tersimpan tidak dihapus.

### Peserta, roster, dan leaderboard
1. Tambahkan kategori/divisi pada event.
2. Saat membuat pertandingan, pilih tim untuk memasang logonya. Setelah mengisi skor akhir, catat pencetak gol, jumlah gol, babak dan menit setiap kejadian, kartu, serta Man of the Match. Centang **OG** untuk gol bunuh diri agar golnya menambah skor lawan, bukan hitungan gol pemain. Pemain yang sama dapat dicatat beberapa kali untuk gol yang berbeda.
3. Halaman event menampilkan pencetak gol terbanyak dari hasil fase liga dan babak gugur yang selesai; gol fase grup tidak dihitung. Daftar dapat difilter menurut kategori.

Foto tim, pemain, dan ofisial menerima PNG, JPG, atau WEBP maksimal 1 MB per file dan disimpan pada folder `team-logos/` dalam `DATA_DIR`. Pastikan hosting memakai penyimpanan persisten.

### Pendaftaran tim
Pendaftaran tim event melalui link sudah dinonaktifkan. Data pendaftaran dan tim event yang berasal dari fitur tersebut dibersihkan saat server dimulai; jadwal dan hasil pertandingan tetap dipertahankan.

Tim yang sudah login dapat mengirim pendaftaran untuk event berstatus **Pendaftaran Dibuka** dari halaman profil tim. Pendaftaran dan roster berstatus menunggu hingga admin menyetujuinya; hanya setelah disetujui tim muncul di daftar peserta event. Admin dapat menetapkan tahun lahir minimal, maksimal, atau rentang (misalnya 2018–2019) untuk setiap kategori, serta batas maksimal 1–30 pemain per tim untuk tiap event. Pemain di luar batas kategori tidak dapat dipilih, dan roster yang melebihi batas event ditolak server. Pendaftaran memerlukan logo tim, minimal satu pemain, satu pelatih, dan satu ofisial. Dari daftar event di panel admin, unduh **Nama pemain Excel** untuk mendapatkan satu file per event, sheet per kategori, dan daftar nama yang dikelompokkan per tim.

### Akun dan direktori tim
1. Akun tim hanya dapat dibuat admin melalui tab **Akun Peserta** di `/admin`. Halaman `/login-tim` tidak menyediakan pendaftaran akun. Admin menetapkan nama tim, username, dan password awal; akun tim tidak memakai email.
2. Peserta login menggunakan username. Setelah login, peserta dapat mengubah username dengan konfirmasi password saat ini dan mengganti password sendiri. Jika peserta lupa password, admin dapat meresetnya langsung dari panel akun tanpa email atau password lama.
3. Password selalu disimpan sebagai hash dan tidak bisa dibaca oleh admin maupun peserta setelah disimpan. Saat reset, admin membuat password baru dan menyampaikannya secara aman kepada peserta; peserta sebaiknya langsung menggantinya.
4. Tim dapat menambah atau menghapus hingga 300 pemain dan 10 pelatih/ofisial. Data pemain mencakup foto, nomor, posisi, tempat/tanggal lahir, dan NIK. ID Card dibuat otomatis saat pemain atau staf ditambahkan; kartu baru tetap privat dan nonaktif sampai roster disetujui admin. NIK hanya terlihat bagi tim pemilik dan admin.
5. Admin memverifikasi pemain melalui tab **Tim & Pemain**. Semua pemain tampil di direktori publik `/tim` dengan statusnya; kartu menampilkan tempat/tanggal lahir dan usia normal yang diperbarui saat ulang tahun, sementara NIK tetap privat.
6. Akun lama tetap menggunakan nilai username yang sudah tersimpan. Email lama, jika ada, tidak dipakai untuk login atau pemulihan akun tim.

### IFL Player Pass — Digital Membership
1. Login ke `/admin`, buka tab **ANGGOTA & DIGITAL**. Anggota dan kartu ditampilkan dalam kartu terpisah per tim. Pemain mendapat akun setelah roster disetujui admin; pelatih/ofisial mendapat akun saat ditambahkan ke roster tim. Anggota manual yang dibuat admin juga langsung mendapat akun.
2. Username akun baru dibuat dari nama anggota (huruf kecil, spasi menjadi titik; nama yang sama mendapat akhiran angka). Password awal pemain memakai tanggal lahir format `YYYY-MM-DD`; pelatih, ofisial, dan anggota manual memakai `12345678`. Kredensial awal ditampilkan saat akun dibuat, dan admin dapat mengatur ulangnya dari daftar anggota. Peserta bisa mengganti username/password sendiri di `/akun-peserta`.
3. Pengunjung membuka `/player-pass` untuk melihat daftar tim, memilih tim, lalu membuka kartu pemain/pelatih/ofisial. Halaman publik hanya untuk melihat kartu; fitur unduh PNG tersedia dari menu Profil setelah login ke akun tim dan hanya untuk anggota tim tersebut. Kartu yang belum disetujui tetap privat. Tautan kartu aktif juga dapat dibuka lewat `/player-pass?token=...`, tetapi jangan dipublikasikan sembarangan. Penerbitan ulang admin mencabut tautan lama.
4. Status anggota ditampilkan sebagai **AKTIF** atau **NONAKTIF** di panel admin. Admin dapat mengaktifkan atau menonaktifkan anggota; tautan kartu tetap dapat dibuka saat anggota nonaktif, dengan status **INACTIVE** ditampilkan pada kartu.
5. Peserta membuka kartu dari `/akun-peserta` atau tautan privat `/player-pass?token=...` dan memperbesar QR. Unduhan PNG dikelola dari profil akun tim; fitur scan petugas dan riwayat masuk tidak digunakan, dan server tidak mencatat aktivitas scan. Database menyimpan hash token untuk validasi dan salinan terenkripsi untuk tampilan akun peserta; gunakan `SESSION_SECRET` yang stabil antar-deploy. Admin dapat mencabut kartu dan mencari/filter anggota.

Data identitas pass dan kartu disimpan di tabel `ifl_*` terpisah. Saat server dijalankan, tabel lama untuk log scan, hak akses event, dan akun petugas gate dihapus. Foto manual disimpan di `DATA_DIR/team-logos/`, sehingga direktori tersebut harus persisten pada hosting.

### Voting pemain
1. Pengunjung membuka `/voting`, lalu membuat akun dengan nama, email, WhatsApp, dan password minimal 8 karakter.
2. Dengan Midtrans aktif, pemilih memilih voucher Rp10.000/10 poin, Rp15.000/15 poin, atau Rp20.000/20 poin untuk membuat QRIS dinamis. Pembayaran diverifikasi melalui notifikasi server Midtrans dan poin ditambahkan otomatis. Tanpa kredensial Midtrans, sistem tetap memakai QRIS manual yang diunggah admin dan bukti yang disetujui admin.
3. Admin membuka voting pada event dan kategori yang sudah memiliki roster pemain disetujui. Setiap vote memakai 1 poin.
4. Pemilih memilih event/kategori, memberi vote kepada pemain, lalu melihat saldo, leaderboard, dan riwayat transaksinya. Leaderboard dipisahkan per event/kategori; admin dapat melihat transaksi dan aktivitas voting terbaru.

#### Mengaktifkan pembayaran QRIS otomatis
1. Buat dan verifikasi akun merchant Midtrans, lalu aktifkan QRIS di dashboard Midtrans.
2. Atur `MIDTRANS_SERVER_KEY` sebagai environment variable rahasia, `MIDTRANS_ENV=sandbox` untuk pengujian, dan `MIDTRANS_API_BASE_URL=https://api.sandbox.midtrans.com` (atau `https://api.midtrans.com` untuk produksi). Server key hanya digunakan di backend; jangan kirim ke browser atau commit ke Git.
3. Di pengaturan notifikasi Midtrans, set **Payment Notification URL** ke `https://<domain-website>/midtrans/notification`. Endpoint memvalidasi signature Midtrans sebelum mengubah status transaksi atau menambahkan poin.
4. Uji transaksi sandbox sampai notifikasi settlement masuk dan poin bertambah otomatis. Setelah akun dan QRIS produksi disetujui, ganti `MIDTRANS_ENV=production`, `MIDTRANS_API_BASE_URL=https://api.midtrans.com`, dan gunakan server key produksi.

Jika `MIDTRANS_SERVER_KEY` kosong, sistem menggunakan mode manual. QRIS manual dan bukti pembayaran disimpan pada `data/voting-assets/` dan `data/voting-payment-proofs/`; hosting harus menyediakan penyimpanan persisten.

## Sebelum dipublikasikan ke internet
- Wajib gunakan HTTPS dan set `NODE_ENV=production`.
- Wajib ganti `SESSION_SECRET` dari contoh dengan nilai acak yang kuat.
- Gunakan password unik; jangan commit file `.env` atau folder `data/` ke Git.
- Atur backup rutin untuk `data/ifl-events.sqlite`. Jalankan `npm run backup` untuk membuat salinan database di `data/backups/`; salin backup ke tempat lain yang aman juga.
- Gunakan hosting yang mendukung Node.js dan penyimpanan persisten. Hosting statis biasa tidak dapat menjalankan panel admin ini.
- Periksa kebijakan keamanan, backup, dan pemulihan sebelum menerima data penting.
- Untuk deployment multi-instance, gunakan session store/database terkelola yang sesuai.

## Catatan kontak
Nomor WhatsApp admin dapat diatur terpisah. Login ke `/admin`, pilih **Kontak & Profil**, isi nomor Admin 1 dan/atau Admin 2 dengan kode negara, misalnya `62812...` (tanpa tanda + atau spasi). Tombol untuk nomor yang kosong tidak ditampilkan. Tautan Instagram IFL Event dan Proton Academy (@protonfutsalacademy_pontianak) sudah terpasang.

## Struktur
```text
ifl-futsal-website/
├── server.js
├── package.json
├── .env.example
├── scripts/
│   ├── create-admin.js
│   └── backup-db.js
├── public/
│   ├── index.html
│   ├── admin.html
│   ├── voting.html
│   ├── team.html
│   ├── team-directory.html
│   ├── styles.css
│   ├── app.js
│   ├── admin.js
│   ├── voting.js
│   ├── voting.css
│   ├── team.js
│   ├── team-directory.js
│   └── assets/
│       ├── ifl-event-logo.jpeg
│       └── proton-academy-logo.jpg
└── data/                 # dibuat otomatis, jangan commit
```

## Penting tentang keamanan dan data
- Jangan publikasikan versi HTML yang menyimpan password admin di JavaScript; gunakan server ini untuk panel admin.
- Gunakan hosting Node.js dengan HTTPS dan disk persisten. Jika hosting menghapus file lokal saat deploy, pindahkan SQLite ke volume persisten atau database terkelola.
- Jangan unggah `.env`, `data/`, atau backup database ke repositori publik.
- Backup di folder yang sama bukan perlindungan jika server/hosting hilang; unduh/salin backup secara rutin ke lokasi terpisah.

## Troubleshooting
- Jika `better-sqlite3` gagal terpasang, gunakan Node.js versi LTS terbaru yang didukung sistem operasi dan jalankan ulang `npm install`.
- Jika port 3000 dipakai aplikasi lain, ubah `PORT` pada `.env`.
- Jika tidak bisa login, jalankan `npm run init-admin` setelah memastikan kredensial pada `.env` benar.
- Jika data tidak muncul, periksa terminal server dan pastikan membuka website melalui `http://localhost:3000`, bukan dengan membuka file HTML langsung.


## Deploy ke Render (dengan SQLite persisten)

1. Unggah isi folder proyek ini ke root repositori GitHub (jangan unggah `.env`, `data/`, atau `node_modules/`).
2. Buat **Web Service** dari repositori tersebut di Render. Build command: `npm install`; Start command: `npm start`.
3. Tambahkan persistent disk dengan mount path `/var/data` (layanan web dan disk persisten Render berbayar).
4. Atur environment variables: `NODE_ENV=production`, `DATA_DIR=/var/data`, `SESSION_SECRET` (acak minimal 32 karakter), `ADMIN_USERNAME`, dan `ADMIN_PASSWORD` (unik, minimal 8 karakter). Untuk QRIS otomatis, atur `MIDTRANS_SERVER_KEY`, `MIDTRANS_ENV=production`, dan `MIDTRANS_API_BASE_URL=https://api.midtrans.com` setelah pengujian sandbox berhasil.
5. Deploy, lalu buka URL publik yang disediakan Render. Website utama ada di `/` dan panel admin di `/admin`.

Aplikasi sudah mendukung `DATA_DIR` agar file SQLite dan sesi dapat disimpan di persistent disk. Jangan gunakan hosting statis saja karena aplikasi memerlukan server Node.js.

### Deploy Render gratis (tanpa disk persisten)

File `render.yaml` menyediakan konfigurasi Render gratis. Buat Blueprint dari repositori ini di Render dan isi `ADMIN_USERNAME` serta `ADMIN_PASSWORD` sebagai environment variable rahasia di Render (username bebas; password minimal 8 karakter). `SESSION_SECRET` dibuat otomatis oleh Render.

Setelah deploy selesai, gunakan URL layanan Render:
- Website: `https://<nama-layanan>.onrender.com/`
- Admin yang berfungsi: `https://<nama-layanan>.onrender.com/admin`

GitHub Pages hanya menyediakan versi statis; form admin di sana bukan login aktif. Paket Render gratis juga tidak menyediakan persistent disk untuk konfigurasi ini. Database SQLite dan sesi dapat hilang saat instance tidur, restart, atau deploy ulang. Jangan gunakan untuk data penting; untuk data yang harus bertahan, pindah ke paket/hosting dengan disk persisten atau database terkelola.
