IYOUNK MODS AI — ONLINE STARTER v1.2 (EMAIL VERIFICATION + PASSWORD RESET + PROFILE)

FITUR YANG SUDAH DIBUAT
- Pendaftaran dan login dengan email + kata sandi.
- Password di-hash menggunakan scrypt; token sesi disimpan sebagai hash di database.
- Cookie sesi HttpOnly, SameSite=Lax, dan Secure saat NODE_ENV=production.
- Riwayat chat disimpan di SQLite per akun, bukan localStorage.
- Pengguna hanya dapat membaca/menghapus riwayat milik akunnya.
- Logout dan pembatasan percobaan login/daftar.
- Verifikasi email via tautan sekali pakai (aktif setelah SMTP diatur).
- Permintaan reset kata sandi dengan respons generik.
- Reset password membatalkan sesi lama.
- Endpoint untuk mengubah nama profil.
- Verifikasi email melalui tautan sekali pakai (aktif jika SMTP dikonfigurasi).
- Permintaan reset kata sandi dengan respons generik untuk mengurangi enumerasi email.
- Reset password membatalkan semua sesi lama.
- Endpoint ubah nama profil.
- Integrasi chat provider OpenAI, Anthropic Claude, dan xAI Grok tetap melalui backend.

MENJALANKAN DI KOMPUTER / SERVER
1. Gunakan Node.js 20 atau lebih baru.
2. Salin .env.example menjadi .env.
3. Isi API key provider resmi di .env pada server (jangan kirim key ke chat dan jangan taruh di frontend).
4. (Opsional tetapi disarankan untuk produksi) Isi SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, dan APP_BASE_URL untuk mengaktifkan verifikasi email serta reset password. Tanpa SMTP, akun baru otomatis ditandai terverifikasi dan fitur email tidak aktif.
5. Jalankan npm install
6. Jalankan npm start
7. Buka http://localhost:3000

DATABASE
- File SQLite otomatis dibuat di folder data/iyounk.sqlite.
- Simpan folder data secara persisten dan buat backup berkala.
- Untuk deployment, gunakan DB_PATH jika perlu menentukan lokasi database.

PENTING SEBELUM DIBUKA UNTUK PUBLIK
- Deploy di server HTTPS; set NODE_ENV=production.
- Atur backup database, pemantauan, kebijakan privasi, CSRF/origin protection, dan proteksi penyalahgunaan. Email verification/reset tersedia setelah SMTP dikonfigurasi.
- Tambahkan CSRF/origin protection sesuai arsitektur deployment dan evaluasi keamanan independen.
- Batas penggunaan API tetap mengikuti kuota, rate limit, dan biaya provider.
- Starter ini belum memiliki verifikasi email, lupa/reset password, pembayaran, admin panel, streaming, upload cloud, atau konektor video/image generation.
- Automatic routing masih aturan kata kunci sederhana. Mode Kolaborasi 3 AI belum menjalankan ketiga model sekaligus.
- Ini source starter backend + web UI, bukan APK siap instal dan belum dideploy ke internet.
