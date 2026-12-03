import { initTheme } from '../assets/theme.js';
initTheme();
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var fmtBytes = function (n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB'; };
  var fmtMs = function (ms) { return ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms'; };
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---------- WebP container ---------- */
  function readTag(dv, o) { return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3)); }
  function u24(dv, o) { return dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getUint8(o + 2) << 16); }

  function parseWebP(buf) {
    var dv = new DataView(buf), len = buf.byteLength;
    if (len < 20 || readTag(dv, 0) !== 'RIFF' || readTag(dv, 8) !== 'WEBP') throw new Error('Not a WebP file');
    var info = { animated: false, hasAlpha: false, width: 0, height: 0, loop: 0, bg: null, frames: [], lossy: false, lossless: false };
    var o = 12;
    while (o + 8 <= len) {
      var t = readTag(dv, o), s = dv.getUint32(o + 4, true), d = o + 8;
      if (t === 'VP8X') {
        var fl = dv.getUint8(d);
        info.animated = !!(fl & 2); info.hasAlpha = !!(fl & 16);
        info.width = u24(dv, d + 4) + 1; info.height = u24(dv, d + 7) + 1;
      } else if (t === 'ANIM') {
        info.bg = [dv.getUint8(d + 2), dv.getUint8(d + 1), dv.getUint8(d), dv.getUint8(d + 3)];
        info.loop = dv.getUint16(d + 4, true);
      } else if (t === 'ANMF') {
        var ff = dv.getUint8(d + 15);
        info.frames.push({ x: u24(dv, d) * 2, y: u24(dv, d + 3) * 2, w: u24(dv, d + 6) + 1, h: u24(dv, d + 9) + 1, dur: u24(dv, d + 12), blend: !(ff & 2), dispose: !!(ff & 1) });
        var p = d + 16, end = Math.min(d + s, len);
        while (p + 8 <= end) {
          var st = readTag(dv, p), ss = dv.getUint32(p + 4, true);
          if (st === 'VP8 ') info.lossy = true;
          else if (st === 'VP8L') info.lossless = true;
          else if (st === 'ALPH') info.hasAlpha = true;
          p += 8 + ss + (ss & 1);
        }
      } else if (t === 'VP8 ') {
        info.lossy = true;
        if (!info.width) { info.width = dv.getUint16(d + 6, true) & 0x3fff; info.height = dv.getUint16(d + 8, true) & 0x3fff; }
      } else if (t === 'VP8L') {
        info.lossless = true;
        var bits = dv.getUint32(d + 1, true);
        if (!info.width) { info.width = (bits & 0x3fff) + 1; info.height = ((bits >>> 14) & 0x3fff) + 1; }
        if ((bits >>> 28) & 1) info.hasAlpha = true;
      }
      o = d + s + (s & 1);
    }
    if (!info.frames.length) info.frames.push({ dur: 0 });
    return info;
  }

  function splitStaticWebP(buf) {
    var dv = new DataView(buf), len = buf.byteLength, bytes = new Uint8Array(buf);
    if (len < 20 || readTag(dv, 0) !== 'RIFF' || readTag(dv, 8) !== 'WEBP') throw new Error('The encoder did not return a WebP image');
    var parts = [], w = 0, h = 0, alpha = false, o = 12;
    while (o + 8 <= len) {
      var t = readTag(dv, o), s = dv.getUint32(o + 4, true), d = o + 8, total = 8 + s + (s & 1);
      if (t === 'VP8X') {
        alpha = !!(dv.getUint8(d) & 16); w = u24(dv, d + 4) + 1; h = u24(dv, d + 7) + 1;
      } else if (t === 'ALPH') {
        parts.push(bytes.subarray(o, Math.min(o + total, len))); alpha = true;
      } else if (t === 'VP8 ' || t === 'VP8L') {
        parts.push(bytes.subarray(o, Math.min(o + total, len)));
        if (t === 'VP8 ' && !w) { w = dv.getUint16(d + 6, true) & 0x3fff; h = dv.getUint16(d + 8, true) & 0x3fff; }
        if (t === 'VP8L') {
          var bits = dv.getUint32(d + 1, true);
          if (!w) { w = (bits & 0x3fff) + 1; h = ((bits >>> 14) & 0x3fff) + 1; }
          if ((bits >>> 28) & 1) alpha = true;
        }
      }
      o += total;
    }
    if (!parts.length) throw new Error('No image data in frame');
    return { parts: parts, w: w, h: h, alpha: alpha };
  }

  function u16le(v) { return [v & 255, (v >> 8) & 255]; }
  function u24le(v) { return [v & 255, (v >> 8) & 255, (v >> 16) & 255]; }
  function u32le(v) { return [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]; }
  function tagBytes(t) { return [t.charCodeAt(0), t.charCodeAt(1), t.charCodeAt(2), t.charCodeAt(3)]; }

  // frames: [{buf: ArrayBuffer of a static WebP, dur: ms, x, y, w, h}]. x and y must be even.
  function buildAnimatedWebP(frames, width, height, loop) {
    var anyAlpha = false, anmfs = [];
    frames.forEach(function (f) {
      var fw = f.w || width, fh = f.h || height, fx = f.x || 0, fy = f.y || 0;
      var sp = splitStaticWebP(f.buf);
      if (sp.w && (sp.w !== fw || sp.h !== fh)) throw new Error('Frame size mismatch');
      if (sp.alpha) anyAlpha = true;
      var padded = sp.parts.map(function (p) {
        if (p.length & 1) { var q = new Uint8Array(p.length + 1); q.set(p); return q; }
        return p;
      });
      var dataLen = 0;
      padded.forEach(function (p) { dataLen += p.length; });
      var head = new Uint8Array(24);
      head.set(tagBytes('ANMF'), 0);
      head.set(u32le(16 + dataLen), 4);
      head.set(u24le(fx >> 1), 8);
      head.set(u24le(fy >> 1), 11);
      head.set(u24le(fw - 1), 14);
      head.set(u24le(fh - 1), 17);
      head.set(u24le(Math.max(0, Math.min(0xffffff, Math.round(f.dur)))), 20);
      head[23] = 2;
      anmfs.push(head);
      padded.forEach(function (p) { anmfs.push(p); });
    });
    var vp8x = new Uint8Array(18);
    vp8x.set(tagBytes('VP8X'), 0); vp8x.set(u32le(10), 4);
    vp8x[8] = 2 | (anyAlpha ? 16 : 0);
    vp8x.set(u24le(width - 1), 12); vp8x.set(u24le(height - 1), 15);
    var anim = new Uint8Array(14);
    anim.set(tagBytes('ANIM'), 0); anim.set(u32le(6), 4);
    anim.set(u16le(loop || 0), 12);
    var total = 4 + vp8x.length + anim.length;
    anmfs.forEach(function (a) { total += a.length; });
    var out = new Uint8Array(8 + total);
    out.set(tagBytes('RIFF'), 0); out.set(u32le(total), 4); out.set(tagBytes('WEBP'), 8);
    var p = 12;
    out.set(vp8x, p); p += vp8x.length;
    out.set(anim, p); p += anim.length;
    anmfs.forEach(function (a) { out.set(a, p); p += a.length; });
    return out;
  }

  function changedRect(ref, cur, W, H, thr) {
    var T = 16, need = thr > 0 ? 2 : 1, x0 = W, y0 = H, x1 = 0, y1 = 0, any = false;
    for (var ty = 0; ty < H; ty += T) {
      var ye = Math.min(H, ty + T);
      for (var tx = 0; tx < W; tx += T) {
        var xe = Math.min(W, tx + T), c = 0;
        outer: for (var y = ty; y < ye; y++) {
          var i = (y * W + tx) * 4;
          for (var x = tx; x < xe; x++, i += 4) {
            var a1 = ref[i + 3], a2 = cur[i + 3], dd = a1 > a2 ? a1 - a2 : a2 - a1;
            if (a1 | a2) {
              var r = ref[i] - cur[i], g = ref[i + 1] - cur[i + 1], b = ref[i + 2] - cur[i + 2];
              if (r < 0) r = -r; if (g < 0) g = -g; if (b < 0) b = -b;
              if (r > dd) dd = r; if (g > dd) dd = g; if (b > dd) dd = b;
            }
            if (dd > thr && ++c >= need) break outer;
          }
        }
        if (c >= need) { any = true; if (tx < x0) x0 = tx; if (ty < y0) y0 = ty; if (xe > x1) x1 = xe; if (ye > y1) y1 = ye; }
      }
    }
    return any ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  /* ---------- GIF container ---------- */
  function parseGif(buf) {
    var u = new Uint8Array(buf);
    if (u.length < 13 || u[0] !== 0x47 || u[1] !== 0x49 || u[2] !== 0x46) throw new Error('Not a GIF file');
    var info = { gif: true, width: u[6] | (u[7] << 8), height: u[8] | (u[9] << 8), frames: [], loop: null }, p = 13, delay = 0;
    if (u[10] & 0x80) p += 3 * (1 << ((u[10] & 7) + 1));
    function skip() { while (p < u.length) { var s = u[p++]; if (!s) break; p += s; } }
    while (p < u.length) {
      var b = u[p++];
      if (b === 0x3B) break;
      if (b === 0x21) {
        var label = u[p++];
        if (label === 0xF9) delay = (u[p + 2] | (u[p + 3] << 8)) * 10;
        else if (label === 0xFF && u[p] === 11 && String.fromCharCode.apply(null, u.subarray(p + 1, p + 12)) === 'NETSCAPE2.0') info.loop = u[p + 14] | (u[p + 15] << 8);
        skip();
      } else if (b === 0x2C) {
        var pk = u[p + 8]; p += 9;
        if (pk & 0x80) p += 3 * (1 << ((pk & 7) + 1));
        p++; skip();
        info.frames.push({ dur: delay }); delay = 0;
      } else break;
    }
    return info;
  }
  function gifLoopText(loop) { return loop == null ? 'Once' : loop === 0 ? 'Forever' : (loop + 1) + 'x'; }

  function Bytes(n) { this.a = new Uint8Array(n || 65536); this.n = 0; }
  Bytes.prototype.grow = function (k) { if (this.n + k > this.a.length) { var x = new Uint8Array(Math.max(this.a.length * 2, this.n + k)); x.set(this.a.subarray(0, this.n)); this.a = x; } };
  Bytes.prototype.push = function (b) { if (this.n === this.a.length) this.grow(1); this.a[this.n++] = b; };
  Bytes.prototype.u16 = function (v) { this.push(v & 255); this.push((v >> 8) & 255); };
  Bytes.prototype.str = function (s) { for (var i = 0; i < s.length; i++) this.push(s.charCodeAt(i)); };
  Bytes.prototype.out = function () { return this.a.slice(0, this.n); };

  // GIF LZW. With `near` (a 256x256 table of acceptable substitutions), runs may continue through
  // a slightly different palette colour, which is how lossy GIF compression gets its savings.
  var lzFirst = new Int16Array(4096), lzSib = new Int16Array(4096), lzVal = new Uint8Array(4096);
  function gifLZW(idx, minSize, near, raw) {
    var clear = 1 << minSize, eoi = clear + 1, next = eoi + 1, size = minSize + 1, cur = 0, shift = 0;
    lzFirst.fill(-1);
    function emit(code) { cur |= code << shift; shift += size; while (shift >= 8) { raw.push(cur & 255); cur >>>= 8; shift -= 8; } }
    emit(clear);
    var code = idx[0], n = idx.length;
    for (var i = 1; i < n; i++) {
      var k = idx[i], c = lzFirst[code], found = -1, alt = -1;
      while (c !== -1) {
        var v = lzVal[c];
        if (v === k) { found = c; break; }
        if (alt < 0 && near && near[(k << 8) | v]) alt = c;
        c = lzSib[c];
      }
      if (found < 0) found = alt;
      if (found >= 0) { code = found; continue; }
      emit(code);
      if (next === 4096) { emit(clear); lzFirst.fill(-1); next = eoi + 1; size = minSize + 1; }
      else {
        if (next >= (1 << size)) size++;
        lzVal[next] = k; lzSib[next] = lzFirst[code]; lzFirst[code] = next; lzFirst[next] = -1; next++;
      }
      code = k;
    }
    emit(code); emit(eoi);
    if (shift > 0) raw.push(cur & 255);
  }
  function gifFrame(wr, minSize, rect, pix, delayCs, disposal, T, near) {
    wr.push(0x21); wr.push(0xF9); wr.push(4); wr.push((disposal << 2) | 1); wr.u16(delayCs); wr.push(T); wr.push(0);
    wr.push(0x2C); wr.u16(rect.x); wr.u16(rect.y); wr.u16(rect.w); wr.u16(rect.h); wr.push(0);
    wr.push(minSize);
    var raw = new Bytes(Math.max(1024, pix.length >> 1));
    gifLZW(pix, minSize, near, raw);
    wr.grow(raw.n + Math.ceil(raw.n / 255) + 1);
    for (var i = 0; i < raw.n; i += 255) {
      var m = Math.min(255, raw.n - i);
      wr.a[wr.n++] = m; wr.a.set(raw.a.subarray(i, i + m), wr.n); wr.n += m;
    }
    wr.push(0);
  }
  function nearestIndexer(pal) {
    var lut = new Int16Array(32768).fill(-1);
    return function (key) {
      var j = lut[key]; if (j >= 0) return j;
      var r = ((key >> 10) & 31) * 8 + 4, g = ((key >> 5) & 31) * 8 + 4, b = (key & 31) * 8 + 4, best = 0, bd = Infinity;
      for (var k = 0; k < pal.length; k++) { var dr = pal[k][0] - r, dg = pal[k][1] - g, db = pal[k][2] - b, dd = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (dd < bd) { bd = dd; best = k; } }
      return (lut[key] = best);
    };
  }
  // ImageData -> palette indices; alpha under 128 becomes the transparent index T.
  function makeIndexer(pal, T) {
    var near = nearestIndexer(pal);
    return function (img) {
      var s = img.data, o = new Uint8Array(img.width * img.height);
      for (var i = 0, j = 0; j < o.length; i += 4, j++) {
        o[j] = s[i + 3] < 128 ? T : near(((s[i] >> 3) << 10) | ((s[i + 1] >> 3) << 5) | (s[i + 2] >> 3));
      }
      return o;
    };
  }
  function sameTable(pal, thr) {
    var n = pal.length, t = new Uint8Array(65536);
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
      var dr = Math.abs(pal[a][0] - pal[b][0]), dg = Math.abs(pal[a][1] - pal[b][1]), db = Math.abs(pal[a][2] - pal[b][2]);
      if (Math.max(dr, dg, db) <= thr) t[(a << 8) | b] = 1;
    }
    return t;
  }
  function nearTable(pal, q) {
    if (q >= 100) return null;
    var tol = (100 - q) * 0.9, lim = tol * tol * 9, n = pal.length, t = new Uint8Array(65536);
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
      var dr = pal[a][0] - pal[b][0], dg = pal[a][1] - pal[b][1], db = pal[a][2] - pal[b][2];
      if (2 * dr * dr + 4 * dg * dg + 3 * db * db <= lim) t[(a << 8) | b] = 1;
    }
    return t;
  }
  function diffBox(ref, cur, W, H, T, same) {
    var x0 = W, y0 = H, x1 = -1, y1 = -1, clr = false, i = 0;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++, i++) {
      var a = ref[i], b = cur[i];
      if (a === b || same[(a << 8) | b]) continue;
      if (b === T) clr = true;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y;
    }
    return { any: x1 >= 0, clear: clr, r: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
  }

  var toastT = 0;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }

  /* ---------- UI kit ---------- */
  function fluidHover(host, selector, axis) {
    var hl = document.createElement('div'); hl.className = 'fh'; host.insertBefore(hl, host.firstChild);
    var active = null, visible = false;
    function place(el, snap) {
      var hr = host.getBoundingClientRect(), r = el.getBoundingClientRect();
      if (snap) hl.classList.add('snap');
      hl.style.width = r.width + 'px'; hl.style.height = r.height + 'px';
      hl.style.transform = 'translate(' + (r.left - hr.left - host.clientLeft + host.scrollLeft) + 'px,' + (r.top - hr.top - host.clientTop + host.scrollTop) + 'px)';
      if (snap) { void hl.offsetWidth; requestAnimationFrame(function () { hl.classList.remove('snap'); }); }
    }
    host.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      var items = host.querySelectorAll(selector), best = null, bd = Infinity;
      for (var i = 0; i < items.length; i++) {
        var it = items[i]; if (it.disabled || !it.offsetParent || it.getAttribute('aria-disabled') === 'true') continue;
        var r = it.getBoundingClientRect();
        var dx = axis === 'y' ? 0 : Math.max(r.left - e.clientX, 0, e.clientX - r.right);
        var dy = axis === 'x' ? 0 : Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
        if (dx + dy < bd) { bd = dx + dy; best = it; }
      }
      if (!best) { if (visible) { visible = false; active = null; hl.classList.remove('on'); } return; }
      if (best !== active) { place(best, !visible); active = best; }
      if (!visible) { visible = true; hl.classList.add('on'); }
    });
    host.addEventListener('pointerleave', function () { visible = false; active = null; hl.classList.remove('on'); });
  }
  var segs = [];
  function initSeg(seg, onSelect) {
    var th = document.createElement('div'); th.className = 'thumb'; seg.insertBefore(th, seg.firstChild);
    fluidHover(seg, 'button', 'x');
    var api = {
      el: seg,
      sync: function (instant) {
        var b = seg.querySelector('button[aria-pressed="true"]');
        if (!b || !b.offsetParent) { th.classList.remove('on'); return; }
        if (instant) th.style.transition = 'none';
        th.style.width = b.offsetWidth + 'px'; th.style.transform = 'translateX(' + b.offsetLeft + 'px)';
        th.classList.add('on');
        if (instant) { void th.offsetWidth; th.style.transition = ''; }
      },
      set: function (v, instant) {
        seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(v != null && x.dataset.v === String(v))); });
        api.sync(instant);
      },
      get: function () { var b = seg.querySelector('button[aria-pressed="true"]'); return b ? b.dataset.v : null; }
    };
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || !seg.contains(b) || b.disabled) return;
      api.set(b.dataset.v); if (onSelect) onSelect(b.dataset.v);
    });
    segs.push(api);
    return api;
  }
  window.addEventListener('resize', function () { segs.forEach(function (s) { s.sync(true); }); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { segs.forEach(function (s) { s.sync(true); }); });
  function paintRange(el) {
    var min = Number(el.min) || 0, max = Number(el.max) || 100, v = Number(el.value);
    el.style.setProperty('--p', ((v - min) / (max - min || 1) * 100) + '%');
  }
  function paintAllRanges() { document.querySelectorAll('input[type="range"]').forEach(paintRange); }
  document.addEventListener('input', function (e) { if (e.target.type === 'range') paintRange(e.target); });

  /* ---------- player ---------- */
  var stage = $('stage'), pc = $('pc'), pctx = pc.getContext('2d'), nativeImg = $('nativeImg'), strip = $('strip');
  var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>';
  $('bPlay').innerHTML = ICON_PLAY;
  var pl = { n: 0, index: 0, durs: [], starts: [], total: 0, playing: false, speed: 1, loop: true, decoder: null, frames: new Map(), pending: new Map(),
    maxCache: 64, preloaded: false, token: 0, raf: 0, last: 0, acc: 0, dursFromDecoder: false, mode: 'none', nativeUrl: null, zoom: 'fit', w: 0, h: 0 };
  var decOk = {};
  function decoderOk(type) {
    if (decOk[type] != null) return Promise.resolve(decOk[type]);
    if (!('ImageDecoder' in window)) { decOk[type] = false; return Promise.resolve(false); }
    return Promise.resolve(window.ImageDecoder.isTypeSupported(type)).then(function (ok) { decOk[type] = !!ok; return !!ok; }, function () { decOk[type] = false; return false; });
  }
  function disposeFrames() {
    pl.frames.forEach(function (b) { try { b.close(); } catch (e) {} });
    pl.frames.clear(); pl.pending.clear();
    if (pl.decoder) { try { pl.decoder.close(); } catch (e) {} pl.decoder = null; }
    if (pl.nativeUrl) { URL.revokeObjectURL(pl.nativeUrl); pl.nativeUrl = null; }
  }
  function stageMsg(text, isErr) {
    var m = $('stageMsg');
    if (!text) { m.hidden = true; return; }
    m.hidden = false; m.className = 'msg' + (isErr ? ' err' : '');
    m.innerHTML = ''; var s = document.createElement('span'); s.textContent = text; m.appendChild(s);
  }
  function chip(text) { var c = $('chip'); if (!text) { c.hidden = true; return; } c.hidden = false; c.textContent = text; }
  function recalcTiming() { var acc = 0; pl.starts = pl.durs.map(function (d) { var s = acc; acc += d || 0; return s; }); pl.total = acc; }
  function setControls(on) { ['bPrev', 'bPlay', 'bNext'].forEach(function (id) { $(id).disabled = !on; }); }

  function getFrame(i) {
    if (pl.frames.has(i)) { var b = pl.frames.get(i); pl.frames.delete(i); pl.frames.set(i, b); return Promise.resolve(b); }
    if (pl.pending.has(i)) return pl.pending.get(i);
    var dec = pl.decoder, token = pl.token;
    if (!dec) return Promise.resolve(null);
    var p = dec.decode({ frameIndex: i }).then(function (r) {
      return createImageBitmap(r.image).then(function (bm) {
        if (pl.dursFromDecoder && r.image.duration != null) pl.durs[i] = Math.max(1, Math.round(r.image.duration / 1000));
        r.image.close();
        if (token !== pl.token) { bm.close(); return null; }
        pl.frames.set(i, bm);
        while (pl.frames.size > pl.maxCache) { var k = pl.frames.keys().next().value; pl.frames.get(k).close(); pl.frames.delete(k); }
        return bm;
      });
    });
    pl.pending.set(i, p);
    var clean = function () { if (pl.pending.get(i) === p) pl.pending.delete(i); };
    p.then(clean, clean);
    return p;
  }
  function paint(bm) { try { pctx.clearRect(0, 0, pc.width, pc.height); pctx.drawImage(bm, 0, 0); } catch (e) {} }
  function render(i) {
    pl.index = i;
    var bm = pl.frames.get(i);
    if (bm) paint(bm); else getFrame(i).then(function (b) { if (b && pl.index === i) paint(b); }, function () {});
    if (!pl.preloaded && pl.n > 1) getFrame((i + 1) % pl.n).catch(function () {});
    updateReadout();
  }
  function updateReadout() {
    var n = pl.n, i = pl.index;
    $('frameLbl').textContent = n > 1 ? 'Frame ' + (i + 1) + ' / ' + n : n === 1 ? 'Still image' : '-';
    $('timeLbl').textContent = n > 1 ? fmtMs(pl.starts[i] || 0) + ' of ' + fmtMs(pl.total) + ' · ' + fmtMs(pl.durs[i] || 0) : '';
    strip.setAttribute('aria-valuemax', String(Math.max(1, n))); strip.setAttribute('aria-valuenow', String(i + 1));
    drawStrip();
  }
  function dur(i) { return Math.max(10, pl.durs[i] || 0); }
  function tick(ts) {
    pl.raf = 0;
    if (!pl.playing) return;
    var dt = Math.min(ts - pl.last, 100); pl.last = ts;
    pl.acc += dt * pl.speed;
    var guard = 0, changed = false, idx = pl.index;
    while (pl.acc >= dur(idx) && guard++ < pl.n + 1) {
      pl.acc -= dur(idx);
      var next = idx + 1;
      if (next >= pl.n) {
        if (pl.loop) next = 0;
        else { pl.playing = false; pl.acc = 0; idx = pl.n - 1; changed = true; setPlayIcon(); break; }
      }
      idx = next; changed = true;
    }
    if (changed) render(idx);
    if (pl.playing) pl.raf = requestAnimationFrame(tick);
  }
  function setPlayIcon() { var b = $('bPlay'); b.innerHTML = pl.playing ? ICON_PAUSE : ICON_PLAY; b.setAttribute('aria-label', pl.playing ? 'Pause' : 'Play'); }
  function play() {
    if (pl.n < 2 || !pl.decoder || pl.playing) return;
    if (!pl.loop && pl.index >= pl.n - 1) render(0);
    pl.playing = true; pl.last = performance.now(); pl.acc = 0; setPlayIcon();
    pl.raf = requestAnimationFrame(tick);
  }
  function pause() { if (!pl.playing) return; pl.playing = false; if (pl.raf) cancelAnimationFrame(pl.raf); pl.raf = 0; setPlayIcon(); }
  function toggle() { if (pl.playing) pause(); else play(); }
  function step(d) { if (pl.n < 2 || !pl.decoder) return; pause(); render((pl.index + d + pl.n) % pl.n); }
  function jump(i) { if (pl.n < 1 || !pl.decoder) return; pause(); render(Math.max(0, Math.min(pl.n - 1, i))); }

  var pvSeg = initSeg($('pvSeg'), function (v) { applyZoom(v); });
  function applyZoom(z) {
    z = String(z); pl.zoom = z;
    var px = z.indexOf('px:') === 0 ? Number(z.slice(3)) : 0;
    [pc, nativeImg].forEach(function (el) { el.classList.remove('fit'); el.style.width = ''; el.style.height = ''; el.style.imageRendering = 'auto'; });
    if (z === 'fit') { pc.classList.add('fit'); nativeImg.classList.add('fit'); }
    else if (px) { [pc, nativeImg].forEach(function (el) { el.style.width = px + 'px'; el.style.height = 'auto'; }); }
    else {
      var k = Number(z);
      if (pl.w) [pc, nativeImg].forEach(function (el) { el.style.width = (pl.w * k) + 'px'; el.style.height = (pl.h * k) + 'px'; });
      if (k > 1) { pc.style.imageRendering = 'pixelated'; nativeImg.style.imageRendering = 'pixelated'; }
    }
    var match = $('pvSeg').querySelector('button[data-v="' + z + '"]');
    pvSeg.set(match ? z : null);
    if (document.activeElement !== $('pvPx')) $('pvPx').value = px && !match ? px : '';
  }
  $('pvPx').addEventListener('input', function (e) { var n = Math.round(Number(e.target.value)); if (n >= 4 && n <= 4000) applyZoom('px:' + n); });

  function drawStrip() {
    var c = strip, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    var dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    var g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    var cs = getComputedStyle(document.documentElement), col = function (k) { return cs.getPropertyValue(k).trim(); };
    var n = pl.n;
    if (!n) { g.fillStyle = col('--line'); g.fillRect(0, h / 2 - 1, w, 2); return; }
    var durs = pl.durs.map(function (d) { return d || 1; }), total = durs.reduce(function (a, b) { return a + b; }, 0) || 1;
    var maxD = Math.max.apply(null, durs), x = 0, gap = n > 90 ? 0 : 1;
    for (var i = 0; i < n; i++) {
      var dw = durs[i] / total * w, bh = h * (0.4 + 0.6 * (durs[i] / maxD));
      g.fillStyle = i === pl.index ? col('--accent') : (i % 2 ? col('--strip-2') : col('--strip'));
      g.fillRect(x, h - bh, Math.max(0.5, dw - gap), bh);
      x += dw;
    }
  }
  function frameAtX(clientX) {
    var r = strip.getBoundingClientRect(), t = (clientX - r.left) / r.width * pl.total, i = 0;
    for (var k = 0; k < pl.n; k++) { if (pl.starts[k] <= t) i = k; else break; }
    return i;
  }
  var scrubbing = false;
  strip.addEventListener('pointerdown', function (e) { if (pl.n < 2 || !pl.decoder) return; scrubbing = true; strip.setPointerCapture(e.pointerId); jump(frameAtX(e.clientX)); });
  strip.addEventListener('pointermove', function (e) { if (scrubbing) jump(frameAtX(e.clientX)); });
  strip.addEventListener('pointerup', function () { scrubbing = false; });
  strip.addEventListener('pointercancel', function () { scrubbing = false; });
  strip.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); step(1); }
    else if (e.key === 'Home') { e.preventDefault(); jump(0); }
    else if (e.key === 'End') { e.preventDefault(); jump(pl.n - 1); }
  });
  window.addEventListener('resize', drawStrip);
  new MutationObserver(drawStrip).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  if (window.matchMedia) { var mq = window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', drawStrip); }

  function playerClear(msg) {
    pl.token++; pause(); disposeFrames();
    pl.n = 0; pl.durs = []; recalcTiming(); pl.mode = 'none';
    pc.hidden = true; nativeImg.hidden = true; $('nativeNote').hidden = true; chip(null); setControls(false);
    stageMsg(msg || 'Convert to see the result here.'); updateReadout();
  }
  function playerLoad(buf, type) {
    var token = ++pl.token;
    pause(); disposeFrames(); chip(null);
    var durs = [];
    try {
      if (type === 'image/webp') durs = parseWebP(buf).frames.map(function (f) { return f.dur || 0; });
      else if (type === 'image/gif') durs = parseGif(buf).frames.map(function (f) { return f.dur > 10 ? f.dur : 100; });
    } catch (e) { durs = []; }
    pl.n = durs.length; pl.durs = durs; pl.index = 0; pl.preloaded = false; pl.dursFromDecoder = !durs.length; recalcTiming();
    setControls(false); $('nativeNote').hidden = true; nativeImg.hidden = true; pc.hidden = true;
    stageMsg('Decoding'); updateReadout();
    return decoderOk(type).then(function (ok) {
      if (token !== pl.token) return;
      if (!ok) {
        pl.mode = 'native'; pl.nativeUrl = URL.createObjectURL(new Blob([buf], { type: type }));
        nativeImg.onload = function () { pl.w = nativeImg.naturalWidth; pl.h = nativeImg.naturalHeight; applyZoom(pl.zoom); };
        nativeImg.src = pl.nativeUrl; nativeImg.hidden = false; stageMsg(null); $('nativeNote').hidden = false; return;
      }
      pl.mode = 'decoder';
      var dec = new window.ImageDecoder({ data: buf.slice(0), type: type }); pl.decoder = dec;
      return dec.tracks.ready.then(function () { return dec.completed; }).then(function () {
        if (token !== pl.token) return;
        var n = dec.tracks.selectedTrack.frameCount || pl.n || 1;
        if (n !== pl.n) { pl.n = n; pl.durs = new Array(n).fill(0); pl.dursFromDecoder = true; recalcTiming(); }
        return getFrame(0);
      }).then(function (first) {
        if (token !== pl.token || !first) return;
        pc.width = first.width; pc.height = first.height; pl.w = first.width; pl.h = first.height;
        pl.maxCache = Math.max(8, Math.floor(384e6 / (first.width * first.height * 4)));
        pc.hidden = false; stageMsg(null); applyZoom(pl.zoom);
        render(0); setControls(pl.n > 1);
        if (pl.n > pl.maxCache) { chip('Large file: frames decode as they play'); return finish(token); }
        var chain = Promise.resolve();
        for (var i = 1; i < pl.n; i++) (function (k) { chain = chain.then(function () { if (token !== pl.token) return; if (pl.n > 40) chip('Decoding ' + (k + 1) + ' / ' + pl.n); return getFrame(k); }); })(i);
        return chain.then(function () { if (token !== pl.token) return; pl.preloaded = true; chip(null); return finish(token); });
      });
    }).catch(function () { if (token !== pl.token) return; stageMsg('This browser could not decode that file.', true); setControls(false); });
  }
  function finish(token) {
    if (token !== pl.token) return;
    if (pl.dursFromDecoder) { recalcTiming(); updateReadout(); }
    if (pl.n > 1 && !reduceMotion) play();
  }

  $('bPlay').addEventListener('click', toggle);
  $('bPrev').addEventListener('click', function () { step(-1); });
  $('bNext').addEventListener('click', function () { step(1); });
  $('loopChk').addEventListener('change', function (e) { pl.loop = e.target.checked; });
  initSeg($('speedSeg'), function (v) { pl.speed = Number(v); });
  var bgSeg = initSeg($('bgSeg'), function (v) { stage.style.background = ''; stage.dataset.bg = v; });
  $('bgColor').addEventListener('input', function (e) { bgSeg.set(null); stage.dataset.bg = 'custom'; stage.style.background = e.target.value; });

  /* ---------- source ---------- */
  var MAX_FRAMES = 900, CACHE_BYTES = 400e6, MAX_PASSES = 7, MAX_PX = 4096;
  var LOTTIE_SRC = 'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie.min.js';
  var video = $('srcVideo');
  var cv = { file: null, kind: null, url: null, dur: 0, w: 0, h: 0, imgBuf: null, imgType: '', imgFrames: 0, imgDurs: null, srcInfo: null,
    lottieText: '', lottieFr: 0, lottieFrames: 0, preview: null, running: false, cancel: false, dl: null, loadToken: 0 };
  var sizeMode = 'pct', pxW = 0;
  var versions = [], selId = null, vSeq = 0;

  var KIND_LABEL = { video: 'Convert', image: 'Compress', lottie: 'Lottie' };
  function srcStatus(msg, cls) { var s = $('srcStatus'); s.hidden = !msg; s.textContent = msg || ''; s.className = 'hint' + (cls ? ' ' + cls : ''); }
  function setSrcKv(rows) {
    var kv = $('srcKv'); kv.innerHTML = '';
    rows.forEach(function (r) { var dt = document.createElement('dt'); dt.textContent = r[0]; var dd = document.createElement('dd'); dd.textContent = r[1]; kv.appendChild(dt); kv.appendChild(dd); });
  }
  function showLoaded(name, tag) {
    $('cvDrop').hidden = true; $('srcLoaded').hidden = false;
    $('srcName').textContent = name; $('srcTag').textContent = tag; $('srcKindTxt').textContent = KIND_LABEL[cv.kind] || ''; $('srcKindTxt').hidden = false;
    if (cv.kind !== 'lottie' && sizeMode === 'px' && pxW > cv.w) { sizeMode = 'pct'; sR.value = 100; }
    $('step1').dataset.done = 'true'; $('cvOpen').hidden = false;
  }
  function resetSource() {
    if (cv.url) { URL.revokeObjectURL(cv.url); cv.url = null; }
    if (cv.preview) { try { cv.preview.destroy(); } catch (e) {} cv.preview = null; }
    $('srcLottie').innerHTML = ''; $('srcLottie').hidden = true; $('srcImg').hidden = true; $('srcImg').removeAttribute('src');
    video.pause(); video.removeAttribute('src'); video.load(); video.hidden = true;
    $('srcLoaded').hidden = true; $('cvDrop').hidden = false; $('keepTimingRow').hidden = true; $('srcKindTxt').textContent = ''; $('srcKindTxt').hidden = true;
    srcStatus(null); $('step1').dataset.done = 'false'; $('cvOpen').hidden = true; $('step2').dataset.done = 'false';
    cv.kind = null; cv.file = null; cv.imgBuf = null; cv.lottieText = ''; cv.srcInfo = null; cv.w = cv.h = 0; cv.dur = 0;
    clearVersions();
    $('runBtn').disabled = true;
    updateEstimate();
  }
  function startLoading(label) { resetSource(); $('cvDrop').hidden = true; srcStatus(label); return ++cv.loadToken; }
  function loadFailed(token, err, fallback) {
    if (token !== cv.loadToken) return;
    resetSource(); srcStatus((err && err.message) || fallback, 'err');
  }

  function fixDuration(v) {
    return new Promise(function (res) {
      var done = function () { v.removeEventListener('timeupdate', done); try { v.currentTime = 0; } catch (e) {} res(); };
      v.addEventListener('timeupdate', done);
      try { v.currentTime = 1e7; } catch (e) {}
      setTimeout(done, 3000);
    });
  }
  function loadVideo(file) {
    if (cv.running) return;
    var token = startLoading('Reading video');
    cv.file = file; cv.kind = 'video'; cv.url = URL.createObjectURL(file);
    video.onerror = function () { loadFailed(token, null, 'This browser cannot read that video.'); };
    video.onloadedmetadata = function () {
      var ready = isFinite(video.duration) ? Promise.resolve() : fixDuration(video);
      ready.then(function () {
        if (token !== cv.loadToken) return;
        cv.dur = video.duration; cv.w = video.videoWidth; cv.h = video.videoHeight;
        if (!isFinite(cv.dur) || !cv.w) { loadFailed(token, null, 'Could not read the length of this video.'); return; }
        video.hidden = false; showLoaded(file.name, 'WebM');
        setSrcKv([['File size', fmtBytes(file.size)], ['Dimensions', cv.w + ' x ' + cv.h + ' px'], ['Duration', cv.dur.toFixed(2) + ' s']]);
        srcStatus(null); $('runBtn').disabled = false; updateEstimate();
        playerClear('Convert to see the result here.');
      });
    };
    video.src = cv.url;
  }

  function frameMs(us, isGif) { var ms = us == null ? 100 : us / 1000; if (isGif && ms <= 10) ms = 100; return Math.max(1, Math.round(ms)); }
  async function loadImage(file, opts) {
    if (cv.running) return;
    var token = startLoading('Reading frames');
    var isGif = /gif$/i.test(file.type) || /\.gif$/i.test(file.name), type = isGif ? 'image/gif' : 'image/webp';
    try {
      if (!(await decoderOk(type))) throw new Error('Compressing animated images needs WebCodecs. Open this page in Chrome or Edge.');
      var buf = await file.arrayBuffer();
      var dec = new window.ImageDecoder({ data: buf.slice(0), type: type }), n, durs = [], w = 0, h = 0;
      try {
        await dec.tracks.ready; await dec.completed;
        n = dec.tracks.selectedTrack.frameCount;
        for (var i = 0; i < n; i++) {
          var r = await dec.decode({ frameIndex: i });
          if (!i) { w = r.image.displayWidth; h = r.image.displayHeight; }
          durs.push(frameMs(r.image.duration, isGif)); r.image.close();
          if (token !== cv.loadToken) return;
        }
      } finally { dec.close(); }
      if (token !== cv.loadToken) return;
      cv.file = file; cv.kind = 'image'; cv.imgBuf = buf; cv.imgType = type; cv.imgFrames = n; cv.imgDurs = durs;
      cv.w = w; cv.h = h; cv.dur = durs.reduce(function (a, b) { return a + b; }, 0) / 1000;
      var info = null; try { info = isGif ? parseGif(buf) : parseWebP(buf); } catch (e) {}
      cv.srcInfo = info;
      cv.url = URL.createObjectURL(file); $('srcImg').src = cv.url; $('srcImg').hidden = false;
      showLoaded(file.name, isGif ? 'GIF' : 'WebP');
      setFormat(isGif ? 'gif' : 'webp');
      $('keepTimingTxt').textContent = 'Keep original frame timing'; $('keepTimingRow').hidden = false;
      var rows = [['File size', fmtBytes(file.size)], ['Dimensions', w + ' x ' + h + ' px'], ['Frames', String(n)], ['Duration', cv.dur.toFixed(2) + ' s']];
      if (info && info.gif) rows.push(['Loop', gifLoopText(info.loop)]);
      else if (info) rows.push(['Compression', info.lossy && info.lossless ? 'Mixed' : info.lossless ? 'Lossless' : 'Lossy'], ['Alpha', info.hasAlpha ? 'Yes' : 'No']);
      setSrcKv(rows); srcStatus(opts && opts.note ? opts.note : null);
      $('runBtn').disabled = false; updateEstimate();
      addVersion({ isSource: true, blob: new Blob([buf], { type: type }), type: type, size: file.size, w: w, h: h, written: n, src: n, totalMs: Math.round(cv.dur * 1000), info: info });
    } catch (err) { loadFailed(token, err, 'Could not read that image.'); }
  }

  var lottieP = null;
  function getLottie() {
    if (window.lottie && window.lottie.loadAnimation) return Promise.resolve(window.lottie);
    if (!lottieP) lottieP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = LOTTIE_SRC; s.async = true;
      s.onload = function () { if (window.lottie && window.lottie.loadAnimation) res(window.lottie); else { lottieP = null; rej(new Error('The Lottie player did not start.')); } };
      s.onerror = function () { lottieP = null; s.remove(); rej(new Error('Could not load the Lottie player. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
    return lottieP;
  }
  async function unzip(buf) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('This .lottie file is not a valid archive.');
    var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), files = {}, td = new TextDecoder();
    for (var i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      var nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      var start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      files[name] = { method: method, data: u8.subarray(start, start + csize) };
      p += 46 + nlen + xlen + clen;
    }
    return {
      names: Object.keys(files),
      read: async function (nm) {
        var f = files[nm];
        if (f.method === 0) return f.data;
        if (f.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack that .lottie file.');
        return new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      }
    };
  }
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function mimeOf(name) { var ext = (name.split('.').pop() || '').toLowerCase(); return ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png'; }
  async function readDotLottie(buf) {
    var z = await unzip(buf), td = new TextDecoder(), anim = null;
    if (z.names.indexOf('manifest.json') >= 0) {
      try {
        var man = JSON.parse(td.decode(await z.read('manifest.json'))), id = man.animations && man.animations[0] && man.animations[0].id;
        if (id) anim = z.names.find(function (nm) { return nm === 'animations/' + id + '.json' || nm === 'a/' + id + '.json'; }) || null;
      } catch (e) {}
    }
    if (!anim) anim = z.names.find(function (nm) { return /^(animations|a)\/[^/]+\.json$/.test(nm); });
    if (!anim) throw new Error('No animation found inside this .lottie file.');
    var data = JSON.parse(td.decode(await z.read(anim))), assets = data.assets || [];
    for (var i = 0; i < assets.length; i++) {
      var a = assets[i];
      if (!a.p || a.layers || /^data:/.test(a.p)) continue;
      var key = z.names.find(function (nm) { return /^(images|i)\//.test(nm) && nm.split('/').pop() === a.p; });
      if (key) { a.p = 'data:' + mimeOf(key) + ';base64,' + b64(await z.read(key)); a.u = ''; a.e = 1; }
    }
    return data;
  }
  function isZip(buf) { var u = new Uint8Array(buf, 0, Math.min(4, buf.byteLength)); return u[0] === 0x50 && u[1] === 0x4b; }
  function canvasAnim(L, g) {
    return L.loadAnimation({ renderer: 'canvas', loop: false, autoplay: false, animationData: JSON.parse(cv.lottieText),
      rendererSettings: { context: g, clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' } });
  }
  function waitLoaded(anim) {
    return new Promise(function (res) {
      if (anim.isLoaded) { res(); return; }
      var t = 0, fin = function () { clearTimeout(t); res(); };
      anim.addEventListener('DOMLoaded', fin); t = setTimeout(fin, 8000);
    });
  }
  async function loadLottie(file) {
    if (cv.running) return;
    var token = startLoading('Reading animation');
    try {
      var buf = await file.arrayBuffer(), data;
      if (/\.lottie$/i.test(file.name) || isZip(buf)) data = await readDotLottie(buf);
      else { try { data = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { throw new Error('This file is not valid JSON.'); } }
      if (!data || !data.layers || !data.w || !data.h || !data.fr || data.op == null) throw new Error('This file is not a Lottie animation.');
      var missing = (data.assets || []).filter(function (a) { return a.p && !a.layers && !/^data:/.test(a.p); }).length;
      var L = await getLottie();
      if (token !== cv.loadToken) return;
      cv.file = file; cv.kind = 'lottie'; cv.lottieText = JSON.stringify(data);
      cv.w = Math.round(data.w); cv.h = Math.round(data.h); cv.lottieFr = data.fr;
      cv.lottieFrames = Math.max(1, Math.round(data.op - (data.ip || 0))); cv.dur = cv.lottieFrames / data.fr;
      $('srcLottie').hidden = false; showLoaded(file.name, /\.lottie$/i.test(file.name) ? 'dotLottie' : 'Lottie');
      cv.preview = L.loadAnimation({ container: $('srcLottie'), renderer: 'svg', loop: true, autoplay: !reduceMotion, animationData: JSON.parse(cv.lottieText) });
      var fr = Math.round(data.fr * 100) / 100;
      $('keepTimingTxt').textContent = 'Keep original frame rate (' + fr + ' fps)'; $('keepTimingRow').hidden = false;
      tR.value = 0; paintRange(tR);
      setSrcKv([['File size', fmtBytes(file.size)], ['Canvas', cv.w + ' x ' + cv.h + ' px'], ['Frames', cv.lottieFrames + ' at ' + fr + ' fps'], ['Duration', cv.dur.toFixed(2) + ' s']]);
      srcStatus(missing ? missing + ' image(s) are linked as separate files and cannot be loaded here. Export as .lottie, or JSON with embedded images.' : 'Vector source: any width stays sharp, and the change threshold is set to 0%.', missing ? 'warn' : '');
      $('runBtn').disabled = false; updateEstimate();
      playerClear('Convert to see the result here.');
    } catch (err) { loadFailed(token, err, 'Could not read that Lottie file.'); }
  }

  function handleFile(file) {
    if (!file) return;
    if (cv.running) { toast('Wait for the current conversion to finish, or cancel it.'); return; }
    var n = file.name || '', t = file.type || '';
    if (/\.(json|lottie)$/i.test(n) || t === 'application/json') loadLottie(file);
    else if (t.indexOf('video/') === 0 || /\.(webm|mp4|mov|mkv)$/i.test(n)) loadVideo(file);
    else if (t === 'image/gif' || t === 'image/webp' || /\.(gif|webp)$/i.test(n)) loadImage(file);
    else toast('Use a .webm, .json, .lottie, .webp or .gif file.');
  }

  // Sample: a bouncing ball drawn here and packed as an animated WebP.
  async function makeSample() {
    var W = 160, H = 160, n = 24, c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d'), frames = [];
    for (var i = 0; i < n; i++) {
      var s = Math.sin(Math.PI * i / n), y = 118 - 88 * s, low = s < 0.12, sx = low ? 1.22 : 1, sy = low ? 0.8 : 1;
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(0,0,0,' + (0.28 - 0.18 * s).toFixed(3) + ')';
      g.beginPath(); g.ellipse(80, 144, 26 - 12 * s, 5 - 2 * s, 0, 0, Math.PI * 2); g.fill();
      var gr = g.createRadialGradient(72, y - 8, 3, 80, y, 24);
      gr.addColorStop(0, '#ffd27a'); gr.addColorStop(0.55, '#ff7a3d'); gr.addColorStop(1, '#d9422b');
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(80, y + (low ? 4 : 0), 22 * sx, 22 * sy, 0, 0, Math.PI * 2); g.fill();
      var b = await encodeCanvas(c, 0.9);
      if (!b || b.type !== 'image/webp') throw new Error('This browser cannot draw the WebP sample. Use Chrome, Edge or Firefox.');
      frames.push({ buf: await b.arrayBuffer(), dur: 42 });
    }
    return new File([buildAnimatedWebP(frames, W, H, 0)], 'bouncing-ball.webp', { type: 'image/webp' });
  }

  $('cvOpen').addEventListener('click', function () { $('cvIn').click(); });
  $('cvPick').addEventListener('click', function (e) { e.stopPropagation(); $('cvIn').click(); });
  $('cvDrop').addEventListener('click', function (e) { if (!e.target.closest('button')) $('cvIn').click(); });
  $('cvIn').addEventListener('change', function (e) { handleFile(e.target.files[0]); e.target.value = ''; });
  $('sampleBtn').addEventListener('click', function (e) {
    e.stopPropagation();
    makeSample().then(function (f) { loadImage(f); }, function (err) { toast((err && err.message) || 'Could not make the sample.'); });
  });

  var dragDepth = 0;
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
  window.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', function (e) { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', function (e) { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); if (currentView() === 'compare') addFiles(e.dataTransfer.files); else handleFile(e.dataTransfer.files[0]); });

  /* ---------- settings ---------- */
  var qR = $('qRange'), sR = $('sRange'), fR = $('fRange'), tR = $('tRange');
  var FMT_HINT = {
    webp: 'Animated WebP: full color, smooth alpha, the smallest files. Works in modern apps and browsers.',
    gif: 'Animated GIF: one shared palette of up to 255 colors plus on/off transparency. Bigger than WebP, but plays everywhere.'
  };
  var MODE_HINT = {
    webp: 'Smallest tries lossy and lossless on every frame and keeps the smaller one. Best for flat art and Lottie, about twice as slow.',
    gif: 'Lossy lets the GIF compressor reuse runs of nearby palette colors, like gifsicle --lossy. Lower quality allows more color drift. Lossless keeps every palette pixel exact. Smallest is WebP only.'
  };
  var COLORS_HINT = {
    webp: 'One palette shared by every frame. Big savings with Lossless or Smallest. Few colors show banding on gradients.',
    gif: 'One palette shared by every frame. Keep all means 255 colors plus transparency, the GIF maximum. Fewer colors make smaller files.'
  };
  var fmtSeg = initSeg($('fmtSeg'), function () { clearPreset(); updateEstimate(); });
  function setFormat(f) { fmtSeg.set(f); updateEstimate(); }
  var modeSeg = initSeg($('modeSeg'), function () { clearPreset(); updateEstimate(); });
  var wChips = initSeg($('wChips'), function (v) { sizeMode = 'px'; pxW = Number(v); clearPreset(); updateEstimate(); });
  fluidHover($('presets'), 'button', 'xy');
  function maxScale() { return cv.kind === 'lottie' && cv.w ? Math.max(200, Math.ceil(2048 / cv.w * 100)) : 100; }
  function params() {
    var fmt = fmtSeg.get() || 'webp', mode = modeSeg.get() || 'lossy';
    if (fmt === 'gif' && mode === 'mixed') mode = 'lossy';
    return {
      fmt: fmt, q: Number(qR.value), f: Number(fR.value), t: Number(tR.value),
      keep: (cv.kind === 'image' || cv.kind === 'lottie') && $('keepTiming').checked,
      merge: $('optMerge').checked, delta: $('optDelta').checked,
      mode: mode, colors: Number($('colorsSel').value) || 0,
      target: $('optTarget').checked ? Math.max(1, Number($('targetKB').value) || 0) * 1024 : 0,
      loop: $('cvLoop').checked
    };
  }
  function outDims() {
    if (!cv.w) return { w: 1, h: 1 };
    var w = sizeMode === 'px' && pxW ? Math.min(pxW, MAX_PX) : Math.round(cv.w * Number(sR.value) / 100);
    w = Math.max(1, w);
    return { w: w, h: Math.max(1, Math.round(cv.h * w / cv.w)) };
  }
  function wantFrames(p) {
    if (p.keep && cv.kind === 'image') return cv.imgFrames;
    if (p.keep && cv.kind === 'lottie') return cv.lottieFrames;
    return Math.max(1, Math.floor(cv.dur * p.f));
  }
  function frameCount(p) { return Math.min(MAX_FRAMES, wantFrames(p)); }
  function snapshot() {
    return { fmt: fmtSeg.get(), q: qR.value, s: sR.value, sizeMode: sizeMode, pxW: pxW, f: fR.value, keep: $('keepTiming').checked, merge: $('optMerge').checked, delta: $('optDelta').checked,
      t: tR.value, mode: modeSeg.get(), colors: $('colorsSel').value, target: $('optTarget').checked, targetKB: $('targetKB').value, loop: $('cvLoop').checked };
  }
  function applySnapshot(s) {
    fmtSeg.set(s.fmt || 'webp');
    qR.value = s.q; sR.value = s.s; sizeMode = s.sizeMode; pxW = s.pxW; fR.value = s.f; $('keepTiming').checked = s.keep;
    $('optMerge').checked = s.merge; $('optDelta').checked = s.delta; tR.value = s.t; modeSeg.set(s.mode); $('colorsSel').value = s.colors;
    $('optTarget').checked = s.target; $('targetKB').value = s.targetKB; $('cvLoop').checked = s.loop;
    clearPreset(); updateEstimate();
  }

  function updateEstimate() {
    var gif = (fmtSeg.get() || 'webp') === 'gif';
    if (gif && modeSeg.get() === 'mixed') modeSeg.set('lossy');
    $('modeSeg').querySelectorAll('button').forEach(function (b) { b.disabled = cv.running || (gif && b.dataset.v === 'mixed'); });
    $('fmtSeg').querySelectorAll('button').forEach(function (b) { b.disabled = cv.running; });
    $('fmtHint').textContent = FMT_HINT[gif ? 'gif' : 'webp'];
    $('modeHint').textContent = MODE_HINT[gif ? 'gif' : 'webp'];
    $('colorsHint').textContent = COLORS_HINT[gif ? 'gif' : 'webp'];
    $('colorsSel').options[0].textContent = gif ? 'Keep all (255)' : 'Keep all';
    var p = params();
    sR.max = maxScale();
    var d = outDims();
    if (sizeMode === 'px' && cv.w) sR.value = Math.max(1, Math.min(Number(sR.max), Math.round(d.w / cv.w * 100)));
    $('qOut').textContent = p.mode === 'lossless' ? 'not used' : p.q + '%';
    qR.disabled = p.mode === 'lossless' || cv.running;
    $('fOut').textContent = p.keep ? Math.round((cv.kind === 'lottie' ? cv.lottieFr : wantFrames(p) / cv.dur) * 10) / 10 + ' fps (original)' : p.f + ' fps';
    $('tOut').textContent = p.t + '%';
    $('sOut').textContent = cv.w ? (Math.round(d.w / cv.w * 1000) / 10) + '%' : sR.value + '%';
    if (document.activeElement !== $('wPx')) $('wPx').value = cv.w ? d.w : '';
    $('hPx').textContent = cv.w ? 'x ' + d.h + ' px' : 'px';
    wChips.set(sizeMode === 'px' && cv.w ? String(d.w) : null);
    $('wChips').querySelectorAll('button').forEach(function (b) { b.disabled = cv.running || !cv.w; });
    fR.disabled = p.keep || cv.running;
    $('tField').classList.toggle('sub-off', !p.merge && !p.delta); tR.disabled = (!p.merge && !p.delta) || cv.running;
    $('targetKB').disabled = !$('optTarget').checked || cv.running;
    if (!cv.running) $('runLbl').textContent = cv.kind === 'image' ? 'Compress' : 'Convert';
    paintAllRanges();
    var est = $('estimate');
    if (!cv.kind || !cv.w || !isFinite(cv.dur) || cv.dur <= 0) { est.className = 'est'; est.textContent = 'Add a source to see the output size.'; return; }
    var want = wantFrames(p), n = frameCount(p), capped = want > MAX_FRAMES;
    var covered = p.keep ? cv.dur * n / want : n / p.f;
    var parts = [gif ? 'GIF' : 'WebP', d.w + ' x ' + d.h + ' px', n + ' frames', covered.toFixed(1) + ' s'];
    if (gif) parts.push(Math.min(255, p.colors || 255) + ' colors');
    else if (p.colors) parts.push(p.colors + ' colors');
    var txt = parts.join(' · ');
    if (capped) txt += '. Capped at ' + MAX_FRAMES + ' frames, lower the frame rate to cover the whole clip.';
    if (p.target) txt += p.mode === 'lossless' ? '. Target size needs ' + (gif ? 'Lossy.' : 'Lossy or Smallest.') : ' · under ' + Math.round(p.target / 1024) + ' KB';
    est.className = 'est' + (capped || (p.target && p.mode === 'lossless') ? ' warn' : '');
    est.textContent = txt;
  }
  function clearPreset() { $('presets').querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); }); $('presetTxt').textContent = 'Custom'; }
  [qR, fR, tR, $('targetKB')].forEach(function (el) { el.addEventListener('input', function () { clearPreset(); updateEstimate(); }); });
  sR.addEventListener('input', function () { sizeMode = 'pct'; clearPreset(); updateEstimate(); });
  $('wPx').addEventListener('input', function (e) { var n = Math.round(Number(e.target.value)); if (n >= 1) { sizeMode = 'px'; pxW = n; clearPreset(); updateEstimate(); } });
  $('wPx').addEventListener('blur', updateEstimate);
  ['keepTiming', 'optMerge', 'optDelta', 'cvLoop', 'colorsSel'].forEach(function (id) { $(id).addEventListener('change', function () { clearPreset(); updateEstimate(); }); });
  $('optTarget').addEventListener('change', updateEstimate);
  $('presets').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    qR.value = b.dataset.q; fR.value = b.dataset.f; tR.value = cv.kind === 'lottie' ? 0 : b.dataset.t;
    modeSeg.set(fmtSeg.get() === 'gif' && b.dataset.mode === 'mixed' ? 'lossy' : b.dataset.mode); $('colorsSel').value = b.dataset.colors;
    if (b.dataset.w) { sizeMode = 'px'; pxW = Number(b.dataset.w); } else { sizeMode = 'pct'; sR.value = b.dataset.s; }
    $('presets').querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    $('presetTxt').textContent = b.querySelector('b').textContent;
    updateEstimate();
  });

  /* ---------- encoding pipeline ---------- */
  function seekTo(v, t) {
    return new Promise(function (res) {
      if (Math.abs(v.currentTime - t) < 0.0005 && v.readyState >= 2) { res(); return; }
      var done = false, to = 0, fin = function () { if (done) return; done = true; v.removeEventListener('seeked', fin); clearTimeout(to); res(); };
      to = setTimeout(fin, 4000); v.addEventListener('seeked', fin); v.currentTime = t;
    });
  }
  function encodeCanvas(c, q) { return new Promise(function (res) { c.toBlob(res, 'image/webp', q); }); }
  async function encodeFrame(c, mode, q) {
    if (mode === 'lossless') return { blob: await encodeCanvas(c, 1), ll: true };
    var lq = Math.min(q, 99) / 100;
    if (mode === 'lossy') return { blob: await encodeCanvas(c, lq), ll: false };
    var both = await Promise.all([encodeCanvas(c, lq), encodeCanvas(c, 1)]);
    if (!both[0] || !both[1]) return { blob: both[0] || both[1], ll: !both[0] };
    return both[0].size <= both[1].size ? { blob: both[0], ll: false } : { blob: both[1], ll: true };
  }
  function cancelled() { return new Error('cancelled'); }
  function yieldUI() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function workCanvas(d) {
    var c = document.createElement('canvas'); c.width = d.w; c.height = d.h;
    var g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    return g;
  }
  async function* videoFrames(p, d, n, g) {
    for (var k = 0; k < n; k++) {
      if (cv.cancel) throw cancelled();
      await seekTo(video, Math.min(k / p.f, Math.max(0, cv.dur - 0.001)));
      g.clearRect(0, 0, d.w, d.h); g.drawImage(video, 0, 0, d.w, d.h);
      yield { data: g.getImageData(0, 0, d.w, d.h), dur: Math.round((k + 1) * 1000 / p.f) - Math.round(k * 1000 / p.f) };
    }
  }
  async function* imageFrames(p, d, g) {
    var dec = new window.ImageDecoder({ data: cv.imgBuf.slice(0), type: cv.imgType });
    try {
      await dec.tracks.ready;
      var start = 0, k = 0, step = 1000 / p.f, emitted = 0;
      for (var i = 0; i < cv.imgFrames && emitted < MAX_FRAMES; i++) {
        if (cv.cancel) throw cancelled();
        var end = start + cv.imgDurs[i], emits = [];
        if (p.keep) emits.push(cv.imgDurs[i]);
        else while (k < MAX_FRAMES && Math.round(k * step) < end) { emits.push(Math.round((k + 1) * step) - Math.round(k * step)); k++; }
        if (emits.length) {
          var r = await dec.decode({ frameIndex: i });
          g.clearRect(0, 0, d.w, d.h); g.drawImage(r.image, 0, 0, d.w, d.h); r.image.close();
          var data = g.getImageData(0, 0, d.w, d.h);
          for (var e = 0; e < emits.length; e++) { emitted++; yield { data: data, dur: emits[e] }; }
        }
        start = end;
      }
    } finally { dec.close(); }
  }
  async function* lottieFrames(p, d, n, g) {
    var L = await getLottie(), anim = canvasAnim(L, g);
    try {
      await waitLoaded(anim);
      var F = p.keep ? cv.lottieFr : p.f;
      for (var k = 0; k < n; k++) {
        if (cv.cancel) throw cancelled();
        anim.goToAndStop(Math.min(k / F * cv.lottieFr, cv.lottieFrames - 1), true);
        yield { data: g.getImageData(0, 0, d.w, d.h), dur: Math.round((k + 1) * 1000 / F) - Math.round(k * 1000 / F) };
      }
    } finally { anim.destroy(); }
  }
  async function sampleFrames(p, d, count) {
    var g = workCanvas(d), out = [], j;
    if (cv.kind === 'video') {
      var span = frameCount(p) / p.f;
      for (j = 0; j < count; j++) {
        if (cv.cancel) throw cancelled();
        await seekTo(video, Math.min((j + 0.5) / count * span, Math.max(0, cv.dur - 0.001)));
        g.clearRect(0, 0, d.w, d.h); g.drawImage(video, 0, 0, d.w, d.h); out.push(g.getImageData(0, 0, d.w, d.h).data);
      }
    } else if (cv.kind === 'image') {
      var dec = new window.ImageDecoder({ data: cv.imgBuf.slice(0), type: cv.imgType });
      try {
        await dec.tracks.ready;
        for (j = 0; j < count; j++) {
          var r = await dec.decode({ frameIndex: Math.min(cv.imgFrames - 1, Math.floor((j + 0.5) / count * cv.imgFrames)) });
          g.clearRect(0, 0, d.w, d.h); g.drawImage(r.image, 0, 0, d.w, d.h); r.image.close(); out.push(g.getImageData(0, 0, d.w, d.h).data);
        }
      } finally { dec.close(); }
    } else {
      var L = await getLottie(), anim = canvasAnim(L, g);
      try {
        await waitLoaded(anim);
        for (j = 0; j < count; j++) { anim.goToAndStop((j + 0.5) / count * (cv.lottieFrames - 1), true); out.push(g.getImageData(0, 0, d.w, d.h).data); }
      } finally { anim.destroy(); }
    }
    return out;
  }
  function makeSource(p, d) {
    var g = workCanvas(d), total = frameCount(p);
    var gen = function () { return cv.kind === 'video' ? videoFrames(p, d, total, g) : cv.kind === 'lottie' ? lottieFrames(p, d, total, g) : imageFrames(p, d, g); };
    if (!p.target || total * d.w * d.h * 4 > CACHE_BYTES) return { total: total, iter: gen };
    var cache = null;
    return {
      total: total,
      iter: async function* () {
        if (cache) { for (var i = 0; i < cache.length; i++) { if (cv.cancel) throw cancelled(); yield cache[i]; } return; }
        var tmp = [];
        for await (var f of gen()) { tmp.push({ data: new ImageData(new Uint8ClampedArray(f.data.data), f.data.width, f.data.height), dur: f.dur }); yield f; }
        cache = tmp;
      }
    };
  }
  function buildPalette(samples, k) {
    var hist = new Uint32Array(32768), sr = new Float64Array(32768), sg = new Float64Array(32768), sb = new Float64Array(32768);
    samples.forEach(function (px) {
      var step = Math.max(1, Math.floor(px.length / 4 / 300000)) * 4;
      for (var i = 0; i < px.length; i += step) {
        if (px[i + 3] < 128) continue;
        var key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
        hist[key]++; sr[key] += px[i]; sg[key] += px[i + 1]; sb[key] += px[i + 2];
      }
    });
    var cols = [];
    for (var i = 0; i < 32768; i++) if (hist[i]) cols.push(i);
    if (!cols.length) return [[0, 0, 0]];
    var ch = function (c, s) { return (c >> s) & 31; };
    function box(c) {
      var b = { c: c, n: 0, lo: [31, 31, 31], hi: [0, 0, 0] };
      c.forEach(function (key) { b.n += hist[key]; [10, 5, 0].forEach(function (s, j) { var v = ch(key, s); if (v < b.lo[j]) b.lo[j] = v; if (v > b.hi[j]) b.hi[j] = v; }); });
      return b;
    }
    var boxes = [box(cols)];
    while (boxes.length < k) {
      var bi = -1, bs = -1;
      boxes.forEach(function (b, idx) { if (b.c.length < 2) return; var s = b.n * (Math.max(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]) + 1); if (s > bs) { bs = s; bi = idx; } });
      if (bi < 0) break;
      var b = boxes[bi], r = [0, 1, 2].map(function (j) { return b.hi[j] - b.lo[j]; });
      var axis = r[0] >= r[1] && r[0] >= r[2] ? 10 : r[1] >= r[2] ? 5 : 0;
      var sorted = b.c.slice().sort(function (x, y) { return ch(x, axis) - ch(y, axis); });
      var acc = 0, cut = 1;
      for (var m = 0; m < sorted.length - 1; m++) { acc += hist[sorted[m]]; cut = m + 1; if (acc >= b.n / 2) break; }
      boxes.splice(bi, 1, box(sorted.slice(0, cut)), box(sorted.slice(cut)));
    }
    return boxes.map(function (b) {
      var n = 0, R = 0, G = 0, B = 0;
      b.c.forEach(function (key) { n += hist[key]; R += sr[key]; G += sg[key]; B += sb[key]; });
      return [Math.round(R / n), Math.round(G / n), Math.round(B / n)];
    });
  }
  function makeQuantizer(pal) {
    var near = nearestIndexer(pal);
    return function (img) {
      var s = img.data, o = new ImageData(img.width, img.height), dst = o.data;
      for (var i = 0; i < s.length; i += 4) {
        var a = s[i + 3]; if (a < 16) continue;
        var c = pal[near(((s[i] >> 3) << 10) | ((s[i + 1] >> 3) << 5) | (s[i + 2] >> 3))];
        dst[i] = c[0]; dst[i + 1] = c[1]; dst[i + 2] = c[2]; dst[i + 3] = a > 239 ? 255 : a;
      }
      return o;
    };
  }
  async function encodeAnimation(src, d, p, q, quant, onFrame) {
    var W = d.w, H = d.h, thr = Math.round(p.t / 100 * 255), opt = p.merge || p.delta;
    var c = document.createElement('canvas'), cx = c.getContext('2d');
    var ref = null, out = [], n = 0, merged = 0, area = 0, llN = 0;
    for await (var f of src.iter()) {
      if (cv.cancel) throw cancelled();
      n++;
      var img = quant ? quant(f.data) : f.data, px = img.data, rect = { x: 0, y: 0, w: W, h: H };
      if (ref && opt) {
        var r = changedRect(ref, px, W, H, thr);
        if (!r && p.merge) { out[out.length - 1].dur += f.dur; merged++; onFrame(n); continue; }
        if (p.delta) rect = r || { x: 0, y: 0, w: Math.min(2, W), h: Math.min(2, H) };
        if (rect.w * rect.h > W * H * 0.75) rect = { x: 0, y: 0, w: W, h: H };
      }
      if (!ref) ref = new Uint8ClampedArray(px);
      else if (rect.w === W && rect.h === H) ref.set(px);
      else for (var y = rect.y; y < rect.y + rect.h; y++) { var s = (y * W + rect.x) * 4; ref.set(px.subarray(s, s + rect.w * 4), s); }
      c.width = rect.w; c.height = rect.h; cx.putImageData(img, -rect.x, -rect.y);
      var enc = await encodeFrame(c, p.mode, q);
      if (!enc.blob || enc.blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP from a canvas. Use Chrome, Edge or Firefox, or switch the output to GIF.');
      if (enc.ll) llN++;
      out.push({ buf: await enc.blob.arrayBuffer(), dur: f.dur, x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      area += rect.w * rect.h / (W * H);
      onFrame(n);
    }
    if (!out.length) throw new Error('No frames could be read from this file.');
    var bytes = buildAnimatedWebP(out, W, H, p.loop ? 0 : 1);
    return { blob: new Blob([bytes], { type: 'image/webp' }), q: q, src: n, written: out.length, merged: merged, lossless: llN,
      area: area / out.length, totalMs: out.reduce(function (a, x) { return a + x.dur; }, 0) };
  }

  // GIF: same frame pipeline as WebP. Unchanged pixels become transparent so the previous frame shows
  // through, repeated frames are merged, and quality drives lossy LZW.
  async function encodeGif(src, d, p, q, g, onFrame) {
    var W = d.w, H = d.h, N = W * H, T = g.T, same = g.same, near = p.mode === 'lossless' ? null : nearTable(g.colors, q);
    var bits = 1; while ((1 << bits) < g.pal.length) bits++;
    var minSize = Math.max(2, bits), wr = new Bytes(1 << 20);
    wr.str('GIF89a'); wr.u16(W); wr.u16(H); wr.push(0x80 | ((bits - 1) << 4) | (bits - 1)); wr.push(T); wr.push(0);
    for (var i = 0; i < (1 << bits); i++) { var c = g.pal[i] || [0, 0, 0]; wr.push(c[0]); wr.push(c[1]); wr.push(c[2]); }
    if (p.loop) { wr.push(0x21); wr.push(0xFF); wr.push(11); wr.str('NETSCAPE2.0'); wr.push(3); wr.push(1); wr.u16(0); wr.push(0); }
    var ref = new Uint8Array(N).fill(T), pend = null, t = 0, n = 0, written = 0, merged = 0, area = 0, totalMs = 0;
    function flush() {
      if (!pend) return;
      var dc = Math.round((t + pend.dur) / 10) - Math.round(t / 10);
      t += pend.dur; totalMs += pend.dur;
      gifFrame(wr, minSize, pend.rect, pend.pix, Math.max(2, dc), pend.disp, T, near);
      written++; area += pend.rect.w * pend.rect.h / N; pend = null;
    }
    for await (var f of src.iter()) {
      if (cv.cancel) throw cancelled();
      n++;
      var cur = g.indexer(f.data), bb = diffBox(ref, cur, W, H, T, same);
      if (!bb.any && p.merge && pend) { pend.dur += f.dur; merged++; onFrame(n); continue; }
      if (bb.clear && pend) {
        // A pixel turns transparent: the previous frame becomes a full frame that clears itself afterwards.
        pend.rect = { x: 0, y: 0, w: W, h: H }; pend.pix = pend.full; pend.disp = 2;
        ref.fill(T); bb = diffBox(ref, cur, W, H, T, same);
      }
      flush();
      var rect, pix;
      if (!bb.any) { rect = { x: 0, y: 0, w: 1, h: 1 }; pix = new Uint8Array([T]); }
      else if (p.delta) {
        rect = bb.r; pix = new Uint8Array(rect.w * rect.h);
        for (var y = 0, k = 0; y < rect.h; y++) {
          var o = (rect.y + y) * W + rect.x;
          for (var x = 0; x < rect.w; x++, k++, o++) {
            var a = ref[o], b = cur[o];
            if (a === b || same[(a << 8) | b]) pix[k] = T; else { pix[k] = b; ref[o] = b; }
          }
        }
      } else { rect = { x: 0, y: 0, w: W, h: H }; pix = cur; ref.set(cur); }
      pend = { rect: rect, pix: pix, full: cur, dur: f.dur, disp: 1 };
      onFrame(n);
      await yieldUI();
    }
    flush();
    if (!written) throw new Error('No frames could be read from this file.');
    wr.push(0x3B);
    return { blob: new Blob([wr.out()], { type: 'image/gif' }), q: q, src: n, written: written, merged: merged, lossless: 0,
      area: area / written, totalMs: totalMs, palN: T };
  }

  /* ---------- versions ---------- */
  function isGifV(v) { return v.type === 'image/gif'; }
  function modeName(m) { return m === 'mixed' ? 'Smallest' : m === 'lossless' ? 'Lossless' : 'Lossy'; }
  function summary(v) {
    if (v.isSource) return 'Original ' + (isGifV(v) ? 'GIF' : 'WebP') + ' · ' + v.w + 'w';
    var s = [isGifV(v) ? 'GIF' : 'WebP', v.w + 'w', modeName(v.p.mode) + (v.p.mode === 'lossless' ? '' : ' q' + v.q)];
    if (isGifV(v)) s.push(v.palN + 'c'); else if (v.p.colors) s.push(v.p.colors + 'c');
    s.push(v.p.keep ? 'orig fps' : v.p.f + 'fps');
    return s.join(' · ');
  }
  function clearVersions() {
    versions.forEach(function (v) { if (v.url) URL.revokeObjectURL(v.url); });
    versions = []; selId = null; vSeq = 0; renderVersions(); renderStats(); playerClear(cv.kind ? null : 'Upload a file in step 1 to start.');
  }
  function addVersion(v) {
    v.id = v.isSource ? 'src' : 'v' + (++vSeq);
    v.name = v.isSource ? 'Original' : 'v' + vSeq;
    if (v.isSource) versions.unshift(v); else versions.splice(versions[0] && versions[0].isSource ? 1 : 0, 0, v);
    selectVersion(v.id);
  }
  function selectVersion(id) {
    var v = versions.find(function (x) { return x.id === id; }); if (!v) return;
    selId = id; renderVersions(); renderStats();
    v.blob.arrayBuffer().then(function (buf) { if (selId === id) playerLoad(buf, v.type || 'image/webp'); });
  }
  function renderVersions(pending) {
    var list = $('vlist'), keep = list.querySelector('.fh');
    list.querySelectorAll('.vrow').forEach(function (r) { r.remove(); });
    var outs = versions.filter(function (v) { return !v.isSource; });
    var maxSize = Math.max.apply(null, versions.map(function (v) { return v.size; }).concat([1]));
    var best = outs.length > 1 ? outs.reduce(function (a, b) { return b.size < a.size ? b : a; }) : null;
    if (pending) {
      var pr = document.createElement('div'); pr.className = 'vrow pending'; pr.setAttribute('aria-disabled', 'true');
      pr.innerHTML = '<span class="vn"></span><span class="vs"></span><span class="vz"></span><span class="vbar"><i></i></span>';
      pr.querySelector('.vn').textContent = 'v' + (vSeq + 1);
      pr.querySelector('.vs').textContent = pending.label; pr.querySelector('.vz').textContent = Math.round(pending.frac * 100) + '%';
      pr.querySelector('.vbar i').style.width = (pending.frac * 100) + '%';
      list.appendChild(pr);
    }
    versions.forEach(function (v) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'vrow' + (v === best ? ' best' : ''); b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(v.id === selId)); b.dataset.id = v.id;
      b.innerHTML = '<span class="vn"></span><span class="vs"></span><span class="vz"></span><span class="vbar"><i></i></span>';
      b.querySelector('.vn').textContent = v.name; b.querySelector('.vs').textContent = summary(v);
      var z = b.querySelector('.vz');
      if (v === best) { var c = document.createElement('span'); c.className = 'best-chip'; c.textContent = 'Smallest'; z.appendChild(c); }
      z.appendChild(document.createTextNode(fmtBytes(v.size)));
      b.querySelector('.vbar i').style.width = Math.max(2, v.size / maxSize * 100) + '%';
      list.appendChild(b);
    });
    if (keep && list.firstChild !== keep) list.insertBefore(keep, list.firstChild);
    $('vEmpty').hidden = versions.length > 0 || !!pending;
    $('vCount').textContent = outs.length ? outs.length + (outs.length === 1 ? ' version' : ' versions') : '';
    $('clearBtn').hidden = !outs.length || cv.running;
  }
  $('vlist').addEventListener('click', function (e) { var b = e.target.closest('button.vrow'); if (b) selectVersion(b.dataset.id); });
  $('vlist').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var i = versions.findIndex(function (v) { return v.id === selId; }); if (i < 0) return;
    var j = Math.max(0, Math.min(versions.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    if (j !== i) { e.preventDefault(); selectVersion(versions[j].id); var nb = $('vlist').querySelector('[data-id="' + versions[j].id + '"]'); if (nb) nb.focus(); }
  });
  fluidHover($('vlist'), '.vrow', 'y');
  $('clearBtn').addEventListener('click', function () {
    var src = versions.find(function (v) { return v.isSource; });
    versions.filter(function (v) { return !v.isSource; }).forEach(function (v) { if (v.url) URL.revokeObjectURL(v.url); });
    versions = src ? [src] : []; vSeq = 0; $('step2').dataset.done = 'false';
    if (src) selectVersion(src.id); else { selId = null; renderVersions(); renderStats(); playerClear(); }
  });

  function kvRows(el, rows) {
    el.innerHTML = '';
    rows.forEach(function (r) { var d = document.createElement('div'); var dt = document.createElement('dt'); dt.textContent = r[0]; var dd = document.createElement('dd'); dd.textContent = r[1]; d.appendChild(dt); d.appendChild(dd); el.appendChild(d); });
  }
  function renderStats() {
    var v = versions.find(function (x) { return x.id === selId; });
    $('stats').hidden = !v; $('selTxt').textContent = v ? v.name + ' · ' + summary(v) : '';
    if (!v) return;
    $('vSize').textContent = fmtBytes(v.size);
    var cmp = $('vCmp'); cmp.className = 'cmp';
    if (v.isSource) cmp.textContent = 'Source file';
    else if (cv.kind === 'lottie') cmp.textContent = 'From a vector source';
    else if (cv.file) {
      var diff = (1 - v.size / cv.file.size) * 100;
      cmp.textContent = Math.abs(diff) < 0.5 ? 'Same as source' : diff > 0 ? Math.round(diff) + '% smaller than source' : Math.round(-diff) + '% larger than source';
      cmp.className = 'cmp ' + (diff > 0.5 ? 'good' : diff < -0.5 ? 'bad' : '');
    }
    $('useBtn').hidden = v.isSource; $('rmBtn').hidden = v.isSource;
    $('saveBtn').textContent = 'Save .' + (isGifV(v) ? 'gif' : 'webp');
    $('saveBtn').hidden = v.isSource || !cv.dl; $('saveHint').hidden = v.isSource || !!cv.dl;
    var rows;
    if (v.isSource) {
      rows = [['Dimensions', v.w + ' x ' + v.h + ' px'], ['Frames', String(v.written)], ['Duration', fmtMs(v.totalMs)]];
      if (v.info && v.info.gif) rows.push(['Loop', gifLoopText(v.info.loop)]);
      else if (v.info) rows.push(['Compression', v.info.lossy && v.info.lossless ? 'Mixed' : v.info.lossless ? 'Lossless' : 'Lossy'], ['Loop', v.info.loop === 0 ? 'Forever' : v.info.loop + 'x']);
    } else {
      var gif = isGifV(v);
      rows = [['Format', gif ? 'Animated GIF' : 'Animated WebP'], ['Dimensions', v.w + ' x ' + v.h + ' px'], ['Frames', v.written + (v.merged ? ' (' + v.merged + ' merged)' : '')], ['Duration', fmtMs(v.totalMs)],
        ['Encoding', gif ? (v.p.mode === 'lossless' ? 'Lossless LZW' : 'Lossy LZW') : v.p.mode === 'mixed' ? (v.written - v.lossless) + ' lossy, ' + v.lossless + ' lossless' : modeName(v.p.mode)],
        ['Quality', v.p.mode === 'lossless' ? 'Not used' : v.q + '%'], ['Colors', gif ? v.palN + ' + transparent' : v.p.colors ? String(v.p.colors) : 'All'],
        ['Area per frame', v.p.delta ? Math.round(v.area * 100) + '% of canvas' : 'Full canvas'], ['Per frame', fmtBytes(Math.round(v.size / v.written))]];
    }
    kvRows($('vKv'), rows);
  }
  $('useBtn').addEventListener('click', function () { var v = versions.find(function (x) { return x.id === selId; }); if (v && v.snap) { applySnapshot(v.snap); toast('Loaded the settings of ' + v.name); } });
  $('rmBtn').addEventListener('click', function () {
    var i = versions.findIndex(function (x) { return x.id === selId; }); if (i < 0 || versions[i].isSource) return;
    if (versions[i].url) URL.revokeObjectURL(versions[i].url);
    versions.splice(i, 1);
    var next = versions[Math.min(i, versions.length - 1)];
    if (next) selectVersion(next.id); else { selId = null; renderVersions(); renderStats(); playerClear(); }
  });
  $('saveBtn').addEventListener('click', function () {
    var v = versions.find(function (x) { return x.id === selId; }); if (!v || !cv.dl) return;
    var base = (cv.file && cv.file.name.replace(/\.[^.]+$/, '')) || 'animation';
    var name = base + '-' + v.w + 'w-' + (v.p.mode === 'lossless' ? 'lossless' : 'q' + v.q) + (isGifV(v) ? '.gif' : '.webp');
    cv.dl.save({ filename: name, data: v.blob }).then(function () { toast('Saved ' + name); }, function (e) {
      if (e && e.code === 'declined') return;
      toast('Saving is not available in this view.'); $('saveHint').hidden = false;
    });
  });

  /* ---------- run ---------- */
  function setBusy(on) {
    cv.running = on;
    $('cancelBtn').hidden = !on; $('runBtn').disabled = on || !cv.kind;
    [qR, sR, fR, tR, $('cvLoop'), $('cvOpen'), $('cvPick'), $('sampleBtn'), $('keepTiming'), $('optMerge'), $('optDelta'), $('optTarget'), $('targetKB'), $('wPx'), $('colorsSel')].forEach(function (el) { el.disabled = on; });
    $('presets').querySelectorAll('button').forEach(function (b) { b.disabled = on; });
    if (!on) { $('progBar').style.width = '0'; }
    updateEstimate();
  }
  function setStatus(msg, isErr) { var s = $('cvStatus'); s.textContent = msg || ''; s.className = 'status' + (isErr ? ' err' : ''); }
  function progress(frac, label, short) {
    $('progBar').style.width = (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + '%';
    $('runLbl').textContent = short; setStatus(label);
    renderVersions({ frac: frac, label: label });
  }
  async function convert() {
    if (cv.running || !cv.kind) return;
    var p = params(), d = outDims(), snap = snapshot(), gif = p.fmt === 'gif';
    cv.cancel = false; setBusy(true); setStatus('Starting');
    if (cv.kind === 'video') video.pause();
    if (cv.preview) cv.preview.pause();
    var src = makeSource(p, d), t0 = performance.now(), note = '', quant = null, gctx = null;
    var pass = function (q, label, passNo, passes) {
      var cb = function (k) {
        var frac = ((passNo - 1) + k / src.total) / passes;
        progress(frac, label + ' frame ' + k + ' of ' + src.total, 'Encoding ' + Math.round(frac * 100) + '%');
      };
      return gif ? encodeGif(src, d, p, q, gctx, cb) : encodeAnimation(src, d, p, q, quant, cb);
    };
    try {
      if (gif) {
        var k = Math.min(255, p.colors || 255);
        progress(0, 'Building a ' + k + '-color GIF palette', 'Palette');
        var colors = buildPalette(await sampleFrames(p, d, Math.min(12, src.total)), k), T = colors.length;
        gctx = { colors: colors, pal: colors.concat([[0, 0, 0]]), T: T, indexer: makeIndexer(colors, T), same: sameTable(colors, Math.round(p.t / 100 * 255)) };
      } else if (p.colors) {
        progress(0, 'Building a ' + p.colors + '-color palette', 'Palette');
        quant = makeQuantizer(buildPalette(await sampleFrames(p, d, Math.min(12, src.total)), p.colors));
      }
      var res, lossyName = gif ? 'Lossy' : 'Lossy or Smallest';
      if (!p.target || p.mode === 'lossless') {
        res = await pass(p.q, 'Encoding', 1, 1);
        if (p.target) note = res.blob.size <= p.target ? ' Fits the target.' : ' Over the target. Switch Encoding to ' + lossyName + ' so quality can drop.';
      } else {
        var kb = Math.round(p.target / 1024) + ' KB', passNo = 1;
        var first = await pass(p.q, 'Pass 1 at q' + p.q + ',', 1, MAX_PASSES);
        if (first.blob.size <= p.target) { res = first; note = ' Fits under ' + kb + ' at your quality.'; }
        else {
          var lo = 5, hi = p.q - 1, best = null, smallest = first;
          while (lo <= hi && passNo < MAX_PASSES) {
            passNo++;
            var mid = Math.floor((lo + hi) / 2), m = await pass(mid, 'Pass ' + passNo + ' at q' + mid + ',', passNo, MAX_PASSES);
            if (m.blob.size < smallest.blob.size) smallest = m;
            if (m.blob.size <= p.target) { best = m; lo = mid + 1; } else hi = mid - 1;
          }
          res = best || smallest;
          note = best ? ' Fits under ' + kb + ' at q' + best.q + '.' : ' Could not get under ' + kb + ' even at q' + smallest.q + '. Lower the width, frame rate or colors.';
        }
      }
      var info = { blob: res.blob, type: res.blob.type, size: res.blob.size, w: d.w, h: d.h, written: res.written, merged: res.merged, lossless: res.lossless,
        src: res.src, area: res.area, totalMs: res.totalMs, q: res.q, p: p, snap: snap, palN: res.palN };
      setBusy(false);
      addVersion(info); $('step2').dataset.done = 'true';
      setStatus('Done in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s.' + note);
    } catch (err) {
      setBusy(false); renderVersions();
      if (err && err.message === 'cancelled') setStatus('Cancelled');
      else setStatus((err && err.message) || 'Conversion failed.', true);
    } finally {
      if (cv.preview && !reduceMotion) cv.preview.play();
    }
  }
  $('runBtn').addEventListener('click', convert);
  $('cancelBtn').addEventListener('click', function () { cv.cancel = true; setStatus('Cancelling'); });

  document.addEventListener('keydown', function (e) {
    if (currentView() !== 'work') return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); convert(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'VIDEO') return;
    if (e.key === ' ' && tag !== 'BUTTON' && pl.decoder) { e.preventDefault(); toggle(); }
    else if (t === strip) return;
    else if (e.key === 'ArrowLeft' && tag !== 'BUTTON' && pl.decoder) { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight' && tag !== 'BUTTON' && pl.decoder) { e.preventDefault(); step(1); }
  });

  if (window.claude && window.claude.use) {
    window.claude.use('downloads').then(function (d) { cv.dl = d || null; renderStats(); }, function () { cv.dl = null; });
  } else {
    // Hosted outside claude.ai (for example on Vercel): a normal browser download.
    cv.dl = { save: function (o) {
      var a = document.createElement('a'), u = URL.createObjectURL(o.data);
      a.href = u; a.download = o.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
      return Promise.resolve();
    } };
  }

  /* ---------- compare view ---------- */
  var slots = [], slotSeq = 0, cmp = { S: 48, zoom: 1, dens: 3, raf: 0, bg: 'checker', bgColor: null };
  var viewSeg = initSeg($('viewSeg'), function (v) { go(v); });
  function currentView() { return location.hash === '#compare' ? 'compare' : 'work'; }
  function go(v) { var h = v === 'compare' ? '#compare' : ''; if (location.hash !== h) { if (h) location.hash = h; else history.replaceState(null, '', location.pathname + location.search); } showView(); }
  function showView() {
    var v = currentView();
    $('view-work').hidden = v !== 'work'; $('view-compare').hidden = v !== 'compare';
    document.body.classList.toggle('cmp-mode', v === 'compare');
    viewSeg.set(v);
    if (v === 'compare') { pause(); updateSlots(); loopCmp(); }
    requestAnimationFrame(function () { segs.forEach(function (s) { s.sync(true); }); if (v === 'work') drawStrip(); });
  }
  window.addEventListener('hashchange', showView);
  function setCmpCount() {
    $('cmpTabCount').textContent = slots.length ? ' ' + slots.length : '';
    $('cmpCount').textContent = slots.length ? slots.length + (slots.length === 1 ? ' slot' : ' slots') : '';
    viewSeg.sync(true);
  }

  var cSizeSeg = initSeg($('cSizeSeg'), function (v) { cmp.S = Number(v); $('cPx').value = v; updateSlots(); });
  initSeg($('cZoomSeg'), function (v) { cmp.zoom = Number(v); updateSlots(); });
  initSeg($('cDensSeg'), function (v) { cmp.dens = Number(v); updateSlots(); });
  var cBgSeg = initSeg($('cBgSeg'), function (v) { cmp.bg = v; cmp.bgColor = null; updateSlots(); });
  $('cBgColor').addEventListener('input', function (e) { cBgSeg.set(null); cmp.bg = 'custom'; cmp.bgColor = e.target.value; updateSlots(); });
  $('cPx').addEventListener('input', function (e) {
    var n = Math.round(Number(e.target.value)); if (!(n >= 4 && n <= 1000)) return;
    cmp.S = n; cSizeSeg.set($('cSizeSeg').querySelector('[data-v="' + n + '"]') ? String(n) : null); updateSlots();
  });

  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  var ICON_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  function addSlot(blob, name) {
    var s = { id: 's' + (++slotSeq), name: name, blob: blob, size: blob.size, url: URL.createObjectURL(blob), w: 0, h: 0, frames: null, type: blob.type };
    var card = document.createElement('article'); card.className = 'slot';
    card.innerHTML = '<div class="sstage"><div class="actual"><img alt=""><span class="tagx">actual</span></div><canvas hidden></canvas></div>' +
      '<div class="sfoot"><div class="shead"><input class="sname" aria-label="Slot name"><button class="btn ghost" data-act="left" type="button" aria-label="Move left">' + ICON_L + '</button><button class="btn ghost" data-act="right" type="button" aria-label="Move right">' + ICON_R + '</button><button class="btn ghost" data-act="rm" type="button" aria-label="Remove slot">' + ICON_X + '</button></div>' +
      '<div class="sbig"><span class="sz"></span><span class="best-chip" hidden>Smallest</span></div><dl class="kv"></dl><div class="verdict"></div></div>';
    s.el = card; s.img = card.querySelector('img'); s.cv = card.querySelector('canvas'); s.stage = card.querySelector('.sstage');
    s.img.alt = name;
    var nm = card.querySelector('.sname'); nm.value = name; nm.addEventListener('input', function () { s.name = nm.value; s.img.alt = nm.value; });
    card.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      var i = slots.indexOf(s);
      if (b.dataset.act === 'rm') { URL.revokeObjectURL(s.url); slots.splice(i, 1); card.remove(); }
      else { var j = b.dataset.act === 'left' ? i - 1 : i + 1; if (j < 0 || j >= slots.length) return; slots.splice(i, 1); slots.splice(j, 0, s); }
      layoutSlots(); updateSlots(); setCmpCount();
    });
    s.img.onload = function () { s.w = s.img.naturalWidth; s.h = s.img.naturalHeight; updateSlots(); };
    s.img.src = s.url;
    var isW = /webp/.test(blob.type) || /\.webp$/i.test(name), isG = /gif/.test(blob.type) || /\.gif$/i.test(name);
    if (isW || isG) blob.arrayBuffer().then(function (b) {
      try { var inf = isW ? parseWebP(b) : parseGif(b); s.frames = inf.frames.length; s.dur = inf.frames.reduce(function (a, f) { return a + (f.dur || 0); }, 0); } catch (e) {}
      updateSlots();
    });
    slots.push(s); layoutSlots(); setCmpCount(); updateSlots();
    return s;
  }
  function layoutSlots() {
    var g = $('cGrid'); g.innerHTML = '';
    slots.forEach(function (s, i) {
      g.appendChild(s.el);
      s.el.querySelector('[data-act="left"]').disabled = i === 0;
      s.el.querySelector('[data-act="right"]').disabled = i === slots.length - 1;
    });
    if (slots.length) {
      var add = document.createElement('button'); add.type = 'button'; add.className = 'addslot';
      add.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add slot</span>';
      add.addEventListener('click', function () { $('cmpIn').click(); });
      g.appendChild(add);
    }
    g.hidden = !slots.length; $('cEmpty').hidden = !!slots.length;
  }
  function verdictFor(r, dens) {
    if (r >= dens - 0.01) return ['good', r.toFixed(2) + 'x pixels per point. Sharp on ' + dens + 'x screens.'];
    if (r >= 1) return ['warn', r.toFixed(2) + 'x pixels per point. Upscaled on ' + dens + 'x screens, it will look soft. Export at ' + Math.ceil(cmp.S * dens) + ' px for ' + dens + 'x.'];
    return ['bad', r.toFixed(2) + 'x pixels per point. Smaller than the display size, blurry on every screen.'];
  }
  function updateSlots() {
    var S = cmp.S, Z = cmp.zoom, D = cmp.dens, maxH = 1;
    slots.forEach(function (s) { if (s.w) maxH = Math.max(maxH, S * s.h / s.w); });
    $('cGrid').style.setProperty('--slot-min', Math.max(200, Math.round(S * Z + 40)) + 'px');
    var best = slots.length > 1 ? slots.reduce(function (a, b) { return b.size < a.size ? b : a; }) : null;
    slots.forEach(function (s) {
      s.stage.dataset.bg = cmp.bg; s.stage.style.background = cmp.bg === 'custom' ? cmp.bgColor : '';
      s.stage.style.minHeight = Math.max(150, Math.round((Z > 1 ? maxH * Z : maxH) + 60)) + 'px';
      s.img.style.width = S + 'px'; s.img.style.height = 'auto';
      var act = s.el.querySelector('.actual'), tag = s.el.querySelector('.tagx');
      if (Z > 1) {
        act.style.position = 'absolute'; tag.hidden = false; s.cv.hidden = false;
        var P = Math.max(1, Math.round(S * D)), Ph = s.w ? Math.max(1, Math.round(P * s.h / s.w)) : P;
        if (s.cv.width !== P || s.cv.height !== Ph) { s.cv.width = P; s.cv.height = Ph; }
        s.cv.style.width = (S * Z) + 'px'; s.cv.style.height = (S * Z * Ph / P) + 'px';
      } else { act.style.position = 'static'; tag.hidden = true; s.cv.hidden = true; }
      s.el.querySelector('.sz').textContent = fmtBytes(s.size);
      s.el.querySelector('.best-chip').hidden = s !== best;
      var rows = [['Asset', s.w ? s.w + ' x ' + s.h + ' px' : '-'], ['Shown at', S + ' x ' + (s.w ? Math.round(S * s.h / s.w) : S) + ' px']];
      if (s.frames != null) rows.push(['Frames', s.frames + (s.dur ? ' · ' + fmtMs(s.dur) : '')]);
      var kv = s.el.querySelector('.kv'); kv.innerHTML = '';
      rows.forEach(function (r) { var dt = document.createElement('dt'); dt.textContent = r[0]; var dd = document.createElement('dd'); dd.textContent = r[1]; kv.appendChild(dt); kv.appendChild(dd); });
      var vd = s.el.querySelector('.verdict');
      if (s.w) { var v = verdictFor(s.w / S, D); vd.className = 'verdict ' + v[0]; vd.textContent = v[1]; } else { vd.className = 'verdict'; vd.textContent = 'Loading'; }
    });
    $('cNote').textContent = Z > 1
      ? 'Zoomed ' + Z + 'x: each block is one pixel a ' + D + 'x phone draws for a ' + S + ' pt image (' + Math.round(S * D) + ' px). The small image in the corner is the actual size on this screen.'
      : 'Every slot is drawn at ' + S + ' px on this screen. Use Zoom to see the pixels a ' + D + 'x phone would draw.';
  }
  function loopCmp() {
    if (cmp.raf) return;
    var tickC = function () {
      cmp.raf = 0;
      if (currentView() !== 'compare') return;
      if (cmp.zoom > 1) slots.forEach(function (s) {
        if (!s.w || s.cv.hidden) return;
        var g = s.cv.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        g.clearRect(0, 0, s.cv.width, s.cv.height);
        try { g.drawImage(s.img, 0, 0, s.cv.width, s.cv.height); } catch (e) {}
      });
      cmp.raf = requestAnimationFrame(tickC);
    };
    cmp.raf = requestAnimationFrame(tickC);
  }
  $('cRestart').addEventListener('click', function () {
    slots.forEach(function (s) { var old = s.url; s.url = URL.createObjectURL(s.blob); s.img.src = s.url; URL.revokeObjectURL(old); });
  });
  function addFiles(files) {
    var n = 0;
    Array.prototype.forEach.call(files, function (f) {
      if (!/^image\//.test(f.type) && !/\.(webp|gif|png)$/i.test(f.name)) return;
      addSlot(f, f.name.replace(/\.[^.]+$/, '')); n++;
    });
    if (!n) toast('Add .webp, .gif or .png files to compare.');
  }
  $('cmpAdd').addEventListener('click', function () { $('cmpIn').click(); });
  $('cmpPick').addEventListener('click', function (e) { e.stopPropagation(); $('cmpIn').click(); });
  $('cEmpty').addEventListener('click', function (e) { if (!e.target.closest('button')) $('cmpIn').click(); });
  $('cmpIn').addEventListener('change', function (e) { addFiles(e.target.files); e.target.value = ''; });
  $('cmpBtn').addEventListener('click', function () {
    var v = versions.find(function (x) { return x.id === selId; }); if (!v) return;
    var base = (cv.file && cv.file.name.replace(/\.[^.]+$/, '')) || 'animation';
    addSlot(v.blob, base + ' ' + (v.isSource ? 'original' : v.name) + ' ' + v.w + 'w ' + (isGifV(v) ? 'gif' : 'webp'));
    toast('Added to Compare (' + slots.length + ')');
  });

  /* ---------- start ---------- */
  showView(); setCmpCount(); layoutSlots();
  segs.forEach(function (s) { s.sync(true); });
  paintAllRanges(); updateEstimate(); renderVersions();
  playerClear('Upload a file in step 1 to start.');
  decoderOk('image/webp').then(function (ok) {
    if (!ok) srcStatus('This browser cannot read animated WebP or GIF frames. WebM and Lottie still convert. Use Chrome or Edge to compress WebP and GIF.', 'warn');
  });
})();