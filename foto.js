// Kompresi foto di HP: perkecil lewat canvas lalu simpan sebagai WebP.
// Safari/iOS tidak bisa menulis WebP dari canvas (diam-diam menghasilkan PNG),
// jadi di sana dipakai encoder WebAssembly di vendor/webp.
(() => {
  const SISI_PENUH = 1280; // sama dengan foto lama di bucket
  const SISI_KECIL = 640;
  const BATAS = 5 * 1024 * 1024;
  const OPSI_WASM = {
    target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60,
    filter_sharpness: 0, filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0,
    preprocessing: 0, autofilter: 0, partition_limit: 0, alpha_compression: 1, alpha_filtering: 1,
    alpha_quality: 100, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0, thread_level: 0,
    low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0,
  };
  let modul;

  function muatModul() {
    modul ??= import('./vendor/webp/webp_enc.js')
      .then((m) => m.default({ noInitialRun: true }))
      .catch((e) => { modul = null; throw e; });
    return modul;
  }

  async function keWebp(canvas, mutu) {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', mutu));
    if (blob?.type === 'image/webp') return blob;
    const enc = await muatModul();
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const hasil = enc.encode(data, width, height, { ...OPSI_WASM, quality: Math.round(mutu * 100) });
    if (!hasil) throw new Error('Encoder WebP gagal');
    return new Blob([hasil], { type: 'image/webp' });
  }

  function gambar(sumber, w, h, sisi) {
    const skala = Math.min(1, sisi / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * skala));
    c.height = Math.max(1, Math.round(h * skala));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sumber, 0, 0, c.width, c.height);
    return c;
  }

  window.olahFoto = async (file) => {
    const url = URL.createObjectURL(file);
    let besar, kecil;
    try {
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { throw new Error('format foto tidak didukung browser ini'); }
      besar = gambar(img, img.naturalWidth, img.naturalHeight, SISI_PENUH);
      kecil = gambar(besar, besar.width, besar.height, SISI_KECIL);
      const penuh = await keWebp(besar, 0.82);
      const mini = await keWebp(kecil, 0.78);
      if (penuh.size > BATAS) throw new Error('hasil kompresi masih di atas 5 MB');
      return { penuh, mini, width: besar.width, height: besar.height };
    } finally {
      URL.revokeObjectURL(url);
      // iOS membatasi total memori canvas, jadi lepaskan segera.
      for (const c of [besar, kecil]) if (c) c.width = c.height = 0;
    }
  };
})();
