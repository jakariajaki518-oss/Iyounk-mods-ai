IYOUNK MODS AI — PERBAIKAN KONEKSI FILE:// + PAKET DEPLOY RENDER

KENAPA ERROR?
Jika index.html dibuka dengan alamat file:///..., browser hanya membuka halaman lokal. Express backend tidak berjalan dan endpoint relatif /api/chat tidak tersedia. Karena itu muncul Failed to fetch.

PERBAIKAN DALAM PAKET INI
- Frontend menampilkan pesan penjelasan jika dibuka dari file://, bukan mencoba fetch API yang mustahil.
- Frontend menggunakan API relatif pada origin yang sama dan cookie same-origin. Setelah deploy, halaman dan API disajikan oleh server Express yang sama.
- Server bind ke 0.0.0.0 dan memakai PORT dari hosting.
- render.yaml mengatur health check /api/health, DB_PATH pada persistent disk /var/data, dan variabel API key sebagai secret yang diisi di dashboard.

CARA DEPLOY (MEMERLUKAN AKUN GITHUB + RENDER)
1. Ekstrak ZIP ini.
2. Buat repository GitHub baru dan upload SELURUH isi folder IYOUNK_MODS_AI_online_starter ke repository (pastikan server.js, package.json, render.yaml ada di root repository).
3. Di Render pilih New > Blueprint, hubungkan repository GitHub tersebut, lalu ikuti konfigurasi dari render.yaml.
4. Pada Environment Render, isi minimal salah satu API key: OPENAI_API_KEY atau ANTHROPIC_API_KEY atau XAI_API_KEY. Isi APP_BASE_URL dengan URL HTTPS layanan Render setelah nama layanan terbentuk, lalu deploy ulang.
5. Tunggu deploy Live. Buka https://NAMA-LAYANAN.onrender.com/api/health. Hasil yang benar berupa JSON status online dan status konfigurasi provider.
6. Buka https://NAMA-LAYANAN.onrender.com/ di Chrome. Jangan lagi membuka index.html melalui file manager / file://.
7. Daftar akun lalu kirim pesan uji.

PENTING
- Jangan memasukkan API key ke index.html, repository publik, atau chat. Masukkan hanya ke Environment/Secrets di Render.
- Blueprint menggunakan paket layanan berbayar Starter dan persistent disk 1 GB. Periksa harga terkini sebelum menyetujui pembuatan layanan.
- SMTP belum otomatis terkonfigurasi. Tanpa SMTP, backend menandai akun baru terverifikasi otomatis dan email reset/verifikasi tidak akan dikirim.
- Jangan aktifkan penggunaan publik sebelum mengatur SMTP, kebijakan privasi, perlindungan CSRF/origin, backup, dan pemantauan.
- Paket ini belum di-deploy. URL publik baru ada setelah pemilik akun menyelesaikan deploy.
