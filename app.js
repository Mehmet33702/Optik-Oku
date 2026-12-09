(() => {
  'use strict';

  const APP_VERSION = '1.38.0';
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
      else if (!/^on/i.test(k) && k.toLowerCase() !== 'srcdoc') node.setAttribute(k, v);
    }
    for (const ch of children) {
      if (ch != null) node.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  };

  let n = 100, O = 5, P = 60, T = 'f', cur, stream, fcb, pend, cam = null, resetArmed = false;
  let I = Object.create(null), keys = Object.create(null), keyMeta = Object.create(null), res = [], theme = 'auto';

  /* ---- Girdi & Nesne Temizleme Yardımcıları ---- */
  function cleanText(val, maxLen = 80, allowNewline = false) {
    if (typeof val !== 'string' && typeof val !== 'number') return '';
    const s = String(val);
    const re = allowNewline
      ? /[\x00-\x09\x0B-\x1F\x7F\u202A-\u202E\u2066-\u2069<>]/g
      : /[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069<>]/g;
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
        const parsed = JSON.parse(raw, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          keys = sanitizeKeys(parsed.keys);
          I = sanitizeInfo(parsed.info);
          if (['auto', 'light', 'dark'].includes(parsed.theme)) theme = parsed.theme;
          return;
        }
      }
      const reviver = (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v;
      const oldK = localStorage.getItem('omr');
      const oldI = localStorage.getItem('omri');
      if (oldK || oldI) {
        if (oldK) keys = sanitizeKeys(JSON.parse(oldK, reviver));
        if (oldI) I = sanitizeInfo(JSON.parse(oldI, reviver));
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
      const nextState = head.getAttribute('aria-expanded') !== 'true';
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

  const isTrustedBridge = () => {
    if (!window.AndroidBridge) return false;
    const proto = window.location && window.location.protocol;
    const host = window.location && window.location.hostname;
    return proto === 'https:' && (host === 'localhost' || host === '127.0.0.1');
  };

  const sanitizeFileName = (nm, fallback = 'optik-oku-cikti') => {
    const cleaned = String(nm || fallback)
      .replace(/\.\./g, '_')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^[._-]+/, '')
      .slice(0, 120);
    return cleaned || fallback;
  };

  const dl = (b, nm) => {
    const safeName = sanitizeFileName(nm);
    if (isTrustedBridge() && typeof window.AndroidBridge.saveBase64File === 'function' && b && b.size <= MAX_FILE_BYTES) {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = String(reader.result || '').split(',')[1] || '';
        if (!base64 || base64.length > 36 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(base64)) return;
        const rawMime = String(b.type || '').split(';')[0].trim();
        const mime = /^(application\/pdf|application\/json|image\/png|text\/csv)$/i.test(rawMime) ? rawMime : 'application/octet-stream';
        try { window.AndroidBridge.saveBase64File(base64, safeName, mime); } catch (_) {}
      };
      reader.readAsDataURL(b);
      return;
    }
    const objUrl = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = safeName;
    a.rel = 'noopener noreferrer';
    a.click();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
  };

  /* ---- Form Yerleşimi (mm) ---- */
  const sheetCorners = qCount => {
    const L = lay(qCount);
    const [a0] = L.p(0, 0);
    const [aLast] = L.p(qCount - 1, 0);
    const leftEdge = a0 - 9;
    const rightEdge = aLast + (O - 1) * L.sp + L.r + 3;
    return {
      tl: [+(leftEdge + 4.5).toFixed(2), 29.5],
      tr: [+(rightEdge - 3.4).toFixed(2), 29.5],
      br: [+(rightEdge - 3.4).toFixed(2), 282.5],
      bl: [+(leftEdge + 3.4).toFixed(2), 282.5]
    };
  };

  const geo = (qCount = n) => {
    if (T === 'm') return { mk: [[9, 9], [97.5, 9], [97.5, 86.5], [9, 86.5]], a: [.85, 1.55] };
    const sc = sheetCorners(qCount);
    return { mk: [sc.tl, sc.tr, sc.br, sc.bl], a: [.42, .95] };
  };

  function lay(qCount) {
    if (T === 'm') {
      return {
        R: 10, C: 2, cw: 46.5, sp: 6.6, rp: 5.9, r: 2.3, y0: 0,
        p: (i, j) => [18 + ((i / 10) | 0) * 46.5 + j * 6.6, 31 + (i % 10) * 5.9]
      };
    }
    const y0 = 297 * (1 - P / 100), top = y0 + 15.2, H = 275.5 - top,
      Rm = Math.min(25, Math.floor(H / 5.2) + 1), C = Math.ceil(qCount / Rm), R = Math.ceil(qCount / C),
      cw = qCount === 20 && C === 1 ? 90 : 180 / C, rp = Math.min(qCount === 20 ? 5.9 : 7.5, H / Math.max(1, R - 1)),
      sp = Math.min(10, (cw - 12) / O), r = Math.min(3.2, .42 * sp, .38 * rp), ox = 15 + (180 - cw * C) / 2;
    return { R, C, cw, sp, rp, r, y0, p: (i, j) => [ox + ((i / R) | 0) * cw + 10 + j * sp, top + (i % R) * rp] };
  }

  function sheet(qCount, k = 10) {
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

    const sc = sheetCorners(qCount);
    sq(sc.tl[0], sc.tl[1], 9); sq(sc.tr[0], sc.tr[1], 6.8); sq(sc.br[0], sc.br[1], 6.8); sq(sc.bl[0], sc.bl[1], 6.8);
    const L = lay(qCount), q = Q.slice(0, O), y0 = L.y0, eg = I.ex ? 6 : 2.5, hb0 = y0 - 7 - (26 + 8 + eg + 16 + 3), hb = Math.min(hb0, 49);

    if (!I.hide) {
      const hl = [];
      ((I.k1 || 'T.C.') + '\n' + (I.k2 || '')).split(/\r?\n/).forEach(t => {
        t = cleanText(t, 80).trim();
        const m = /^T\.C\.?\s+(\S.*)$/i.exec(t);
        if (m) hl.push('T.C.', m[1]);
        else if (t) hl.push(t);
      });
      hl.slice(0, 4).forEach((t, i, a) => tx(t, 105, 14.5 + i * (a.length > 3 ? 3.5 : 4.1), i ? 3.8 : 4.2, 'center', 1));
      let cy = 26;
      tx('SINAV CEVAP KAĞIDI', 105, cy + 5.8, 5, 'center', 1); cy += 8;
      if (I.ex) tx(I.ex, 105, cy + 4.2, 3.6, 'center', 1);
      cy += eg;
      box(20, cy, 170, 16); box(156, cy, 34, 16);
      tx('SORU SAYISI', 173, cy + 4.2, 3, 'center', 1); ln(156, cy + 5.8, 190); tx(qCount, 173, cy + 13.5, 7, 'center', 1);
      [['SINAV TARİHİ', I.dt], ['SINAV BAŞL. SAATİ', I.tm], ['SINAV YERİ', I.yr]].forEach(([t, v], i) => {
        const y = cy + 4.2 + i * 5;
        tx(t, 23, y, 3.2, 'left', 1); tx(':', 58, y, 3.2);
        v ? tx(v, 61, y, 3.2) : ln(61, y + .6, 152, 1);
      });
      cy += 19;
      const by = cy, bt = by + 7, sh = (hb - 7) / 3, adayFields = ['T.C. KİMLİK NO', 'ADI SOYADI', 'ÜNVANI', 'GÖREV YERİ', 'İMZA'], fh = (hb - 7) / adayFields.length;
      box(20, by, 34, 7, G); box(20, by, 34, hb); tx('SINAV SONUCU', 37, by + 4.9, 3.2, 'center', 1);
      ['DOĞRU', 'YANLIŞ', 'PUAN'].forEach((t, i) => { box(20, bt + i * sh, 34, sh); tx(t, 37, bt + i * sh + 4.2, 3.2, 'center', 1); });
      box(57, by, 111, 7, G); box(57, by, 111, hb); tx('ADAY BİLGİLERİ', 112.5, by + 4.9, 3.4, 'center', 1);
      adayFields.forEach((t, i) => {
        const y = bt + fh * (i + 1) - 1.3;
        tx(t, 60, y, 3.1, 'left', 1); tx(':', 90, y, 3.1); ln(93, y + .55, 165, 1);
      });
      box(171, by, 19, 7, G); box(171, by, 19, hb); tx('ÖRNEK', 180.5, by + 3, 2.6, 'center', 1); tx('KODLAMA', 180.5, by + 5.9, 2.6, 'center', 1);
      const ac = hb - 7, dd = Math.min(11, ac * .3), pp = Math.min(6.4, (ac - dd - 1.5) / 4), rr = Math.min(2.4, pp * .38), y1 = bt + dd + .5 + pp / 2;
      tx('Doğru', 181.5, bt + 3.2, 3, 'center', 1); bub(181.5, bt + dd - rr - .4, rr, 1);
      const sepY = (bt + dd - rr - .4 + rr + (y1 - rr)) * 0.5;
      ln(171, sepY, 190);
      x.save(); x.translate(174.6, y1 + 1.5 * pp); x.rotate(-Math.PI / 2); tx('Yanlış', 0, 0, 3, 'center', 1); x.restore();
      ex(181.5, y1, [[-1.6, -1.6], [1.6, 1.6], [1.6, -1.6], [-1.6, 1.6]], rr);
      ex(181.5, y1 + pp, [[-1.6, 0], [-.4, 1.3], [-.4, 1.3], [1.8, -1.6]], rr);
      ex(181.5, y1 + 2 * pp, null, rr); bub(181.5, y1 + 2 * pp, rr * .4, 1);
      ex(181.5, y1 + 3 * pp, [[-1.8, 1.8], [1.8, -1.8]], rr);
    }

    tx('Kurşun kalemle baloncuğu tamamen doldurun · köşelerdeki siyah kareleri kapatmayın', 105, y0 - 3.3, 2.8, 'center');
    x.fillStyle = G; x.fillRect(0, y0, 210, 9); x.fillStyle = '#000'; tx('CEVAPLAR', 105, y0 + 6.2, 4.6, 'center', 1);
    for (let i = 0; i < qCount; i++) if ((i % L.R) % 2) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#ececec'; x.fillRect(a - 9, b - L.rp / 2, 9 + (O - 1) * L.sp + L.r + 3, L.rp);
    }
    x.lineWidth = .3;
    for (let i = 0; i < qCount; i++) {
      const [a, b] = L.p(i, 0);
      x.fillStyle = '#000'; tx(i + 1, a - L.r - 1.4, b + 1.2, L.rp > 6.4 ? 4 : 3.3, 'right', 1);
      x.textAlign = 'center'; x.font = (L.r * 1.15).toFixed(2) + 'px sans-serif';
      for (let j = 0; j < O; j++) {
        const [u, w] = L.p(i, j);
        x.fillStyle = '#000'; bub(u, w, L.r); x.fillStyle = '#b5b5b5'; x.fillText(q[j], u, w + L.r * .4);
      }
    }
    x.fillStyle = '#000'; tx('Optik Oku v' + APP_VERSION + ' · A4 gerçek boyut (%100)', 105, 292.5, 2.6, 'center');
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
      bub = (a, b, r) => { x.beginPath(); x.arc(a, b, r, 0, 7); x.stroke(); },
      tx = (t, a, b, z, al, bd) => { x.textAlign = al || 'left'; x.font = (bd ? 'bold ' : '') + z + 'px sans-serif'; x.fillText(t, a, b); };
    sq(9, 9, 7.5); sq(97.5, 9, 5.5); sq(97.5, 86.5, 5.5); sq(9, 86.5, 5.5);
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
        x.fillStyle = '#000'; bub(u, w, L.r); x.fillStyle = '#b5b5b5'; x.fillText(q[j], u, w + L.r * .4);
      }
    }
    return c;
  }

  function sixUp(m) {
    const c = document.createElement('canvas');
    c.width = 2100; c.height = 2970;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 2100, 2970);
    x.strokeStyle = '#cbd5e1'; x.setLineDash([8, 8]); x.lineWidth = 2;
    x.strokeRect(1050, 1980, 1050, 990);
    x.setLineDash([]);
    x.drawImage(m, 1050, 2025);
    return c;
  }

  function getPrintableCanvas() {
    return T === 'm' ? sixUp(cur) : cur;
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
    const u = new Uint8Array(buf);
    if (u.length < 5 || u[0] !== 0x25 || u[1] !== 0x50 || u[2] !== 0x44 || u[3] !== 0x46 || u[4] !== 0x2D) return [];
    const s = new TextDecoder('latin1').decode(u), out = [];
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
      if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W <= 0 || H <= 0 || W > 10000 || H > 10000 || W * H > MAX_IMAGE_PIXELS) continue;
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

  let _bufN = 0, _g = null, _S = null, _bin = null, _stk = null;

  function readSheet(src, sw, sh, ms, qCount, fastPreview = false) {
    const f = Math.min(1, ms / Math.max(sw, sh)), W = Math.round(sw * f), H = Math.round(sh * f), N = W * H;
    wk.width = W; wk.height = H; wx.drawImage(src, 0, 0, W, H);
    const px = wx.getImageData(0, 0, W, H).data, fail = m => ({ ok: false, m, W, H });

    if (N > _bufN) {
      _bufN = N;
      _g = new Float32Array(N);
      _bin = new Uint8Array(N);
      _stk = new Int32Array(N);
    }
    const w1 = W + 1, reqS = w1 * (H + 1);
    if (!_S || _S.length < reqS) _S = new Float64Array(reqS);

    const g = _g, S = _S, bin = _bin, stk = _stk;
    g.fill(0, 0, N);
    bin.fill(0, 0, N);
    for (let x = 0; x <= W; x++) S[x] = 0;

    for (let y = 0, p = 0, spRow = w1; y < H; y++, spRow += w1) {
      let r = 0;
      S[spRow] = 0;
      for (let x = 0; x < W; x++, p++) {
        const idx = p << 2;
        const lum = .299 * px[idx] + .587 * px[idx + 1] + .114 * px[idx + 2];
        g[p] = lum;
        r += lum;
        S[spRow + x + 1] = S[spRow - w1 + x + 1] + r;
      }
    }

    const k = Math.max(10, Math.round(Math.max(W, H) / 11));
    const minArea = Math.max(14, Math.round(N * 0.000028));
    const lim = Math.max(W, H) * .22;

    function detectMarkers(threshFactor) {
      bin.fill(0, 0, N);
      for (let y = 0; y < H; y++) {
        const y0 = y > k ? y - k : 0, y1 = y + k + 1 < H ? y + k + 1 : H;
        const r0 = y0 * w1, r1 = y1 * w1, rowOff = y * W, dy = y1 - y0;
        for (let x = 0; x < W; x++) {
          const x0 = x > k ? x - k : 0, x1 = x + k + 1 < W ? x + k + 1 : W;
          const m = (S[r1 + x1] - S[r0 + x1] - S[r1 + x0] + S[r0 + x0]) / ((x1 - x0) * dy);
          if (g[rowOff + x] < m * threshFactor) bin[rowOff + x] = 1;
        }
      }

      const C = [];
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
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1, aspect = bw / bh;
        // Hafif perspektif eğikliği ve düşük ışık gölgelerine karşı toleranslı kare filtresi
        if (a >= minArea && aspect > .56 && aspect < 1.78 && a / (bw * bh) > .52 && Math.max(bw, bh) < lim) {
          C.push({ a, x: sx / a, y: sy / a, bw, bh });
        }
      }

      C.sort((p, q) => q.a - p.a);
      // Arka plandaki gürültüye rağmen 4 köşe karesini yakalamak için en büyük 16 adayı değerlendir
      const topC = C.slice(0, 16);
      if (topC.length < 4) return null;

      const G = geo(qCount);
      let bestQuad = null, bestErr = Infinity;
      const len = topC.length;
      for (let i0 = 0; i0 < len - 3; i0++) {
        for (let i1 = i0 + 1; i1 < len - 2; i1++) {
          for (let i2 = i1 + 1; i2 < len - 1; i2++) {
            for (let i3 = i2 + 1; i3 < len; i3++) {
              const cand = [topC[i0], topC[i1], topC[i2], topC[i3]];
              // Sol üst kare diğer 3 kareden daha büyük olmalı
              if (cand[0].a < 1.10 * cand[1].a || cand[3].a < .28 * cand[1].a) continue;
              if (cand[3].a < .38 * cand[2].a) continue;

              const big = cand[0];
              const cx = (cand[0].x + cand[1].x + cand[2].x + cand[3].x) * .25;
              const cy = (cand[0].y + cand[1].y + cand[2].y + cand[3].y) * .25;
              const ordered = cand.slice().sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
              const o = ordered.indexOf(big);
              const P = [0, 1, 2, 3].map(idx => ordered[(o + idx) % 4]);

              const wTop = Math.hypot(P[0].x - P[1].x, P[0].y - P[1].y);
              const wBot = Math.hypot(P[3].x - P[2].x, P[3].y - P[2].y);
              const hLeft = Math.hypot(P[0].x - P[3].x, P[0].y - P[3].y);
              const hRight = Math.hypot(P[1].x - P[2].x, P[1].y - P[2].y);
              if (wTop < W * 0.20 || hLeft < H * 0.20) continue;

              // Köşe yönelim doğrulaması: P[0]=Sol-Üst, P[1]=Sağ-Üst, P[2]=Sağ-Alt, P[3]=Sol-Alt
              const topAngle = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x);
              const botAngle = Math.atan2(P[2].y - P[3].y, P[2].x - P[3].x);
              if (Math.abs(topAngle) > 0.42 || Math.abs(botAngle) > 0.42) continue;
              if (P[1].x <= P[0].x || P[2].x <= P[3].x || P[3].y <= P[0].y || P[2].y <= P[1].y) continue;

              const ar1 = wTop / Math.max(1, hLeft);
              const ar2 = wBot / Math.max(1, hRight);
              if (ar1 < G.a[0] * 0.80 || ar1 > G.a[1] * 1.20) continue;
              if (ar2 < G.a[0] * 0.80 || ar2 > G.a[1] * 1.20) continue;

              const widthDiff = Math.abs(wTop - wBot) / Math.max(wTop, wBot);
              const heightDiff = Math.abs(hLeft - hRight) / Math.max(hLeft, hRight);
              if (widthDiff > 0.35 || heightDiff > 0.35) continue;

              const idealAr = (G.a[0] + G.a[1]) * 0.5;
              const err = Math.abs(ar1 - idealAr) + widthDiff + heightDiff - (cand[0].a / N) * 12;
              if (err < bestErr) {
                bestErr = err;
                bestQuad = P;
              }
            }
          }
        }
      }
      return bestQuad;
    }

    // Önce standart eşik, bulunamazsa düşük ışık/gölge ve yüksek parlaklık eşikleriyle dene
    const thresholds = fastPreview ? [.74, .82, .88, .66] : [.74, .80, .86, .90, .66];
    let P = null;
    for (const tf of thresholds) {
      P = detectMarkers(tf);
      if (P) break;
    }
    if (!P) return fail('Köşe kareleri bulunamadı · kağıdı tam hizalayın');
    const G = geo(qCount);

    const pr = homog(G.mk, P.map(p => [p.x, p.y]));
    const sampleBilinear = (u, v) => {
      const ix = u | 0, iy = v | 0;
      if (ix >= 0 && iy >= 0 && ix < W - 1 && iy < H - 1) {
        const fx = u - ix, fy = v - iy;
        const p00 = iy * W + ix;
        const top = g[p00] + (g[p00 + 1] - g[p00]) * fx;
        const bot = g[p00 + W] + (g[p00 + W + 1] - g[p00 + W]) * fx;
        return top + (bot - top) * fy;
      }
      return g[iy * W + ix];
    };

    const step = fastPreview ? 0.5 : 0.35;
    const disc = (a, b, r) => {
      let t = 0, c = 0;
      for (let i = -1; i <= 1.001; i += step) {
        const ii = i * i;
        for (let j = -1; j <= 1.001; j += step) {
          if (ii + j * j <= 1) {
            const [u, v] = pr(a + i * r, b + j * r);
            if (u >= 0 && v >= 0 && u < W && v < H) { t += sampleBilinear(u, v); c++; }
          }
        }
      }
      return c ? t / c : 255;
    };

    const L = lay(qCount);

    // 6. Kağıt eğriliği için sütun bloğu bazında baloncuk dış çemberini en koyu yapan mikro (dx, dy) hizalama
    const colOffsets = Array.from({ length: L.C }, () => [0, 0]);
    if (!fastPreview) {
      const ringAngles = 12;
      const ringCos = [], ringSin = [];
      for (let kAng = 0; kAng < ringAngles; kAng++) {
        const th = (kAng / ringAngles) * Math.PI * 2;
        ringCos.push(Math.cos(th));
        ringSin.push(Math.sin(th));
      }
      for (let c = 0; c < L.C; c++) {
        const start = c * L.R;
        const end = Math.min(qCount, start + L.R);
        if (start >= end) continue;
        const sampleRows = [];
        const stepRow = Math.max(1, Math.floor((end - start) / 6));
        for (let rIdx = start; rIdx < end; rIdx += stepRow) sampleRows.push(rIdx);
        let bestDx = 0, bestDy = 0, lowestRingLum = Infinity;
        for (let dy = -0.8; dy <= 0.801; dy += 0.4) {
          for (let dx = -0.8; dx <= 0.801; dx += 0.4) {
            let lumSum = 0, cnt = 0;
            for (const rIdx of sampleRows) {
              for (let j = 0; j < O; j += 2) {
                const [bx, by] = L.p(rIdx, j);
                for (let kAng = 0; kAng < ringAngles; kAng++) {
                  const [u, v] = pr(bx + dx + ringCos[kAng] * L.r, by + dy + ringSin[kAng] * L.r);
                  if (u >= 0 && v >= 0 && u < W && v < H) {
                    lumSum += sampleBilinear(u, v);
                    cnt++;
                  }
                }
              }
            }
            if (cnt > 0) {
              const avgLum = lumSum / cnt;
              if (avgLum < lowestRingLum) {
                lowestRingLum = avgLum;
                bestDx = dx;
                bestDy = dy;
              }
            }
          }
        }
        colOffsets[c] = [bestDx, bestDy];
      }
    }

    const posAt = (i, j) => {
      const [a, b] = L.p(i, j);
      const c = Math.min(L.C - 1, (i / L.R) | 0);
      const off = colOffsets[c] || [0, 0];
      return [a + off[0], b + off[1]];
    };

    const bubMetrics = (a, b, r, rowBg) => {
      const ringSamples = [
        disc(a - r * 1.35, b, r * 0.28),
        disc(a + r * 1.35, b, r * 0.28),
        disc(a, b - r * 1.15, r * 0.28),
        disc(a, b + r * 1.15, r * 0.28)
      ].filter(v => v > 15);
      const localBg = ringSamples.length
        ? (ringSamples.reduce((acc, v) => acc + v, 0) / ringSamples.length) * 0.72 + rowBg * 0.28
        : rowBg;
      const refBg = Math.max(localBg, 28);
      const jit = Math.min(1.15, r * 0.36);
      const offsets = fastPreview
        ? [[0, 0], [-jit, 0], [jit, 0], [0, -jit], [0, jit]]
        : [[0, 0], [-jit, 0], [jit, 0], [0, -jit], [0, jit], [-jit * 0.75, -jit * 0.75], [jit * 0.75, jit * 0.75], [jit * 0.75, -jit * 0.75], [-jit * 0.75, jit * 0.75]];

      let bestDark = 0;
      let coreSum = 0, coreCnt = 0, darkCorePts = 0;
      const coreR = r * 0.62;
      const gridStep = fastPreview ? 0.50 : 0.32;
      for (let iy = -1; iy <= 1.001; iy += gridStep) {
        for (let ix = -1; ix <= 1.001; ix += gridStep) {
          if (ix * ix + iy * iy <= 1) {
            const [u, v] = pr(a + ix * coreR, b + iy * coreR);
            if (u >= 0 && v >= 0 && u < W && v < H) {
              const lum = sampleBilinear(u, v);
              coreSum += lum;
              coreCnt++;
              if (lum < refBg * 0.87) darkCorePts++;
            }
          }
        }
      }
      const avgCoreLum = coreCnt ? coreSum / coreCnt : refBg;
      const fillRatio = coreCnt ? darkCorePts / coreCnt : 0;
      bestDark = Math.max(0, 1 - avgCoreLum / refBg);

      for (const [dx, dy] of offsets) {
        const val = disc(a + dx, b + dy, r * 0.48);
        const d = Math.max(0, 1 - val / refBg);
        if (d > bestDark) bestDark = d;
      }
      return { dark: bestDark, fillRatio };
    };

    // 1. Geçiş: Tüm soruların ham metriklerini topla
    const rawScores = Array.from({ length: qCount }, () => new Array(O));
    const rawFills = Array.from({ length: qCount }, () => new Array(O));
    for (let i = 0; i < qCount; i++) {
      const bgSamples = [];
      for (let j = 0; j < O; j++) {
        const [a, b] = posAt(i, j);
        const gapX = j < O - 1 ? a + L.sp * 0.5 : a - L.sp * 0.5;
        const dGap = disc(gapX, b, Math.min(1.0, 0.7 * Math.max(0.7, L.sp * 0.5 - L.r * 0.6)));
        if (dGap > 25) bgSamples.push(dGap);
        const dTop = disc(a, b - L.r * 1.45, Math.max(0.6, L.r * 0.32));
        if (dTop > 25) bgSamples.push(dTop);
        const dBot = disc(a, b + L.r * 1.45, Math.max(0.6, L.r * 0.32));
        if (dBot > 25) bgSamples.push(dBot);
      }
      bgSamples.sort((x, y) => x - y);
      const trimStart = Math.floor(bgSamples.length * 0.30);
      const validBg = bgSamples.slice(trimStart);
      const pa = Math.max(validBg.length ? validBg.reduce((s, v) => s + v, 0) / validBg.length : 220, 1);

      for (let j = 0; j < O; j++) {
        const [a, b] = posAt(i, j);
        const m = bubMetrics(a, b, L.r, pa);
        rawScores[i][j] = m.dark;
        rawFills[i][j] = m.fillRatio;
      }
    }

    // 4. Şık harfi mürekkep farkını dengelemek için şık bazlı medyan taban çizgisi
    const optMedians = new Array(O).fill(0);
    if (qCount >= 8) {
      for (let j = 0; j < O; j++) {
        const colVals = rawScores.map(row => row[j]).sort((x, y) => x - y);
        optMedians[j] = colVals[Math.floor(colVals.length * 0.5)] || 0;
      }
    }
    const minOptMedian = optMedians.length ? Math.min(...optMedians) : 0;
    const optBias = optMedians.map(m => Math.max(0, Math.min(0.045, m - minOptMedian)));

    const adjScores = rawScores.map(row => row.map((v, j) => Math.max(0, v - optBias[j])));

    // 5. Sayfadaki tüm dark değerlerinden 2-ortalamalı (Otsu benzeri) adaptif eşik hesabı
    const allDarks = [];
    for (let i = 0; i < qCount; i++) {
      for (let j = 0; j < O; j++) allDarks.push(adjScores[i][j]);
    }
    let adaptiveMinDark = fastPreview ? 0.21 : 0.18;
    if (allDarks.length >= 20) {
      let cLow = Math.min(...allDarks);
      let cHigh = Math.max(...allDarks);
      if (cHigh - cLow > 0.12) {
        for (let iter = 0; iter < 8; iter++) {
          const mid = (cLow + cHigh) * 0.5;
          let sL = 0, nL = 0, sH = 0, nH = 0;
          for (let idx = 0; idx < allDarks.length; idx++) {
            const v = allDarks[idx];
            if (v <= mid) { sL += v; nL++; } else { sH += v; nH++; }
          }
          if (nL > 0) cLow = sL / nL;
          if (nH > 0) cHigh = sH / nH;
        }
        if (cHigh - cLow >= 0.10) {
          const rawThresh = cLow + (cHigh - cLow) * 0.44;
          const clamped = Math.max(0.13, Math.min(0.24, rawThresh));
          adaptiveMinDark = fastPreview ? Math.min(0.25, clamped + 0.015) : clamped;
        }
      }
    }

    // 2. Geçiş: Karar ve güven skoru (conf) üretimi
    const ans = new Array(qCount), conf = new Array(qCount);
    for (let i = 0; i < qCount; i++) {
      const scores = adjScores[i];
      const fills = rawFills[i];
      let mx = 0, second = 0, sumAll = 0, mxIdx = 0, secondIdx = -1;
      for (let j = 0; j < O; j++) {
        const d = scores[j];
        sumAll += d;
        if (d > mx) {
          second = mx;
          secondIdx = mxIdx;
          mx = d;
          mxIdx = j;
        } else if (d > second) {
          second = d;
          secondIdx = j;
        }
      }

      const restAvg = O > 1 ? (sumAll - mx) / (O - 1) : 0;
      const otherScores = scores.filter((_, idx) => idx !== mxIdx && idx !== secondIdx);
      const baseOther = otherScores.length ? (otherScores.reduce((s, v) => s + v, 0) / otherScores.length) : restAvg;
      const contrast = mx - baseOther;
      const mxFill = fills[mxIdx] || 0;
      const secondFill = secondIdx >= 0 ? (fills[secondIdx] || 0) : 0;
      const minDark = adaptiveMinDark;
      const minContrast = Math.max(0.072, Math.min(0.105, minDark * 0.46));
      const clearlyShaded = mx >= Math.max(0.125, minDark - 0.025) && contrast >= minContrast && mxFill >= 0.42;

      const secondContrast = second - baseOther;
      const isDoubleMark =
        mx >= .26 &&
        second >= .22 &&
        secondContrast >= .11 &&
        (mx - second) <= .09 &&
        mxFill >= 0.45 &&
        secondFill >= 0.42;

      if ((mx < minDark || contrast < minContrast) && !clearlyShaded && !isDoubleMark) {
        ans[i] = '';
        // Boş sorularda eşiğe çok yaklaşan silik iz varsa güven skorunu düşür
        const nearMargin = Math.max(0, minDark - mx);
        conf[i] = mx > minDark * 0.72 && contrast > minContrast * 0.75
          ? Math.max(0.35, Math.min(0.68, 0.5 + nearMargin * 4))
          : 0.95;
      } else if (isDoubleMark) {
        ans[i] = '*';
        conf[i] = 0.25;
      } else {
        ans[i] = Q[mxIdx];
        const darkMargin = Math.max(0, (mx - minDark) / 0.14);
        const contrastMargin = Math.max(0, (contrast - minContrast) / 0.10);
        const sepMargin = Math.max(0, (mx - second) / 0.12);
        const fillScore = Math.max(0, (mxFill - 0.35) / 0.45);
        const rawConf = 0.30 * Math.min(1, darkMargin)
          + 0.30 * Math.min(1, contrastMargin)
          + 0.22 * Math.min(1, sepMargin)
          + 0.18 * Math.min(1, fillScore);
        conf[i] = Math.max(0.1, Math.min(1, Number(rawConf.toFixed(2))));
      }
    }

    let snap = null;
    if (!fastPreview) {
      snap = document.createElement('canvas');
      snap.width = W;
      snap.height = H;
      snap.getContext('2d').drawImage(wk, 0, 0);
    }
    return { ok: true, a: ans, conf, colOffsets, W, H, pr, L, P, snap, T, O, P_area: P };
  }

  /* ---- Doğal / Net Kağıt Görüntüsü (v1.31.0 Kalitesi) ---- */
  function enhanceResultCanvas(canvas) {
    return canvas;
  }

  function getCornerBoundsMm(formType, qCount) {
    // Köşe karelerinin dış kenarından yaklaşık 1.0 mm uzaklıktan kırp
    const marginMm = 1.0;
    if (formType === 'm') {
      const halfBig = 3.75;
      const halfSmall = 2.75;
      return {
        minX: Math.max(0, 9 - halfBig - marginMm),
        maxX: Math.min(105, 97.5 + halfSmall + marginMm),
        minY: Math.max(0, 9 - halfBig - marginMm),
        maxY: Math.min(90, 86.5 + halfSmall + marginMm)
      };
    }
    const sc = sheetCorners(qCount);
    const halfTl = 4.5;
    const halfOther = 3.4;
    const leftOuter = sc.tl[0] - halfTl;
    const rightOuter = sc.tr[0] + halfOther;
    const topOuter = Math.min(sc.tl[1] - halfTl, sc.tr[1] - halfOther);
    const botOuter = Math.max(sc.bl[1] + halfOther, sc.br[1] + halfOther);
    return {
      minX: Math.max(0, leftOuter - marginMm),
      maxX: Math.min(210, rightOuter + marginMm),
      minY: Math.max(0, topOuter - marginMm),
      maxY: Math.min(297, botOuter + marginMm)
    };
  }

  function sharpenCanvas(canvas, amount = 0.45) {
    const w = canvas.width, h = canvas.height;
    if (w < 8 || h < 8 || amount <= 0) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const copy = new Uint8ClampedArray(d);
    const rowStride = w * 4;
    for (let y = 1; y < h - 1; y++) {
      const yOff = y * rowStride;
      for (let x = 1; x < w - 1; x++) {
        const p = yOff + x * 4;
        for (let c = 0; c < 3; c++) {
          const center = copy[p + c];
          const blur = (
            copy[p - rowStride + c] +
            copy[p + rowStride + c] +
            copy[p - 4 + c] +
            copy[p + 4 + c]
          ) * 0.25;
          const v = center + (center - blur) * amount;
          d[p + c] = v < 0 ? 0 : (v > 255 ? 255 : v);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ---- Kağıt Dışını Kırpma (Perspektif Düzeltme) & Doğru/Yanlış Görsel İşaretleme ---- */
  function warpPaperSnapshot(snap, pr, formType, qCount = n, corners = null) {
    const paperW = formType === 'm' ? 105 : 210;
    const paperH = formType === 'm' ? 90 : 297;
    const pxPerMm = formType === 'm' ? 7 : 5;
    const outW = Math.round(paperW * pxPerMm);
    const outH = Math.round(paperH * pxPerMm);

    const srcCtx = snap.getContext('2d', { willReadFrequently: true });
    const sw = snap.width, sh = snap.height;
    const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(outW, outH);
    const dst = outImg.data;

    // Doğrudan 4 köşe noktasından (mm -> kamera px) homografi kur (pr terslenmeye çalışıldığında oluşan kaymayı önler)
    const G = geo(qCount);
    let mapMmToCam = pr;
    if (corners && Array.isArray(corners) && corners.length === 4 && G && G.mk && G.mk.length === 4) {
      mapMmToCam = homog(G.mk, corners.map(p => [p.x, p.y]));
    }

    const boundsMm = getCornerBoundsMm(formType, qCount);
    boundsMm.maxX = Math.min(paperW, boundsMm.maxX + 1.5);
    boundsMm.maxY = Math.min(paperH, boundsMm.maxY + 1.5);
    const invScale = 1 / pxPerMm;
    for (let dy = 0; dy < outH; dy++) {
      const mmY = dy * invScale;
      let dstOff = dy * outW * 4;
      for (let dx = 0; dx < outW; dx++, dstOff += 4) {
        const mmX = dx * invScale;
        if (mmX < boundsMm.minX || mmX > boundsMm.maxX || mmY < boundsMm.minY || mmY > boundsMm.maxY) {
          dst[dstOff] = 255;
          dst[dstOff + 1] = 255;
          dst[dstOff + 2] = 255;
          dst[dstOff + 3] = 255;
          continue;
        }
        const [sx, sy] = mapMmToCam(mmX, mmY);
        const ix = sx | 0;
        const iy = sy | 0;
        if (ix >= 0 && iy >= 0 && ix < sw - 1 && iy < sh - 1) {
          const fx = sx - ix;
          const fy = sy - iy;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;

          const p00 = (iy * sw + ix) * 4;
          const p10 = p00 + 4;
          const p01 = p00 + sw * 4;
          const p11 = p01 + 4;

          dst[dstOff] = srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11;
          dst[dstOff + 1] = srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11;
          dst[dstOff + 2] = srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11;
          dst[dstOff + 3] = 255;
        } else if (ix >= 0 && iy >= 0 && ix < sw && iy < sh) {
          const p = (iy * sw + ix) * 4;
          dst[dstOff] = srcData[p];
          dst[dstOff + 1] = srcData[p + 1];
          dst[dstOff + 2] = srcData[p + 2];
          dst[dstOff + 3] = 255;
        } else {
          dst[dstOff] = 255;
          dst[dstOff + 1] = 255;
          dst[dstOff + 2] = 255;
          dst[dstOff + 3] = 255;
        }
      }
    }
    outCtx.putImageData(outImg, 0, 0);
    const cropX = Math.max(0, Math.floor(boundsMm.minX * pxPerMm));
    const cropY = Math.max(0, Math.floor(boundsMm.minY * pxPerMm));
    const cropW = Math.max(1, Math.min(outW - cropX, Math.ceil((boundsMm.maxX - boundsMm.minX) * pxPerMm)));
    const cropH = Math.max(1, Math.min(outH - cropY, Math.ceil((boundsMm.maxY - boundsMm.minY) * pxPerMm)));
    const cropped = document.createElement('canvas');
    cropped.width = cropW;
    cropped.height = cropH;
    cropped.getContext('2d').drawImage(outCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    sharpenCanvas(cropped, 0.45);
    return { canvas: cropped, pxPerMm: pxPerMm, paperW: (boundsMm.maxX - boundsMm.minX), paperH: (boundsMm.maxY - boundsMm.minY), offsetX: boundsMm.minX, offsetY: boundsMm.minY };
  }

  function buildAnnotatedSheet(item) {
    const k = keys[item.n] || [];
    const formType = item.T || T;
    const optCount = item.O || O;

    if (item.snap && item.pr && item.L) {
      const { canvas: c, pxPerMm, offsetX = 0, offsetY = 0 } = warpPaperSnapshot(item.snap, item.pr, formType, item.n, item.P);
      const ctx = c.getContext('2d');
      const rad = Math.max(5, item.L.r * pxPerMm * 1.08);

      // 4 köşe hizalama karesini belirgin karelerle çiz
      ctx.save();
      const scItem = sheetCorners(item.n);
      const corners = formType === 'm'
        ? [[9, 9, 9], [97.5, 9, 7], [97.5, 86.5, 7], [9, 86.5, 7]]
        : [[scItem.tl[0], scItem.tl[1], 10.5], [scItem.tr[0], scItem.tr[1], 8.2], [scItem.br[0], scItem.br[1], 8.2], [scItem.bl[0], scItem.bl[1], 8.2]];

      corners.forEach(([mx, my, sz], cIdx) => {
        const half = (sz * pxPerMm) / 2;
        let cxp = (mx - offsetX) * pxPerMm;
        let cyp = (my - offsetY) * pxPerMm;
        if (item.P && item.P[cIdx]) {
          // Gerçek algılanan köşeyi düzeltilmiş (mm -> px) uzayda da kontrol edip dışarı taşmamasını sağla
          const gItem = geo(item.n);
          const camToMm = homog(item.P.map(p => [p.x, p.y]), gItem.mk);
          const [mmAx, mmAy] = camToMm(item.P[cIdx].x, item.P[cIdx].y);
          const ax = (mmAx - offsetX) * pxPerMm;
          const ay = (mmAy - offsetY) * pxPerMm;
          if (ax >= 0 && ay >= 0 && ax <= c.width && ay <= c.height) {
            cxp = ax;
            cyp = ay;
          }
        }
        const x0 = Math.max(0, Math.min(c.width - half * 2, cxp - half));
        const y0 = Math.max(0, Math.min(c.height - half * 2, cyp - half));
        ctx.fillStyle = 'rgba(37, 99, 235, 0.18)';
        ctx.fillRect(x0, y0, half * 2, half * 2);
        ctx.lineWidth = Math.max(2.5, pxPerMm * 0.6);
        ctx.strokeStyle = '#2563eb';
        ctx.strokeRect(x0, y0, half * 2, half * 2);
      });
      ctx.restore();

      // Doğru, yanlış ve doğru şık işaretlemeleri (düzleştirilmiş kağıt mm koordinatları üzerinde)
      for (let i = 0; i < item.n; i++) {
        const userAns = item.a[i] || '';
        const keyAns = k[i] || '';
        const userIdx = Q.indexOf(userAns);
        const keyIdx = Q.indexOf(keyAns);

        const colIdx = Math.min(item.L.C - 1, (i / item.L.R) | 0);
        const [cDx, cDy] = (item.colOffsets && item.colOffsets[colIdx]) || [0, 0];

        if (userAns === '*') {
          for (let j = 0; j < optCount; j++) {
            const [rawX, rawY] = item.L.p(i, j);
            const mmX = rawX + cDx, mmY = rawY + cDy;
            const ux = (mmX - offsetX) * pxPerMm, uy = (mmY - offsetY) * pxPerMm;
            ctx.lineWidth = Math.max(2.2, pxPerMm * 0.55);
            ctx.strokeStyle = '#dc2626';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (userIdx >= 0 && userIdx < optCount) {
          const [rawX, rawY] = item.L.p(i, userIdx);
          const mmX = rawX + cDx, mmY = rawY + cDy;
          const ux = (mmX - offsetX) * pxPerMm, uy = (mmY - offsetY) * pxPerMm;
          const hasKey = keyIdx >= 0 && keyIdx < optCount;
          const isCorrect = hasKey && userAns === keyAns;

          ctx.lineWidth = Math.max(2.5, pxPerMm * 0.65);
          if (!hasKey) {
            ctx.fillStyle = 'rgba(37, 99, 235, 0.25)';
            ctx.strokeStyle = '#2563eb';
            ctx.beginPath();
            ctx.arc(ux, uy, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          } else if (isCorrect) {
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

        if (keyIdx >= 0 && keyIdx < optCount && userAns !== keyAns) {
          const [rawKx, rawKy] = item.L.p(i, keyIdx);
          const kmmX = rawKx + cDx, kmmY = rawKy + cDy;
          const kx = (kmmX - offsetX) * pxPerMm, ky = (kmmY - offsetY) * pxPerMm;
          ctx.save();
          ctx.lineWidth = Math.max(2.4, pxPerMm * 0.6);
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

    return formType === 'm' ? miniSheet(6) : sheet(item.n, 6);
  }

  let activeChoicePopover = null;

  function closeChoicePopover() {
    if (activeChoicePopover) {
      activeChoicePopover.remove();
      activeChoicePopover = null;
    }
  }

  document.addEventListener('click', closeChoicePopover);
  window.addEventListener('resize', closeChoicePopover);

  function openChoicePopover(targetEl, qIndex, currentVal, optCount, onSelect) {
    closeChoicePopover();
    const opts = [...Q.slice(0, optCount), ''];
    const pop = el('div', {
      className: 'choice-popover',
      role: 'dialog',
      'aria-label': `${qIndex + 1}. soru şık seçimi`
    });

    opts.forEach(ch => {
      const label = ch || '–';
      const isActive = (currentVal || '') === ch;
      const btn = el('button', {
        type: 'button',
        className: 'choice-pop-btn' + (isActive ? ' active' : '') + (!ch ? ' clear' : ''),
        text: label,
        title: ch ? `${qIndex + 1}. soru: ${ch}` : `${qIndex + 1}. soruyu boş bırak`
      });
      btn.onclick = ev => {
        ev.stopPropagation();
        closeChoicePopover();
        onSelect(qIndex, ch);
      };
      pop.append(btn);
    });

    document.body.append(pop);
    activeChoicePopover = pop;

    const rect = targetEl.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - popRect.width / 2 + window.scrollX;
    let top = rect.top - popRect.height - 8 + window.scrollY;

    left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8 + window.scrollX, left));
    if (top < window.scrollY + 8) {
      top = rect.bottom + 8 + window.scrollY;
    }

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function buildAnswerSheetGrid(answers, totalQ, optCount, keyArr, metaOpts = {}) {
    const { confArr = null, unsureSet = null, onAnswerChange = null } = metaOpts;
    const colsCount = Math.min(6, totalQ);
    const colSize = Math.ceil(totalQ / colsCount);
    const validCycle = ['', ...Q.slice(0, optCount)];

    const grid = el('div', {
      className: 'opt-sheet-grid',
      style: `--grid-cols:${colsCount}`
    });

    for (let c = 0; c < colsCount; c++) {
      const start = c * colSize;
      const end = Math.min(totalQ, start + colSize);
      if (start >= end) continue;

      const colEl = el('div', { className: 'opt-col' }, [
        el('div', { className: 'opt-col-hdr', text: `${start + 1}–${end}` })
      ]);

      for (let q = start; q < end; q++) {
        const userAns = answers[q] || '';
        const keyAns = (keyArr && keyArr[q]) || '';
        const isDouble = userAns === '*';
        const qConf = Array.isArray(confArr) && typeof confArr[q] === 'number' ? confArr[q] : 1;
        const isLowConf = isDouble || qConf < 0.62 || (unsureSet && unsureSet.has(q));

        let cls = 'opt-ans-pill';
        let displayAns = userAns || '–';

        if (isDouble) {
          cls += ' no';
          displayAns = 'ÇİFT';
        } else if (userAns) {
          if (!keyAns) cls += ' marked';
          else if (userAns === keyAns) cls += ' ok';
          else cls += ' no';
        } else if (keyAns) {
          cls += ' empty-key';
          displayAns = keyAns;
        }

        if (isLowConf) cls += ' low-conf';
        if (typeof onAnswerChange === 'function') cls += ' editable';

        const tipParts = [
          keyAns && userAns && userAns !== keyAns
            ? `${q + 1}-  ${userAns} (Doğru: ${keyAns})`
            : `${q + 1}-  ${displayAns}`
        ];
        if (isLowConf) tipParts.push(`Düşük güven (%${Math.round(qConf * 100)})`);
        if (typeof onAnswerChange === 'function') tipParts.push('Değiştirmek için dokunun');

        const pill = el('div', {
          className: cls,
          role: typeof onAnswerChange === 'function' ? 'button' : undefined,
          tabindex: typeof onAnswerChange === 'function' ? '0' : undefined,
          title: tipParts.join(' · ')
        }, [
          el('span', { className: 'opt-ans-val', text: `${q + 1}-  ${displayAns}` })
        ]);

        if (typeof onAnswerChange === 'function') {
          const openMenu = ev => {
            ev?.stopPropagation();
            openChoicePopover(pill, q, answers[q] || '', optCount, onAnswerChange);
          };
          pill.onclick = openMenu;
          pill.onkeydown = ev => {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              openMenu(ev);
            }
          };
        }

        colEl.append(pill);
      }

      if (colEl.childElementCount > 1) {
        grid.append(colEl);
      }
    }

    return grid;
  }

  function createCollapsibleAnswersSection(answers, totalQ, optCount, keyArr, initialOpen = false, metaOpts = {}) {
    const { confArr = null, unsureSet = null } = metaOpts;
    let lowCount = 0;
    for (let i = 0; i < totalQ; i++) {
      const a = answers[i] || '';
      const qConf = Array.isArray(confArr) && typeof confArr[i] === 'number' ? confArr[i] : 1;
      if (a === '*' || qConf < 0.62 || (unsureSet && unsureSet.has(i))) lowCount++;
    }

    let isOpen = Boolean(initialOpen) || lowCount > 0;
    const sheetGrid = buildAnswerSheetGrid(answers, totalQ, optCount, keyArr, metaOpts);
    sheetGrid.hidden = !isOpen;

    const arrowBtn = el('button', {
      type: 'button',
      className: 'ans-tog-btn' + (isOpen ? ' open' : ''),
      'aria-expanded': String(isOpen),
      'aria-label': 'Okunan cevapları aç veya kapat',
      title: isOpen ? 'Gizle' : 'Göster',
      text: '▼'
    });

    const titleText = lowCount > 0
      ? `Okunan cevaplar (${lowCount} şüpheli · dokunarak düzelt):`
      : 'Okunan cevaplar (dokunarak düzelt):';

    const head = el('div', { className: 'ans-tog-head' }, [
      el('span', { className: 'ans-tog-title', text: titleText }),
      arrowBtn
    ]);

    const toggle = (ev) => {
      ev?.stopPropagation();
      isOpen = !isOpen;
      sheetGrid.hidden = !isOpen;
      arrowBtn.classList.toggle('open', isOpen);
      arrowBtn.setAttribute('aria-expanded', String(isOpen));
      arrowBtn.title = isOpen ? 'Gizle' : 'Göster';
    };

    head.onclick = toggle;
    arrowBtn.onclick = toggle;

    return el('div', { className: 'res-right ans-collapse' }, [head, sheetGrid]);
  }

  function buildKeyAnnotatedSheet(meta, keyArr) {
    const formType = meta.T || T;
    const optCount = meta.O || O;
    const totalQ = meta.n || n;
    const { canvas: c, pxPerMm, offsetX: kOffX = 0, offsetY: kOffY = 0 } = warpPaperSnapshot(meta.snap, meta.pr, formType, totalQ, meta.P);
    const ctx = c.getContext('2d');
    const rad = Math.max(5, meta.L.r * pxPerMm * 1.08);

    ctx.save();
    const scItem = sheetCorners(totalQ);
    const corners = formType === 'm'
      ? [[9, 9, 9], [97.5, 9, 7], [97.5, 86.5, 7], [9, 86.5, 7]]
      : [[scItem.tl[0], scItem.tl[1], 10.5], [scItem.tr[0], scItem.tr[1], 8.2], [scItem.br[0], scItem.br[1], 8.2], [scItem.bl[0], scItem.bl[1], 8.2]];

    corners.forEach(([mx, my, sz], cIdx) => {
      const half = (sz * pxPerMm) / 2;
      let cxp = (mx - kOffX) * pxPerMm;
      let cyp = (my - kOffY) * pxPerMm;
      if (meta.P && meta.P[cIdx]) {
        const gMeta = geo(totalQ);
        const camToMm = homog(meta.P.map(p => [p.x, p.y]), gMeta.mk);
        const [mmAx, mmAy] = camToMm(meta.P[cIdx].x, meta.P[cIdx].y);
        const ax = (mmAx - kOffX) * pxPerMm;
        const ay = (mmAy - kOffY) * pxPerMm;
        if (ax >= 0 && ay >= 0 && ax <= c.width && ay <= c.height) {
          cxp = ax;
          cyp = ay;
        }
      }
      const x0 = Math.max(0, Math.min(c.width - half * 2, cxp - half));
      const y0 = Math.max(0, Math.min(c.height - half * 2, cyp - half));
      ctx.fillStyle = 'rgba(37, 99, 235, 0.18)';
      ctx.fillRect(x0, y0, half * 2, half * 2);
      ctx.lineWidth = Math.max(2.5, pxPerMm * 0.6);
      ctx.strokeStyle = '#2563eb';
      ctx.strokeRect(x0, y0, half * 2, half * 2);
    });
    ctx.restore();

    for (let i = 0; i < totalQ; i++) {
      const ans = (keyArr && keyArr[i]) || '';
      const idx = Q.indexOf(ans);
      if (idx >= 0 && idx < optCount) {
        const kColIdx = Math.min(meta.L.C - 1, (i / meta.L.R) | 0);
        const [kcDx, kcDy] = (meta.colOffsets && meta.colOffsets[kColIdx]) || [0, 0];
        const [rawMx, rawMy] = meta.L.p(i, idx);
        const mmX = rawMx + kcDx, mmY = rawMy + kcDy;
        const ux = (mmX - kOffX) * pxPerMm, uy = (mmY - kOffY) * pxPerMm;
        ctx.lineWidth = Math.max(2.5, pxPerMm * 0.65);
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
      }
    }
    return c;
  }

  let keyImgOpen = false;

  function renderKeyPreview() {
    const host = $('#kpv');
    if (!host) return;
    host.replaceChildren();
    const meta = keyMeta[n];
    if (!meta || !meta.snap || !meta.pr || !meta.L) return;

    const kArr = key();
    const wrap = el('div', { className: 'sheet-annotate' });
    const canvas = buildKeyAnnotatedSheet(meta, kArr);
    const legend = el('div', { className: 'sheet-legend' }, [
      el('span', {}, [el('i', { className: 'leg-sq' }), 'Köşe']),
      el('span', {}, [el('i', { className: 'leg-dot leg-ok' }), 'Cevap anahtarı şıkkı'])
    ]);
    wrap.append(canvas, legend);

    const body = el('div', { className: 'acc-body' }, [wrap]);
    body.hidden = !keyImgOpen;

    const arrow = el('span', { className: 'acc-btn', 'aria-hidden': 'true', text: '▼' });
    const head = el('div', {
      className: 'acc-head',
      role: 'button',
      tabindex: '0',
      'aria-expanded': String(keyImgOpen)
    }, [
      el('div', { className: 'acc-title' }, [
        el('h2', { text: 'Okunan Cevap Anahtarı Kağıdı' }),
        el('p', { className: 'm', text: `${kArr.filter(Boolean).length} / ${n} şık algılandı · Görseli göstermek veya gizlemek için dokunun` })
      ]),
      arrow
    ]);

    const toggleKeyImg = () => {
      keyImgOpen = !keyImgOpen;
      body.hidden = !keyImgOpen;
      head.setAttribute('aria-expanded', String(keyImgOpen));
    };
    head.onclick = toggleKeyImg;
    head.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleKeyImg();
      }
    };

    const card = el('div', { className: 'panel acc-panel' }, [head, body]);
    host.append(card);
  }

  function createAnnotatedBlock(item, initialOpen = true) {
    let isPaperOpen = Boolean(initialOpen);
    const wrap = el('div', { className: 'sheet-annotate' });
    const canvas = buildAnnotatedSheet(item);
    const legend = el('div', { className: 'sheet-legend' }, [
      el('span', {}, [el('i', { className: 'leg-sq' }), 'Köşe']),
      el('span', {}, [el('i', { className: 'leg-dot leg-ok' }), 'Doğru']),
      el('span', {}, [el('i', { className: 'leg-dot leg-no' }), 'Yanlış']),
      el('span', {}, [el('i', { className: 'leg-dot leg-key' }), 'Doğru şık'])
    ]);

    const body = el('div', { className: 'sheet-annotate-body' }, [canvas, legend]);
    body.hidden = !isPaperOpen;

    const togBtn = el('button', {
      type: 'button',
      className: 'ans-tog-btn' + (isPaperOpen ? ' open' : ''),
      'aria-expanded': String(isPaperOpen),
      'aria-label': 'Optik form kağıdını göster veya gizle',
      title: isPaperOpen ? 'Gizle' : 'Göster',
      text: '▼'
    });

    const head = el('div', { className: 'sheet-tog-head' }, [
      el('span', { className: 'sheet-tog-title', text: 'Optik Form Önizlemesi' }),
      togBtn
    ]);

    const togglePaper = ev => {
      ev?.stopPropagation();
      isPaperOpen = !isPaperOpen;
      body.hidden = !isPaperOpen;
      togBtn.classList.toggle('open', isPaperOpen);
      togBtn.setAttribute('aria-expanded', String(isPaperOpen));
      togBtn.title = isPaperOpen ? 'Gizle' : 'Göster';
    };

    head.onclick = togglePaper;
    togBtn.onclick = togglePaper;

    wrap.append(head, body);
    return wrap;
  }

  /* ---- Tam Otomatik Butonsuz Kamera Okuma Modeli (Köşe Hedef Alanı + En Net Kare Seçimi) ---- */
  const cv = $('#cv'), cx = cv.getContext('2d');
  const sharpCanvas = document.createElement('canvas');
  const sharpCtx = sharpCanvas.getContext('2d', { willReadFrequently: true });

  function computeFrameSharpness(src, sw, sh) {
    const w = 240, h = Math.max(135, Math.round((sh / Math.max(1, sw)) * 240));
    sharpCanvas.width = w;
    sharpCanvas.height = h;
    sharpCtx.drawImage(src, 0, 0, w, h);
    const d = sharpCtx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    let lapSum = 0, cnt = 0;
    for (let y = 1; y < h - 1; y += 2) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 2) {
        const idx = row + x;
        const lap = Math.abs(4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - w] - gray[idx + w]);
        lapSum += lap;
        cnt++;
      }
    }
    return cnt ? lapSum / cnt : 0;
  }

  function evaluateCornerAlignment(r) {
    if (!r || !r.ok || !r.P || r.P.length !== 4) {
      return { hits: [false, false, false, false], count: 0, inBoxes: false, straight: false, allAligned: false };
    }
    const cvRect = cv.getBoundingClientRect();
    const zoneEls = Array.from(document.querySelectorAll('#cam-hud .czone'));

    if (!cvRect.width || !cvRect.height || !r.W || !r.H || zoneEls.length !== 4) {
      return { hits: [true, true, true, true], count: 4, inBoxes: true, straight: true, allAligned: true };
    }

    const scale = Math.max(cvRect.width / r.W, cvRect.height / r.H);
    const offX = cvRect.left + (cvRect.width - r.W * scale) * 0.5;
    const offY = cvRect.top + (cvRect.height - r.H * scale) * 0.5;

    const hits = r.P.map((pt, idx) => {
      const zRect = zoneEls[idx].getBoundingClientRect();
      const sx = offX + pt.x * scale;
      const sy = offY + pt.y * scale;
      const padX = Math.max(30, zRect.width * 0.60);
      const padY = Math.max(34, zRect.height * 0.60);
      return sx >= zRect.left - padX && sx <= zRect.right + padX
          && sy >= zRect.top - padY && sy <= zRect.bottom + padY;
    });

    // Kağıdın düz/paralel duruş kontrolü (üst-alt ve sol-sağ kenar paralelliği ve diklik)
    const [tl, tr, br, bl] = r.P;
    const topDx = tr.x - tl.x, topDy = tr.y - tl.y;
    const botDx = br.x - bl.x, botDy = br.y - bl.y;
    const leftDx = bl.x - tl.x, leftDy = bl.y - tl.y;
    const rightDx = br.x - tr.x, rightDy = br.y - tr.y;

    const wTop = Math.hypot(topDx, topDy);
    const wBot = Math.hypot(botDx, botDy);
    const hLeft = Math.hypot(leftDx, leftDy);
    const hRight = Math.hypot(rightDx, rightDy);

    const widthRatioDiff = Math.abs(wTop - wBot) / Math.max(1, Math.max(wTop, wBot));
    const heightRatioDiff = Math.abs(hLeft - hRight) / Math.max(1, Math.max(hLeft, hRight));

    const topAngle = Math.atan2(topDy, topDx);
    const botAngle = Math.atan2(botDy, botDx);
    const leftAngle = Math.atan2(leftDy, leftDx);
    const rightAngle = Math.atan2(rightDy, rightDx);

    const horizSkew = Math.max(Math.abs(topAngle), Math.abs(botAngle), Math.abs(topAngle - botAngle));
    const vertTilt = Math.abs((leftAngle - Math.PI * 0.5));
    const sideSkew = Math.abs(leftAngle - rightAngle);

    const straight = widthRatioDiff <= 0.22
      && heightRatioDiff <= 0.22
      && horizSkew <= 0.20
      && vertTilt <= 0.26
      && sideSkew <= 0.20;

    const count = hits.filter(Boolean).length;
    const inBoxes = count === 4;
    return { hits, count, inBoxes, straight, allAligned: inBoxes && straight };
  }

  function updateCornerHud(hits, progressRatio = 0) {
    document.querySelectorAll('.czone').forEach((zone, idx) => {
      zone.classList.toggle('hit', Boolean(hits[idx]));
    });
    const frameEl = $('#cam-frame');
    if (frameEl) {
      frameEl.classList.toggle('mini', T === 'm');
      frameEl.classList.toggle('locked', hits.every(Boolean));
    }
    const bar = $('#cam-prog');
    if (bar) {
      bar.style.width = `${Math.max(0, Math.min(100, Math.round(progressRatio * 100)))}%`;
    }
  }

  function voteAnswers(list) {
    const out = [], unsure = [];
    if (!Array.isArray(list) || !list.length) return { out, unsure };
    const qLen = list[0].length;
    for (let i = 0; i < qLen; i++) {
      const c = Object.create(null);
      for (let k = 0; k < list.length; k++) {
        const val = list[k][i] || '';
        c[val] = (c[val] || 0) + 1;
      }
      const sorted = Object.entries(c).sort((x, y) => y[1] - x[1]);
      const [best, cnt] = sorted[0];
      out[i] = best;
      if (cnt < list.length || best === '*') unsure.push(i);
    }
    return { out, unsure };
  }

  async function lockCameraFocusAndExposure(track, caps) {
    if (!track || !caps || typeof track.applyConstraints !== 'function') return;
    const adv = [];
    if (Array.isArray(caps.focusMode)) {
      if (caps.focusMode.includes('single-shot')) adv.push({ focusMode: 'single-shot' });
      else if (caps.focusMode.includes('manual')) adv.push({ focusMode: 'manual' });
    }
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('manual')) {
      adv.push({ exposureMode: 'manual' });
    }
    if (adv.length) {
      try { await track.applyConstraints({ advanced: adv }); } catch (_) {}
    }
  }

  async function unlockCameraFocusAndExposure(track, caps) {
    if (!track || !caps || typeof track.applyConstraints !== 'function') return;
    const adv = [];
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      adv.push({ focusMode: 'continuous' });
    }
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
      adv.push({ exposureMode: 'continuous' });
    }
    if (adv.length) {
      try { await track.applyConstraints({ advanced: adv }); } catch (_) {}
    }
  }

  async function captureFullResPhotoResult(track, qCount) {
    if (!track || typeof window.ImageCapture !== 'function') return null;
    try {
      const ic = new window.ImageCapture(track);
      const blob = await ic.takePhoto();
      if (!blob || !blob.size || blob.size > MAX_FILE_BYTES) return null;
      const bmp = await createImageBitmap(blob);
      try {
        if (bmp.width * bmp.height > MAX_IMAGE_PIXELS) return null;
        return readSheet(bmp, bmp.width, bmp.height, 2600, qCount, false);
      } finally {
        bmp.close?.();
      }
    } catch (_) {
      return null;
    }
  }

  async function camStart(onRead, multi) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg('Bu tarayıcı kamera erişimini desteklemiyor');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1920 },
          height: { ideal: 1440 },
          advanced: [{ focusMode: 'continuous' }]
        },
        audio: false
      });
    } catch (e) {
      msg('Kamera açılamadı: ' + cleanText(e.message, 80));
      return;
    }

    const v = $('#v');
    v.srcObject = stream;
    await v.play();

    const track = stream.getVideoTracks()[0] || null;
    const caps = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
    await unlockCameraFocusAndExposure(track, caps);
    const hasTorch = Boolean(caps && caps.torch);

    cam = {
      active: true,
      paused: false,
      capturing: false,
      multi: Boolean(multi),
      onRead,
      current: null,
      bestResult: null,
      bestSharpness: -1,
      stableCount: 0,
      requiredStable: multi ? 3 : 2,
      votes: [],
      confList: [],
      prevCorners: null,
      timer: null,
      track,
      caps,
      focusLocked: false,
      torchOn: false
    };

    const torchBtn = $('#torch');
    torchBtn.hidden = !hasTorch;
    torchBtn.classList.remove('on');
    torchBtn.setAttribute('aria-pressed', 'false');
    torchBtn.textContent = '🔦 Işık';

    updateCornerHud([false, false, false, false], 0);
    $('#ct').textContent = 'Köşe karelerini 4 köşe kutucuğunun içine getirin…';
    $('#cam').hidden = false;
    camLoop();
  }

  async function toggleTorch() {
    if (!cam || !cam.track || typeof cam.track.applyConstraints !== 'function') return;
    const nextState = !cam.torchOn;
    try {
      await cam.track.applyConstraints({ advanced: [{ torch: nextState }] });
      cam.torchOn = nextState;
      const torchBtn = $('#torch');
      torchBtn.classList.toggle('on', nextState);
      torchBtn.setAttribute('aria-pressed', String(nextState));
      torchBtn.textContent = nextState ? '💡 Işık Açık' : '🔦 Işık';
    } catch (_) {
      msg('Bu cihazda kamera ışığı açılamadı');
    }
  }

  function closeCam() {
    if (cam) {
      if (cam.torchOn && cam.track && typeof cam.track.applyConstraints === 'function') {
        try { cam.track.applyConstraints({ advanced: [{ torch: false }] }); } catch (_) {}
      }
      cam.active = false;
      clearTimeout(cam.timer);
      cam = null;
    }
    const torchBtn = $('#torch');
    if (torchBtn) {
      torchBtn.hidden = true;
      torchBtn.classList.remove('on');
      torchBtn.setAttribute('aria-pressed', 'false');
    }
    updateCornerHud([false, false, false, false], 0);
    $('#cam').hidden = true;
    $('#rm').hidden = true;
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
    $('#v').srcObject = null;
  }

  function resetAutoBurst() {
    if (!cam) return;
    cam.stableCount = 0;
    cam.bestSharpness = -1;
    cam.bestResult = null;
    cam.votes = [];
    cam.confList = [];
    cam.prevCorners = null;
    if (cam.focusLocked) {
      cam.focusLocked = false;
      unlockCameraFocusAndExposure(cam.track, cam.caps);
    }
  }

  function drawCamOverlay(r, allAligned) {
    const [a, b] = r.pr(0, 0), [c, d] = r.pr(10, 0);
    const scale = Math.hypot(c - a, d - b) / 10;

    r.a.forEach((v, i) => {
      for (let j = 0; j < O; j++) {
        if (v === Q[j] || v === '*') {
          cx.strokeStyle = v === '*' ? '#ef4444' : '#22c55e';
          cx.lineWidth = Math.max(2, scale * 0.35);
          const [u, w] = r.pr(...r.L.p(i, j));
          cx.beginPath();
          cx.arc(u, w, r.L.r * scale * 1.15, 0, Math.PI * 2);
          cx.stroke();
        }
      }
    });
  }

  function camLoop() {
    if (!cam || !cam.active) return;
    if (cam.paused || cam.capturing) {
      cam.timer = setTimeout(camLoop, 160);
      return;
    }

    const v = $('#v');
    if (v.videoWidth && v.videoHeight) {
      const r = readSheet(v, v.videoWidth, v.videoHeight, 960, n, true);
      cv.width = r.W;
      cv.height = r.H;
      cx.drawImage(wk, 0, 0);

      if (r.ok) {
        const align = evaluateCornerAlignment(r);
        drawCamOverlay(r, align.allAligned);
        cam.current = r;

        if (!align.inBoxes) {
          resetAutoBurst();
          updateCornerHud(align.hits, 0);
          $('#ct').textContent = `Köşe karelerini kutucuklara getirin (${align.count}/4)`;
        } else if (!align.straight) {
          resetAutoBurst();
          updateCornerHud(align.hits, 0.15);
          $('#ct').textContent = 'Köşeler kutucukta · kağıdı düz ve paralel hizalayın…';
        } else {
          let jitter = 0;
          if (cam.prevCorners && cam.prevCorners.length === 4) {
            for (let i = 0; i < 4; i++) {
              jitter += Math.hypot(r.P[i].x - cam.prevCorners[i].x, r.P[i].y - cam.prevCorners[i].y);
            }
            jitter /= 4;
          }
          cam.prevCorners = r.P.map(pt => ({ x: pt.x, y: pt.y }));

          const maxJitter = Math.max(14, r.W * 0.02);
          if (jitter > maxJitter) {
            cam.stableCount = 0;
            cam.bestSharpness = -1;
            cam.bestResult = null;
            updateCornerHud(align.hits, 0.25);
            $('#ct').textContent = 'Kağıt düz · netleşmesi için sabit tutun…';
          } else {
            const sharpness = computeFrameSharpness(v, v.videoWidth, v.videoHeight);
            const minSharpness = 3.2;
            if (sharpness < minSharpness) {
              updateCornerHud(align.hits, Math.min(0.45, (cam.stableCount + 0.5) / cam.requiredStable));
              $('#ct').textContent = 'Görüntü netleştiriliyor · sabit tutun…';
            } else {
              if (!cam.focusLocked) {
                cam.focusLocked = true;
                lockCameraFocusAndExposure(cam.track, cam.caps);
              }
              const hiRes = readSheet(v, v.videoWidth, v.videoHeight, 1800, n, false);
              if (hiRes.ok) {
                if (sharpness >= cam.bestSharpness) {
                  cam.bestSharpness = sharpness;
                  cam.bestResult = hiRes;
                }
                cam.votes.push(hiRes.a.slice());
                if (hiRes.conf) cam.confList.push(hiRes.conf.slice());
                cam.stableCount++;
              }
              const ratio = cam.stableCount / cam.requiredStable;
              updateCornerHud(align.hits, ratio);
              $('#ct').textContent = cam.multi
                ? `Düz ve net · çekiliyor ve okunuyor (${Math.min(cam.stableCount, cam.requiredStable)}/${cam.requiredStable})`
                : `Anahtar hizalandı · ardışık doğrulama (${Math.min(cam.stableCount, cam.requiredStable)}/${cam.requiredStable})`;

              if (cam.stableCount >= cam.requiredStable && cam.bestResult) {
                if (!cam.multi && cam.votes.length >= 2) {
                  const v1 = cam.votes[cam.votes.length - 1];
                  const v2 = cam.votes[cam.votes.length - 2];
                  const sameRead = v1.length === v2.length && v1.every((val, idx) => val === v2[idx]);
                  if (!sameRead) {
                    if (cam.votes.length > 2) cam.votes.shift();
                    if (cam.confList.length > 2) cam.confList.shift();
                    cam.stableCount = 1;
                    $('#ct').textContent = 'İki okuma tam eşleşmedi · sabit tutun, tekrar doğrulanıyor…';
                    cam.timer = setTimeout(camLoop, 70);
                    return;
                  }
                }
                triggerAutoCapture(cam.bestResult, cam.votes.slice(), cam.confList.slice());
                return;
              }
            }
          }
        }
      } else {
        cam.current = null;
        resetAutoBurst();
        updateCornerHud([false, false, false, false], 0);
        $('#ct').textContent = r.m;
      }
    }

    cam.timer = setTimeout(camLoop, 60);
  }

  async function triggerAutoCapture(bestResult, votesSnapshot = [], confSnapshot = []) {
    if (!cam || !bestResult || !bestResult.ok || cam.capturing) return;
    cam.capturing = true;

    const activeTrack = cam.track;
    const isMulti = cam.multi;
    const cb = cam.onRead;
    const qSnap = n;

    // 8. Mümkünse ImageCapture.takePhoto() ile tam çözünürlüklü kare çekip oylamaya ekle
    const photoRes = await captureFullResPhotoResult(activeTrack, qSnap);
    if (!cam || !cam.active) return;

    const r = (photoRes && photoRes.ok) ? photoRes : bestResult;
    if (photoRes && photoRes.ok) {
      votesSnapshot.push(photoRes.a.slice());
      if (photoRes.conf) confSnapshot.push(photoRes.conf.slice());
    }

    if (!r.snap) {
      const snap = document.createElement('canvas');
      snap.width = r.W;
      snap.height = r.H;
      snap.getContext('2d').drawImage(wk, 0, 0);
      r.snap = snap;
    }

    let answers = r.a.slice();
    let unsureIndices = [];
    if (votesSnapshot.length > 1) {
      const voted = voteAnswers(votesSnapshot);
      answers = voted.out;
      unsureIndices = voted.unsure;
    }

    // Kareler arası ortalama güven skoru + uyuşmazlık cezası
    const mergedConf = new Array(qSnap).fill(1);
    for (let i = 0; i < qSnap; i++) {
      let sumC = 0, cntC = 0;
      for (let k = 0; k < confSnapshot.length; k++) {
        if (typeof confSnapshot[k][i] === 'number') {
          sumC += confSnapshot[k][i];
          cntC++;
        }
      }
      let cVal = cntC ? sumC / cntC : (r.conf && typeof r.conf[i] === 'number' ? r.conf[i] : 1);
      if (unsureIndices.includes(i)) cVal = Math.min(cVal, 0.45);
      mergedConf[i] = Number(cVal.toFixed(2));
    }

    resetAutoBurst();

    if (isMulti) {
      cam.paused = true;
      cam.capturing = false;
      pend = {
        n: qSnap,
        a: answers,
        conf: mergedConf,
        unsure: unsureIndices,
        colOffsets: r.colOffsets,
        name: 'Öğrenci ' + (res.length + 1),
        snap: r.snap,
        pr: r.pr,
        L: r.L,
        P: r.P,
        T,
        O,
        P_area: P
      };
      showRes();
    } else {
      const meta = {
        n: qSnap,
        conf: mergedConf,
        unsure: unsureIndices,
        colOffsets: r.colOffsets,
        snap: r.snap,
        pr: r.pr,
        L: r.L,
        P: r.P,
        T,
        O,
        P_area: P
      };
      closeCam();
      if (typeof cb === 'function') cb(answers, meta);
    }
  }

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

    const optCount = pend.O || O;
    const unsureSet = new Set(Array.isArray(pend.unsure) ? pend.unsure : []);
    const ansSection = createCollapsibleAnswersSection(pend.a, pend.n, optCount, k, false, {
      confArr: pend.conf,
      unsureSet,
      onAnswerChange: (qIdx, nextVal) => {
        pend.a[qIdx] = nextVal;
        if (Array.isArray(pend.conf)) pend.conf[qIdx] = 1;
        if (Array.isArray(pend.unsure)) pend.unsure = pend.unsure.filter(idx => idx !== qIdx);
        showRes();
      }
    });

    const split = el('div', { className: 'res-split' }, [
      el('div', { className: 'res-left' }, [createAnnotatedBlock(pend)]),
      ansSection
    ]);

    const btnNext = el('button', { type: 'button', className: 'p', text: 'Yeni Kağıt Oku' });
    btnNext.onclick = () => {
      saveRes();
      rm.hidden = true;
      if (cam) {
        cam.current = null;
        resetAutoBurst();
        updateCornerHud([false, false, false, false], 0);
        cam.paused = false;
        camLoop();
      }
      msg('Kaydedildi · toplam ' + res.length);
    };

    const btnList = el('button', { type: 'button', className: 'sec-save', text: 'Listeye Dön' });
    btnList.onclick = () => {
      saveRes();
      closeCam();
      const l = $('#rl').lastElementChild;
      if (l) l.scrollIntoView({ block: 'center' });
    };

    const btnDrop = el('button', { type: 'button', className: 'dng', text: 'Vazgeç' });
    btnDrop.onclick = () => {
      rm.hidden = true;
      if (cam) {
        cam.current = null;
        resetAutoBurst();
        updateCornerHud([false, false, false, false], 0);
        cam.paused = false;
        camLoop();
      }
    };

    const btnCamClose = el('button', { type: 'button', text: 'Kapat' });
    btnCamClose.onclick = () => {
      closeCam();
    };

    const topBar = el('div', { className: 'res-top-bar' }, [big, stats]);

    const actRow = el('div', { className: 'modal-act-grid' }, [
      el('div', { className: 'modal-act-pair' }, [btnNext, btnList]),
      el('div', { className: 'modal-act-pair' }, [btnDrop, btnCamClose])
    ]);
    const actNote = el('p', {
      className: 'm modal-act-note',
      text: 'Yeni Kağıt Oku ve Listeye Dön sonucu kaydeder; Vazgeç kayıt yapmadan okumaya döner, Kapat ise kayıt yapmadan kamerayı kapatır.'
    });

    const box = el('div', { className: 'mb' }, [
      el('h2', { text: 'Kağıt Okundu' }),
      inp,
      topBar,
      g.t ? null : el('div', { className: 'warn', text: 'Cevap anahtarı boş; puanlama için önce Cevap Anahtarı sekmesini doldurun.' }),
      split,
      actRow,
      actNote
    ]);

    rm.append(box);
    rm.hidden = false;
  }

  const saveRes = () => {
    res.push({
      n: pend.n,
      a: pend.a,
      conf: pend.conf,
      unsure: pend.unsure,
      colOffsets: pend.colOffsets,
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

  $('#torch').onclick = toggleTorch;
  $('#cls').onclick = closeCam;

  /* ---- Dosyadan Okuma ---- */
  $('#fi').onchange = async e => {
    const fl = [...e.target.files];
    e.target.value = '';
    if (typeof fcb !== 'function') return;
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
        if (/pdf/i.test(f.type + f.name)) {
          im = await pdfImgs(await f.arrayBuffer());
        } else if (!f.type || /^image\/(png|jpeg|webp|gif|bmp)$/i.test(f.type)) {
          im = [await createImageBitmap(f)];
        }
      } catch (_) {}
      if (!im.length) bad++;
      for (let q = 0; q < im.length; q++) {
        const bmp = im[q];
        if (bmp.width * bmp.height > MAX_IMAGE_PIXELS) { bad++; bmp.close?.(); continue; }
        const r = readSheet(bmp, bmp.width, bmp.height, 2600, n);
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
  let keyWarnByN = Object.create(null);

  const setKey = (a, meta = null) => {
    keyImgOpen = false;
    const validOpts = Q.slice(0, O);
    const emptyQs = [];
    const doubleQs = [];
    const lowConfQs = [];

    keys[n] = Array.from({ length: n }, (_, i) => {
      const raw = a[i] || '';
      if (raw === '*') {
        doubleQs.push(i + 1);
        return '';
      }
      if (!validOpts.includes(raw)) {
        emptyQs.push(i + 1);
        return '';
      }
      if (meta && Array.isArray(meta.conf) && typeof meta.conf[i] === 'number' && meta.conf[i] < 0.62) {
        lowConfQs.push(i + 1);
      }
      return raw;
    });

    const warnSet = new Set([...emptyQs, ...doubleQs, ...lowConfQs]);
    keyWarnByN[n] = { emptyQs, doubleQs, lowConfQs, warnSet };

    if (meta && meta.snap && meta.pr && meta.L) {
      keyMeta[n] = {
        n,
        snap: meta.snap,
        pr: meta.pr,
        L: meta.L,
        P: meta.P,
        T: meta.T || T,
        O: meta.O || O,
        P_area: meta.P_area || P,
        colOffsets: meta.colOffsets
      };
    } else {
      delete keyMeta[n];
    }
    saveState();
    refresh();

    if (emptyQs.length || doubleQs.length) {
      const parts = [];
      if (emptyQs.length) parts.push(`${emptyQs.length} soru boş`);
      if (doubleQs.length) parts.push(`${doubleQs.length} soru çift işaretli`);
      const allProblemQs = [...new Set([...emptyQs, ...doubleQs])].sort((x, y) => x - y);
      const listStr = allProblemQs.slice(0, 12).join(', ') + (allProblemQs.length > 12 ? '…' : '');
      msg(`Dikkat: ${parts.join(', ')}: ${listStr}`);
    } else if (lowConfQs.length) {
      msg(`Cevap anahtarı okundu · ${lowConfQs.length} düşük güvenli soru vurgulandı`);
    } else {
      msg('Cevap anahtarı eksiksiz güncellendi');
    }
  };

  function kgrid() {
    const k = key(), kg = $('#kg'), L = lay(n);
    const warnInfo = keyWarnByN[n] || null;
    kg.style.setProperty('--cols', String(L.C));
    kg.replaceChildren();

    let warnBanner = $('#kwarn-banner');
    if (!warnBanner && kg.parentNode) {
      warnBanner = el('div', { id: 'kwarn-banner', className: 'warn', hidden: true });
      kg.parentNode.insertBefore(warnBanner, kg);
    }
    if (warnBanner) {
      const curEmpty = [];
      for (let i = 0; i < n; i++) if (!k[i]) curEmpty.push(i + 1);
      const curDoubles = warnInfo ? warnInfo.doubleQs.filter(qNum => !k[qNum - 1]) : [];
      if (warnInfo && (curEmpty.length || curDoubles.length)) {
        const parts = [];
        const onlyEmpty = curEmpty.filter(qNum => !curDoubles.includes(qNum));
        if (onlyEmpty.length) parts.push(`${onlyEmpty.length} soru boş`);
        if (curDoubles.length) parts.push(`${curDoubles.length} soru çift işaretli`);
        const allList = [...new Set([...onlyEmpty, ...curDoubles])].sort((x, y) => x - y);
        warnBanner.textContent = `Eksik / şüpheli anahtar soruları (${parts.join(', ')}): ${allList.join(', ')} — boş bırakılan sorular puanlamaya dahil edilmez.`;
        warnBanner.hidden = false;
      } else {
        warnBanner.hidden = true;
      }
    }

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
        const isWarnRow = Boolean(warnInfo && warnInfo.warnSet && warnInfo.warnSet.has(i + 1) && (!v || warnInfo.lowConfQs.includes(i + 1)));
        const btns = Q.slice(0, O).map(l => {
          const b = el('button', { type: 'button', className: v === l ? 's' : '', text: l, 'aria-label': `Soru ${i + 1} ${l} şıkkı` });
          b.onclick = () => {
            k[i] = k[i] === l ? '' : l;
            if (warnInfo && warnInfo.warnSet) warnInfo.warnSet.delete(i + 1);
            saveState();
            kgrid();
          };
          return b;
        });
        col.append(el('div', {
          className: 'k-item' + (rowIndexInCol % 2 ? ' alt' : '') + (isWarnRow ? ' k-warn' : ''),
          title: isWarnRow ? 'Okuma sırasında boş, çift veya düşük güvenli algılandı' : undefined
        }, [
          el('b', { text: `${i + 1}-` }),
          el('div', { className: 'k-opts' }, btns)
        ]));
      }
      kg.append(col);
    }
    $('#kc').textContent = k.filter(Boolean).length + ' / ' + n + ' işaretli';
    renderKeyPreview();
  }

  function parseBulkAnswerText(rawText) {
    if (typeof rawText !== 'string') return { applied: 0, outOfRange: 0 };
    const bounded = rawText.slice(0, 8000);
    const validOpts = Q.slice(0, O);
    const kArr = key();
    let applied = 0;
    let outOfRange = 0;
    const text = bounded.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');

    // Bitişik veya ayrık numaralı biçimler: "1)a2)b", "1-a2-b", "3a4b", "3a 4b", "1- C, 2- A,", "1. C", "1:C"
    const pairRe = /(\d{1,3})\s*[-.:)\s]*([A-E])(?=$|[^A-ZÇĞİÖŞÜ])/g;
    let m;
    let iter = 0;
    while ((m = pairRe.exec(text)) !== null && iter++ < 500) {
      const qNum = Number(m[1]);
      const ans = m[2];
      if (Number.isInteger(qNum) && qNum >= 1 && qNum <= n) {
        if (validOpts.includes(ans)) {
          kArr[qNum - 1] = ans;
          applied++;
        }
      } else {
        outOfRange++;
      }
    }

    // Numaralı eşleşme yoksa düz harf dizisi ("abcd", "CABD") veya ayraçlı şık listesi ("a,b,c,d", "C, A, B, D")
    if (applied === 0 && outOfRange === 0) {
      const letters = text.replace(/[^A-E]/g, '');
      if (letters.length > 0) {
        const limit = Math.min(n, letters.length);
        for (let i = 0; i < limit; i++) {
          if (validOpts.includes(letters[i])) {
            kArr[i] = letters[i];
            applied++;
          }
        }
        if (letters.length > n) {
          outOfRange = letters.length - n;
        }
      }
    }

    return { applied, outOfRange };
  }

  const applyBulkPaste = () => {
    const box = $('#kpaste-txt');
    if (!box) return;
    const raw = box.value.trim();
    if (!raw) {
      msg('Lütfen önce cevap metnini yapıştırın');
      return;
    }
    const { applied, outOfRange } = parseBulkAnswerText(raw);
    if (!applied) {
      msg(`Geçerli cevap bulunamadı (1–${n} arası ve ${Q.slice(0, O).join('/')} şıkları olmalı)`);
      return;
    }
    delete keyMeta[n];
    saveState();
    refresh();
    msg(`${applied} sorunun cevabı işaretlendi` + (outOfRange ? ` (${outOfRange} soru ${n} sınırının dışında)` : ''));
  };

  if ($('#kpaste-apply')) $('#kpaste-apply').onclick = applyBulkPaste;
  if ($('#kpaste-clr')) $('#kpaste-clr').onclick = () => { const box = $('#kpaste-txt'); if (box) box.value = ''; };

  $('#kcam').onclick = () => camStart((a, meta) => setKey(a, meta), false);
  $('#kfile').onclick = () => { let d = 0; pick((a, _nm, r) => { if (!d++) setKey(a, r); }); };
  $('#kclr').onclick = () => { keys[n] = Array(n).fill(''); delete keyMeta[n]; delete keyWarnByN[n]; saveState(); kgrid(); msg('Cevap anahtarı temizlendi'); };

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
    const denom = r.n || t;
    return { d, y, b, t, net, p: t && denom ? Math.max(0, net) / denom * 100 : 0 };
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
    const hasEmptyKey = g.some(x => !x.t);
    const hasPartialKey = !hasEmptyKey && g.some((x, idx) => x.t < res[idx].n);
    $('#sm').textContent = `${res.length} kağıt · Ortalama puan: ${avg}` + (hasEmptyKey ? ' · Cevap anahtarı eksik' : (hasPartialKey ? ' · Anahtarda eksik soru var' : ''));

    res.forEach((r, i) => {
      const x = g[i], k = keys[r.n] || [];
      const inp = el('input', { value: r.name, maxlength: '60', 'aria-label': 'Öğrenci adı' });
      inp.oninput = () => { r.name = cleanText(inp.value, 60); };

      const btnTog = el('button', { type: 'button', className: 'det-btn' + (r.o ? ' open' : ''), text: r.o ? 'Gizle' : 'Detay' });
      btnTog.onclick = () => { r.o = !r.o; renderRes(); };

      const btnDel = el('button', { type: 'button', className: 'dng', text: 'Sil' });
      btnDel.onclick = () => { res.splice(i, 1); renderRes(); };

      const card = el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('div', { className: 'card-top' }, [inp, btnTog, btnDel]),
          el('div', { className: 'stats' }, [
            el('div', { className: 'stat' }, [el('span', { text: 'Doğru' }), el('b', { text: String(x.d) })]),
            el('div', { className: 'stat' }, [el('span', { text: 'Yanlış' }), el('b', { text: String(x.y) })]),
            el('div', { className: 'stat' }, [el('span', { text: 'Boş' }), el('b', { text: String(x.b) })]),
            el('div', { className: 'stat' }, [el('span', { text: 'Net' }), el('b', { text: x.net.toFixed(2) })]),
            el('div', { className: 'stat hi' }, [el('span', { text: 'Puan' }), el('b', { text: x.p.toFixed(1) })])
          ])
        ])
      ]);

      if (r.o) {
        const optCount = r.O || O;
        const unsureSet = new Set(Array.isArray(r.unsure) ? r.unsure : []);
        const ansSection = createCollapsibleAnswersSection(r.a, r.a.length, optCount, k, false, {
          confArr: r.conf,
          unsureSet,
          onAnswerChange: (qIdx, nextVal) => {
            r.a[qIdx] = nextVal;
            if (Array.isArray(r.conf)) r.conf[qIdx] = 1;
            if (Array.isArray(r.unsure)) r.unsure = r.unsure.filter(idx => idx !== qIdx);
            renderRes();
          }
        });
        const split = el('div', { className: 'res-split' }, [
          el('div', { className: 'res-left' }, [createAnnotatedBlock(r)]),
          ansSection
        ]);
        card.append(split);
      }
      rl.append(card);
    });
  }

  $('#pen').onchange = renderRes;
  const addRes = (a, nm, meta = {}) => res.push({
    n,
    a,
    conf: meta.conf,
    unsure: meta.unsure,
    colOffsets: meta.colOffsets,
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
      if (/^\s*[=+-@\t\r]/.test(s)) s = "'" + s;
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
    $('#pv').src = cur.toDataURL();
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
    try {
      const printable = getPrintableCanvas();
      const dataUrl = printable.toDataURL('image/jpeg', .92);
      const b64 = String(dataUrl || '').split(',')[1] || '';
      if (!b64) throw new Error('PDF_ENCODE_FAILED');
      const j = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      dl(makePDF(j, printable.width, printable.height), 'optik-oku-' + (T === 'm' ? 'mini-a4' : n) + '.pdf');
    } catch (_) {
      msg('PDF oluşturulamadı');
    }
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
    const printable = getPrintableCanvas();
    if (isTrustedBridge() && typeof window.AndroidBridge.printImage === 'function') {
      const base64 = printable.toDataURL('image/png').split(',')[1] || '';
      if (base64 && base64.length <= 36 * 1024 * 1024 && /^[A-Za-z0-9+/=]+$/.test(base64)) {
        try { window.AndroidBridge.printImage(base64, sanitizeFileName('Optik-Oku-' + (T === 'm' ? 'Mini' : n))); } catch (_) {}
      }
      return;
    }
    $('#pp').src = printable.toDataURL('image/png');
    requestAnimationFrame(() => print());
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
  async function computePayloadHash(payloadObj) {
    if (!window.crypto || !window.crypto.subtle) return '';
    try {
      const canonical = JSON.stringify({
        schemaVersion: payloadObj.schemaVersion,
        theme: payloadObj.theme,
        keys: payloadObj.keys,
        info: payloadObj.info
      });
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {
      return '';
    }
  }

  function hasOnlyAllowedKeys(obj, allowedList) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    return Object.keys(obj).every(k => allowedList.includes(k));
  }

  $('#exp').onclick = async () => {
    const safeKeys = sanitizeKeys(keys);
    const safeInfo = sanitizeInfo(I);
    const safeTheme = ['auto', 'light', 'dark'].includes(theme) ? theme : 'auto';
    const payload = {
      app: 'optik-oku',
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      theme: safeTheme,
      keys: safeKeys,
      info: safeInfo
    };
    const integritySha256 = await computePayloadHash(payload);
    if (integritySha256) payload.integritySha256 = integritySha256;
    dl(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `optik-oku-v${APP_VERSION}-yedek.json`);
  };
  $('#imp').onclick = () => $('#ji').click();
  $('#ji').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || file.size === 0 || file.size > 512 * 1024) {
      msg('Geçersiz veya çok büyük yedek dosyası (maks. 512 KB)');
      return;
    }
    if (file.type && !/^(application\/json|text\/json|text\/plain)$/i.test(file.type)) {
      msg('Yalnızca JSON biçimindeki yedek dosyaları kabul edilir');
      return;
    }
    try {
      const rawText = await file.text();
      if (rawText.length > 512 * 1024) {
        msg('Yedek dosya boyutu sınırı aşıldı');
        return;
      }
      const data = JSON.parse(rawText, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v);
      const allowedTopKeys = ['app', 'appVersion', 'schemaVersion', 'exportedAt', 'theme', 'keys', 'info', 'integritySha256'];
      if (!hasOnlyAllowedKeys(data, allowedTopKeys)) {
        msg('Yedek dosyasında tanınmayan veya güvensiz alanlar var');
        return;
      }
      if (data.app !== undefined && data.app !== 'optik-oku') {
        msg('Bu yedek dosyası Optik Oku uygulamasına ait değil');
        return;
      }
      if (data.schemaVersion !== undefined && data.schemaVersion !== SCHEMA_VERSION) {
        msg('Desteklenmeyen yedek şema sürümü');
        return;
      }
      if (data.keys !== undefined && !hasOnlyAllowedKeys(data.keys, ALLOWED_Q_COUNTS.map(String))) {
        msg('Yedek dosyasındaki soru anahtarı yapısı geçersiz');
        return;
      }
      if (data.info !== undefined && !hasOnlyAllowedKeys(data.info, [...Object.keys(INFO_LIMITS), 'hide'])) {
        msg('Yedek dosyasındaki üst başlık alanları geçersiz');
        return;
      }

      const nextKeys = data.keys ? sanitizeKeys(data.keys) : Object.create(null);
      const nextInfo = data.info ? sanitizeInfo(data.info) : Object.create(null);
      const nextTheme = ['auto', 'light', 'dark'].includes(data.theme) ? data.theme : 'auto';

      if (typeof data.integritySha256 === 'string' && /^[a-f0-9]{64}$/i.test(data.integritySha256)) {
        const expectedHash = await computePayloadHash({
          schemaVersion: data.schemaVersion ?? SCHEMA_VERSION,
          theme: nextTheme,
          keys: nextKeys,
          info: nextInfo
        });
        if (expectedHash && expectedHash !== data.integritySha256.toLowerCase()) {
          msg('Yedek dosyası bütünlük doğrulamasından geçemedi (dosya değiştirilmiş veya bozulmuş)');
          return;
        }
      }

      keys = nextKeys;
      keyMeta = Object.create(null);
      I = nextInfo;
      applyTheme(nextTheme);
      saveState();
      document.querySelectorAll('#info input').forEach(inp => { inp.value = I[inp.dataset.k] || ''; });
      $('#hd').checked = !!I.hide;
      $('#info').hidden = !!I.hide;
      renderForm();
      refresh();
      msg('Yedek doğrulandı ve başarıyla geri yüklendi');
    } catch (_) {
      msg('Yedek dosyası okunamadı veya geçersiz JSON');
    }
  };
  $('#rst').onclick = () => {
    if (!resetArmed) {
      resetArmed = true;
      $('#rst').textContent = 'Emin misiniz? Onaylamak için tekrar dokunun';
      return;
    }
    try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('omr'); localStorage.removeItem('omri'); } catch (_) {}
    keys = Object.create(null); keyMeta = Object.create(null); I = Object.create(null); res = []; applyTheme('auto');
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
    if (ALLOWED_Q_COUNTS.includes(val) && val !== n) {
      n = val;
      if (res.length) {
        res = [];
        msg('Soru sayısı değiştiği için önceki sonuç listesi temizlendi');
      }
      renderForm();
      refresh();
    }
  };
  $('#O').onchange = e => {
    const val = +e.target.value;
    if (ALLOWED_OPTIONS.includes(val) && val !== O) {
      O = val;
      if (res.length) {
        res = [];
        msg('Şık sayısı değiştiği için önceki sonuç listesi temizlendi');
      } else if (T === 'm') {
        msg(`Mini (20) · ${O} şıklı form hazır`);
      }
      renderForm();
      refresh();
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
    if (res.length) {
      res = [];
      msg('Form türü değiştiği için önceki sonuç listesi temizlendi');
    }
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
    if (!Object.prototype.hasOwnProperty.call(INFO_LIMITS, kName)) return;
    const maxLen = INFO_LIMITS[kName];
    i.value = I[kName] || '';
    i.oninput = () => {
      const cleaned = cleanText(i.value, maxLen, kName === 'k1' || kName === 'k2');
      if (i.value !== cleaned) i.value = cleaned;
      I[kName] = cleaned;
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
