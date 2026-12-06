(() => {
  'use strict';

  const APP_VERSION = '1.5.0';
  const SCHEMA_VERSION = 2;
  const STORAGE_KEY = 'optik_oku_state_v2';
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const MAX_PDF_PAGES = 25;
  const MAX_PDF_STREAMS = 500;
  const MAX_DECOMPRESSED_BYTES = 75 * 1024 * 1024;
  const MAX_IMAGE_PIXELS = 25000000;
  const ALLOWED_Q_COUNTS = [20, 50, 100];
  const ALLOWED_OPTIONS = [4, 5];
  const ALLOWED_AREAS = [40, 45, 50, 55, 60, 65, 70];
  const ALLOWED_PENALTIES = [0, 3, 4];
  const INFO_LIMITS = { k1: 80, k2: 80, ex: 80, dt: 40, tm: 40, yr: 60 };

  const $ = s => document.querySelector(s);
  const Q = [...'ABCDE'];
  const el = (tag, props = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else node.setAttribute(k, v);
    }
    for (const ch of children) {
      if (ch != null) node.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  };

  let n = 100, O = 5, P = 60, T = 'f', full, cur, stream, fcb, pend, sc = {}, resetArmed = false;
  let I = Object.create(null), keys = Object.create(null), res = [], theme = 'auto';

  /* ---- Girdi & Nesne Temizleme Yardımcıları ---- */
  function cleanText(val, maxLen = 80, allowNewline = false) {
    const s = String(val ?? '');
    const re = allowNewline ? /[\x00-\x09\x0B-\x1F\x7F]/g : /[\x00-\x1F\x7F]/g;
    return s.replace(re, '').slice(0, maxLen);
  }

  function sanitizeKeys(rawKeys) {
    const out = Object.create(null);
    if (!rawKeys || typeof rawKeys !== 'object' || Array.isArray(rawKeys)) return out;
    for (const qCount of ALLOWED_Q_COUNTS) {
      const arr = rawKeys[String(qCount)];
      if (Array.isArray(arr)) {
        out[qCount] = Array.from({ length: qCount }, (_, i) => Q.includes(arr[i]) ? arr[i] : '');
      }
    }
    return out;
  }

  function sanitizeInfo(rawInfo) {
    const out = Object.create(null);
    if (!rawInfo || typeof rawInfo !== 'object' || Array.isArray(rawInfo)) return out;
    for (const [k, limit] of Object.entries(INFO_LIMITS)) {
      if (typeof rawInfo[k] === 'string') {
        out[k] = cleanText(rawInfo[k], limit, k === 'k1' || k === 'k2');
      }
    }
    out.hide = Boolean(rawInfo.hide);
    return out;
  }

  /* ---- Güvenli Yerel Depolama & Migrasyon ---- */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          keys = sanitizeKeys(parsed.keys);
          I = sanitizeInfo(parsed.info);
          if (['auto', 'light', 'dark'].includes(parsed.theme)) theme = parsed.theme;
          return;
        }
      }
      const oldK = localStorage.getItem('omr');
      const oldI = localStorage.getItem('omri');
      if (oldK || oldI) {
        if (oldK) keys = sanitizeKeys(JSON.parse(oldK));
        if (oldI) I = sanitizeInfo(JSON.parse(oldI));
        saveState();
      }
    } catch (_) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        appVersion: APP_VERSION,
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        theme,
        keys,
        info: I
      }));
      localStorage.removeItem('omri');
    } catch (_) {}
  }

  function applyTheme(next) {
    if (next) {
      theme = next;
      saveState();
    }
    const root = document.documentElement;
    if (theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    const labels = { auto: '🌓 Sistem', light: '☀️ Açık', dark: '🌙 Koyu' };
    $('#thm').textContent = labels[theme] || labels.auto;
  }

  loadState();
  applyTheme();

  $('#thm').onclick = () => {
    const order = ['auto', 'light', 'dark'];
    applyTheme(order[(order.indexOf(theme) + 1) % order.length]);
  };

  /* ---- Açılır-Kapanır (Accordion) Kontrolü ---- */
  document.querySelectorAll('.acc-head').forEach(head => {
    const toggleAcc = () => {
      const targetId = head.dataset.acc;
      const body = document.getElementById(targetId);
      if (!body) return;
      const isExpanded = head.getAttribute('aria-expanded') === 'true';
      const nextState = !isExpanded;
      head.setAttribute('aria-expanded', String(nextState));
      body.hidden = !nextState;
    };
    head.addEventListener('click', toggleAcc);
    head.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleAcc();
      }
    });
  });

  const key = () => {
    if (!Array.isArray(keys[n]) || keys[n].length !== n) {
      const prev = Array.isArray(keys[n]) ? keys[n] : [];
      keys[n] = Array.from({ length: n }, (_, i) => Q.includes(prev[i]) ? prev[i] : '');
    }
    return keys[n];
  };

  const msg = t => {
    const m = $('#msg');
    m.textContent = t;
    m.hidden = false;
    clearTimeout(msg.t);
    msg.t = setTimeout(() => { m.hidden = true; }, 3200);
  };

  const dl = (b, nm) => {
    const safeName = String(nm || 'dosya').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '') || 'optik-oku-cikti';
    if (window.AndroidBridge && typeof window.AndroidBridge.saveBase64File === 'function') {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = String(reader.result || '').split(',')[1] || '';
        window.AndroidBridge.saveBase64File(base64, safeName, b.type || 'application/octet-stream');
      };
      reader.readAsDataURL(b);
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = safeName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  /* ---- Form Yerleşimi (mm) ---- */
  const geo = () => T === 'm'
    ? { mk: [[6.5, 6.5], [99, 6.5], [99, 84.5], [6.5, 84.5]], a: [.85, 1.55] }
    : { mk: [[12, 12], [198, 12], [198, 285], [12, 285]], a: [.45, .95] };

  function lay(n) {
    if (T === 'm') return { R: 10, C: 2, cw: 46.5, sp: 6.6, rp: 5.9, r: 2.3, y0: 0, p: (i, j) => [18 + ((i / 10) | 0) * 46.5 + j * 6.6, 31 + (i % 10) * 5.9] };
    const y0 = 297 * (1 - P / 100), top = y0 + 15.2, H = 275.5 - top,
      Rm = Math.min(25, Math.floor(H / 5.2) + 1), C = Math.ceil(n / Rm), R = Math.ceil(n / C),
      cw = n === 20 && C === 1 ? 90 : 180 / C, rp = Math.min(n === 20 ? 5.9 : 7.5, H / Math.max(1, R - 1)),
      sp = Math.min(10, (cw - 12) / O), r = Math.min(3.2, .42 * sp, .38 * rp), ox = 15 + (180 - cw * C) / 2;
    return { R, C, cw, sp, rp, r, y0, p: (i, j) => [ox + ((i / R) | 0) * cw + 10 + j * sp, top + (i % R) * rp] };
  }

  function sheet(n, k = 10) {
    const c = document.createElement('canvas');
    c.width = 210 * k; c.height = 297 * k;
    const x = c.getContext('2d');
    x.scale(k, k);
    x.fillStyle = '#fff'; x.fillRect(0, 0, 210, 297);
    x.fillStyle = x.strokeStyle = '#000'; x.lineWidth = .3;
    const sq = (a, b, s) => x.fillRect(a - s / 2, b - s / 2, s, s),
      bub = (a, b, r, f) => { x.beginPath(); x.arc(a, b, r, 0, 7); f ? x.fill() : x.stroke(); },
      box = (a, b, w, h, g) => { if (g) { x.fillStyle = g; x.fillRect(a, b, w, h); x.fillStyle = '#000'; } x.strokeRect(a, b, w, h); },
      tx = (t, a, b, z, al, bd) => { x.textAlign = al || 'left'; x.font = (bd ? 'bold ' : '') + z + 'px sans-serif'; x.fillText(cleanText(t, 120), a, b); },
      ln = (a, b, e, d) => { x.save(); if (d) x.setLineDash([.6, .8]); x.beginPath(); x.moveTo(a, b); x.lineTo(e, b); x.stroke(); x.restore(); },
      st = (a, b, p) => { x.beginPath(); p.forEach(([u, v], i) => i % 2 ? x.lineTo(a + u, b + v) : x.moveTo(a + u, b + v)); x.stroke(); },
      ex = (a, b, p, r = 2.6) => { bub(a, b, r); if (p) st(a, b, p.map(([u, v]) => [u * r / 2.6, v * r / 2.6])); },
      G = '#d9d9d9';

    sq(12, 12, 12); sq(198, 12, 8); sq(198, 285, 8); sq(12, 285, 8);
    const L = lay(n), q = Q.slice(0, O), y0 = L.y0, eg = I.ex ? 6 : 2.5, hb0 = y0 - 7 - (21 + 8 + eg + 16 + 3), hb = Math.min(hb0, 49);

    if (!I.hide) {
      const hl = [];
      ((I.k1 || 'T.C.') + '\n' + (I.k2 || '')).split(/\r?\n/).forEach(t => {
        t = cleanText(t, 80).trim();
        const m = /^T\.C\.?\s+(\S.*)$/i.exec(t);
        if (m) hl.push('T.C.', m[1]);
        else if (t) hl.push(t);
      });
      hl.slice(0, 4).forEach((t, i, a) => tx(t, 105, 9.5 + i * (a.length > 3 ? 3.6 : 4.4), i ? 3.8 : 4.2, 'center', 1));
      let cy = 21;
      box(20, cy, 170, 8, G); tx('SINAV CEVAP KAĞIDI', 105, cy + 5.8, 5, 'center', 1); cy += 8;
      if (I.ex) tx(I.ex, 105, cy + 4.2, 3.6, 'center', 1);
      cy += eg;
      box(20, cy, 170, 16); box(156, cy, 34, 16);
      tx('SORU SAYISI', 173, cy + 4.2, 3, 'center', 1); ln(156, cy + 5.8, 190); tx(n, 173, cy + 13.5, 7, 'center', 1);
      [['SINAV TARİHİ', I.dt], ['SINAV BAŞL. SAATİ', I.tm], ['SINAV YERİ', I.yr]].forEach(([t, v], i) => {
        const y = cy + 4.2 + i * 5;
        tx(t, 23, y, 3.2, 'left', 1); tx(':', 58, y, 3.2);
        v ? tx(v, 61, y, 3.2) : ln(61, y + .6, 152, 1);
      });
      cy += 19;
      const by = cy, bt = by + 7, sh = (hb - 7) / 3, fh = (hb - 7) / 4;
      box(20, by, 34, 7, G); box(20, by, 34, hb); tx('SINAV SONUCU', 37, by + 4.9, 3.2, 'center', 1);
      ['DOĞRU', 'YANLIŞ', 'PUAN'].forEach((t, i) => { box(20, bt + i * sh, 34, sh); tx(t, 37, bt + i * sh + 4.2, 3.2, 'center', 1); });
      box(57, by, 111, 7, G); box(57, by, 111, hb); tx('ADAY BİLGİLERİ', 112.5, by + 4.9, 3.4, 'center', 1);
      ['T.C. KİMLİK NO', 'ADI SOYADI', 'ÜNVANI', 'İMZA'].forEach((t, i) => {
        const y = bt + fh * (i + 1) - 1.6;
        tx(t, 60, y, 3.2, 'left', 1); tx(':', 90, y, 3.2); ln(93, y + .6, 165, 1);
      });
      box(171, by, 19, 7, G); box(171, by, 19, hb); tx('ÖRNEK', 180.5, by + 3, 2.6, 'center', 1); tx('KODLAMA', 180.5, by + 5.9, 2.6, 'center', 1);
      const ac = hb - 7, dd = Math.min(11, ac * .3), pp = Math.min(6.4, (ac - dd - 1.5) / 4), rr = Math.min(2.4, pp * .38), y1 = bt + dd + .5 + pp / 2;
      tx('Doğru', 181.5, bt + 3.2, 3, 'center', 1); bub(181.5, bt + dd - rr - .4, rr, 1);
      x.save(); x.translate(174.6, y1 + 1.5 * pp); x.rotate(-Math.PI / 2); tx('Yanlış', 0, 0, 3, 'center', 1); x.restore();
      ex(181.5, y1, [[-1.6, -1.6], [1.6, 1.6], [1.6, -1.6], [-1.6, 1.6]], rr);
      ex(181.5, y1 + pp, [[-1.6, 0], [-.4, 1.3], [-.4, 1.3], [1.8, -1.6]], rr);
      ex(181.5, y1 + 2 * pp, null, rr); bub(181.5, y1 + 2 * pp, rr * .4, 1);
      ex(181.5, y1 + 3 * pp, [[-1.8, 1.8], [1.8, -1.8]], rr);
    }

    tx('Kurşun kalemle baloncuğu tamamen doldurun · köşelerdeki siyah kareleri kapatmayın', 105, y0 - 3.3, 2.8, 'center');
    x.fillStyle = G; x.fillRect(0, y0, 210, 9); x.fillStyle = '#000'; tx('CEVAPLAR', 105, y0 + 6.2, 4.6, 'center', 1);
    for (let i = 0; i < n; i++) if ((i % L.R) % 2) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#ececec'; x.fillRect(a - 9, b - L.rp / 2, 9 + (O - 1) * L.sp + L.r + 3, L.rp);
    }
    x.lineWidth = .3;
    for (let i = 0; i < n; i++) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#000'; tx(i + 1, a - L.r - 1.4, b + 1.2, L.rp > 6.4 ? 4 : 3.3, 'right', 1);
      x.textAlign = 'center'; x.font = (L.r * 1.15).toFixed(2) + 'px sans-serif';
      for (let j = 0; j < O; j++) {
        const [u, w] = L.p(i, j);
        x.fillStyle = '#000'; bub(u, w, L.r); x.fillStyle = '#b0b0b0'; x.fillText(q[j], u, w + L.r * .4);
      }
    }
    x.fillStyle = '#000'; tx('Optik Oku v' + APP_VERSION + ' · A4 gerçek boyut (%100)', 105, 291.5, 2.6, 'center');
    return c;
  }

  function miniSheet(k = 10) {
    const c = document.createElement('canvas');
    c.width = 105 * k; c.height = 90 * k;
    const x = c.getContext('2d');
    x.scale(k, k);
    x.fillStyle = '#fff'; x.fillRect(0, 0, 105, 90);
    x.fillStyle = x.strokeStyle = '#000'; x.lineWidth = .25;
    const sq = (a, b, s) => x.fillRect(a - s / 2, b - s / 2, s, s),
      tx = (t, a, b, z, al, bd) => { x.textAlign = al || 'left'; x.font = (bd ? 'bold ' : '') + z + 'px sans-serif'; x.fillText(t, a, b); };
    sq(6.5, 6.5, 9.5); sq(99, 6.5, 6.5); sq(99, 84.5, 6.5); sq(6.5, 84.5, 6.5);
    tx('Ad Soyad:', 13, 7.6, 3.2, 'left', 1); x.beginPath(); x.moveTo(38, 8.2); x.lineTo(92, 8.2); x.stroke();
    tx('T.C. Kimlik No:', 13, 15, 2.9, 'left', 1); for (let i = 0; i < 11; i++) x.strokeRect(38 + i * 4.6, 10.8, 4.6, 5.4);
    tx('İmza:', 13, 23.2, 3.2, 'left', 1); x.strokeRect(38, 17.8, 50.6, 7.6);
    const L = lay(20), q = Q.slice(0, O);
    for (let i = 0; i < 20; i++) if ((i % 10) % 2) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#ececec'; x.fillRect(a - 7.5, b - L.rp / 2, 7.5 + (O - 1) * L.sp + L.r + 1.8, L.rp);
    }
    x.save(); x.translate(8, 57.5); x.rotate(-Math.PI / 2); x.fillStyle = '#000'; tx('CEVAPLAR', 0, 0, 3, 'center', 1); x.restore();
    for (let i = 0; i < 20; i++) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#000'; tx(i + 1, a - L.r - 1.1, b + 1.1, 3.2, 'right', 1);
      x.textAlign = 'center'; x.font = (L.r * 1.15).toFixed(2) + 'px sans-serif';
      for (let j = 0; j < O; j++) {
        const [u, w] = L.p(i, j);
        x.fillStyle = '#000'; x.beginPath(); x.arc(u, w, L.r, 0, 7); x.stroke(); x.fillStyle = '#b0b0b0'; x.fillText(q[j], u, w + L.r * .4);
      }
    }
    return c;
  }

  function sixUp(m) {
    const c = document.createElement('canvas');
    c.width = 2100; c.height = 2970;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 2100, 2970);
    x.drawImage(m, 1020, 2040);
    return c;
  }

  function makePDF(jpg, pw, ph) {
    const P = [], O = []; let L = 0;
    const w = b => { if (typeof b === 'string') b = new TextEncoder().encode(b); P.push(b); L += b.length; };
    const ob = (i, d, bin) => { O[i] = L; w(i + ' 0 obj\n' + d); if (bin) { w('\nstream\n'); w(bin); w('\nendstream'); } w('\nendobj\n'); };
    w('%PDF-1.4\n');
    ob(1, '<</Type/Catalog/Pages 2 0 R>>');
    ob(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
    ob(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>');
    const cs = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
    ob(4, '<</Length ' + cs.length + '>>', cs);
    ob(5, `<</Type/XObject/Subtype/Image/Width ${pw}/Height ${ph}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg);
    const xr = L;
    w('xref\n0 6\n0000000000 65535 f \n' + [1, 2, 3, 4, 5].map(i => String(O[i]).padStart(10, '0') + ' 00000 n \n').join(''));
    w('trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n' + xr + '\n%%EOF');
    return new Blob(P, { type: 'application/pdf' });
  }

  /* ---- Sıkıştırılmış Akış Okuma (Sıkıştırma Bombası Korumalı) ---- */
  async function inflateBounded(bytes, maxBytes) {
    const ds = new DecompressionStream('deflate');
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('DECOMPRESSION_LIMIT');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const ch of chunks) {
      out.set(ch, off);
      off += ch.byteLength;
    }
    return out;
  }

  /* ---- Güvenli PDF Görüntü Çıkarma ---- */
  async function pdfImgs(buf) {
    const u = new Uint8Array(buf), s = new TextDecoder('latin1').decode(u), out = [];
    let p = 0, streamsSeen = 0;
    while ((p = s.indexOf('stream', p)) >= 0 && out.length < MAX_PDF_PAGES && streamsSeen < MAX_PDF_STREAMS) {
      streamsSeen++;
      if (s.slice(p - 3, p) === 'end') { p += 6; continue; }
      const objIdx = s.lastIndexOf('obj', p);
      if (objIdx < 0) { p += 6; continue; }
      const d = s.slice(Math.max(0, objIdx), p);
      let a = p + 6;
      if (s[a] === '\r') a++;
      if (s[a] === '\n') a++;
      const m = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(d);
      let e = m ? a + +m[1] : s.indexOf('endstream', a);
      if (e <= a || e > u.length) { p = a; continue; }
      if (!m) while (e > a && (u[e - 1] === 10 || u[e - 1] === 13)) e--;
      p = e;
      if (!/\/Subtype\s*\/Image/.test(d)) continue;
      const b = u.slice(a, e), W = +(/\/Width\s+(\d+)/.exec(d) || [])[1], H = +(/\/Height\s+(\d+)/.exec(d) || [])[1];
      if (!W || !H || W * H > MAX_IMAGE_PIXELS) continue;
      try {
        if (/DCTDecode/.test(d)) {
          out.push(await createImageBitmap(new Blob([b], { type: 'image/jpeg' })));
        } else if (/FlateDecode/.test(d) && !/Predictor/.test(d)) {
          const expectedMax = Math.min(MAX_DECOMPRESSED_BYTES, W * H * 4);
          const r = await inflateBounded(b, expectedMax);
          const c = r.length / (W * H);
          if (c === 1 || c === 3) {
            const im = new ImageData(W, H);
            for (let i = 0; i < W * H; i++) {
              for (let k = 0; k < 3; k++) im.data[i * 4 + k] = c === 1 ? r[i] : r[i * 3 + k];
              im.data[i * 4 + 3] = 255;
            }
            out.push(await createImageBitmap(im));
          }
        }
      } catch (_) {}
    }
    return out;
  }

  /* ---- Optik Okuma Motoru ---- */
  const wk = document.createElement('canvas'), wx = wk.getContext('2d', { willReadFrequently: true });

  function homog(s, d) {
    const A = [];
    s.forEach(([x, y], i) => {
      const [u, v] = d[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    });
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < 8; r++) if (r !== c) {
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
      }
    }
    const h = A.map((r, i) => r[8] / r[i]);
    return (x, y) => {
      const w = h[6] * x + h[7] * y + 1;
      return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
    };
  }

  
  function measureSharpness(gray, W, H, P) {
    if (!P || P.length < 4) return 0;
    const xs = P.map(p => p.x), ys = P.map(p => p.y);
    const x0 = Math.max(1, Math.floor(Math.min(...xs)));
    const x1 = Math.min(W - 2, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(1, Math.floor(Math.min(...ys)));
    const y1 = Math.min(H - 2, Math.ceil(Math.max(...ys)));
    if (x1 <= x0 + 8 || y1 <= y0 + 8) return 0;
    const stepX = Math.max(1, Math.floor((x1 - x0) / 140));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 140));
    let sum = 0, sumSq = 0, count = 0;
    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const idx = y * W + x;
        const gx = gray[idx + 1] - gray[idx - 1];
        const gy = gray[idx + W] - gray[idx - W];
        const mag = Math.abs(gx) + Math.abs(gy);
        sum += mag;
        sumSq += mag * mag;
        count++;
      }
    }
    if (!count) return 0;
    const mean = sum / count;
    return Math.max(0, (sumSq / count) - mean * mean);
  }

  function readSheet(src, sw, sh, ms, n) {
    const f = Math.min(1, ms / Math.max(sw, sh)), W = Math.round(sw * f), H = Math.round(sh * f), N = W * H;
    wk.width = W; wk.height = H; wx.drawImage(src, 0, 0, W, H);
    const px = wx.getImageData(0, 0, W, H).data, g = new Float32Array(N), fail = m => ({ ok: false, m, W, H });
    for (let i = 0; i < N; i++) g[i] = .299 * px[i * 4] + .587 * px[i * 4 + 1] + .114 * px[i * 4 + 2];
    const w1 = W + 1, S = new Float64Array(w1 * (H + 1));
    for (let y = 0; y < H; y++) {
      let r = 0;
      for (let x = 0; x < W; x++) { r += g[y * W + x]; S[(y + 1) * w1 + x + 1] = S[y * w1 + x + 1] + r; }
    }
    const k = Math.max(8, Math.round(Math.max(W, H) / 14)), bin = new Uint8Array(N);
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - k), y1 = Math.min(H, y + k + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - k), x1 = Math.min(W, x + k + 1);
        const m = (S[y1 * w1 + x1] - S[y0 * w1 + x1] - S[y1 * w1 + x0] + S[y0 * w1 + x0]) / ((x1 - x0) * (y1 - y0));
        if (g[y * W + x] < m * .72) bin[y * W + x] = 1;
      }
    }
    const stk = new Int32Array(N), C = [], lim = Math.max(W, H) * .2;
    for (let i = 0; i < N; i++) if (bin[i] === 1) {
      let sp = 0, a = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
      stk[sp++] = i; bin[i] = 2;
      while (sp) {
        const p = stk[--sp], x = p % W, y = (p / W) | 0;
        a++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && bin[p - 1] === 1) { bin[p - 1] = 2; stk[sp++] = p - 1; }
        if (x < W - 1 && bin[p + 1] === 1) { bin[p + 1] = 2; stk[sp++] = p + 1; }
        if (y > 0 && bin[p - W] === 1) { bin[p - W] = 2; stk[sp++] = p - W; }
        if (y < H - 1 && bin[p + W] === 1) { bin[p + W] = 2; stk[sp++] = p + W; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      const aspect = bw / bh;
      if (a >= 20 && aspect > .65 && aspect < 1.54 && a / (bw * bh) > .62 && Math.max(bw, bh) < lim) C.push({ a, x: sx / a, y: sy / a });
    }
    C.sort((p, q) => q.a - p.a);
    const M = C.slice(0, 4);
    if (M.length < 4) return fail('Köşe işaretleri bulunamadı · kağıdı tam hizalayın');
    if (M[0].a < 1.3 * M[1].a || M[3].a < .45 * M[1].a) return fail('Köşe işaretleri net değil · ışığı artırın');
    const big = M[0], cx = M.reduce((s, p) => s + p.x, 0) / 4, cy = M.reduce((s, p) => s + p.y, 0) / 4;
    M.sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
    const o = M.indexOf(big), P = [0, 1, 2, 3].map(i => M[(o + i) % 4]);
    const ar = Math.hypot(P[0].x - P[1].x, P[0].y - P[1].y) / Math.hypot(P[0].x - P[3].x, P[0].y - P[3].y);
    const G = geo();
    if (ar < G.a[0] || ar > G.a[1]) return fail('Sayfanın tamamı kadraja sığmıyor');
    const pr = homog(G.mk, P.map(p => [p.x, p.y]));
    const disc = (a, b, r) => {
      let t = 0, c = 0;
      for (let i = -1; i <= 1; i += .35) for (let j = -1; j <= 1; j += .35) if (i * i + j * j <= 1) {
        const [u, v] = pr(a + i * r, b + j * r);
        if (u >= 0 && v >= 0 && u < W && v < H) { t += g[(v | 0) * W + (u | 0)]; c++; }
      }
      return c ? t / c : 255;
    };
    const bubDarkness = (a, b, r, rowBg) => {
      const ringSamples = [
        disc(a - r * 1.45, b, r * 0.35),
        disc(a + r * 1.45, b, r * 0.35),
        disc(a, b - r * 1.25, r * 0.35),
        disc(a, b + r * 1.25, r * 0.35)
      ].filter(v => v > 15);
      const localBg = ringSamples.length
        ? (ringSamples.reduce((acc, v) => acc + v, 0) / ringSamples.length) * 0.65 + rowBg * 0.35
        : rowBg;
      const refBg = Math.max(localBg, 25);

      const jit = Math.min(0.75, r * 0.24);
      const offsets = [
        [0, 0],
        [-jit, 0], [jit, 0], [0, -jit], [0, jit],
        [-jit * 0.7, -jit * 0.7], [jit * 0.7, -jit * 0.7],
        [-jit * 0.7, jit * 0.7], [jit * 0.7, jit * 0.7]
      ];
      let best = 0;
      for (const [dx, dy] of offsets) {
        const val = disc(a + dx, b + dy, r * 0.54);
        const dark = Math.max(0, 1 - val / refBg);
        if (dark > best) best = dark;
      }
      return best;
    };
    const L = lay(n), ans = [];
    for (let i = 0; i < n; i++) {
      let pa = 0, pc = 0;
      for (let j = 0; j < O; j++) {
        const [a, b] = L.p(i, j);
        const gapX = j < O - 1 ? a + L.sp * 0.5 : a - L.sp * 0.5;
        const dGap = disc(gapX, b, Math.min(1.0, 0.7 * Math.max(0.7, L.sp * 0.5 - L.r * 0.6)));
        if (dGap > 20) { pa += dGap; pc++; }
      }
      pa = Math.max(pc ? pa / pc : 220, 1);
      const s = Array.from({ length: O }, (_, j) => {
        const [a, b] = L.p(i, j);
        return bubDarkness(a, b, L.r, pa);
      });
      const sorted = [...s].sort((a, b) => b - a);
      const mx = sorted[0] || 0;
      const second = sorted[1] || 0;
      if (mx < .22) {
        ans.push('');
      } else if (mx >= .38 && second >= .28 && (mx - second) < .055) {
        ans.push('*');
      } else {
        const bestIdx = s.indexOf(mx);
        ans.push(Q[bestIdx]);
      }
    }
    const sharpness = measureSharpness(g, W, H, P);
    const snap = document.createElement('canvas');
    snap.width = W;
    snap.height = H;
    snap.getContext('2d').drawImage(wk, 0, 0);
    return { ok: true, a: ans, W, H, pr, L, P, snap, sharpness, T, O, P_area: P };
  }


  /* ---- Kağıt Üzerinde Doğru / Yanlış Görsel İşaretleme ---- */
  function buildAnnotatedSheet(item) {
    const k = keys[item.n] || [];
    const formType = item.T || T;
    const optCount = item.O || O;
    const areaPct = item.P_area || P;

    // Eğer okuma sırasında yakalanan gerçek kağıt görüntüsü (snap + pr) varsa doğrudan onun üstüne çiz
    if (item.snap && item.pr && item.L) {
      const c = document.createElement('canvas');
      c.width = item.snap.width;
      c.height = item.snap.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(item.snap, 0, 0);

      const [p0x, p0y] = item.pr(0, 0);
      const [p1x, p1y] = item.pr(10, 0);
      const mmScale = Math.hypot(p1x - p0x, p1y - p0y) / 10;
      const rad = Math.max(4, item.L.r * mmScale * 1.05);

      // Köşe işaretlerini vurgula
      if (item.P) {
        ctx.lineWidth = Math.max(2, mmScale * 0.5);
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.75)';
        item.P.forEach(pt => ctx.strokeRect(pt.x - 6, pt.y - 6, 12, 12));
      }

      for (let i = 0; i < item.n; i++) {
        const userAns = item.a[i] || '';
        const keyAns = k[i] || '';
        const userIdx = Q.indexOf(userAns);
        const keyIdx = Q.indexOf(keyAns);

        if (userAns === '*') {
          // Çoklu işaretleme: tüm şıkların etrafına kırmızı uyarı çizgisi
          for (let j = 0; j < optCount; j++) {
            const [ux, uy] = item.pr(...item.L.p(i, j));
            ctx.lineWidth = Math.max(2, mmScale * 0.55);
            ctx.strokeStyle = '#dc2626';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (userIdx >= 0 && userIdx < optCount) {
          const [ux, uy] = item.pr(...item.L.p(i, userIdx));
          const hasKey = keyIdx >= 0 && keyIdx < optCount;
          const isCorrect = hasKey && userAns === keyAns;

          ctx.lineWidth = Math.max(2.4, mmScale * 0.65);
          if (!hasKey) {
            // Anahtar yoksa okunan işareti mavi halka ile göster
            ctx.fillStyle = 'rgba(37, 99, 235, 0.25)';
            ctx.strokeStyle = '#2563eb';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          } else if (isCorrect) {
            // DOĞRU: Yeşil dolgulu vurgu + onay işareti
            ctx.fillStyle = 'rgba(22, 163, 74, 0.34)';
            ctx.strokeStyle = '#15803d';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(ux - rad * 0.45, uy + rad * 0.05);
            ctx.lineTo(ux - rad * 0.1, uy + rad * 0.42);
            ctx.lineTo(ux + rad * 0.5, uy - rad * 0.38);
            ctx.stroke();
          } else {
            // YANLIŞ: Kırmızı vurgu + çarpı işareti
            ctx.fillStyle = 'rgba(220, 38, 38, 0.32)';
            ctx.strokeStyle = '#dc2626';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(ux - rad * 0.4, uy - rad * 0.4);
            ctx.lineTo(ux + rad * 0.4, uy + rad * 0.4);
            ctx.moveTo(ux + rad * 0.4, uy - rad * 0.4);
            ctx.lineTo(ux - rad * 0.4, uy + rad * 0.4);
            ctx.stroke();
          }
        }

        // Yanlış veya boş soruda doğru cevabı mavi halka ile göster
        if (keyIdx >= 0 && keyIdx < optCount && userAns !== keyAns) {
          const [kx, ky] = item.pr(...item.L.p(i, keyIdx));
          ctx.save();
          ctx.lineWidth = Math.max(2.2, mmScale * 0.6);
          ctx.strokeStyle = '#2563eb';
          ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
          ctx.beginPath();
          ctx.arc(kx, ky, rad * 1.05, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
      return c;
    }

    // Yedek çizim: şablon kağıt üzerinde işaretleme
    const base = formType === 'm' ? miniSheet(6) : sheet(item.n, 6);
    return base;
  }

  function createAnnotatedBlock(item) {
    const wrap = el('div', { className: 'sheet-annotate' });
    const canvas = buildAnnotatedSheet(item);
    const legend = el('div', { className: 'sheet-legend' }, [
      el('span', {}, [el('i', { className: 'leg-dot leg-ok' }), 'Doğru işaret']),
      el('span', {}, [el('i', { className: 'leg-dot leg-no' }), 'Yanlış işaret']),
      el('span', {}, [el('i', { className: 'leg-dot leg-key' }), 'Olması gereken doğru şık'])
    ]);
    wrap.append(canvas, legend);
    return wrap;
  }

  /* ---- Kamera ---- */
  const cv = $('#cv'), cx = cv.getContext('2d');

  async function camStart(cb, multi) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg('Bu tarayıcı kamera erişimini desteklemiyor');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
    } catch (e) {
      msg('Kamera açılamadı: ' + cleanText(e.message, 80));
      return;
    }
    const v = $('#v');
    v.srcObject = stream;
    await v.play();
    sc = {
      cb,
      multi,
      last: null,
      lastMeta: null,
      bestHiRes: null,
      paused: false,
      scanning: false,
      auto: true,
      stableCount: 0,
      lastSig: '',
      cooldownUntil: Date.now() + 900
    };
    $('#cam').hidden = false;
    loop();
  }

  function closeCam() {
    $('#cam').hidden = true;
    $('#rm').hidden = true;
    sc.scanning = false;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    $('#v').srcObject = null;
  }

  function loop() {
    if ($('#cam').hidden) return;
    if (sc.paused || sc.scanning) { setTimeout(loop, 320); return; }
    const v = $('#v');
    if (v.videoWidth) {
      sc.scanning = true;
      try {
        const r = readSheet(v, v.videoWidth, v.videoHeight, 1000, n);
        cv.width = r.W; cv.height = r.H; cx.drawImage(wk, 0, 0);
        if (r.ok) {
          ov(r);
          const curSharp = r.sharpness || 0;
          if (!sc.bestHiRes || curSharp >= (sc.bestHiRes.sharpness || 0) * 0.96) {
            const hi = readSheet(v, v.videoWidth, v.videoHeight, 1600, n);
            if (hi && hi.ok) {
              sc.bestHiRes = hi;
            }
          }
          const active = sc.bestHiRes || r;
          sc.last = active.a;
          sc.lastMeta = active;

          const sig = r.a.join(',');
          const isSharpEnough = curSharp >= 180;
          if (isSharpEnough && sig === sc.lastSig && r.a.filter(Boolean).length > 0) {
            sc.stableCount = (sc.stableCount || 0) + 1;
          } else {
            sc.lastSig = sig;
            sc.stableCount = isSharpEnough ? 1 : 0;
          }

          const canAuto = sc.auto && Date.now() >= (sc.cooldownUntil || 0) && sc.stableCount >= 2;
          if (canAuto) {
            triggerCapture(true);
            return;
          }

          const qTag = !isSharpEnough
            ? 'Sabit tutun'
            : (sc.auto ? `Oto çekim hazırlanıyor (${Math.min(sc.stableCount, 2)}/2)` : 'Net kare hazır');
          $('#ct').textContent = `${qTag} · ${active.a.filter(Boolean).length} işaret` + (sc.multi ? ' · ' + res.length + ' kayıtlı' : '');
        } else {
          sc.last = null;
          sc.lastMeta = null;
          sc.bestHiRes = null;
          sc.stableCount = 0;
          sc.lastSig = '';
          $('#ct').textContent = r.m;
        }
        $('#cap').disabled = !r.ok;
      } finally {
        sc.scanning = false;
      }
    }
    setTimeout(loop, 320);
  }

  function ov(r) {
    const [a, b] = r.pr(0, 0), [c, d] = r.pr(10, 0), s = Math.hypot(c - a, d - b) / 10;
    cx.lineWidth = 2.5; cx.strokeStyle = '#22c55e';
    r.P.forEach(p => cx.strokeRect(p.x - 7, p.y - 7, 14, 14));
    r.a.forEach((v, i) => {
      for (let j = 0; j < O; j++) {
        if (v === Q[j] || v === '*') {
          cx.strokeStyle = v === '*' ? '#ef4444' : '#22c55e';
          const [u, w] = r.pr(...r.L.p(i, j));
          cx.beginPath(); cx.arc(u, w, r.L.r * s * 1.2, 0, 7); cx.stroke();
        }
      }
    });
  }

  function triggerCapture(isAuto = false) {
    if (!sc.last) return;
    const active = sc.bestHiRes || sc.lastMeta || {};
    const answers = (active.a || sc.last).slice();
    const meta = active.snap ? active : (sc.lastMeta || {});
    if (sc.multi) {
      sc.paused = true;
      sc.stableCount = 0;
      pend = {
        n,
        a: answers,
        name: 'Öğrenci ' + (res.length + 1),
        snap: meta.snap,
        pr: meta.pr,
        L: meta.L,
        P: meta.P,
        T,
        O,
        P_area: P
      };
      showRes();
      if (isAuto) msg('Net ve sabit kare otomatik yakalandı');
    } else {
      sc.cb(answers, '', meta);
      closeCam();
    }
  }

  $('#cap').onclick = () => triggerCapture(false);

  function showRes() {
    const g = grade(pend), k = keys[pend.n] || [], rm = $('#rm');
    rm.replaceChildren();
    const inp = el('input', { value: pend.name, maxlength: '60', 'aria-label': 'Öğrenci Adı' });
    inp.oninput = () => { pend.name = cleanText(inp.value, 60); };

    const big = el('div', { className: 'big' }, [
      g.t ? g.p.toFixed(1) : '–',
      el('small', { text: ' puan' })
    ]);

    const stats = el('div', { className: 'stats' }, [
      el('div', { className: 'stat' }, [el('span', { text: 'Doğru' }), el('b', { text: String(g.d) })]),
      el('div', { className: 'stat' }, [el('span', { text: 'Yanlış' }), el('b', { text: String(g.y) })]),
      el('div', { className: 'stat' }, [el('span', { text: 'Boş' }), el('b', { text: String(g.b) })]),
      el('div', { className: 'stat' }, [el('span', { text: 'Net' }), el('b', { text: g.net.toFixed(2) })]),
      el('div', { className: 'stat hi' }, [el('span', { text: 'Puan' }), el('b', { text: g.t ? g.p.toFixed(1) : '–' })])
    ]);

    const rowsCount = Math.ceil(pend.n / 10);
    const chips = el('div', {
      className: 'chips',
      style: `grid-template-rows:repeat(${rowsCount},minmax(26px,auto))`
    }, pend.a.map((a, q) => {
      const cls = !k[q] || !a ? '' : a === k[q] ? 'ok' : 'no';
      const sp = el('span', { className: cls, text: `${q + 1}- ${a || '–'}` });
      sp.onclick = () => {
        const opts = ['', ...Q.slice(0, O)];
        pend.a[q] = opts[(opts.indexOf(pend.a[q]) + 1) % opts.length];
        showRes();
      };
      return sp;
    }));

    const btnNext = el('button', { type: 'button', className: 'p', text: 'Kaydet ve Yeni Kağıt Oku' });
    btnNext.onclick = () => { saveRes(); rm.hidden = true; sc.stableCount = 0; sc.lastSig = ''; sc.cooldownUntil = Date.now() + 1200; sc.paused = false; msg('Kaydedildi · toplam ' + res.length); };

    const btnList = el('button', { type: 'button', text: 'Kaydet ve Listeyi Gör' });
    btnList.onclick = () => { saveRes(); closeCam(); const l = $('#rl').lastElementChild; if (l) l.scrollIntoView({ block: 'center' }); };

    const btnDrop = el('button', { type: 'button', className: 'dng', text: 'Vazgeç' });
    btnDrop.onclick = () => { rm.hidden = true; sc.stableCount = 0; sc.lastSig = ''; sc.cooldownUntil = Date.now() + 1000; sc.paused = false; };

    const box = el('div', { className: 'mb' }, [
      el('h2', { text: 'Kağıt Okundu' }),
      inp,
      big,
      stats,
      g.t ? null : el('div', { className: 'warn', text: 'Cevap anahtarı boş; puanlama için önce Cevap Anahtarı sekmesini doldurun.' }),
      createAnnotatedBlock(pend),
      el('div', { className: 'row' }, [btnNext, btnList, btnDrop]),
      el('p', { className: 'm', text: 'Şıklar (10 sütun · aşağı doğru · dokunarak düzeltin):' }),
      chips
    ]);

    rm.append(box);
    rm.hidden = false;
  }

  const saveRes = () => {
    res.push({
      n: pend.n,
      a: pend.a,
      name: cleanText(pend.name, 60).trim() || 'Öğrenci ' + (res.length + 1),
      o: true,
      snap: pend.snap,
      pr: pend.pr,
      L: pend.L,
      P: pend.P,
      T: pend.T || T,
      O: pend.O || O,
      P_area: pend.P_area || P
    });
    renderRes();
  };

  $('#cls').onclick = closeCam;

  /* ---- Dosyadan Okuma ---- */
  $('#fi').onchange = async e => {
    const fl = [...e.target.files];
    e.target.value = '';
    let ok = 0, bad = 0;
    msg('Okunuyor…');
    for (const f of fl) {
      if (f.size > MAX_FILE_BYTES) {
        bad++;
        msg(cleanText(f.name, 40) + ' çok büyük (maks. 25 MB)');
        continue;
      }
      let im = [];
      try {
        im = /pdf/i.test(f.type + f.name) ? await pdfImgs(await f.arrayBuffer()) : [await createImageBitmap(f)];
      } catch (_) {}
      if (!im.length) bad++;
      for (let q = 0; q < im.length; q++) {
        const bmp = im[q];
        if (bmp.width * bmp.height > MAX_IMAGE_PIXELS) { bad++; bmp.close?.(); continue; }
        const r = readSheet(bmp, bmp.width, bmp.height, 1800, n);
        bmp.close?.();
        if (r.ok) {
          ok++;
          const baseName = cleanText(f.name.replace(/\.\w+$/, ''), 45);
          fcb(r.a, baseName + (im.length > 1 ? ' s.' + (q + 1) : ''), r);
        } else {
          bad++;
        }
      }
    }
    refresh();
    msg(ok + ' form okundu' + (bad ? ', ' + bad + ' okunamadı' : ''));
  };

  const pick = cb => { fcb = cb; $('#fi').click(); };

  /* ---- Cevap Anahtarı (Optik Kağıt ile Birebir Sütun Dizilimi) ---- */
  const setKey = a => {
    keys[n] = Array.from({ length: n }, (_, i) => Q.slice(0, O).includes(a[i]) ? a[i] : '');
    saveState();
    refresh();
  };

  function kgrid() {
    const k = key(), kg = $('#kg'), L = lay(n);
    kg.style.setProperty('--cols', String(L.C));
    kg.replaceChildren();

    for (let c = 0; c < L.C; c++) {
      const start = c * L.R;
      const end = Math.min(n, start + L.R);
      if (start >= end) break;

      const col = el('div', { className: 'k-col' }, [
        el('div', { className: 'k-col-h', text: `${start + 1} – ${end}. Sorular` })
      ]);

      for (let i = start; i < end; i++) {
        const v = k[i];
        const rowIndexInCol = i - start;
        const btns = Q.slice(0, O).map(l => {
          const b = el('button', { type: 'button', className: v === l ? 's' : '', text: l, 'aria-label': `Soru ${i + 1} ${l} şıkkı` });
          b.onclick = () => {
            k[i] = k[i] === l ? '' : l;
            saveState();
            kgrid();
          };
          return b;
        });
        col.append(el('div', { className: 'k-item' + (rowIndexInCol % 2 ? ' alt' : '') }, [
          el('b', { text: String(i + 1) }),
          el('div', { className: 'k-opts' }, btns)
        ]));
      }
      kg.append(col);
    }
    $('#kc').textContent = k.filter(Boolean).length + ' / ' + n + ' işaretli';
  }

  $('#kcam').onclick = () => camStart(a => setKey(a), false);
  $('#kfile').onclick = () => { let d = 0; pick(a => { if (!d++) setKey(a); }); };
  $('#kclr').onclick = () => { keys[n] = Array(n).fill(''); saveState(); kgrid(); msg('Cevap anahtarı temizlendi'); };

  /* ---- Sonuçlar & Puanlama ---- */
  function grade(r) {
    const k = keys[r.n] || [];
    let d = 0, y = 0, b = 0, t = 0;
    r.a.forEach((a, i) => {
      if (!k[i]) return;
      t++;
      if (!a) b++;
      else if (a === k[i]) d++;
      else y++;
    });
    const rawPen = +$('#pen').value;
    const f = ALLOWED_PENALTIES.includes(rawPen) ? rawPen : 0;
    const net = d - (f ? y / f : 0);
    return { d, y, b, t, net, p: t ? Math.max(0, net) / t * 100 : 0 };
  }

  function renderRes() {
    const rl = $('#rl');
    rl.replaceChildren();
    if (!res.length) {
      $('#sm').textContent = 'Henüz okunan kağıt yok.';
      return;
    }
    const g = res.map(grade);
    const avg = (g.reduce((s, x) => s + x.p, 0) / res.length).toFixed(1);
    $('#sm').textContent = `${res.length} kağıt · Ortalama puan: ${avg}` + (g.some(x => !x.t) ? ' · Cevap anahtarı eksik' : '');

    res.forEach((r, i) => {
      const x = g[i], k = keys[r.n] || [];
      const inp = el('input', { value: r.name, maxlength: '60', 'aria-label': 'Öğrenci adı' });
      inp.oninput = () => { r.name = cleanText(inp.value, 60); };

      const btnTog = el('button', { type: 'button', text: r.o ? 'Gizle' : 'Detay' });
      btnTog.onclick = () => { r.o = !r.o; renderRes(); };

      const btnDel = el('button', { type: 'button', className: 'dng', text: 'Sil' });
      btnDel.onclick = () => { res.splice(i, 1); renderRes(); };

      const card = el('div', { className: 'card' }, [
        el('div', { className: 'card-top' }, [inp, btnTog, btnDel]),
        el('div', { className: 'stats' }, [
          el('div', { className: 'stat' }, [el('span', { text: 'Doğru' }), el('b', { text: String(x.d) })]),
          el('div', { className: 'stat' }, [el('span', { text: 'Yanlış' }), el('b', { text: String(x.y) })]),
          el('div', { className: 'stat' }, [el('span', { text: 'Boş' }), el('b', { text: String(x.b) })]),
          el('div', { className: 'stat' }, [el('span', { text: 'Net' }), el('b', { text: x.net.toFixed(2) })]),
          el('div', { className: 'stat hi' }, [el('span', { text: 'Puan' }), el('b', { text: x.p.toFixed(1) })])
        ])
      ]);

      if (r.o) {
        const rowsCount = Math.ceil(r.a.length / 10);
        const chips = el('div', {
          className: 'chips',
          style: `grid-template-rows:repeat(${rowsCount},minmax(26px,auto))`
        }, r.a.map((a, q) => {
          const cls = !k[q] || !a ? '' : a === k[q] ? 'ok' : 'no';
          const sp = el('span', { className: cls, text: `${q + 1}- ${a || '–'}` });
          sp.onclick = () => {
            const opts = ['', ...Q.slice(0, O)];
            r.a[q] = opts[(opts.indexOf(r.a[q]) + 1) % opts.length];
            renderRes();
          };
          return sp;
        }));
        const midBar = el('div', { className: 'row' }, [
          el('span', { className: 'm', text: 'Şıklar (10 sütun · aşağı doğru · dokunarak düzeltin):' })
        ]);
        card.append(createAnnotatedBlock(r), midBar, chips);
      }
      rl.append(card);
    });
  }

  $('#pen').onchange = renderRes;
  const addRes = (a, nm, meta = {}) => res.push({
    n,
    a,
    name: cleanText(nm, 60) || 'Öğrenci ' + (res.length + 1),
    o: true,
    snap: meta.snap,
    pr: meta.pr,
    L: meta.L,
    P: meta.P,
    T: meta.T || T,
    O: meta.O || O,
    P_area: meta.P_area || P
  });
  $('#rcam').onclick = () => camStart(null, true);
  $('#rfile').onclick = () => pick(addRes);
  $('#rclr').onclick = () => { res = []; renderRes(); msg('Sonuç listesi temizlendi'); };

  /* CSV Formül Enjeksiyon Korumalı Dışa Aktarım */
  $('#csv').onclick = () => {
    if (!res.length) { msg('Dışa aktarılacak sonuç yok'); return; }
    const safeCell = v => {
      let s = String(v ?? '').replace(/[\r\n]+/g, ' ');
      if (/^[=+\-@\t]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const rows = [['Ad', 'Soru', 'Doğru', 'Yanlış', 'Boş', 'Net', 'Puan', 'Cevaplar']].concat(
      res.map(r => {
        const x = grade(r);
        return [r.name, r.n, x.d, x.y, x.b, x.net.toFixed(2), x.p.toFixed(1), r.a.map(a => a || '-').join('')];
      })
    );
    dl(new Blob(['\ufeff' + rows.map(r => r.map(safeCell).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' }), 'optik-oku-sonuclar.csv');
  };

  /* ---- Form Sekmesi ---- */
  function renderForm() {
    const m = T === 'm';
    cur = m ? miniSheet() : sheet(n);
    full = m ? sixUp(cur) : cur;
    $('#pv').src = cur.toDataURL();
    $('#pp').src = full.toDataURL();
    $('#pv').style.maxWidth = m ? '560px' : '440px';
    $('#pdf').textContent = m ? 'A4 Sayfa PDF İndir (Sağ Alt Hücre)' : 'PDF İndir (A4)';
    const r = lay(n).r, wr = $('#wr');
    if (m) {
      wr.hidden = false;
      wr.textContent = `Mini form (20 soru, ${O} şık) 105×90 mm boyutundadır: A4 sayfanın sağ alt köşesine yerleşir, kalan 5 hücre sınav soruları için boş bırakılır.`;
    } else if (r < 1.9) {
      wr.hidden = false;
      wr.textContent = `Uyarı: Bu alan oranında ${n} soru için baloncuklar küçük kalıyor (≈${(2 * r).toFixed(1)} mm). Okuma güvenilirliği için Alan oranını büyütün veya Şık sayısını 4 yapın.`;
    } else {
      wr.hidden = true;
    }
  }

  $('#pdf').onclick = () => {
    const j = Uint8Array.from(atob(full.toDataURL('image/jpeg', .92).split(',')[1]), c => c.charCodeAt(0));
    dl(makePDF(j, full.width, full.height), 'optik-oku-' + (T === 'm' ? 'mini-a4' : n) + '.pdf');
  };
  $('#png').onclick = () => cur.toBlob(b => dl(b, 'optik-oku-' + (T === 'm' ? 'mini' : n) + '.png'));
  $('#cp').onclick = () => cur.toBlob(async b => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
      msg('Panoya kopyalandı · belgeye yapıştırabilirsiniz');
    } catch (_) {
      msg('Pano erişimi engellendi · PNG indirip ekleyebilirsiniz');
    }
  });
  $('#prt').onclick = () => {
    if (window.AndroidBridge && typeof window.AndroidBridge.printImage === 'function') {
      const base64 = full.toDataURL('image/png').split(',')[1] || '';
      window.AndroidBridge.printImage(base64, 'Optik-Oku-' + (T === 'm' ? 'Mini' : n));
      return;
    }
    print();
  };

  /* ---- Form Bilgi Alanlarını Temizle ---- */
  $('#fclr').onclick = () => {
    const keepHide = Boolean(I.hide);
    I = Object.create(null);
    I.hide = keepHide;
    document.querySelectorAll('#info input').forEach(inp => {
      clearTimeout(inp.t);
      inp.value = '';
    });
    try { localStorage.removeItem('omri'); } catch (_) {}
    saveState();
    renderForm();
    msg('Form bilgileri temizlendi');
  };

  /* ---- Versiyon & Yedekleme Modalı ---- */
  $('#vbtn').onclick = () => { resetArmed = false; $('#rst').textContent = 'Tüm Yerel Verileri Sıfırla'; $('#vm').hidden = false; };
  $('#vcls').onclick = () => { $('#vm').hidden = true; };
  $('#vm').onclick = e => { if (e.target.id === 'vm') $('#vm').hidden = true; };
  $('#exp').onclick = () => {
    dl(new Blob([JSON.stringify({ appVersion: APP_VERSION, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), theme, keys, info: I }, null, 2)], { type: 'application/json' }), `optik-oku-v${APP_VERSION}-yedek.json`);
  };
  $('#imp').onclick = () => $('#ji').click();
  $('#ji').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || file.size > 2 * 1024 * 1024) { msg('Geçersiz veya çok büyük yedek dosyası'); return; }
    try {
      const data = JSON.parse(await file.text());
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        if (data.keys) keys = sanitizeKeys(data.keys);
        if (data.info) I = sanitizeInfo(data.info);
        if (['auto', 'light', 'dark'].includes(data.theme)) applyTheme(data.theme);
        saveState();
        document.querySelectorAll('#info input').forEach(inp => { inp.value = I[inp.dataset.k] || ''; });
        $('#hd').checked = !!I.hide;
        $('#info').hidden = !!I.hide;
        renderForm();
        refresh();
        msg('Yedek başarıyla geri yüklendi');
      } else {
        msg('Yedek dosya biçimi geçersiz');
      }
    } catch (_) {
      msg('Yedek dosyası okunamadı');
    }
  };
  $('#rst').onclick = () => {
    if (!resetArmed) {
      resetArmed = true;
      $('#rst').textContent = 'Emin misiniz? Onaylamak için tekrar dokunun';
      return;
    }
    try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('omr'); localStorage.removeItem('omri'); } catch (_) {}
    keys = Object.create(null); I = Object.create(null); res = []; applyTheme('auto');
    document.querySelectorAll('#info input').forEach(i => { i.value = ''; });
    $('#hd').checked = false; $('#info').hidden = false;
    resetArmed = false; $('#rst').textContent = 'Tüm Yerel Verileri Sıfırla'; $('#vm').hidden = true;
    renderForm(); refresh();
    msg('Tüm yerel veriler sıfırlandı');
  };

  /* ---- Genel Kontroller & Sekmeler (Beyaz Liste Doğrulamalı) ---- */
  function refresh() { kgrid(); renderRes(); }

  $('#N').onchange = e => {
    const val = +e.target.value;
    if (ALLOWED_Q_COUNTS.includes(val)) { n = val; renderForm(); refresh(); }
  };
  $('#O').onchange = e => {
    const val = +e.target.value;
    if (ALLOWED_OPTIONS.includes(val)) {
      O = val;
      renderForm();
      refresh();
      if (T === 'm') msg(`Mini (20) · ${O} şıklı form hazır`);
    }
  };
  $('#P').onchange = e => {
    const val = +e.target.value;
    if (ALLOWED_AREAS.includes(val)) { P = val; renderForm(); refresh(); }
  };
  $('#T').onchange = e => {
    const val = e.target.value;
    if (val !== 'f' && val !== 'm') return;
    T = val;
    const m = T === 'm';
    if (m) { n = 20; $('#N').value = 20; }
    $('#N').disabled = $('#P').disabled = m;
    $('#hdr-panel').hidden = m;
    renderForm();
    refresh();
  };

  $('#hd').checked = !!I.hide;
  $('#info').hidden = !!I.hide;
  $('#hd').onchange = e => {
    I.hide = e.target.checked;
    $('#info').hidden = I.hide;
    saveState();
    renderForm();
  };

  document.querySelectorAll('#info input').forEach(i => {
    const kName = i.dataset.k;
    const maxLen = INFO_LIMITS[kName] || 80;
    i.value = I[kName] || '';
    i.oninput = () => {
      I[kName] = cleanText(i.value, maxLen, kName === 'k1' || kName === 'k2');
      saveState();
      clearTimeout(i.t);
      i.t = setTimeout(renderForm, 350);
    };
  });

  document.querySelectorAll('nav button').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
      ['f', 'k', 'r'].forEach(id => { $('#' + id).hidden = id !== b.dataset.t; });
    };
  });

  renderForm();
  refresh();
})();
