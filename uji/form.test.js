const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { sajikan, bukaForm, UID } = require('./server-tiruan');

let browser, server, alamat, berkas;

// Foto buatan 12 MP: lanskap, kecuali foto kedua yang potret.
async function buatFoto() {
  const hal = await browser.newPage();
  const data = await hal.evaluate(() => [0, 1, 2, 3, 4].map((k) => {
    const c = document.createElement('canvas');
    [c.width, c.height] = k === 1 ? [3000, 4000] : [4000, 3000];
    const x = c.getContext('2d');
    x.fillStyle = `hsl(${k * 70} 50% 70%)`;
    x.fillRect(0, 0, 4000, 4000);
    for (let i = 0; i < 2000; i++) {
      x.fillStyle = `hsl(${(i * 37) % 360} 40% 50% / .4)`;
      x.fillRect((i * 911) % 4000, (i * 577) % 4000, 60, 60);
    }
    return c.toDataURL('image/jpeg', 0.95).split(',')[1];
  }));
  await hal.close();
  return data.map((d, i) => ({ name: `foto${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') }));
}

async function masuk(hal, sandi = 'benar') {
  await hal.fill('#email', 'agen@example.com');
  await hal.fill('#sandi', sandi);
  await hal.click('#f-login button');
}
async function bukaDanMasuk(opsi) {
  const f = await bukaForm(browser, alamat, opsi);
  await masuk(f.hal);
  await f.hal.waitForSelector('#v-form:not([hidden])');
  return f;
}
async function isi(hal, jumlahFoto, jenis = 'jual') {
  await hal.check(`[name=jenis_transaksi][value=${jenis}]`);
  await hal.selectOption('#tipe_id', '1');
  await hal.fill('#judul', 'Rumah Uji 3 Kamar – Poasia');
  await hal.selectOption('#lokasi-0', '9');
  await hal.locator('#harga').pressSequentially('1250000000');
  await hal.setInputFiles('#foto-galeri', berkas.slice(0, jumlahFoto));
  await hal.waitForFunction((n) => document.querySelector('#foto-info').textContent === `${n} foto siap.`, jumlahFoto);
}
const kirim = (hal) => hal.click('#b-kirim');
const sukses = (hal) => hal.waitForSelector('#v-sukses:not([hidden])');
const galat = (hal) => hal.locator('.salah > .galat').allTextContents();
async function gagalKirim(hal) {
  await hal.waitForFunction(() => document.querySelector('#kirim-galat').textContent && !document.querySelector('#b-kirim').disabled);
  return hal.textContent('#kirim-galat');
}

describe('form input listing', { concurrency: 4 }, () => {
  before(async () => {
    server = await sajikan();
    alamat = `http://localhost:${server.address().port}/`;
    browser = await chromium.launch();
    berkas = await buatFoto();
  });
  after(async () => { await browser?.close(); server?.close(); });

  test('login: kata sandi salah dan agen nonaktif ditolak', async () => {
    const a = await bukaForm(browser, alamat);
    await masuk(a.hal, 'salah');
    await a.hal.getByText('Email atau kata sandi salah.').waitFor();
    const b = await bukaForm(browser, alamat, { agenNonaktif: true });
    await masuk(b.hal);
    await b.hal.getByText('Akun ini bukan agen aktif.').waitFor();
    assert.equal(await b.hal.isVisible('#v-form'), false);
  });

  test('validasi: isian wajib, syarat tayang, dan angka bulat', async () => {
    const { hal, db } = await bukaDanMasuk();
    await kirim(hal);
    assert.equal((await galat(hal)).length, 6);

    await isi(hal, 1);
    assert.equal(await hal.textContent('#kirim-galat'), '', 'ringkasan galat hilang setelah diperbaiki');
    await hal.check('[name=status][value=aktif]');
    await hal.fill('#luas_bangunan', '90,5');
    await kirim(hal);
    const g = (await galat(hal)).join('\n');
    assert.match(g, /minimal 5 foto/);
    assert.match(g, /Wajib diisi untuk langsung tayang/);
    assert.match(g, /angka bulat/);
    assert.equal(db.percobaanInsert, 0, 'tidak ada yang terkirim');
  });

  test('langsung tayang: data, foto, cover, dan info vendor tersimpan', async () => {
    const { hal, db } = await bukaDanMasuk();
    await isi(hal, 5);
    assert.equal(await hal.inputValue('#harga'), '1.250.000.000');
    assert.equal(await hal.textContent('#harga-baca'), 'Rp 1,25 miliar');
    await hal.click('#b-gps');
    await hal.waitForFunction(() => document.querySelector('#lat').value);
    await hal.check('[name=status][value=aktif]');
    await hal.fill('#sertifikat', 'SHM');
    await hal.fill('#luas_tanah', '1.200');
    await hal.fill('#fas-baru', 'carport, Mushola');
    await hal.click('summary');
    await hal.fill('#nama_vendor', 'Vendor X');
    await hal.click('[aria-label="Jadikan foto 3 cover"]');
    await hal.click('[aria-label="Geser foto 3 ke depan"]');
    await kirim(hal);
    await sukses(hal);

    assert.equal(await hal.textContent('#sukses-kode'), 'PK-0005');
    const l = db.listing;
    assert.match(l.slug, /^rumah-uji-3-kamar-poasia-[0-9a-f]{6}$/);
    assert.deepEqual(
      [l.agent_id, l.status, l.harga, l.periode_sewa, l.luas_tanah, l.lat, l.lng, l.fasilitas],
      [UID, 'aktif', 1250000000, null, 1200, -3.985123, 122.512346, ['Carport', 'Mushola']]);
    assert.deepEqual(db.foto.map((f) => f.is_cover), [false, true, false, false, false]);
    assert.deepEqual(db.foto.map((f) => [f.width, f.height])[2], [960, 1280], 'foto potret tetap potret');
    assert.equal(Object.keys(db.file).length, 10, '5 foto + 5 thumbnail _k');
    assert.ok(Object.values(db.file).every((f) => f.webp));
    assert.equal(db.privat.nama_vendor, 'Vendor X');

    await hal.click('#b-baru');
    assert.equal(await hal.inputValue('#judul'), '');
    assert.equal(await hal.locator('#foto-daftar li').count(), 0);
    assert.deepEqual(db.galat, []);
  });

  test('sewa, kelurahan, dan WebP di Safari', async () => {
    const { hal, db } = await bukaDanMasuk({ safari: true, kelurahan: true });
    await isi(hal, 1, 'sewa');
    await kirim(hal);
    assert.match((await galat(hal)).join(), /per bulan atau per tahun/);
    await hal.check('[name=periode_sewa][value=tahun]');
    await hal.selectOption('#lokasi-1', '90');
    await kirim(hal);
    await sukses(hal);
    assert.deepEqual([db.listing.status, db.listing.periode_sewa, db.listing.lokasi_id], ['draft', 'tahun', 90]);
    assert.ok(Object.values(db.file).every((f) => f.webp));
    assert.equal(db.privat, null, 'info vendor kosong tidak disimpan');
    assert.deepEqual(db.galat, []);
  });

  async function isiKeduanya(hal, jumlahFoto) {
    await isi(hal, jumlahFoto, 'keduanya');
    await hal.locator('#harga_sewa').pressSequentially('45000000');
    await hal.check('[name=periode_sewa][value=tahun]');
  }

  test('dijual & disewakan: dua listing tayang, foto diunggah sekali', async () => {
    const { hal, db } = await bukaDanMasuk();
    await hal.check('[name=jenis_transaksi][value=keduanya]');
    await kirim(hal);
    const g = (await galat(hal)).join('\n');
    assert.match(g, /Isi harga sewa/);
    assert.match(g, /per bulan atau per tahun/);

    await isiKeduanya(hal, 5);
    await hal.fill('#sertifikat', 'SHM');
    await hal.fill('#luas_tanah', '120');
    await hal.click('summary');
    await hal.fill('#catatan_internal', 'Kunci di satpam');
    await hal.check('[name=status][value=aktif]');
    await kirim(hal);
    await sukses(hal);

    assert.deepEqual(await hal.locator('#sukses-kode .kode').allTextContents(), ['DijualPK-0005', 'DisewakanPK-0006']);
    const [jual, sewa] = db.daftar;
    assert.equal(db.daftar.length, 2);
    assert.deepEqual([jual.jenis_transaksi, jual.harga, jual.periode_sewa, jual.status], ['jual', 1250000000, null, 'aktif']);
    assert.deepEqual([sewa.jenis_transaksi, sewa.harga, sewa.periode_sewa, sewa.status], ['sewa', 45000000, 'tahun', 'aktif']);
    assert.notEqual(jual.slug, sewa.slug);
    for (const l of db.daftar) {
      assert.equal(db.fotoDari[l.id].length, 5);
      assert.ok(db.fotoDari[l.id].every((f) => f.path.startsWith(l.id + '/') && db.file[f.path]));
      assert.match(db.privatDari[l.id].catatan_internal, /^Kunci di satpam\nProperti yang sama dengan PK-000[56]/);
    }
    assert.match(db.privatDari[jual.id].catatan_internal, /PK-0006 \(sewa\)/);
    assert.equal(db.unggahan, 10, 'listing kedua memakai salinan server');
    assert.equal(Object.keys(db.file).length, 20);
    assert.deepEqual(db.galat, []);
  });

  test('dijual & disewakan: sinyal putus dan salinan ditolak server', async () => {
    const { hal, db } = await bukaDanMasuk({ unggahPutus: true, salinGagal: true });
    await isiKeduanya(hal, 2);
    await kirim(hal);
    assert.match(await gagalKirim(hal), /PK-0005 dan PK-0006 sudah tercatat/);
    await hal.check('[name=jenis_transaksi][value=jual]');
    await kirim(hal);
    assert.match((await galat(hal)).join(), /untuk meneruskan/, 'listing sewa tidak ditinggal menggantung');
    await hal.check('[name=jenis_transaksi][value=keduanya]');
    db.opsi.unggahPutus = false;
    await kirim(hal);
    await sukses(hal);
    assert.equal(db.daftar.length, 2);
    assert.equal(Object.keys(db.file).length, 8);
    assert.deepEqual(db.daftar.map((l) => db.fotoDari[l.id].length), [2, 2]);
  });

  test('sinyal putus: dilanjutkan tanpa listing ganda', async () => {
    const { hal, db } = await bukaDanMasuk({ jawabanHilang: true, unggahPutus: true });
    await isi(hal, 3);
    await kirim(hal);
    assert.match(await gagalKirim(hal), /Koneksi terputus/);
    const id = db.listing.id;
    await kirim(hal);
    assert.match(await gagalKirim(hal), /PK-0005 sudah tercatat sebagai draft/);
    db.opsi.unggahPutus = false;
    await kirim(hal);
    await sukses(hal);
    assert.equal(db.listing.id, id);
    assert.equal(Object.keys(db.file).length, 6);
    assert.equal(db.foto.length, 3);
  });

  test('isian teks pulih setelah tab dimuat ulang, terhapus saat keluar', async () => {
    const { hal } = await bukaDanMasuk();
    await isi(hal, 1);
    hal.on('dialog', (d) => d.accept());
    await hal.reload();
    await hal.waitForSelector('#v-form:not([hidden])');
    assert.equal(await hal.inputValue('#judul'), 'Rumah Uji 3 Kamar – Poasia');
    assert.equal(await hal.inputValue('#lokasi-0'), '9');
    await hal.click('#b-keluar');
    await hal.waitForSelector('#v-login:not([hidden])');
    assert.equal(await hal.evaluate(() => sessionStorage.length), 0);
  });

  test('tata letak tidak melebar di layar 320–1200 px', async () => {
    const { hal } = await bukaDanMasuk();
    for (const width of [320, 360, 1200]) {
      await hal.setViewportSize({ width, height: 700 });
      assert.ok(await hal.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `lebar ${width}`);
    }
  });
});
