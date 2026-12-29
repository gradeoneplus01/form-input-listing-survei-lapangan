// Menyajikan aplikasi secara lokal dan meniru API Supabase di dalam browser uji.
// Tidak ada permintaan yang sampai ke proyek Supabase asli.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { devices } = require('playwright');

const AKAR = path.join(__dirname, '..');
const PUSTAKA = path.join(__dirname, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js');
const UID = '11111111-1111-4111-8111-111111111111';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

function sajikan() {
  const server = http.createServer((req, res) => {
    const file = path.join(AKAR, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'text/plain' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function sesi(email) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp })}.${'x'.repeat(43)}`,
    token_type: 'bearer', expires_in: 3600, refresh_token: 'r',
    user: { id: UID, email, aud: 'authenticated' },
  };
}

// Opsi:
//   safari         canvas tidak bisa membuat WebP (memakai encoder WebAssembly)
//   kelurahan      tabel locations punya level kelurahan
//   jawabanHilang  insert listing sampai ke server, tetapi jawabannya terputus
//   unggahPutus    unggahan terputus setelah 2 file
//   salinGagal     server menolak menyalin foto antar listing
//   agenNonaktif   akun tidak lagi aktif
async function bukaForm(browser, alamat, opsi = {}) {
  const ctx = await browser.newContext({
    ...devices['Pixel 7'],
    geolocation: { latitude: -3.98512345, longitude: 122.5123456, accuracy: 9 },
    permissions: ['geolocation'],
  });
  const hal = await ctx.newPage();
  hal.setDefaultTimeout(12000);
  const db = {
    daftar: [], percobaanInsert: 0, file: {}, unggahan: 0, fotoDari: {}, privatDari: {}, galat: [], opsi,
    get listing() { return this.daftar[0] ?? null; },
    get foto() { return this.fotoDari[this.listing?.id]; },
    get privat() { return this.privatDari[this.listing?.id] ?? null; },
  };
  hal.on('pageerror', (e) => db.galat.push(e.message));

  if (opsi.safari) {
    await hal.addInitScript(() => {
      const asli = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb, tipe, mutu) {
        return asli.call(this, cb, tipe === 'image/webp' ? 'image/png' : tipe, mutu);
      };
    });
  }

  // Atribut integrity di index.html ikut teruji karena isinya file npm yang sama.
  await ctx.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({
    body: fs.readFileSync(PUSTAKA), contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
  }));

  await ctx.route('https://*.supabase.co/**', (rute) => {
    const req = rute.request();
    const metode = req.method();
    const url = new URL(req.url());
    const p = url.pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (isi, status = 200) => rute.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(isi) });
    const tolak = (code, message, status = 400) => json({ code, message }, status);

    if (metode === 'OPTIONS') return rute.fulfill({ status: 200, headers });
    if (p.endsWith('/token')) {
      const b = req.postDataJSON();
      return b.password === 'benar' ? json(sesi(b.email))
        : json({ code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
    }
    if (p.endsWith('/logout')) return rute.fulfill({ status: 204, headers });
    if (p.endsWith('/agents')) return json([{ id: UID, nama: 'Agen Uji', aktif: !opsi.agenNonaktif }]);
    if (p.endsWith('/property_types')) return json([{ id: 1, nama: 'Rumah' }, { id: 2, nama: 'Tanah' }]);
    if (p.endsWith('/locations')) {
      return json([
        { id: 4, nama: 'Kambu', level: 'kecamatan', parent_id: null },
        { id: 9, nama: 'Poasia', level: 'kecamatan', parent_id: null },
        ...(opsi.kelurahan ? [{ id: 90, nama: 'Anduonohu', level: 'kelurahan', parent_id: 9 }] : []),
      ]);
    }
    if (p.endsWith('/listings')) {
      const b = req.postDataJSON();
      const id = metode === 'POST' ? b.id : url.searchParams.get('id').replace('eq.', '');
      let l = db.daftar.find((x) => x.id === id);
      const gabung = { ...l, ...b };
      if (metode === 'POST') {
        db.percobaanInsert++;
        if (l) return tolak('23505', 'duplicate key value violates unique constraint "listings_pkey"', 409);
        if (!b.slug) return tolak('23502', 'null value in column "slug"');
      }
      // Aturan yang sama dengan trigger listings_before_write.
      if (b.status === 'aktif' && !((db.fotoDari[id]?.length ?? 0) >= 5 && gabung.sertifikat && (gabung.luas_tanah || gabung.luas_bangunan))) {
        return tolak('P0001', 'Listing belum bisa ditayangkan.');
      }
      if (l) Object.assign(l, b);
      else db.daftar.push(l = { kode: `PK-${String(5 + db.daftar.length).padStart(4, '0')}`, ...b });
      if (metode === 'POST' && opsi.jawabanHilang) return rute.abort();
      return json({ id, kode: l.kode }, metode === 'POST' ? 201 : 200);
    }
    if (p.includes('/storage/')) {
      if (metode === 'DELETE') return json([]);
      if (p.endsWith('/object/copy')) {
        const { sourceKey, destinationKey } = req.postDataJSON();
        if (opsi.salinGagal || !db.file[sourceKey]) return tolak('NoSuchKey', 'Object not found');
        db.file[destinationKey] = db.file[sourceKey];
        return json({ Key: destinationKey });
      }
      if (opsi.unggahPutus && Object.keys(db.file).length >= 2) return rute.abort();
      db.unggahan++;
      const isi = req.postDataBuffer();
      const i = isi.indexOf('RIFF');
      const nama = p.split('/listing-photos/')[1];
      db.file[nama] = { webp: i >= 0 && isi.subarray(i + 8, i + 12).toString() === 'WEBP', ukuran: isi.length };
      return json({ Key: nama, Id: 'x' });
    }
    if (p.endsWith('/rpc/sync_listing_photos')) {
      const b = req.postDataJSON();
      db.fotoDari[b.p_listing] = b.p_items;
      return json([]);
    }
    if (p.endsWith('/listing_private')) {
      const b = req.postDataJSON();
      db.privatDari[b.listing_id] = b;
      return json(null, 201);
    }
    db.galat.push(`permintaan tak dikenal: ${metode} ${p}`);
    return json({}, 404);
  });

  await hal.goto(alamat);
  await hal.waitForSelector('#v-login:not([hidden])');
  return { hal, db };
}

module.exports = { sajikan, bukaForm, UID };
