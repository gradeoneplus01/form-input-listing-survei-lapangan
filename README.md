# Form Input Listing Survei Lapangan

Form web untuk agen GradeOne+ memasukkan listing properti langsung dari lokasi survei. Data dan foto tersimpan ke Supabase. Form ini hanya untuk input; halaman publik portal ada di proyek terpisah.

HTML, CSS, dan JavaScript biasa, tanpa build step.

## Deploy

Hubungkan repo ini ke Netlify atau Vercel:

- Framework preset: **Other** / tidak ada
- Build command: kosongkan
- Publish directory: root repo (`.`)

Atau pakai GitHub Pages: Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`. File `.nojekyll` harus tetap ada; tanpanya folder `vendor/` tidak ikut tayang dan foto dari Safari gagal diproses.

Situs harus HTTPS, karena GPS dan pembuatan ID di browser tidak berfungsi di HTTP biasa (kecuali `localhost`).

Setiap kali CSS atau JS berubah, naikkan angka `?v=` di `index.html` supaya HP agen tidak memakai file lama dari cache.

## Menjalankan di komputer

```sh
python3 -m http.server 8000
```

Lalu buka <http://localhost:8000>. **Form tetap terhubung ke Supabase asli**, jadi listing yang disimpan adalah data sungguhan.

## Akun agen

Form tidak punya fitur daftar. Untuk menambah agen, admin perlu:

1. Membuat pengguna di Supabase, menu Authentication → Users.
2. Menambah baris di tabel `agents` dengan `id` yang sama dengan ID pengguna itu dan `aktif = true`.

## Draft atau langsung tayang

| | Draft | Langsung tayang |
|---|---|---|
| Foto | minimal 1 | minimal 5 |
| Sertifikat | opsional | wajib |
| Luas tanah atau bangunan | opsional | wajib salah satu |

Syarat tayang ditegakkan oleh trigger `listings_before_write` di database. Kalau aturannya berubah, sesuaikan juga `MIN_FOTO_TAYANG` dan validasi di `app.js`. Maksimal 30 foto per listing.

## Dijual & disewakan

Satu baris `listings` hanya punya satu jenis transaksi dan satu harga. Pilihan **Dijual & disewakan** membuat dua listing dengan dua kode dari sekali isi. Foto diunggah sekali lalu disalin di server. Kode pasangannya dicatat di `catatan_internal` masing-masing.

Status keduanya tidak saling terhubung: kalau properti terjual, listing sewanya harus diubah sendiri.

## Alur simpan

1. Listing disimpan sebagai `draft`. ID dan slug dibuat di browser; kode `PK-xxxx` dibuat database.
2. Foto yang sudah dikompres diunggah ke bucket `listing-photos`: `{listing_id}/{uuid}.webp` (sisi terpanjang 1280 px) dan `{uuid}_k.webp` (640 px).
3. Foto didaftarkan ke `listing_photos` lewat fungsi `sync_listing_photos`.
4. Info vendor disimpan ke `listing_private`, kalau diisi.
5. Status diubah ke `aktif`, kalau dipilih langsung tayang.

Kalau sinyal putus, tombol **Lanjutkan** meneruskan listing yang sama sehingga tidak jadi ganda. Isian teks dicadangkan di `sessionStorage` selama tab terbuka. Foto tidak dicadangkan.

## Isi repo

| File | Isi |
|---|---|
| `index.html`, `style.css` | Tampilan |
| `app.js` | Login, validasi, dan penyimpanan |
| `foto.js` | Kompresi foto ke WebP |
| `config.js` | URL dan publishable key Supabase |
| `vendor/webp/` | Encoder WebP dari [`@jsquash/webp`](https://www.npmjs.com/package/@jsquash/webp) 1.5.0, untuk browser yang tidak bisa membuat WebP dari canvas (Safari) |
| `uji/` | Uji otomatis |

## Keamanan

Publishable key di `config.js` memang boleh publik. Yang melindungi data adalah RLS di Supabase, jadi periksa ulang policy setiap kali tabel diubah. Jangan pernah menaruh secret key atau service role key di repo ini.

## Uji otomatis

Butuh Node.js 20 atau lebih baru.

```sh
cd uji
npm install
npx playwright install chromium
npm test
```

Uji berjalan di Chromium dengan API Supabase tiruan, jadi tidak menyentuh data asli. Artinya uji ini tidak membuktikan RLS, trigger, atau perilaku Safari yang sebenarnya; itu tetap perlu dicoba dari HP.

## Batasan saat ini

- Belum bisa membuka, mengedit, atau melengkapi draft lama.
- Lokasi baru sampai kecamatan. Dropdown kelurahan muncul sendiri begitu tabel `locations` punya baris berlevel `kelurahan` dengan `parent_id` terisi.
