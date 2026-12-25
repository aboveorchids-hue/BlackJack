/*
 * 螢幕擷取：分享畫面 → 找到牌桌（自動試各種方向）→ 鎖定後每幀只讀「牌桌那一塊」。
 *
 * iPad 翻轉後，分享出來的畫面可能維持開始分享時的方向（內容變成側躺），甚至被拉長，
 * 所以每一幀都可以套用「旋轉／對調長寬」再讀；找不到牌桌時輪流試各種組合，成功過的組合會記起來。
 */
(function (root) {
  'use strict';
  const V = root.BJVision, TPL = root.BJTemplates;
  const T = { rank: TPL.rank, suit: TPL.suit, digit: TPL.digit };
  const MODES = [];
  for (const swap of [false, true]) for (const rot of [0, 90, 270, 180]) MODES.push({ rot, swap });
  const RES = [480000, 1100000];     // 全畫面搜尋的解析度（像素數）；遊戲視窗很小時用高的
  const READ_H = 130;                // 讀牌時的牌高上限（畫面更大就先縮小，省時間）

  // iPad 目前的旋轉角度（0/90/180/270）
  function deviceAngle() {
    const s = root.screen, a = s && s.orientation && typeof s.orientation.angle === 'number' ? s.orientation.angle : typeof root.orientation === 'number' ? root.orientation : 0;
    return ((a % 360) + 360) % 360;
  }
  const modeIndex = (rot, swap) => MODES.findIndex(m => m.rot === rot && m.swap === swap);
  // 讀到的牌加起來＝遊戲自己顯示的總點數，才算方向正確（被拉長的畫面有時也像牌桌，但讀不出來）
  const isSolid = t => !!(t && t.ok && (t.totalOk === true || t.consistent === true));
  const isClear = t => !!(t && (t.empty || isSolid(t) || (t.ok && t.hidden && t.geomErr < 0.1 && t.readable)));

  class Capture {
    constructor(video, learned, onLearn) {
      this.video = video; this.learned = learned || {}; this.onLearn = onLearn || (() => {});
      this.work = document.createElement('canvas'); this.wctx = this.work.getContext('2d', { willReadFrequently: true });
      this.roi = document.createElement('canvas'); this.rctx = this.roi.getContext('2d', { willReadFrequently: true });
      this.reset();
      const ch = () => this.changed();
      root.addEventListener('orientationchange', ch);
      if (root.screen && screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', ch);
      video.addEventListener('resize', ch);
      this.rvfc = typeof video.requestVideoFrameCallback === 'function';
    }

    reset() {
      const now = performance.now();
      this.lock = null; this.good = { mode: 0, res: 0 }; this.probe = 0; this.pass = 0; this.hot = null;
      this.solidAt = -1e9; this.clearAt = -1e9; this.changeAt = now; this.searchAt = -1e9; this.readAtT = -1e9;
      this.vw = this.vh = 0; this.startAngle = deviceAngle(); this.angleKey = null; this.searching = false;
      this.prev = null; this.last = null; this.fresh = true; this.again = 0; this.frames = 0; this.ticks = 0;
    }

    // 開始分享後呼叫：有新畫面時做記號（畫面沒變就不必重讀）
    begin() {
      this.reset(); this.on = true;
      if (!this.rvfc) return;
      const cb = () => { this.fresh = true; this.frames++; if (this.on) this.video.requestVideoFrameCallback(cb); };
      this.video.requestVideoFrameCallback(cb);
    }
    end() { this.on = false; this.lock = null; this.last = null; this.prev = null; }

    // 翻轉、視窗大小改變 → 馬上重新找
    changed() { this.lock = null; this.last = null; this.prev = null; this.solidAt = this.clearAt = -1e9; this.probe = 0; this.hot = null; this.changeAt = performance.now(); }

    // 分享開始後畫面方向通常不會跟著轉：用「開始時角度 → 目前角度」直接推算要把畫面轉幾度
    checkAngle() {
      const a = deviceAngle(), key = this.startAngle + '>' + a;
      if (key === this.angleKey) return;
      this.angleKey = key;
      let m = this.learned[key];
      if (m === undefined || !MODES[m]) m = modeIndex((a - this.startAngle + 360) % 360, false);
      this.good = { mode: m < 0 ? 0 : m, res: this.good.res };
      this.changed();
    }

    // 套用方向後的畫面大小
    size(m) {
      const w = m.swap ? this.vh : this.vw, h = m.swap ? this.vw : this.vh;
      return m.rot === 90 || m.rot === 270 ? [h, w, w, h] : [w, h, w, h];
    }
    // 把（套用方向後）畫面中從 (sx, sy) 開始的區域，縮放 k 倍畫到 canvas
    draw(cv, ctx, m, sx, sy, k, w, h) {
      const [fw, fh, dw, dh] = this.size(m);
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = k < 0.6 ? 'medium' : 'high';
      ctx.setTransform(k, 0, 0, k, -sx * k, -sy * k);
      if (m.rot === 90) { ctx.translate(fw, 0); ctx.rotate(Math.PI / 2); }
      else if (m.rot === 180) { ctx.translate(fw, fh); ctx.rotate(Math.PI); }
      else if (m.rot === 270) { ctx.translate(0, fh); ctx.rotate(-Math.PI / 2); }
      ctx.drawImage(this.video, 0, 0, dw, dh);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    // 只讀牌桌那一塊。an＝{ mode, x, y, H }（套用方向後的原始像素；玩家點數框中心與牌高）
    readTable(an) {
      const m = MODES[an.mode], k = Math.min(1, READ_H / an.H), I = V.ROI, sx = an.x - I.l * an.H, sy = an.y - I.t * an.H;
      const w = Math.round((I.l + I.r) * an.H * k), h = Math.round((I.t + I.b) * an.H * k);
      this.draw(this.roi, this.rctx, m, sx, sy, k, w, h);
      const img = this.rctx.getImageData(0, 0, w, h), px = new Uint32Array(img.data.buffer);
      // 跟上一幀完全一樣（同一個位置）→ 沿用上次的結果
      const p = this.prev;
      if (p && p.w === w && p.h === h && p.an === an && same(p.px, px)) return p.t;
      const t = V.readTable(img, { x: I.l * an.H * k, y: I.t * an.H * k, H: an.H * k }, T);
      t.at = { mode: an.mode, x: sx + t.anchor.x / k, y: sy + t.anchor.y / k, H: t.anchor.H / k };
      this.prev = { w, h, an, px, t };
      return t;
    }

    // 整張畫面用某個方向找牌桌
    tryMode(c, quick) {
      const m = MODES[c.mode], [fw, fh] = this.size(m);
      const w = Math.min(fw, Math.round(Math.sqrt(RES[c.res] * fw / fh))), k = w / fw, h = Math.round(fh * k);
      this.draw(this.work, this.wctx, m, 0, 0, k, w, h);
      const a = V.locate(this.wctx.getImageData(0, 0, w, h), quick);
      return a ? this.readTable({ mode: c.mode, x: a.x / k, y: a.y / k, H: a.H / k }) : null;
    }
    // 這一輪除了「目前方向」還要試哪幾種：單純旋轉最常見（隔輪就試），再來是被拉長的，最後才用高解析度找小視窗
    probes() {
      const g = this.good.mode, n = this.probe++, low = a => a.filter(m => m !== g).map(mode => ({ mode, res: 0 }));
      if (n % 2 === 0) return low([0, 1, 2, 3]);
      if (n % 4 === 1) return low([4, 5, 6, 7]);
      const hi = MODES.map((_, m) => m).filter(m => m !== g), k = 3 * ((n - 3) / 4);
      return [0, 1, 2].map(i => ({ mode: hi[(k + i) % hi.length], res: 1 }));
    }

    accept(t, now) {
      const a = t.at, L = this.lock;
      this.solidAt = this.clearAt = now;
      // 位置只有小誤差就保持不動（畫面沒變時才能整塊沿用）；真的移動了才更新
      if (!L || L.mode !== a.mode || Math.abs(L.x - a.x) > 0.03 * a.H || Math.abs(L.y - a.y) > 0.03 * a.H || Math.abs(L.H / a.H - 1) > 0.02) this.lock = a;
      if (this.good.mode !== a.mode) this.good = { mode: a.mode, res: 0 };
      if (this.angleKey && this.learned[this.angleKey] !== a.mode) { this.learned[this.angleKey] = a.mode; this.onLearn(this.learned); }
    }

    // 每一輪呼叫一次：回傳這一幀的讀牌結果（沒有畫面時 null）
    read(now) {
      const v = this.video, vw = v.videoWidth, vh = v.videoHeight;
      if (!vw || !vh) return null;
      if (vw !== this.vw || vh !== this.vh) { if (this.vw) this.changed(); this.vw = vw; this.vh = vh; }
      this.checkAngle();
      // 沒有新畫面：內容一定跟上次一樣，不必重讀。通知有時比畫面早到，所以收到通知後多讀兩次；平時每 0.25 秒也重讀一次
      if (this.rvfc && !this.fresh && this.again <= 0 && this.last && now - this.readAtT < 250) return this.last;
      const told = this.fresh || this.again > 0;
      this.again = this.fresh ? 2 : this.again - 1;
      this.fresh = false; this.readAtT = now; this.ticks++;
      let t = this.lock ? this.readTable(this.lock) : null;
      if (this.rvfc && !told && this.last && this.lock && t !== this.last) this.rvfc = false;   // 畫面變了卻沒收到通知 → 不再依賴通知，改成每次都讀
      if (isSolid(t)) this.accept(t, now); else if (isClear(t)) this.clearAt = now;
      const lost = !isClear(t) && now - this.clearAt > 500;
      if (lost && !this.searching) this.probe = 0;
      this.searching = lost;
      // 剛找不到（翻轉、移動視窗）時全力找；很久都沒有（切到別的畫面）就放慢，省電
      const since = now - Math.max(this.clearAt, this.changeAt);
      if (lost && now - this.searchAt >= (since < 8000 ? 60 : since < 60000 ? 300 : 900)) {
        t = this.search(now) || t;
        this.searchAt = performance.now();
      }
      this.last = t || { ok: false, empty: false, buttons: { state: null, dbl: null }, meter: null, balance: null };
      return this.last;
    }

    search(now) {
      const look = (mode, res, quick) => {
        const t = this.tryMode({ mode, res }, quick);
        if (isSolid(t)) { this.lock = null; this.hot = null; this.accept(t, now); return { t, hit: true }; }
        if (t && t.ok && t.geomErr < 0.12) this.hot = { mode, res, at: now };
        return { t, hit: false };
      };
      const n = this.pass++, hot = this.hot && now - this.hot.at < 2000 ? this.hot : null;
      // 上一輪在這個方向看到牌、只是還沒發完 → 先看它，輪到你的那一刻就能鎖定（每隔一輪還是全部找一次，免得認錯方向）
      if (hot) { const r = look(hot.mode, hot.res); if (r.hit) return r.t; if (n & 1) return hot.mode === this.good.mode ? r.t : null; }
      const g = look(this.good.mode, (n >> (hot ? 1 : 0)) & 1), a = g.t;
      if (g.hit) return a;
      for (const c of this.probes()) { const r = look(c.mode, c.res, true); if (r.hit) return r.t; }
      if (a && a.ok && a.geomErr < 0.1 && !this.lock) this.lock = a.at;   // 看到牌但還讀不完整（發牌動畫中）→ 先鎖位置
      return a;
    }

    // 目前方向的完整畫面（回報讀錯時用）
    snapshot() {
      const m = MODES[(this.lock || this.good).mode], [fw, fh] = this.size(m), k = Math.min(1, 2400 / Math.max(fw, fh)), c = document.createElement('canvas');
      this.draw(c, c.getContext('2d'), m, 0, 0, k, Math.round(fw * k), Math.round(fh * k));
      return c;
    }

    describe(now) {
      const m = MODES[(this.lock || this.good).mode];
      return `擷取 ${this.vw}×${this.vh}・iPad ${deviceAngle()}°（開始 ${this.startAngle}°）・畫面轉 ${m.rot}°${m.swap ? '（對調）' : ''}・${this.searching ? '搜尋牌桌中…' : now - this.clearAt < 3000 ? '已鎖定' : '待命'}`;
    }
  }

  function same(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  root.BJCapture = { Capture, MODES, isSolid, isClear };
})(typeof self !== 'undefined' ? self : this);
