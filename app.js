(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const form = $('f-listing');
  const BUCKET = 'listing-photos';
  const MAKS_FOTO = 30; // batas di fungsi sync_listing_photos
  const MIN_FOTO_TAYANG = 5; // batas di trigger listings_before_write
  const KUNCI_SESI = 'form-listing';
  const FASILITAS = ['Carport', 'Garasi', 'Taman', 'AC', 'Water heater', 'Dapur', 'Balkon', 'Jemuran',
    'Pagar keliling', 'Kolam renang', 'CCTV', 'Keamanan 24 jam', 'One gate system', 'Dekat jalan utama'];

  if (!window.supabase) {
    $('v-memuat').firstElementChild.textContent = 'Gagal memuat aplikasi. Periksa koneksi internet, lalu muat ulang halaman.';
    return;
  }
  const sb = window.supabase.createClient(KONFIG.SUPABASE_URL, KONFIG.SUPABASE_ANON_KEY);

  let agen = null;
  let lokasi = [];
  let refSiap = false;
  let foto = []; // {id, penuh, mini, width, height, url, cover, terunggah: Set berisi id listing}
  let mengolah = 0;
  let mengirim = false;
  let kiriman = kirimanBaru();

  // Dua tempat listing; yang kedua hanya terpakai untuk "Dijual & disewakan".
  // id dibuat di HP, sehingga "coba lagi" setelah sinyal putus tidak membuat listing ganda.
  function kirimanBaru() {
    return [0, 1].map(() => ({ id: crypto.randomUUID(), kode: null, dibuat: false, privat: false }));
  }
  const sudahDibuat = () => kiriman.some((k) => k.dibuat);
  const daftarKode = () => kiriman.map((k) => k.kode).filter(Boolean).join(' dan ');

  function tampil(v) {
    for (const x of ['memuat', 'login', 'form', 'sukses']) $('v-' + x).hidden = x !== v;
  }

  // ---------- Pesan galat ----------
  function pesanGalat(e) {
    const m = String(e?.message || e || '');
    if (/fetch|network|load failed|timeout|abort/i.test(m)) return 'Koneksi terputus. Data di form tetap aman, coba lagi saat sinyal membaik.';
    if (/jwt|not authenticated/i.test(m) || e?.status === 401) return 'Sesi login berakhir. Keluar lalu masuk lagi.';
    if (/row-level security/i.test(m) || e?.code === '42501') return 'Akun Anda tidak punya izin menyimpan listing ini. Hubungi admin.';
    if (/^Listing |^Maksimal |^Path foto/.test(m)) return m; // pesan dari database, sudah berbahasa Indonesia
    return 'Gagal menyimpan. Coba lagi; jika terus gagal, kirim pesan ini ke admin: ' + m;
  }

  // ---------- Login ----------
  async function masuk(user) {
    const { data, error } = await sb.from('agents').select('id,nama,aktif').eq('id', user.id).maybeSingle();
    if (error) throw error;
    if (!data?.aktif) {
      await sb.auth.signOut({ scope: 'local' });
      throw Object.assign(new Error('Akun ini bukan agen aktif. Hubungi admin.'), { siap: true });
    }
    if (agen && agen.id !== data.id) kosongkan();
    const pertama = !agen;
    agen = data;
    $('nama-agen').textContent = data.nama;
    if (!refSiap) await muatReferensi();
    if (pertama) pulihkan();
    tampil('form');
  }

  $('f-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tombol = ev.submitter || ev.target.querySelector('button');
    const g = $('login-galat');
    g.textContent = '';
    const email = $('email').value.trim();
    const password = $('sandi').value;
    if (!email || !password) { g.textContent = 'Isi email dan kata sandi.'; return; }
    tombol.disabled = true;
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await masuk(data.user);
      $('sandi').value = '';
    } catch (e) {
      g.textContent = e.siap ? e.message
        : e.code === 'invalid_credentials' ? 'Email atau kata sandi salah.'
        : e.code === 'email_not_confirmed' ? 'Email akun ini belum dikonfirmasi. Hubungi admin.'
        : e.status === 429 ? 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'
        : 'Gagal masuk. Periksa koneksi internet lalu coba lagi.';
    } finally { tombol.disabled = false; }
  });

  $('b-keluar').addEventListener('click', async () => {
    if (mengirim) return;
    if (adaIsi() && !confirm('Keluar akan mengosongkan form ini. Lanjutkan?')) return;
    kosongkan();
    agen = null;
    await sb.auth.signOut({ scope: 'local' });
    tampil('login');
  });

  // Sesi habis di tengah pengisian: minta login lagi, isi form dibiarkan.
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT' && agen) {
      $('login-galat').textContent = 'Sesi berakhir. Masuk lagi untuk melanjutkan; isi form masih ada.';
      tampil('login');
    }
  });

  // ---------- Data referensi ----------
  async function muatReferensi() {
    const [t, l] = await Promise.all([
      sb.from('property_types').select('id,nama').order('urutan'),
      sb.from('locations').select('id,nama,level,parent_id').order('nama'),
    ]);
    refSiap = !t.error && !l.error;
    $('ref-galat').hidden = refSiap;
    if (!refSiap) return;
    $('tipe_id').replaceChildren(new Option('Pilih tipe', ''), ...t.data.map((x) => new Option(x.nama, x.id)));
    lokasi = l.data;
    $('lokasi').replaceChildren();
    tambahTingkat(null);
  }
  $('b-ulang-ref').addEventListener('click', async () => { await muatReferensi(); if (refSiap) pulihkan(); });

  // Dropdown lokasi bertingkat. Begitu tabel locations punya baris kelurahan
  // (parent_id terisi), dropdown kedua muncul sendiri dan sifatnya opsional.
  function tambahTingkat(induk) {
    const isi = lokasi.filter((x) => x.parent_id === induk);
    if (!isi.length) return;
    const s = document.createElement('select');
    s.id = 'lokasi-' + $('lokasi').children.length;
    const nama = isi[0].level;
    if (induk !== null) s.setAttribute('aria-label', nama);
    s.append(new Option(induk === null ? 'Pilih ' + nama : `Pilih ${nama} (opsional)`, ''),
      ...isi.map((x) => new Option(x.nama, x.id)));
    s.addEventListener('change', () => {
      while (s.nextElementSibling) s.nextElementSibling.remove();
      if (s.value) tambahTingkat(Number(s.value));
    });
    $('lokasi').append(s);
  }
  function lokasiTerpilih() {
    const v = [...$('lokasi').children].map((s) => s.value).filter(Boolean).pop();
    return v ? Number(v) : null;
  }
  function pilihLokasi(id) {
    const jalur = [];
    for (let x = lokasi.find((y) => y.id === id); x; x = lokasi.find((y) => y.id === x.parent_id)) jalur.unshift(x.id);
    $('lokasi').replaceChildren();
    tambahTingkat(null);
    jalur.forEach((v, i) => {
      const s = $('lokasi').children[i];
      s.value = v;
      s.dispatchEvent(new Event('change'));
    });
  }

  // ---------- Fasilitas ----------
  function tagFasilitas(nama, aktif) {
    const l = document.createElement('label');
    const i = document.createElement('input');
    const s = document.createElement('span');
    i.type = 'checkbox'; i.name = 'fasilitas'; i.value = nama; i.checked = aktif;
    s.textContent = nama;
    l.append(i, s);
    $('fasilitas').append(l);
  }
  function resetFasilitas() {
    $('fasilitas').replaceChildren();
    FASILITAS.forEach((f) => tagFasilitas(f, false));
  }
  function tambahFasilitas(nama) {
    nama = nama.trim().replace(/\s+/g, ' ');
    if (!nama) return;
    const ada = [...form.querySelectorAll('[name=fasilitas]')].find((x) => x.value.toLowerCase() === nama.toLowerCase());
    if (ada) ada.checked = true; else tagFasilitas(nama, true);
  }
  function ambilFasilitasBaru() {
    $('fas-baru').value.split(',').forEach(tambahFasilitas);
    $('fas-baru').value = '';
    simpanSesi();
  }
  $('b-fas').addEventListener('click', ambilFasilitasBaru);
  $('fas-baru').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); ambilFasilitasBaru(); }
  });

  // ---------- Angka, harga, koordinat ----------
  // null = kosong, NaN = tidak valid. Titik hanya diterima sebagai pemisah ribuan.
  function angka(v) {
    v = v.trim();
    if (!v) return null;
    return /^(\d+|\d{1,3}(\.\d{3})+)$/.test(v) ? Number(v.replaceAll('.', '')) : NaN;
  }
  function desimal(v) {
    v = v.trim().replace(',', '.');
    if (!v) return null;
    return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
  }
  function bacaHarga(n) {
    if (!n) return '';
    for (const [b, s] of [[1e12, 'triliun'], [1e9, 'miliar'], [1e6, 'juta'], [1e3, 'ribu']]) {
      if (n >= b) return `Rp ${(n / b).toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${s}`;
    }
    return 'Rp ' + n;
  }
  function segarkan() {
    const jenis = form.elements.jenis_transaksi.value;
    const dua = jenis === 'keduanya';
    $('blok-periode').hidden = !dua && jenis !== 'sewa';
    $('blok-harga-sewa').hidden = $('ket-keduanya').hidden = !dua;
    $('label-harga').textContent = dua ? 'Harga jual' : 'Harga';
    $('harga-sewa-baca').textContent = bacaHarga(angka($('harga_sewa').value));
    $('hitung-judul').textContent = $('judul').value.trim().length;
    $('harga-baca').textContent = bacaHarga(angka($('harga').value));
  }
  for (const id of ['harga', 'harga_sewa']) $(id).addEventListener('input', (e) => {
    const el = e.target;
    const kanan = el.value.slice(el.selectionEnd).replace(/\D/g, '').length;
    const d = el.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 15);
    el.value = d.replace(/\B(?=(\d{3})+$)/g, '.');
    let pos = el.value.length;
    for (let n = kanan; n > 0 && pos > 0; pos--) if (/\d/.test(el.value[pos - 1])) n--;
    el.setSelectionRange(pos, pos);
  });
  $('lat').addEventListener('paste', (e) => {
    const m = e.clipboardData.getData('text').match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    if (!m) return;
    e.preventDefault();
    $('lat').value = m[1]; $('lng').value = m[2];
    hapusGalat('koordinat'); simpanSesi();
  });
  $('b-gps').addEventListener('click', () => {
    const info = $('gps-info');
    if (!navigator.geolocation) { info.textContent = 'HP ini tidak mendukung GPS di browser. Isi koordinat manual.'; return; }
    info.textContent = 'Mencari lokasi…';
    $('b-gps').disabled = true;
    navigator.geolocation.getCurrentPosition((p) => {
      $('b-gps').disabled = false;
      $('lat').value = p.coords.latitude.toFixed(6);
      $('lng').value = p.coords.longitude.toFixed(6);
      info.textContent = `Lokasi terisi, akurasi sekitar ${Math.round(p.coords.accuracy)} m.`;
      hapusGalat('koordinat'); simpanSesi();
    }, (e) => {
      $('b-gps').disabled = false;
      info.textContent = e.code === 1 ? 'Izin lokasi ditolak. Aktifkan izin lokasi di browser atau isi manual.'
        : 'Lokasi tidak ditemukan. Coba di tempat terbuka atau isi manual.';
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });

  // ---------- Foto ----------
  async function tambahFoto(input) {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    const saat = kiriman;
    const gagal = [];
    const muat = files.slice(0, Math.max(0, MAKS_FOTO - foto.length - mengolah));
    if (muat.length < files.length) gagal.push(`Maksimal ${MAKS_FOTO} foto, ${files.length - muat.length} foto dilewati.`);
    mengolah += muat.length;
    for (const f of muat) { // satu per satu agar memori HP tidak penuh
      infoFoto();
      try {
        const h = await olahFoto(f);
        if (kiriman === saat) {
          foto.push({ id: crypto.randomUUID(), ...h, url: URL.createObjectURL(h.mini), cover: !foto.length, terunggah: new Set() });
          hapusGalat('foto');
        }
      } catch (e) { gagal.push(`${f.name}: ${e.message}.`); }
      mengolah--;
      gambarFoto();
    }
    infoFoto(gagal.join(' '));
  }
  function infoFoto(tambahan) {
    $('foto-info').textContent = mengolah ? `Mengompres ${mengolah} foto…`
      : [foto.length ? `${foto.length} foto siap.` : `Minimal 1 foto untuk draft, ${MIN_FOTO_TAYANG} foto untuk langsung tayang.`, tambahan].filter(Boolean).join(' ');
  }
  function gambarFoto() {
    $('foto-daftar').replaceChildren(...foto.map((f, i) => {
      const li = document.createElement('li');
      li.className = f.cover ? 'cover' : '';
      const img = new Image();
      img.src = f.url; img.alt = `Foto ${i + 1}`;
      const tombol = (teks, label, aksi, kelas = '', mati = false) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = teks; b.className = kelas; b.disabled = mati;
        b.setAttribute('aria-label', label);
        b.addEventListener('click', () => {
          if (mengirim) return;
          aksi(); gambarFoto(); infoFoto();
        });
        return b;
      };
      const tukar = (j) => () => { [foto[i], foto[j]] = [foto[j], foto[i]]; };
      const aksi = document.createElement('div');
      aksi.className = 'aksi';
      aksi.append(
        tombol('←', `Geser foto ${i + 1} ke depan`, tukar(i - 1), '', i === 0),
        tombol('→', `Geser foto ${i + 1} ke belakang`, tukar(i + 1), '', i === foto.length - 1),
        tombol('Hapus', `Hapus foto ${i + 1}`, () => hapusFoto(i), 'hapus'));
      li.append(img, tombol(f.cover ? 'Cover' : 'Jadikan cover', f.cover ? `Foto ${i + 1} adalah cover` : `Jadikan foto ${i + 1} cover`,
        () => foto.forEach((x) => { x.cover = x === f; }), 'jadi'), aksi);
      return li;
    }));
  }
  function hapusFoto(i) {
    const [f] = foto.splice(i, 1);
    URL.revokeObjectURL(f.url);
    if (f.cover && foto[0]) foto[0].cover = true;
    const lama = [...f.terunggah].flatMap((id) => berkas(id, f));
    if (lama.length) sb.storage.from(BUCKET).remove(lama).catch(() => {});
  }
  const jalur = (id, f) => `${id}/${f.id}.webp`;
  const berkas = (id, f) => [jalur(id, f), `${id}/${f.id}_k.webp`];
  $('foto-kamera').addEventListener('change', (e) => tambahFoto(e.target));
  $('foto-galeri').addEventListener('change', (e) => tambahFoto(e.target));

  // ---------- Validasi ----------
  function hapusGalat(nama) {
    const w = form.querySelector(`[data-f="${nama}"]`);
    if (!w?.classList.contains('salah')) return;
    w.classList.remove('salah');
    w.querySelector('.galat').remove();
    w.querySelectorAll('[aria-invalid]').forEach((x) => { x.removeAttribute('aria-invalid'); x.removeAttribute('aria-describedby'); });
  }
  function pasangGalat(nama, pesan) {
    const w = form.querySelector(`[data-f="${nama}"]`);
    const p = document.createElement('p');
    p.className = 'galat'; p.id = 'galat-' + nama; p.textContent = pesan;
    w.classList.add('salah');
    w.append(p);
    w.querySelectorAll('input,select,textarea').forEach((x) => {
      x.setAttribute('aria-invalid', 'true'); x.setAttribute('aria-describedby', p.id);
    });
  }

  function kumpulkan() {
    const e = form.elements;
    const galat = {};
    const teks = (n) => e[n].value.trim() || null;
    const bulat = (n, min, maks, label) => {
      const v = angka(e[n].value);
      if (v === null) return null;
      if (Number.isNaN(v)) galat[n] = `${label} harus angka bulat, tanpa koma.`;
      else if (v < min || v > maks) galat[n] = maks > 1e6 ? `${label} harus lebih dari 0 dan wajar.` : `${label} harus ${min}–${maks}.`;
      return v;
    };
    const jenis = e.jenis_transaksi.value;
    const adaSewa = jenis === 'sewa' || jenis === 'keduanya';
    const periode = adaSewa ? e.periode_sewa.value || null : null;
    const d = {
      judul: e.judul.value.trim(),
      tipe_id: Number(e.tipe_id.value) || null,
      nego: e.nego.checked,
      deskripsi: teks('deskripsi'),
      lokasi_id: lokasiTerpilih(),
      alamat: teks('alamat'),
      tampilkan_alamat: e.tampilkan_alamat.checked,
      lat: desimal(e.lat.value),
      lng: desimal(e.lng.value),
      luas_tanah: bulat('luas_tanah', 1, 2147483647, 'Luas tanah'),
      luas_bangunan: bulat('luas_bangunan', 1, 2147483647, 'Luas bangunan'),
      kamar_tidur: bulat('kamar_tidur', 0, 99, 'Kamar tidur'),
      kamar_mandi: bulat('kamar_mandi', 0, 99, 'Kamar mandi'),
      lantai: bulat('lantai', 1, 99, 'Jumlah lantai'),
      daya_listrik: bulat('daya_listrik', 1, 2147483647, 'Daya listrik'),
      sumber_air: teks('sumber_air'),
      arah_hadap: teks('arah_hadap'),
      sertifikat: teks('sertifikat'),
      furnished: teks('furnished'),
      fasilitas: [...form.querySelectorAll('[name=fasilitas]:checked')].map((x) => x.value),
      video_url: teks('video_url'),
    };
    const harga = angka(e.harga.value);
    const hargaSewa = jenis === 'keduanya' ? angka(e.harga_sewa.value) : harga;
    // Satu baris listings per jenis transaksi.
    const transaksi = [];
    if (jenis !== 'sewa') transaksi.push({ jenis_transaksi: 'jual', harga, periode_sewa: null });
    if (adaSewa) transaksi.push({ jenis_transaksi: 'sewa', harga: hargaSewa, periode_sewa: periode });
    if (!jenis) galat.jenis_transaksi = 'Pilih dijual, disewakan, atau keduanya.';
    else if (jenis !== 'keduanya' && kiriman[1].dibuat) galat.jenis_transaksi = `Listing ${daftarKode()} sudah tercatat. Pilih "Dijual & disewakan" untuk meneruskan.`;
    if (!d.tipe_id) galat.tipe_id = 'Pilih tipe properti.';
    if ([...d.judul].length < 5) galat.judul = 'Judul minimal 5 karakter.';
    if (!d.lokasi_id) galat.lokasi_id = 'Pilih lokasi.';
    if (!harga) galat.harga = 'Isi harga lebih dari 0.';
    if (!hargaSewa && jenis === 'keduanya') galat.harga_sewa = 'Isi harga sewa lebih dari 0.';
    if (adaSewa && !periode) galat.periode_sewa = 'Pilih harga per bulan atau per tahun.';
    if (Number.isNaN(d.lat) || Number.isNaN(d.lng)) galat.koordinat = 'Koordinat harus angka, contoh -3.985123.';
    else if ((d.lat === null) !== (d.lng === null)) galat.koordinat = 'Isi lintang dan bujur, atau kosongkan keduanya.';
    else if (Math.abs(d.lat) > 90 || Math.abs(d.lng) > 180) galat.koordinat = 'Koordinat di luar jangkauan.';
    if (d.video_url && !/^https?:\/\/\S+$/i.test(d.video_url)) galat.video_url = 'Link video harus diawali http:// atau https://.';
    if (!foto.length) galat.foto = 'Tambahkan minimal 1 foto.';
    const status = e.status.value;
    if (status === 'aktif') {
      if (foto.length && foto.length < MIN_FOTO_TAYANG) galat.foto = `Untuk langsung tayang perlu minimal ${MIN_FOTO_TAYANG} foto. Tambah foto atau simpan sebagai draft.`;
      if (!d.sertifikat) galat.sertifikat = 'Wajib diisi untuk langsung tayang.';
      if (d.luas_tanah === null && d.luas_bangunan === null) galat.luas_tanah = 'Isi luas tanah atau bangunan untuk langsung tayang.';
    }
    const privat = { nama_vendor: teks('nama_vendor'), no_vendor: teks('no_vendor'), catatan_internal: teks('catatan_internal') };
    return { d, transaksi, privat, status, galat };
  }

  // ---------- Simpan ----------
  // Pola slug mengikuti data lama: judul-yang-disederhanakan-xxxxxx
  function buatSlug(judul) {
    const dasar = judul.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-+|-+$/g, '') || 'listing';
    return dasar + '-' + crypto.randomUUID().slice(0, 6);
  }
  function cek({ data, error }) { if (error) throw error; return data; }

  async function simpanListing(k, d) {
    const tabel = sb.from('listings');
    if (!k.dibuat) {
      const r = await tabel.insert({ ...d, id: k.id, agent_id: agen.id, slug: buatSlug(d.judul), status: 'draft' })
        .select('kode').single();
      if (!r.error) {
        k.kode = r.data.kode; k.dibuat = true;
        return;
      }
      // Insert sebelumnya ternyata sampai ke server tetapi jawabannya hilang.
      if (!(r.error.code === '23505' && /listings_pkey/.test(r.error.message))) throw r.error;
      k.dibuat = true;
    }
    k.kode = cek(await tabel.update({ ...d, status: 'draft' }).eq('id', k.id).select('kode').single()).kode;
  }

  async function unggah(path, blob) {
    for (let n = 1; ; n++) {
      const { error } = await sb.storage.from(BUCKET)
        .upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: true });
      if (!error) return;
      if (n === 3) throw error;
      await new Promise((r) => setTimeout(r, n * 1500));
    }
  }

  // Listing kedua menyalin foto listing pertama di server, supaya HP tidak
  // mengunggah dua kali. Jika gagal disalin, foto diunggah seperti biasa.
  async function simpanFoto(k, f) {
    if (f.terunggah.has(k.id)) return;
    const asal = [...f.terunggah][0];
    const isi = [f.penuh, f.mini];
    await Promise.all(berkas(k.id, f).map(async (tujuan, i) => {
      if (asal) {
        const { error } = await sb.storage.from(BUCKET).copy(berkas(asal, f)[i], tujuan);
        if (!error) return;
      }
      await unggah(tujuan, isi[i]);
    }));
    f.terunggah.add(k.id);
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (mengirim) return;
    $('kirim-galat').textContent = '';
    if (mengolah) { $('kirim-galat').textContent = 'Foto masih dikompres. Tunggu sebentar.'; return; }
    ambilFasilitasBaru();
    form.querySelectorAll('.salah').forEach((w) => hapusGalat(w.dataset.f));
    const { d, transaksi, privat, status, galat } = kumpulkan();
    const salah = Object.entries(galat);
    if (salah.length) {
      salah.forEach(([n, p]) => pasangGalat(n, p));
      $('kirim-galat').textContent = `${salah.length} isian perlu diperbaiki.`;
      const w = form.querySelector('.salah');
      w.scrollIntoView({ block: 'center' });
      w.querySelector('input,select,textarea')?.focus({ preventScroll: true });
      return;
    }

    kunci(true);
    const paket = transaksi.map((t, i) => ({ k: kiriman[i], t }));
    const total = paket.length * foto.length + 3;
    let selesai = 0;
    const maju = (t) => { $('kirim-info').textContent = t; $('kirim-bar').value = selesai++ / total; };
    try {
      maju('Menyimpan data listing…');
      for (const { k, t } of paket) {
        await simpanListing(k, { ...d, ...t });
        simpanSesi();
      }
      for (const { k, t } of paket) {
        for (const [i, f] of foto.entries()) {
          maju(`Menyimpan foto ${i + 1} dari ${foto.length}${paket.length > 1 ? ` (listing ${t.jenis_transaksi})` : ''}…`);
          await simpanFoto(k, f);
        }
      }
      maju('Mendaftarkan foto…');
      // Fungsi database yang sudah ada: mengisi listing_photos dalam satu transaksi.
      for (const { k } of paket) {
        const dibuang = cek(await sb.rpc('sync_listing_photos', {
          p_listing: k.id,
          p_items: foto.map((f) => ({ path: jalur(k.id, f), is_cover: f.cover, width: f.width, height: f.height })),
        }));
        if (dibuang?.length) {
          sb.storage.from(BUCKET).remove(dibuang.flatMap((p) => [p, p.replace(/\.webp$/, '_k.webp')])).catch(() => {});
        }
      }
      maju('Menyelesaikan…');
      for (const [i, { k }] of paket.entries()) {
        const isi = { ...privat };
        const lain = paket[1 - i];
        if (lain) {
          const kait = `Properti yang sama dengan ${lain.k.kode} (${lain.t.jenis_transaksi}).`;
          isi.catatan_internal = [privat.catatan_internal, kait].filter(Boolean).join('\n');
        }
        if (k.privat || Object.values(isi).some(Boolean)) {
          cek(await sb.from('listing_private').upsert({ listing_id: k.id, ...isi }));
          k.privat = true;
        }
      }
      // Status aktif baru boleh setelah foto terdaftar (aturan trigger database).
      if (status === 'aktif') {
        for (const { k } of paket) cek(await sb.from('listings').update({ status }).eq('id', k.id).select('id').single());
      }

      const hasil = paket.map(({ k, t }) => {
        const p = document.createElement('p');
        p.className = 'kode';
        p.textContent = k.kode;
        if (paket.length > 1) {
          const s = document.createElement('small');
          s.textContent = t.jenis_transaksi === 'jual' ? 'Dijual' : 'Disewakan';
          p.prepend(s);
        }
        return p;
      });
      kosongkan();
      $('sukses-kode').replaceChildren(...hasil);
      $('sukses-ket').textContent = (status === 'aktif' ? 'Listing sudah tayang.' : 'Tersimpan sebagai draft dan belum tampil di publik.')
        + (hasil.length > 1 ? ' Kalau properti ini terjual atau tersewa, ubah status kedua listing.' : '');
      tampil('sukses');
      scrollTo(0, 0);
      $('sukses-judul').focus();
    } catch (e) {
      console.error(e);
      simpanSesi();
      $('kirim-galat').textContent = pesanGalat(e)
        + (sudahDibuat() ? ` Listing ${daftarKode()} sudah tercatat sebagai draft; tekan "Lanjutkan" untuk meneruskan, tidak akan jadi ganda.` : '');
    } finally { kunci(false); }
  });

  function kunci(ya) {
    mengirim = ya;
    for (const s of form.querySelectorAll('section')) s.inert = ya;
    $('b-kirim').disabled = $('b-keluar').disabled = ya;
    $('b-kirim').textContent = ya ? 'Menyimpan…' : sudahDibuat() ? 'Lanjutkan' : 'Simpan listing';
    $('kirim-bar').hidden = !ya;
    if (!ya) $('kirim-info').textContent = '';
  }

  // ---------- Reset & cadangan sesi ----------
  function kosongkan() {
    form.querySelectorAll('.salah').forEach((w) => hapusGalat(w.dataset.f));
    form.reset();
    form.querySelector('details').open = false;
    foto.forEach((f) => URL.revokeObjectURL(f.url));
    foto = [];
    kiriman = kirimanBaru();
    resetFasilitas();
    if (refSiap) { $('lokasi').replaceChildren(); tambahTingkat(null); }
    gambarFoto(); infoFoto(); segarkan();
    $('kirim-galat').textContent = '';
    $('gps-info').textContent = 'Bisa juga tempel koordinat dari Google Maps ke kolom lintang.';
    $('b-kirim').textContent = 'Simpan listing';
    try { sessionStorage.removeItem(KUNCI_SESI); } catch { /* penyimpanan diblokir */ }
  }
  $('b-kosongkan').addEventListener('click', () => {
    const pesan = sudahDibuat() ? `Listing ${daftarKode()} tetap ada sebagai draft yang belum lengkap. Kosongkan form?` : 'Hapus semua isian dan foto di form ini?';
    if (confirm(pesan)) { kosongkan(); scrollTo(0, 0); }
  });
  $('b-baru').addEventListener('click', () => { tampil('form'); scrollTo(0, 0); });

  const adaIsi = () => foto.length > 0 || !!$('judul').value.trim() || !!$('harga').value || sudahDibuat();

  // Android/iOS kadang mematikan tab saat kamera dibuka. Isian teks (bukan foto)
  // dicadangkan di sessionStorage, yang terhapus saat tab ditutup.
  function simpanSesi() {
    if (!agen || !refSiap) return;
    const isi = {};
    for (const el of form.elements) {
      if (!el.name || el.type === 'file' || el.name === 'fasilitas') continue;
      if (el.type === 'radio') { if (el.checked) isi[el.name] = el.value; } else isi[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    }
    const fas = [...form.querySelectorAll('[name=fasilitas]:checked')].map((x) => x.value);
    try { sessionStorage.setItem(KUNCI_SESI, JSON.stringify({ agen: agen.id, kiriman, isi, fas, lokasi: lokasiTerpilih() })); } catch { /* penyimpanan diblokir */ }
  }
  function pulihkan() {
    let s;
    try { s = JSON.parse(sessionStorage.getItem(KUNCI_SESI)); } catch { return; }
    if (!s || s.agen !== agen.id || !refSiap) return;
    kiriman = Array.isArray(s.kiriman) ? s.kiriman : [s.kiriman, kirimanBaru()[1]]; // bentuk lama: satu objek
    for (const [n, v] of Object.entries(s.isi)) {
      const el = form.elements[n];
      if (!el) continue;
      if (typeof v === 'boolean') el.checked = v; else el.value = v;
    }
    s.fas.forEach(tambahFasilitas);
    if (s.lokasi) pilihLokasi(s.lokasi);
    if (sudahDibuat()) $('b-kirim').textContent = 'Lanjutkan';
    segarkan();
  }

  for (const jenis of ['input', 'change']) {
    form.addEventListener(jenis, (e) => {
      const n = e.target.closest('[data-f]')?.dataset.f;
      if (n) hapusGalat(n);
      if (!form.querySelector('.salah') && /perlu diperbaiki/.test($('kirim-galat').textContent)) $('kirim-galat').textContent = '';
      segarkan(); simpanSesi();
    });
  }
  addEventListener('beforeunload', (e) => { if (mengirim || foto.length) e.preventDefault(); });

  // ---------- Mulai ----------
  resetFasilitas();
  segarkan();
  (async () => {
    try {
      const { data } = await sb.auth.getSession();
      if (data.session) await masuk(data.session.user);
      else tampil('login');
    } catch (e) {
      $('login-galat').textContent = e.siap ? e.message : 'Gagal memuat akun. Periksa koneksi internet, lalu muat ulang halaman atau masuk lagi.';
      tampil('login');
    }
  })();
})();
