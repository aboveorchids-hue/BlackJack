/*
 * 牌面辨識：在擷取到的螢幕畫面中自動找出莊家牌組與玩家牌組，讀出每張牌的點數與花色，
 * 再用遊戲自己顯示的總點數一起判斷；另外讀按鈕狀態（是不是輪到你）、下注額（黃色七段數字）、餘額。
 * 所有函式都只吃 {width, height, data(RGBA)}，瀏覽器與 Node 都能用。
 */
(function (root) {
  'use strict';

  // 版面比例（以牌高 H 為單位，量自遊戲畫面）
  const GEO = {
    cardW: 0.733,      // 單張牌寬 / 高
    stepP: 0.367,      // 玩家牌重疊間距
    stepD: 0.41,       // 莊家牌重疊間距
    dealerScale: 0.89, // 莊家牌高 / 玩家牌高
  };
  // 牌角標準化尺寸：牌高 → 200px
  const NORM_H = 200;
  const STRIP_W = 78;   // 約 0.39H（寬的「10」要整個放得下；下一張牌的邊在 0.367H＋0.035H 之後）
  const STRIP_H = 118;  // 約 0.59H
  const RANK_TW = 20, RANK_TH = 30, SUIT_TW = 20, SUIT_TH = 20;
  const STRIP_LEFT = 0.035;  // 牌角往牌左緣外多切的寬度（牌高的比例）

  // ---------- 基本影像工具 ----------
  function resize(img, w, h) {
    // 面積平均縮放（縮小）／雙線性（放大）
    const out = new Uint8ClampedArray(w * h * 4);
    const sx = img.width / w, sy = img.height / h;
    const src = img.data, W = img.width;
    if (sx >= 1 && sy >= 1) {
      for (let y = 0; y < h; y++) {
        const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
        for (let x = 0; x < w; x++) {
          const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
          let r = 0, g = 0, b = 0, n = 0;
          for (let yy = y0; yy < y1; yy++) {
            let p = (yy * W + x0) * 4;
            for (let xx = x0; xx < x1; xx++, p += 4) { r += src[p]; g += src[p + 1]; b += src[p + 2]; n++; }
          }
          const o = (y * w + x) * 4;
          out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
        }
      }
    } else {
      for (let y = 0; y < h; y++) {
        const fy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
        const y0 = Math.floor(fy), y1 = Math.min(img.height - 1, y0 + 1), wy = fy - y0;
        for (let x = 0; x < w; x++) {
          const fx = Math.min(W - 1, Math.max(0, (x + 0.5) * sx - 0.5));
          const x0 = Math.floor(fx), x1 = Math.min(W - 1, x0 + 1), wx = fx - x0;
          const o = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) {
            const a = src[(y0 * W + x0) * 4 + c] * (1 - wx) + src[(y0 * W + x1) * 4 + c] * wx;
            const b2 = src[(y1 * W + x0) * 4 + c] * (1 - wx) + src[(y1 * W + x1) * 4 + c] * wx;
            out[o + c] = a * (1 - wy) + b2 * wy;
          }
          out[o + 3] = 255;
        }
      }
    }
    return { width: w, height: h, data: out };
  }

  function crop(img, x, y, w, h) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) {
      const sy = Math.min(img.height - 1, Math.max(0, y + yy));
      for (let xx = 0; xx < w; xx++) {
        const sx = Math.min(img.width - 1, Math.max(0, x + xx));
        const s = (sy * img.width + sx) * 4, o = (yy * w + xx) * 4;
        out[o] = img.data[s]; out[o + 1] = img.data[s + 1]; out[o + 2] = img.data[s + 2]; out[o + 3] = 255;
      }
    }
    return { width: w, height: h, data: out };
  }

  // 二值影像連通元件（4 連通），回傳每個元件的 bbox 與面積
  function label(mask, w, h) {
    const lab = new Int32Array(w * h);
    const comps = [];
    const stack = new Int32Array(w * h);
    let id = 0;
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || lab[i]) continue;
      id++;
      let sp = 0; stack[sp++] = i; lab[i] = id;
      let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0;
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      comps.push({ id, x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area, cx: sx / area, cy: sy / area });
    }
    return { lab, comps };
  }

  // ---------- 找牌組 ----------
  // 每個像素先算好「最暗的色版」與「彩度」，換門檻時不用重算
  function tones(img) {
    const { data } = img, n = img.width * img.height, mn = new Uint8Array(n), ch = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const hi = r > g ? (r > b ? r : b) : g > b ? g : b, lo = r < g ? (r < b ? r : b) : g < b ? g : b;
      mn[i] = lo; ch[i] = hi - lo;
    }
    return { w: img.width, h: img.height, mn, ch };
  }

  // 自動門檻：參考白＝最亮的一小撮低彩度像素（用固定數量，避免大片深色背景把百分位數拉低）
  function autoThr(tn, tol) {
    const { mn, ch } = tn, n = mn.length, hist = new Uint32Array(256), need = Math.max(40, n * 0.0004);
    for (let i = 0; i < n; i++) if (ch[i] < tol) hist[mn[i]]++;
    let acc = 0, v = 255;
    while (v >= 0 && (acc += hist[v]) < need) v--;
    return Math.max(110, (v < 0 ? 255 : v) * 0.72);
  }

  // 白色區塊：低彩度且夠亮的像素 → 補 1px 的縫（太大會把莊家和玩家兩排黏在一起）→ 連通區塊 → 補洞後夠方正的才留下
  function findGroups(tn, thr, tol) {
    const { w, h, mn, ch } = tn, n = w * h;
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (mn[i] > thr && ch[i] < tol) a[i] = 1;
    const blobs = regions(a, w, h, c => c.h > h * 0.025 && c.h <= h * 0.8 && c.w > c.h * 0.4 && c.w < c.h * 4 && c.area > c.w * c.h * 0.25).filter(c => c.area > c.w * c.h * 0.85);
    // 牌面圖案裡被圍住的小白塊不算另一張牌
    return blobs.filter(c => !blobs.some(d => d !== c && d.x0 <= c.x0 && d.x1 >= c.x1 && d.y0 <= c.y0 && d.y1 >= c.y1 && d.area > c.area));
  }

  // 遮罩 a（會被改掉）：先補 1px 的縫，再分出相連的區塊。want(c) 用外框大小先篩，留下的才算「外圍輪廓以內」的面積
  function regions(a, w, h, want) {
    const n = w * h, b = new Uint8Array(n);
    // 3×3 閉運算（先脹後縮；影像外面脹的時候當 0、縮的時候當 1）
    for (let y = 0, i = 0; y < h; y++) { let l = 0, c = a[i]; for (let x = 0; x < w; x++, i++) { const r = x < w - 1 ? a[i + 1] : 0; b[i] = l | c | r; l = c; c = r; } }
    for (let i = 0; i < n; i++) a[i] = b[i] | (i >= w ? b[i - w] : 0) | (i < n - w ? b[i + w] : 0);
    for (let y = 0, i = 0; y < h; y++) { let l = 1, c = a[i]; for (let x = 0; x < w; x++, i++) { const r = x < w - 1 ? a[i + 1] : 1; b[i] = l & c & r; l = c; c = r; } }
    for (let i = 0; i < n; i++) a[i] = b[i] & (i >= w ? b[i - w] : 1) & (i < n - w ? b[i + w] : 1);
    // 連通區塊（逐列找連續的點，跟上一列相鄰的合併，斜角也算相連）
    const X0 = [], X1 = [], Y = [], up = [];
    const root = k => { while (up[k] !== k) k = up[k] = up[up[k]]; return k; };
    let ps = 0, pe = 0;
    for (let y = 0; y < h; y++) {
      const cs = X0.length; let q = ps;
      for (let x = 0, o = y * w; x < w; x++) {
        if (!a[o + x]) continue;
        const s = x; while (x < w && a[o + x]) x++;
        const k = X0.length; X0.push(s); X1.push(x - 1); Y.push(y); up.push(k);
        while (q < pe && X1[q] < s - 1) q++;
        for (let t = q; t < pe && X0[t] <= x; t++) { const u = root(t), v = root(k); if (u !== v) { if (u < v) up[v] = u; else up[u] = v; } }
      }
      ps = cs; pe = X0.length;
    }
    const box = new Map();
    for (let k = 0; k < X0.length; k++) {
      const r = root(k); let c = box.get(r);
      if (!c) box.set(r, c = { x0: w, y0: Y[k], x1: -1, y1: 0, area: 0, runs: [] });
      if (X0[k] < c.x0) c.x0 = X0[k]; if (X1[k] > c.x1) c.x1 = X1[k]; c.y1 = Y[k]; c.area += X1[k] - X0[k] + 1; c.runs.push(k);
    }
    const out = [];
    for (const c of box.values()) {
      c.w = c.x1 - c.x0 + 1; c.h = c.y1 - c.y0 + 1;
      if (!want(c)) continue;
      c.area = filledArea(c, X0, X1, Y); delete c.runs;
      out.push(c);
    }
    return out;
  }
  // 區塊外圍輪廓以內的面積（牌面上的字和圖案都算）
  function filledArea(c, X0, X1, Y) {
    const W = c.w + 2, H = c.h + 2, m = new Uint8Array(W * H), st = new Int32Array(W * H);
    for (const k of c.runs) m.fill(1, (Y[k] - c.y0 + 1) * W + X0[k] - c.x0 + 1, (Y[k] - c.y0 + 1) * W + X1[k] - c.x0 + 2);
    let sp = 0, out = 1; st[sp++] = 0; m[0] = 1;
    while (sp) {
      const p = st[--sp], x = p % W;
      if (x > 0 && !m[p - 1]) { m[p - 1] = 1; st[sp++] = p - 1; out++; }
      if (x < W - 1 && !m[p + 1]) { m[p + 1] = 1; st[sp++] = p + 1; out++; }
      if (p >= W && !m[p - W]) { m[p - W] = 1; st[sp++] = p - W; out++; }
      if (p < W * (H - 1) && !m[p + W]) { m[p + W] = 1; st[sp++] = p + W; out++; }
    }
    return W * H - out;
  }

  function cardCount(blob, step) {
    const k = (blob.w / blob.h - GEO.cardW) / step;
    const n = Math.round(k) + 1;
    return { n, err: Math.abs(k - Math.round(k)) };
  }

  // 找出「上方莊家牌組＋下方玩家牌組」的配對
  // 依序試：上次成功的門檻 → 自動門檻 → 固定門檻（畫面上有更白的視窗時，自動門檻會太高）
  // quick：只試最可能的幾個門檻（翻轉後輪流試各種方向時用）
  let lastThr = null, goodThr = null;
  function findTable(img, quick) {
    const tn = tones(img), tried = [];
    const look = (thr, tol) => { const best = pairUp(findGroups(tn, thr, tol)); if (best) best.thr = thr; return best; };
    for (const t of quick ? [goodThr, 0, 125] : [lastThr, 0, 150, 125, 90, 65]) {
      if (t === null) continue;
      const thr = t || autoThr(tn, 30);
      if (tried.some(x => Math.abs(x - thr) < (t ? 8 : 3))) continue;
      tried.push(thr);
      const best = look(thr, 30);
      if (best) { lastThr = goodThr = thr; return best; }
    }
    if (quick) return null;
    lastThr = null;
    return look(autoThr(tn, 50), 50);   // 畫面有色雜訊時放寬一次
  }

  function pairUp(blobs) {
    let best = null;
    for (const p of blobs) {
      const pc = cardCount(p, GEO.stepP);
      if (pc.n < 1 || pc.n > 6 || pc.err > 0.22) continue;
      for (const d of blobs) {
        if (d === p) continue;
        const ratio = d.h / p.h;
        if (ratio < 0.8 || ratio > 0.98) continue;
        const gap = p.y0 - d.y1;
        if (gap < -2 || gap > p.h * 0.6) continue;
        // 水平要重疊
        if (Math.min(p.x1, d.x1) - Math.max(p.x0, d.x0) < p.h * 0.2) continue;
        const dc = cardCount(d, GEO.stepD);
        if (dc.n < 1 || dc.n > 8 || dc.err > 0.25) continue;
        const score = pc.err + dc.err + Math.abs(ratio - GEO.dealerScale);
        // 優先選最大的牌桌（避免抓到小助手自己預覽畫面裡的縮圖）
        if (!best || p.h > best.player.h * 1.15 || (p.h > best.player.h * 0.87 && score < best.score)) best = { score, player: p, dealer: d, nP: pc.n, nD: dc.n, errP: pc.err, errD: dc.err };
      }
    }
    return best;
  }

  // 莊家牌組最右邊那張是否為背面（紅色花紋）＝ 輪到玩家
  function dealerHoleHidden(img, dealer, nD) {
    const H = dealer.h;
    const x0 = dealer.x0 + (nD - 1) * GEO.stepD * H + 0.12 * H;
    const x1 = Math.min(dealer.x1 - 0.08 * H, x0 + 0.45 * H);
    const y0 = dealer.y0 + 0.15 * H, y1 = dealer.y1 - 0.15 * H;
    let red = 0, tot = 0;
    for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) {
      const p = (y * img.width + x) * 4;
      const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
      if (r > g + 40 && r > b + 25) red++;
      tot++;
    }
    return tot > 0 && red / tot > 0.45;
  }

  // ---------- 讀牌角 ----------
  // strip：已標準化（牌高=200）的牌角影像 STRIP_W×STRIP_H
  function readStrip(strip) {
    const { width: w, height: h, data } = strip;
    // 估計紙白
    const lum = new Float32Array(w * h);
    const hist = new Uint32Array(256);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      lum[i] = l; hist[Math.min(255, l | 0)]++;
    }
    let acc = 0, paper = 255;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= w * h * 0.3) { paper = v; break; } }
    const ink = new Uint8Array(w * h);
    const inkVal = new Float32Array(w * h);
    const gain = 240 / Math.max(50, paper);   // 以紙白 240 為準；畫面偏暗時紅色也會跟著變淡
    let redVotes = 0, blackVotes = 0, redMax = 60;
    const redness = new Float32Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const r = data[p], m = Math.max(data[p + 1], data[p + 2]);
      if (r > paper * 0.35) { redness[i] = (r - m) * gain; if (redness[i] > redMax) redMax = redness[i]; }
    }
    const redFull = Math.min(120, redMax * 0.85);
    for (let i = 0; i < w * h; i++) {
      const isRed = redness[i] > 45;
      const dark = lum[i] < paper * 0.62;
      if (isRed || dark) {
        ink[i] = 1;
        inkVal[i] = isRed ? Math.min(1, redness[i] / redFull) : Math.min(1, (paper - lum[i]) / (paper * 0.8));
      }
    }
    const { lab, comps } = label(ink, w, h);
    // 排除貼邊的細長陰影線、太小的雜點
    // 濾掉：太小的雜點、貼左右邊的東西（前一張／後一張牌）、細長的牌邊陰影線（不會濾掉 10 的「1」：它只在上半部）
    const edge = c => c.h > h * 0.6 && (c.w <= 5 || c.x1 < 15 || c.x0 > w - 15);
    const ok = comps.filter(c => c.area >= 12 && !edge(c) && c.x0 > 0 && c.x1 < w - 1);
    const rankC = ok.filter(c => c.cy < 70 && c.y0 < 50 && c.h >= 18);
    const suitC = ok.filter(c => c.cy >= 62 && c.y0 >= 50 && c.h >= 10);
    if (!rankC.length || !suitC.length) return null;
    // 花色取最上方那塊（下方可能是大花色圖的一部分）
    suitC.sort((a, b) => a.y0 - b.y0);
    const suit = suitC[0];
    // 點數：合併 y 與第一塊接近的元件（例如 "10"）
    rankC.sort((a, b) => a.x0 - b.x0);
    let rb = null;
    for (const c of rankC) {
      if (c.y0 >= suit.y0 - 10 || c.id === suit.id) continue;
      if (!rb) rb = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, ids: [c.id] };
      else { rb.x0 = Math.min(rb.x0, c.x0); rb.y0 = Math.min(rb.y0, c.y0); rb.x1 = Math.max(rb.x1, c.x1); rb.y1 = Math.max(rb.y1, c.y1); rb.ids.push(c.id); }
    }
    if (!rb) return null;
    for (const c of [suit]) { /* 花色顏色投票 */
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
        const i = y * w + x; if (lab[i] !== c.id) continue;
        if (redness[i] > 45) redVotes++; else blackVotes++;
      }
    }
    const rankFeat = sample(inkVal, lab, rb.ids, w, rb.x0, rb.y0, rb.x1, rb.y1, RANK_TW, RANK_TH);
    const suitFeat = sample(inkVal, lab, [suit.id], w, suit.x0, suit.y0, suit.x1, suit.y1, SUIT_TW, SUIT_TH);
    return {
      rankFeat, suitFeat,
      red: redVotes > blackVotes,
      rankBox: { x0: rb.x0, y0: rb.y0, w: rb.x1 - rb.x0 + 1, h: rb.y1 - rb.y0 + 1 },
      suitBox: { x0: suit.x0, y0: suit.y0, w: suit.w, h: suit.h },
    };
  }

  function sample(val, lab, ids, w, x0, y0, x1, y1, tw, th) {
    const set = new Set(ids);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const out = new Float32Array(tw * th);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const sx0 = x0 + tx * bw / tw, sx1 = x0 + (tx + 1) * bw / tw;
      const sy0 = y0 + ty * bh / th, sy1 = y0 + (ty + 1) * bh / th;
      let s = 0, n = 0;
      for (let y = Math.floor(sy0); y < Math.ceil(sy1); y++) for (let x = Math.floor(sx0); x < Math.ceil(sx1); x++) {
        const i = y * w + x; n++; if (set.has(lab[i])) s += val[i];
      }
      out[ty * tw + tx] = n ? s / n : 0;
    }
    return { v: out, aspect: bw / bh };
  }

  function ncc(a, b) {
    let ma = 0, mb = 0; const n = a.length;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let s = 0, sa = 0, sb = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
    return sa && sb ? s / Math.sqrt(sa * sb) : 0;
  }

  // templates: { rank: [{label, v:[...], aspect}], suit: [{label, v, aspect, red}] }
  function classify(feat, list, extraFilter) {
    let best = null, second = null;
    for (const t of list) {
      if (extraFilter && !extraFilter(t)) continue;
      let s = ncc(feat.v, t.v);
      // 長寬比差太多扣分（例如 10 vs 0）
      s -= Math.min(0.3, Math.abs(Math.log(feat.aspect / t.aspect)) * 0.5);
      if (!best || s > best.score) { if (best && best.label !== t.label) second = best; best = { label: t.label, score: s }; }
      else if (t.label !== best.label && (!second || s > second.score)) second = { label: t.label, score: s };
    }
    if (!best) return null;
    return { label: best.label, score: best.score, margin: best.score - (second ? second.score : 0), second: second && second.label, secondScore: second ? second.score : -1 };
  }

  // 畫面小的時候數字會糊掉：模板也準備糊一點的版本，取比較像的那個
  function softer(list) {
    if (list.soft) return list.soft;
    const blur = (v, w, h) => { const o = new Float32Array(v.length), at = (x, y) => v[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += at(x + i, y + j) * (2 - Math.abs(i)) * (2 - Math.abs(j)); o[y * w + x] = s / 16; } return o; };
    const out = list.slice();
    for (const t of list) { let v = t.v; for (let k = 0; k < 2; k++) { v = blur(v, DIG_TW, DIG_TH); out.push({ label: t.label, v, aspect: t.aspect }); } }
    return list.soft = out;
  }

  // ---------- 讀點數小黑框（遊戲自己顯示的總點數，用來交叉驗證） ----------
  const OVAL_H = 64;           // 標準化高度
  const DIG_TW = 12, DIG_TH = 18;

  // 在牌組左側找黑色圓角框（工作解析度座標）
  function findOval(img, group) {
    const H = group.h;
    const x0 = Math.max(0, Math.round(group.x0 - 3.0 * H)), x1 = Math.max(0, Math.round(group.x0 - 0.05 * H));
    const y0 = Math.max(0, Math.round(group.y0 + 0.12 * H)), y1 = Math.min(img.height - 1, Math.round(group.y1));
    const w = x1 - x0, h = y1 - y0;
    if (w < 5 || h < 5) return null;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = ((y + y0) * img.width + (x + x0)) * 4;
      mask[y * w + x] = Math.max(img.data[p], img.data[p + 1], img.data[p + 2]) < 36 ? 1 : 0;
    }
    // 上方籌碼架的深色邊會從左邊界一路連過來：左緣是黑的那幾列整列清掉
    for (let y = 0; y < h; y++) if (mask[y * w] && mask[y * w + 1] && mask[y * w + 2]) mask.fill(0, y * w, (y + 1) * w);
    let best = null;
    const gc = (group.y0 + group.y1) / 2 - y0;
    for (const c of regions(mask, w, h, c => c.h >= 0.28 * H && c.h <= 0.65 * H && c.w >= 0.3 * H && c.w <= 2.4 * H)) {
      if (c.area / (c.w * c.h) < 0.7) continue;                    // 面積含框內的白字
      const d = Math.abs((c.y0 + c.y1) / 2 - gc);
      if (!best || d < best.d) best = { d, x0: c.x0 + x0, y0: c.y0 + y0, w: c.w, h: c.h };
    }
    return best;
  }

  // ov：標準化後的框內影像（高 OVAL_H）
  // pad：切圖時四周多留的寬度（切圖座標）。只看圓角框內側，框外的桌面與框邊都不算
  function ovalGlyphs(ov, pad) {
    const { width: w, height: h, data } = ov;
    const val = new Float32Array(w * h), mask = new Uint8Array(w * h), lum = new Float32Array(w * h), hist = new Uint32Array(256);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const mx = Math.max(data[p], data[p + 1], data[p + 2]), mn = Math.min(data[p], data[p + 1], data[p + 2]);
      lum[i] = mx - mn < 0.3 * mx + 8 ? 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2] : 0;
      if (pad !== undefined) {
        const R = h / 2 - pad, x = i % w, y = (i - x) / w, dy = y + 0.5 - h / 2, cx0 = pad + R, cx1 = w - pad - R;
        const dx = x + 0.5 < cx0 ? cx0 - x - 0.5 : x + 0.5 > cx1 ? x + 0.5 - cx1 : 0;
        if (dx * dx + dy * dy > (R * 0.86) * (R * 0.86)) lum[i] = 0;
      }
      hist[Math.min(255, lum[i] | 0)]++;
    }
    let acc = 0, hi = 255; while (hi > 0 && (acc += hist[hi]) < Math.max(6, w * h * 0.012)) hi--;   // 字的亮度（隨畫面明暗調整）
    if (hi < 45) return [];
    for (let i = 0; i < w * h; i++) if (lum[i] > hi * 0.42) { mask[i] = 1; val[i] = Math.min(1, (lum[i] - hi * 0.26) / (hi * 0.52)); }
    const { lab, comps } = label(mask, w, h);
    const gl = comps.filter(c => c.h > h * 0.35 && c.h < h * 0.9 && c.x0 > 0 && c.x1 < w - 1 && c.y0 > 0 && c.y1 < h - 1)
      .sort((a, b) => a.x0 - b.x0);
    return gl.map(c => ({ box: c, feat: sample(val, lab, [c.id], w, c.x0, c.y0, c.x1, c.y1, DIG_TW, DIG_TH) }));
  }

  // 解析 "16"、"11/1"、"17/7" → 取 ≤21 的最大值
  function parseOval(labels) {
    const s = labels.join('');
    if (!/^\d{1,2}(\/\d{1,2})?$/.test(s)) return { text: s, value: null };
    const all = s.split('/').map(Number), nums = all.filter(x => x <= 21);
    if (!nums.length) return { text: s, value: all.length === 1 && all[0] <= 31 ? all[0] : null, soft: false }; // 爆牌：22 以上
    return { text: s, value: Math.max(...nums), soft: s.includes('/') };
  }

  // ---------- 整合：讀一個畫面 ----------
  const RANK_VAL = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 10, Q: 10, K: 10 };
  // 牌的點數加總（含軟／硬）是否與點數框一致：有斜線（13/3）＝軟牌；沒斜線＝硬牌（21 點除外）
  function totalMatches(vals, oval) {
    let h = 0, a = false; for (const v of vals) { h += v; if (v === 1) a = true; }
    const soft = a && h + 10 <= 21, bt = soft ? h + 10 : h;
    return bt === oval.value && (bt >= 21 || !!oval.soft === soft);
  }

  // 每個標籤取最像的模板分數：{ label: score }
  function scoreAll(feat, list, filter) {
    const out = {};
    for (const t of list) {
      if (filter && !filter(t)) continue;
      const s = ncc(feat.v, t.v) - Math.min(0.3, Math.abs(Math.log(feat.aspect / t.aspect)) * 0.5); // 長寬比差太多扣分
      if (out[t.label] === undefined || s > out[t.label]) out[t.label] = s;
    }
    return out;
  }
  function top2(sc) {
    let a = null, b = null;
    for (const k in sc) { if (a === null || sc[k] > sc[a]) { b = a; a = k; } else if (b === null || sc[k] > sc[b]) b = k; }
    return [a, b];
  }

  // 一張牌：讀牌角 → 13 種點數各自的分數＋花色
  function readSlot(getCrop, x, y, H, T) {
    const sw = STRIP_W / NORM_H * H, sh = STRIP_H / NORM_H * H;
    const r = readStrip(getCrop(x - STRIP_LEFT * H, y, sw, sh, STRIP_W, STRIP_H));
    if (!r) return { fail: true, scores: {}, rank: null, suit: null, rankScore: 0, rankMargin: 0, suitScore: 0, suitMargin: 0 };
    const sc = scoreAll(r.rankFeat, T.rank), [a, b] = top2(sc);
    const ss = scoreAll(r.suitFeat, T.suit, t => t.red === r.red), [c, d] = top2(ss);
    return { scores: sc, rank: a, rankScore: sc[a], second: b, rankMargin: sc[a] - (b ? sc[b] : 0), suit: c, suitScore: c ? ss[c] : 0, suitMargin: c ? ss[c] - (d ? ss[d] : 0) : 0, red: r.red };
  }

  /*
   * 整手一起判斷：每張牌都有「各點數的像不像分數」，找出「加起來＝遊戲顯示的總點數（含軟硬）」而且整體最像的組合。
   * 回傳 { ranks, cost（為了對上總點數放棄多少分數）, gap（跟次佳組合差多少）, matched }
   */
  function decodeHand(slots, oval) {
    const n = slots.length;
    const cand = slots.map(s => {        // 每個點數值（1..10）最像的那個牌面
      const best = new Array(11).fill(null);
      if (s.fail) { for (let v = 1; v <= 10; v++) best[v] = { r: v === 1 ? 'A' : String(v), c: 0.3 }; return best; }
      for (const r in s.scores) { const v = RANK_VAL[r], c = s.rankScore - s.scores[r]; if (!best[v] || c < best[v].c) best[v] = { r, c }; }
      return best;
    });
    if (!oval || oval.value == null) return null;
    // 動態規劃：狀態＝(點數和, 有沒有 A)，各留最好的兩種組合
    let st = new Map([['0|0', [{ c: 0, r: [] }]]]);
    for (let i = 0; i < n; i++) {
      const nx = new Map();
      for (const [k, list] of st) {
        const [h, a] = k.split('|').map(Number);
        for (let v = 1; v <= 10; v++) {
          const q = cand[i][v]; if (!q) continue;
          const nh = h + v; if (nh > 31) continue;
          const nk = nh + '|' + (a || v === 1 ? 1 : 0);
          let arr = nx.get(nk); if (!arr) nx.set(nk, arr = []);
          for (const p of list) arr.push({ c: p.c + q.c, r: p.r.concat(q.r) });
        }
      }
      for (const [k, arr] of nx) { arr.sort((x, y) => x.c - y.c); if (arr.length > 2) nx.set(k, arr.slice(0, 2)); }
      st = nx;
    }
    const fit = [];
    for (const [k, list] of st) {
      const [h, a] = k.split('|').map(Number), soft = !!a && h + 10 <= 21, t = soft ? h + 10 : h;
      if (t === oval.value && (t >= 21 || !!oval.soft === soft)) fit.push(...list);
    }
    if (!fit.length) return null;
    fit.sort((x, y) => x.c - y.c);
    return { ranks: fit[0].r, cost: fit[0].c, gap: fit.length > 1 ? fit[1].c - fit[0].c : 1 };
  }

  // 用總點數修正一組牌；回傳 true＝對上了、false＝對不上、null＝沒有點數框可對
  function settleHand(slots, oval, fixed, who) {
    if (!oval || oval.value == null) return null;
    if (!slots.some(s => s.fail) && totalMatches(slots.map(s => RANK_VAL[s.rank]), oval)) return true;
    const d = decodeHand(slots, oval);
    if (!d) return false;
    const changed = slots.map((s, i) => (s.rank !== d.ranks[i] ? i : -1)).filter(i => i >= 0);
    // 只允許改一張，而且那張本來就不太確定、改完明顯比其他改法合理
    if (changed.length !== 1 || d.gap < 0.05) return false;
    const s = slots[changed[0]], strong = !s.fail && s.rankScore >= 0.85;
    if (strong && d.cost > 0.06) return false;
    fixed.push({ who, i: changed[0], from: s.rank, to: d.ranks[changed[0]] });
    s.readAs = s.rank; s.rank = d.ranks[changed[0]]; s.inferred = true;
    if (s.fail) { s.fail = false; s.wasFail = true; }
    return true;
  }

  // ---------- 按鈕：不補牌（紅）／補牌（綠）亮著＝輪到你；灰色＝發牌中、莊家回合或結算 ----------
  // a：玩家點數框中心與牌高 { x, y, H }（img 座標）
  const BTN = { stand: [-0.21, 1.07], hit: [4.28, 1.07], dbl: [5.48, 1.07], felt: [4.9, 1.75] };
  function patchColor(img, cx, cy, w, h) {
    // 取較暗的兩成像素平均（避開白字）→ 按鈕底色
    const x0 = Math.max(0, Math.round(cx - w / 2)), x1 = Math.min(img.width, Math.round(cx + w / 2));
    const y0 = Math.max(0, Math.round(cy - h / 2)), y1 = Math.min(img.height, Math.round(cy + h / 2));
    if (x1 - x0 < 4 || y1 - y0 < 3) return null;
    const hist = new Uint32Array(766), step = Math.max(1, Math.floor((x1 - x0) / 40));
    let n = 0;
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const p = (y * img.width + x) * 4; hist[img.data[p] + img.data[p + 1] + img.data[p + 2]]++; n++; }
    let acc = 0, cut = 0; while (cut < 765 && (acc += hist[cut]) < n * 0.2) cut++;
    let r = 0, g = 0, b = 0, m = 0;
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const p = (y * img.width + x) * 4; if (img.data[p] + img.data[p + 1] + img.data[p + 2] <= cut) { r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; m++; } }
    return m ? [r / m, g / m, b / m] : null;
  }
  function colorKind(c) {
    if (!c) return null;
    const mx = Math.max(...c), mn = Math.min(...c), sat = mx ? (mx - mn) / mx : 0;
    if (mx < 25) return 'dark';
    if (sat < 0.12) return 'grey';
    if (c[0] === mx && c[0] > c[1] * 1.25 && sat > 0.3) return 'red';
    if (c[1] === mx && sat > 0.2) return 'green';
    return 'other';
  }
  function readButtons(img, a) {
    const H = a.H, at = k => patchColor(img, a.x + BTN[k][0] * H, a.y + BTN[k][1] * H, 0.95 * H, 0.38 * H);
    const s = at('stand'), h = at('hit'), ks = colorKind(s), kh = colorKind(h);
    if (ks === 'grey' && kh === 'grey') return { state: 'off', dbl: null };
    if (ks !== 'red' || kh !== 'green') return { state: null, dbl: null };
    // 加倍鈕：跟「補牌」同色＝可以加倍；跟桌面同色＝沒有這個按鈕
    const d = at('dbl'), f = at('felt');
    let dbl = null;
    if (d && f) {
      const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), dh = dist(d, h), df = dist(d, f);
      if (dist(h, f) > 12) dbl = dh < df * 0.6 ? true : df < dh * 0.8 ? false : null;
    }
    return { state: 'on', dbl };
  }

  // ---------- 下注額（黃色七段數字，14 位、每三位一個逗號） ----------
  const SEG = [[0.57, 0.087], [0.87, 0.28], [0.87, 0.71], [0.42, 0.913], [0.13, 0.72], [0.13, 0.28], [0.5, 0.5]]; // a b c d e f g
  const SEG_DIGIT = { 63: 0, 6: 1, 91: 2, 79: 3, 102: 4, 109: 5, 125: 6, 124: 6, 7: 7, 39: 7, 127: 8, 111: 9, 103: 9 };
  function readMeter(img, a, dbg) {
    // 先用黃色像素的外框精確對位（離錨點很遠，牌高差 1px 這裡就會差 6px）
    const H0 = a.H, x0 = Math.max(0, Math.round(a.x + 3.25 * H0)), x1 = Math.min(img.width - 1, Math.round(a.x + 6.8 * H0));
    const y0 = Math.max(0, Math.round(a.y + 0.26 * H0)), y1 = Math.min(img.height - 1, Math.round(a.y + 0.72 * H0));
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 1.8 * H0 || h < 0.3 * H0) return null;
    const yel = new Float32Array(w * h); let mx = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = ((y + y0) * img.width + x + x0) * 4, r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
      const v = r > g * 0.8 && g > r * 0.62 ? Math.min(r, g) - b : 0;   // 只要黃色（桌面的綠、按鈕的紅都不算）
      yel[y * w + x] = v; if (v > mx) mx = v;
    }
    if (mx < 40) return null;
    const cols = new Uint16Array(w), rows = new Uint16Array(h), cut = mx * 0.5;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (yel[y * w + x] > cut) { cols[x]++; rows[y]++; }
    let L = 0, Rr = w - 1, T = 0;
    while (L < w && cols[L] < 2) L++;
    while (Rr > 0 && cols[Rr] < 2) Rr--;
    while (T < h && rows[T] < w * 0.04) T++;
    const H = (Rr + 1 - L) / 3.036;                        // 14 位數字的總寬＝3.036 個牌高
    if (Math.abs(H / H0 - 1) > 0.06) return null;          // 寬度不對＝不是下注額
    const W = 0.156 * H, h1 = 0.276 * H, rad = Math.max(0, Math.round(0.01 * H)), vals = [];
    for (let k = 0; k < 14; k++) {
      const gx = Rr + 1 - W - (0.2007 * k + 0.0686 * Math.floor(k / 3)) * H;
      vals.push(SEG.map(([u, v]) => {
        const cx = Math.round(gx + u * W - 0.5), cy = Math.round(T + v * h1 - 0.5); let s = 0, n = 0;
        for (let yy = cy - rad; yy <= cy + rad; yy++) for (let xx = cx - rad; xx <= cx + rad; xx++) if (xx >= 0 && yy >= 0 && xx < w && yy < h) { const p = ((yy + y0) * img.width + xx + x0) * 4; s += (img.data[p] + img.data[p + 1]) / 2; n++; }
        return n ? s / n : 0;
      }));
    }
    const top = Math.max(...vals.map(v => Math.max(...v)));
    if (dbg) dbg.push(top, vals);
    let out = 0;
    for (let k = 13; k >= 0; k--) {
      let bits = 0;
      for (let i = 0; i < 7; i++) { const f = vals[k][i] / top; if (f > 0.5) bits |= 1 << i; if (f > 0.36 && f < 0.6) return null; }   // 半亮不亮＝不採用
      const d = bits === 0 ? 0 : SEG_DIGIT[bits];
      if (d === undefined) return null;
      out = out * 10 + d;
    }
    return out;
  }

  // ---------- 讀餘額（左下角金幣旁的數字） ----------
  // geom：玩家點數框中心與牌高。數字在點數框左下方約 2 個牌高處、金幣圖示右邊。
  // 結算蓋板會讓畫面變暗，所以門檻隨畫面亮度調整；而且每一位的間距、千分位逗號的位置都要合理才採用，
  // 少讀一位（474,541 讀成 74,541）會讓建議下注整個錯掉，寧可回傳 null 等下一幀。
  function readBalance(getCrop, geom, digitT) {
    const { ocx, ocy, H } = geom, OH = 64, w0 = 2.35 * H, h0 = 0.5 * H;
    const img = getCrop(ocx - 2.15 * H, ocy + 2.36 * H, w0, h0, Math.round(OH * w0 / h0), OH);
    const w = img.width, h = img.height, d = img.data, lum = new Float32Array(w * h), hist = new Uint32Array(256);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) { const l = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]; lum[i] = l; hist[Math.min(255, l | 0)]++; }
    const pct = q => { let a = 0; for (let v = 0; v < 256; v++) { a += hist[v]; if (a >= w * h * q) return v; } return 255; };
    const bg = pct(0.5), hi = pct(0.995);
    if (hi - bg < 45) return null;
    const cut = bg + (hi - bg) * 0.5, val = new Float32Array(w * h), mask = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const mx = Math.max(d[p], d[p + 1], d[p + 2]), mn = Math.min(d[p], d[p + 1], d[p + 2]);
      if (lum[i] > cut && mx - mn < 0.3 * mx) mask[i] = 1;
      val[i] = Math.max(0, Math.min(1, (lum[i] - bg - (hi - bg) * 0.15) / ((hi - bg) * 0.75)));
    }
    const { lab, comps } = label(mask, w, h);
    const big = comps.filter(c => c.h > h * 0.28 && c.h < h * 0.75 && c.w < c.h * 6 && c.area > c.w * c.h * 0.15);
    if (!big.length) return null;
    const hs = big.map(c => c.h).sort((a, b) => a - b), hD = hs[hs.length >> 1];   // 數字高度（取中位數）
    const dg = [];
    for (const c of big.filter(c => Math.abs(c.h - hD) <= Math.max(2, hD * 0.12)).sort((a, b) => a.x0 - b.x0)) {
      // 畫面小的時候相鄰的數字會黏在一起（例如 44）：依字寬算出有幾個字，從最細的地方切開
      const m = Math.round((c.w / hD - 0.64) / 0.757) + 1;
      if (m <= 1) { dg.push(c); continue; }
      const ink = x => { let n = 0; for (let y = c.y0; y <= c.y1; y++) if (lab[y * w + x] === c.id) n++; return n; };
      let from = c.x0;
      for (let i = 1; i <= m; i++) {
        let cut = c.x1 + 1;
        if (i < m) { const e = c.x0 + c.w * i / m; let bn = 1e9; for (let x = Math.round(e - 0.16 * hD); x <= e + 0.16 * hD; x++) { const n = ink(x) + Math.abs(x - e) * 0.05; if (n < bn) { bn = n; cut = x; } } }
        const x0 = from, x1 = i < m ? cut - 1 : c.x1;
        dg.push({ id: c.id, whole: c, x0, x1, y0: c.y0, y1: c.y1, w: x1 - x0 + 1, h: c.h });
        from = i < m && ink(cut) === 0 ? cut + 1 : cut;
      }
    }
    if (!dg.length || dg[0].x0 <= 0) return null;
    // 由左到右：間距＝一個字寬（0.757 倍字高）或「字寬＋逗號」（1.136 倍）
    const run = [dg[0]], comma = [];
    for (let i = 1; i < dg.length; i++) {
      const g = (dg[i].x0 + dg[i].x1 - run[run.length - 1].x0 - run[run.length - 1].x1) / 2 / hD;
      if (g > 0.6 && g < 0.94) comma.push(false); else if (g >= 0.94 && g < 1.32) comma.push(true); else if (g >= 2.4) break; else return null;
      run.push(dg[i]);
    }
    const n = run.length;
    if (n > 12) return null;
    for (let i = 0; i < comma.length; i++) if (comma[i] !== ((n - 1 - i) % 3 === 0)) return null;   // 逗號只能在千分位
    // 前後緊鄰的位置不能還有別的亮東西（避免第一位或最後一位沒讀到）
    for (const c of comps) {
      if (c.h < hD * 0.45 || run.some(d => d === c || d.whole === c) || (c.y0 > run[0].y0 + hD * 0.6 && c.h < hD * 0.75)) continue;   // 太小的、逗號（在下半部）不算
      const gl = (run[0].x0 - c.x1) / hD, gr = (c.x0 - run[n - 1].x1) / hD;
      if ((gl > -0.2 && gl < 0.75) || (gr > -0.2 && gr < 0.75) || (gl < 0 && gr < 0)) return null;
    }
    let digits = '';
    const tpl = hD * h0 / OH < 16 ? softer(digitT) : digitT;     // 原始畫面上數字不到 16 像素高才用糊的模板
    for (const c of run) {
      const q = classify(sample(val, lab, [c.id], w, c.x0, c.y0, c.x1, c.y1, DIG_TW, DIG_TH), tpl, t => t.label !== '/');
      if (!q || q.score < 0.5 || q.margin < (q.score < 0.6 ? 0.1 : 0.03)) return null;
      digits += q.label;
    }
    if (n > 1 && digits[0] === '0') return null;
    return Number(digits);
  }

  // 點數框裡的數字
  function readOval(small, grp, k, ox, oy, getCrop, T) {
    const o = findOval(small, grp);
    if (!o) return null;
    const pad = 0.1 * o.h, sh = o.h + 2 * pad, sw = o.w + 2 * pad;
    const img = getCrop(ox + (o.x0 - pad) * k, oy + (o.y0 - pad) * k, sw * k, sh * k, Math.round(OVAL_H * sw / sh), OVAL_H);
    const gl = ovalGlyphs(img, OVAL_H * pad / sh);
    const r = parseOval(gl.map(g => { const c = classify(g.feat, T.digit); return c && c.score > 0.5 ? c.label : '?'; }));
    r.cx = ox + (o.x0 + o.w / 2) * k; r.cy = oy + (o.y0 + o.h / 2) * k; r.h = o.h * k;
    return r;
  }

  // 整數倍縮小（區塊平均）＋裁切
  function shrink(img, x0, y0, w, h, k) {
    x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
    const ow = Math.floor(Math.min(img.width - x0, w) / k), oh = Math.floor(Math.min(img.height - y0, h) / k);
    if (ow < 20 || oh < 20) return null;
    const out = new Uint8ClampedArray(ow * oh * 4), D = img.data, W = img.width, kk = k * k;
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < k; j++) { let p = ((y0 + y * k + j) * W + x0 + x * k) * 4; for (let i = 0; i < k; i++, p += 4) { r += D[p]; g += D[p + 1]; b += D[p + 2]; } }
      const o = (y * ow + x) * 4;
      out[o] = r / kk; out[o + 1] = g / kk; out[o + 2] = b / kk; out[o + 3] = 255;
    }
    return { width: ow, height: oh, data: out, x0, y0 };
  }

  // 從整張畫面（工作解析度）找牌桌的大概位置 → 錨點（玩家點數框中心與牌高）
  function locate(small, quick) {
    const tab = findTable(small, quick);
    if (!tab) return null;
    const P = tab.player, H = P.h, o = findOval(small, P);
    const guess = { x: P.x0 + 0.09 * H * (tab.nP - 2) - 1.22 * H, y: P.y0 + 0.48 * H, H };
    if (o && Math.abs(o.x0 + o.w / 2 - guess.x) < 0.6 * H) return { x: o.x0 + o.w / 2, y: o.y0 + o.h / 2, H, exact: true };
    return guess;
  }

  // 牌桌範圍（以錨點為準）：含按鈕、下注額、餘額
  const ROI = { l: 2.5, r: 6.75, t: 1.85, b: 2.95 };

  /*
   * 讀一張「牌桌範圍」的影像。
   * img：{width,height,data}；a：錨點 { x, y, H }（img 座標；可以差一點，會重新對準）；T：模板
   * 回傳 ok（有沒有看到兩排牌）、cards…、buttons、balance、meter、anchor（校正後）
   */
  function readTable(img, a, T, opt) {
    const getCrop = (x, y, w, h, ow, oh) => cropResize(img, x, y, w, h, ow, oh);
    const k = a.H >= 90 ? 2 : 1;
    const zone = shrink(img, a.x - 1.1 * a.H, a.y - 1.8 * a.H, 5.5 * a.H, 2.55 * a.H, k);
    const out = { ok: false, anchor: a, empty: false, buttons: { state: null, dbl: null }, meter: null, balance: null };
    const tab = zone && whiteEnough(zone, a.H / k) && findTable(zone);
    if (!tab) {
      out.box = boxPresent(img, a);
      out.balance = readBalance(getCrop, { ocx: a.x, ocy: a.y, H: a.H }, T.digit);
      out.empty = out.box;                          // 點數框還在原位＝牌桌沒動，只是沒有牌
      if (out.box) { out.buttons = readButtons(img, a); out.meter = readMeter(img, a); }
      return out;
    }
    const up = b => ({ x0: zone.x0 + b.x0 * k, y0: zone.y0 + b.y0 * k, w: b.w * k, h: b.h * k, x1: zone.x0 + (b.x1 + 1) * k, y1: zone.y0 + (b.y1 + 1) * k });
    const P = up(tab.player), D = up(tab.dealer);
    Object.assign(out, { ok: true, nP: tab.nP, nD: tab.nD, geomErr: Math.max(tab.errP, tab.errD), P, D, hidden: dealerHoleHidden(zone, tab.dealer, tab.nD) });
    out.ovalP = readOval(zone, tab.player, k, zone.x0, zone.y0, getCrop, T);
    out.ovalD = readOval(zone, tab.dealer, k, zone.x0, zone.y0, getCrop, T);
    const o = out.ovalP;
    if (o && o.h > 0.33 * P.h && o.h < 0.6 * P.h) out.anchor = { x: o.cx, y: o.cy, H: P.h };
    else out.anchor = { x: P.x0 + 0.09 * P.h * (tab.nP - 2) - 1.22 * P.h, y: P.y0 + 0.48 * P.h, H: P.h };
    out.anchorExact = !!o;
    const A = out.anchor;
    out.buttons = readButtons(img, A);
    if (out.buttons.state === 'on') out.hidden = true;   // 輪到你的時候莊家一定還有一張蓋牌
    out.meter = readMeter(img, A);
    out.balance = readBalance(getCrop, { ocx: A.x, ocy: A.y, H: A.H }, T.digit);

    // 玩家的牌
    out.fixed = [];
    out.player = [];
    const stepOf = (g, n) => (n > 1 ? (g.w - GEO.cardW * g.h) / (n - 1) : 0);   // 由牌組實際寬度回推間距，張數多也不會累積誤差
    for (let i = 0; i < tab.nP; i++) out.player.push(readSlot(getCrop, P.x0 + i * stepOf(P, tab.nP), P.y0, P.h, T));
    out.totalOk = settleHand(out.player, out.ovalP, out.fixed, 'P');
    // 莊家：輪到玩家時只看明牌；翻開後讀整手
    out.dealer = readSlot(getCrop, D.x0, D.y0, D.h, T);
    if (out.hidden) {
      out.dealerOk = settleHand([out.dealer], out.ovalD, out.fixed, 'D');
      if (out.dealerOk === false && out.ovalD.value >= 2 && out.ovalD.value <= 11 && (out.ovalD.value === 11) === !!out.ovalD.soft) {
        // 明牌只需要點數：字形對不上時以遊戲顯示的點數為準
        const nr = out.ovalD.value === 11 ? 'A' : String(out.ovalD.value);
        out.fixed.push({ who: 'D', i: 0, from: out.dealer.rank, to: nr });
        out.dealer.readAs = out.dealer.rank; out.dealer.rank = nr; out.dealer.inferred = true; out.dealer.fail = false; out.dealerOk = true;
      }
    } else if (tab.nD >= 2) out.dealerHand = readDealerHand(getCrop, D, tab.nD, out.ovalD, out.dealer, T);

    const okP = out.totalOk === true || (out.totalOk === null && out.player.every(c => !c.fail && c.rankScore > 0.6));
    const okD = out.dealerOk === true || ((out.dealerOk === null || out.dealerOk === undefined) && !out.dealer.fail && out.dealer.rankScore > 0.6);
    out.consistent = okP && okD;
    out.readable = !out.dealer.fail && !out.player.some(c => c.fail);
    return out;
  }

  // 白色像素夠不夠兩張牌（沒牌時省掉找牌的時間）
  function whiteEnough(z, H) {
    let n = 0; const need = 0.3 * H * H;
    for (let i = 0; i < z.data.length; i += 4) { const r = z.data[i], g = z.data[i + 1], b = z.data[i + 2]; if (Math.min(r, g, b) > 60 && Math.max(r, g, b) - Math.min(r, g, b) < 45 && ++n > need) return true; }
    return false;
  }

  // 莊家翻開後的整手牌：張數以牌組寬度推算，必須與莊家點數框一致才採用
  function readDealerHand(getCrop, D, nD, oval, first, T) {
    const H = D.h, tryN = (n, step) => {
      const s = []; for (let i = 0; i < n; i++) s.push(i === 0 ? Object.assign({}, first) : readSlot(getCrop, D.x0 + i * step * H, D.y0, H, T));
      const fixed = [], ok = settleHand(s, oval, fixed, 'D');
      return { cards: s, ok: ok === true, n };
    };
    const stepFor = n => (D.w / H - GEO.cardW) / (n - 1);
    const r = tryN(nD, stepFor(nD));
    if (r.ok || !oval || oval.value == null) return r;
    for (let n = 2; n <= 7; n++) { // 間距跟預期不同時（牌多的時候可能疊得更密）
      const step = stepFor(n);
      if (n === nD || step < 0.18 || step > 0.6) continue;
      const q = tryN(n, step);
      if (q.ok && q.cards.every(c => c.rankScore > 0.8)) return q;
    }
    return r;
  }

  // 沒有牌的時候：玩家點數框（黑色圓角框）還在原位嗎？
  function boxPresent(img, a) {
    const H = a.H; let dark = 0, n = 0, out = 0, m = 0;
    for (let i = -5; i <= 5; i++) for (const dy of [-0.17, 0.17]) { const v = px(img, a.x + i * 0.045 * H, a.y + dy * H); if (v >= 0) { n++; if (v < 45) dark++; } }
    for (const [dx, dy] of [[0, -0.36], [0, 0.36], [-0.5, 0], [0.5, 0], [-0.25, 0.36], [0.25, 0.36]]) { const v = px(img, a.x + dx * H, a.y + dy * H); if (v >= 0) { m++; if (v >= 45) out++; } }
    return n > 0 && dark / n > 0.85 && m > 0 && out / m > 0.6;
  }
  function px(img, x, y) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= img.width || y >= img.height) return -1; const p = (y * img.width + x) * 4; return Math.max(img.data[p], img.data[p + 1], img.data[p + 2]); }

  // 切圖並縮放到指定大小：放大用雙線性、縮小用面積平均（子像素精度）
  function cropResize(img, x, y, w, h, ow, oh) {
    const out = new Uint8ClampedArray(ow * oh * 4), D = img.data, W = img.width, Hh = img.height;
    const sx = w / ow, sy = h / oh, nx = Math.max(1, Math.ceil(sx)), ny = Math.max(1, Math.ceil(sy)), tot = nx * ny;
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) {
      let r = 0, g = 0, b = 0;
      for (let q = 0; q < ny; q++) for (let p = 0; p < nx; p++) {
        const fx = x + (i + (p + 0.5) / nx) * sx - 0.5, fy = y + (j + (q + 0.5) / ny) * sy - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), wx = fx - x0, wy = fy - y0;
        const xa = x0 < 0 ? 0 : x0 >= W ? W - 1 : x0, xb = x0 + 1 < 0 ? 0 : x0 + 1 >= W ? W - 1 : x0 + 1;
        const ya = (y0 < 0 ? 0 : y0 >= Hh ? Hh - 1 : y0) * W, yb = (y0 + 1 < 0 ? 0 : y0 + 1 >= Hh ? Hh - 1 : y0 + 1) * W;
        const a = (ya + xa) * 4, c = (ya + xb) * 4, d = (yb + xa) * 4, e = (yb + xb) * 4;
        const w1 = (1 - wx) * (1 - wy), w2 = wx * (1 - wy), w3 = (1 - wx) * wy, w4 = wx * wy;
        r += D[a] * w1 + D[c] * w2 + D[d] * w3 + D[e] * w4;
        g += D[a + 1] * w1 + D[c + 1] * w2 + D[d + 1] * w3 + D[e + 1] * w4;
        b += D[a + 2] * w1 + D[c + 2] * w2 + D[d + 2] * w3 + D[e + 2] * w4;
      }
      const o = (j * ow + i) * 4;
      out[o] = r / tot; out[o + 1] = g / tot; out[o + 2] = b / tot; out[o + 3] = 255;
    }
    return { width: ow, height: oh, data: out };
  }

  const api = { GEO, ROI, RANK_VAL, resize, cropResize, shrink, label, findTable, locate, readTable, readButtons, readMeter, readBalance, boxPresent, readStrip, classify, decodeHand, totalMatches, parseOval };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BJVision = api;
})(typeof self !== 'undefined' ? self : this);
