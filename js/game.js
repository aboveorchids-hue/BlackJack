/*
 * 牌局追蹤：把每一幀的讀牌結果整理成「一局一局」，核對輸贏是不是照規則、
 * 統計實際 vs 預期，並檢查遊戲是「每局重新洗牌」還是「牌靴一直沿用」。
 * 純邏輯、沒有畫面，瀏覽器與 Node 都能用。
 */
(function (root) {
  'use strict';
  const E = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.BJEngine;

  // 照建議（依餘額成長最快）打時，每局平均贏幾注與標準差（精確計算）
  const EV_PER_HAND = 0.0690, SD_PER_HAND = 1.198;
  const val = r => E.RANK_VALUE[r];
  const cards = a => a.map(c => E.card(c.r, c.s));
  const str = a => a.map(c => c.r + (c.s || '')).join(' ');
  const parse = s => (s ? s.split(' ').map(x => { const m = /^(10|[2-9AJQK])([SHDC])?$/.exec(x); return m ? { r: m[1], s: m[2] || null } : null; }).filter(Boolean) : []);

  // ---------- 一局一局的追蹤 ----------
  /*
   * feed(f)：每一幀呼叫。f = {
   *   t 毫秒, table 有沒有牌, box 沒牌但點數框還在,
   *   player [{r,s}], pOk（與遊戲總點數一致）, up {r,s}, uOk, dealer [{r,s}]（莊家翻開且與點數框一致才給）,
   *   btn 'on'|'off'|null, bet（黃色數字讀到的下注額，可為 null） }
   * balance(v, t)：顯示餘額「穩定」變成新數字時呼叫。遊戲一放注就先扣款，贏的錢等牌收掉才加回來。
   * onHand(hand)：一局結束（牌收掉）；onMoney(hand)：那一局的實際輸贏確定。
   */
  class Tracker {
    constructor(cb) {
      this.cb = cb || {};
      this.reset();
    }
    reset() {
      this.cur = null; this.last = null;
      this.gone = 0; this.goneAt = 0; this.clash = 0;
      this.value = null;    // 目前顯示餘額
      this.base = null;     // 這局下注前的餘額
      this.staked = 0;      // 已經從餘額扣掉、放在桌上的籌碼
      this.late = false;    // 牌局中途才開始讀，這局的注還沒加回來
      this.meter = null; this.meterV = null; this.meterN = 0;   // 黃色數字穩定讀到的下注額
    }

    // 桌上籌碼＋顯示餘額＝這局下注前的總餘額
    total() { return this.value == null ? null : this.value + this.staked; }

    // late：第一次讀到餘額時牌局已經開始（這局的注已經扣掉了，等讀到下注額再加回來）
    balance(v, t, late) {
      const prev = this.value;
      this.value = v;
      if (prev == null) this.late = !!late;
      if (prev == null || v === prev) { if (this.base == null) this.base = v; return; }
      if (this.merged(v)) return;
      if (v < prev) {
        // 這局輸贏已定還在扣錢：那是下一局的注（自動接著發牌），不是加倍
        const c = this.cur;
        if (c && this.staked > 0 && c.dealer && this.result(c) != null && !this.maybeDoubled(c)) { c.closed = true; this.finish(t); }
        if (this.staked === 0) { this.settleMoney(prev); this.base = prev; }
        this.staked += prev - v;
        return;
      }
      // 變多：上一局的派彩（或加值）。新的一局已經開始、又對不上規則時，當作派彩後已經扣了這局的注
      if (this.cur && this.staked === 0 && this.last && this.last.money == null) {
        const bet = this.cur.bet || this.last.bet;
        if (bet) { this.last.money = undefined; this.base = v + bet; this.staked = bet; return; }
      }
      if (this.staked > 0 && !this.cur) this.staked = 0;
      if (!this.cur) this.base = v;
    }

    // 派彩和下一局的下注疊在一起（玩很快、或開「加速」）：中間的餘額沒停穩過，用規則算出來的輸贏推回去
    merged(v) {
      const e = this.staked === 0 ? this.expectedAfter() : null, c = this.cur, bet = (c && c.bet) || this.meter || (this.last && this.last.bet);
      if (e == null || !bet) return false;
      const k = v === e - bet ? 1 : c && c.player.length === 3 && v === e - 2 * bet ? 2 : 0;
      if (!k) return false;
      this.settleMoney(e); this.base = e; this.staked = k * bet;
      return true;
    }

    settleMoney(after) {
      const h = this.last;
      if (!h || h.money !== null || h.base == null) return;
      h.money = after - h.base;
      if (this.cb.onMoney) this.cb.onMoney(h);
    }

    // 這局結束後（派彩動畫跑完前）就能算出來的餘額；不知道就回傳 null
    expectedAfter() {
      const h = this.last;
      return h && h.money == null && h.pay != null && h.bet && h.base != null ? h.base + h.pay * h.bet : null;
    }

    // 照規則這局的輸贏（注）；還沒打完就回傳 null
    result(c) { return c.player.length < 2 || !c.up ? null : E.settle(cards(c.player), c.dealer ? cards(c.dealer) : cards([c.up]), c === this.cur ? this.doubled() : c.dbl); }
    // 建議了加倍也補了第三張，但還沒看到餘額被扣第二次
    maybeDoubled(c) { return c.player.length === 3 && c.advice[2] === 'D' && !this.doubled(); }

    // 牌還在桌上、但輸贏已經確定時（莊家停牌、你爆牌、五龍…）：回傳這局結束後的餘額；還不確定就回傳 null
    decided(t) {
      const c = this.cur;
      if (!c || !this.staked || this.base == null || this.maybeDoubled(c)) return null;
      const bet = this.bet(), pay = this.result(c);
      const key = pay == null || !bet ? null : pay + '|' + bet + '|' + c.player.length + '|' + (c.dealer ? c.dealer.length : 0);
      if (key !== c.doneKey) { c.doneKey = key; c.doneAt = t; c.doneN = 0; }
      return key != null && ++c.doneN >= 3 && t - c.doneAt >= 250 ? this.base + pay * bet : null;
    }

    feed(f) {
      if (f.bet > 0) { if (f.bet === this.meterV) { if (++this.meterN >= 3) this.meter = f.bet; } else { this.meterV = f.bet; this.meterN = 1; } }
      if (f.table) {
        this.gone = 0;
        if (f.pOk && f.player && f.player.length) this.readPlayer(f);
        const c = this.cur;
        if (!c) return;
        c.tSeen = f.t;
        if (f.up && f.uOk && !c.dealer) c.up = f.up;
        if (f.dealer && f.dealer.length >= 2 && (!c.up || val(c.up.r) === val(f.dealer[0].r)) && (!c.dealer || f.dealer.length >= c.dealer.length)) c.dealer = f.dealer.slice();
        this.readBet(f, c);
        if (this.late && c.bet && this.value != null) { this.late = false; if (!this.staked) { this.staked = c.bet; this.base = this.value + c.bet; } }
        if (c.bet && !c.checked) { c.checked = true; this.merged(this.value); }   // 和局又接著下同樣的注：餘額數字從頭到尾沒變
        // 補到 21 點後按鈕還會不會亮（遊戲有沒有自動停牌）
        if (f.btn === 'on' && f.pOk && f.player.length === c.player.length && c.player.length >= 3 && E.handTotal(cards(c.player)).total === 21) {
          if (!c.on21) c.on21 = f.t; else if (f.t - c.on21 > 700) c.ask21 = true;
        } else c.on21 = 0;
        return;
      }
      if (!this.cur) return;
      // 牌不見了：點數框還在而且連續幾幀都沒牌＝牌收掉了；整個看不到（結算蓋板、切換畫面）則多等一下
      if (f.box) {
        if (!this.gone++) this.goneAt = f.t;
        if ((this.gone >= 2 && f.btn === 'on') || (this.gone >= 3 && f.t - this.goneAt >= 350)) this.finish(f.t);
      } else if (f.t - this.cur.tSeen > 15000) this.finish(f.t);
    }

    readPlayer(f) {
      const c = this.cur, p = f.player;
      if (!c) {
        const Z = this.last;
        if (Z && Z.closed && f.t - Z.tEnd < 6000 && p.length <= Z.player.length && p.every((x, i) => val(x.r) === val(Z.player[i].r))) return;   // 已經結算的那一手還留在桌上
        // 蓋板閃過後同一手牌又出現：接回上一局，不要重複記
        const L = this.last;
        if (L && L.money == null && f.t - L.tEnd < 4000 && L.up && f.up && val(L.up.r) === val(f.up.r) && p.length <= L.player.length && p.length >= 2 && p.every((x, i) => x.r === L.player[i].r && x.s === L.player[i].s)) {
          this.cur = L; this.cur.reopened = true; this.last = null; return;
        }
        this.start(f); return;
      }
      const a = c.player, n = Math.min(a.length, p.length);
      let diff = 0;
      for (let i = 0; i < n; i++) if (val(a[i].r) !== val(p[i].r)) diff++;
      if (!diff) {
        this.clash = 0;
        for (let i = 0; i < p.length; i++) {
          if (i >= a.length) a.push({ r: p[i].r, s: p[i].s, q: p[i].q || 0 });
          else if ((p[i].q || 0) > (a[i].q || 0)) { a[i].r = p[i].r; a[i].s = p[i].s; a[i].q = p[i].q; }
        }
        return;
      }
      if (++this.clash < 4) return;
      this.clash = 0;
      if (p.length <= 2 && f.t - c.t0 > 3000) { this.finish(f.t); this.start(f); }   // 沒看到收牌就開了新的一局
      else c.player = p.map(x => ({ r: x.r, s: x.s, q: x.q || 0 }));
    }

    start(f) {
      this.cur = { t0: f.t, tSeen: f.t, player: f.player.map(x => ({ r: x.r, s: x.s, q: x.q || 0 })), up: f.uOk ? f.up : null, dealer: null, bet: null, betN: 0, betV: null, meter2: false, advice: {}, ask21: false, on21: 0, money: null, pay: null, base: null };
      this.clash = 0;
    }

    readBet(f, c) {
      if (f.bet == null || f.bet <= 0) return;
      if (c.betV === f.bet) c.betN++; else { c.betV = f.bet; c.betN = 1; }
      if (c.betN < 3) return;
      if (c.bet == null) c.bet = f.bet; else if (f.bet === c.bet * 2 && c.player.length === 3) c.meter2 = true;
    }

    // app 給出建議時記下來（第幾張牌時建議什麼）
    advise(n, action) { if (this.cur) this.cur.advice[n] = action; }

    // 這局的原注：先看黃色數字，再看餘額扣了多少
    bet() { const c = this.cur; return c && c.bet ? c.bet : this.staked || null; }
    // 是不是已經加倍（餘額被扣了兩次，或下注額變兩倍）
    doubled() { const c = this.cur; if (!c) return false; return c.meter2 || (!!c.bet && this.staked >= c.bet * 1.95); }

    finish(t) {
      const c = this.cur;
      if (!c) return;
      this.cur = null; this.gone = 0; this.late = false;
      c.tEnd = t;
      c.base = this.staked > 0 ? this.base : c.reopened ? c.base : this.value != null && c.bet ? this.value : null;
      const st = this.staked || c.stake || 0;
      if (c.bet == null && st > 0) c.bet = st;
      c.stake = st;
      c.dbl = c.meter2 || (!!c.bet && st >= c.bet * 1.95 && c.player.length === 3);
      this.staked = 0;
      c.pay = this.result(c);
      c.acts = this.actions(c);
      this.last = c;
      if (this.cb.onHand) this.cb.onHand(c);
    }

    // 每個決定點實際做了什麼：H 補牌、D 加倍、S 停牌
    actions(c) {
      const out = {}, n = c.player.length;
      for (let k = 2; k < n; k++) out[k] = k === 2 && c.dbl ? 'D' : 'H';
      const t = E.handTotal(cards(c.player));
      if (!c.dbl && n < 5 && t.hard <= 21 && t.total < 21 && c.dealer && c.dealer.length >= 2 && !(c.dealer.length === 2 && E.handTotal(cards(c.dealer)).total === 21) && !(n === 3 && (E.is777(cards(c.player)) || E.isSuited678(cards(c.player))))) out[n] = 'S';
      return out;
    }
  }

  // ---------- 存檔格式（精簡） ----------
  const pack = c => {
    const o = { t: Math.round(c.at || 0), p: str(c.player), d: str(c.dealer || (c.up ? [c.up] : [])) };
    if (c.bet) o.b = c.bet;
    if (c.dbl) o.x = 1;
    if (c.pay != null) o.r = c.pay;
    if (c.money != null && c.bet) o.m = c.money;
    const adv = Object.keys(c.advice || {}).map(k => k + c.advice[k]).join(''), act = Object.keys(c.acts || {}).map(k => k + c.acts[k]).join('');
    if (adv) o.a = adv;
    if (act) o.q = act;
    if (c.ask21) o.k = 1;
    return o;
  };

  // ---------- 洗牌檢查 ----------
  /*
   * 兩種假設誰比較符合看到的牌（52 種點數＋花色）：
   *   F：每局都是全新的 6 副牌；P：牌靴一直沿用，平均每 30 局左右才重洗一次。
   * 用貝氏法同時追蹤「上次洗牌是哪一局」的所有可能。沒看到的牌不會造成偏差（跟還沒發的牌地位相同）。
   */
  const DECKS = 6, NC = 52 * DECKS, HAZARD = 1 / 30;
  const CID = {}; E.RANKS.forEach((r, i) => E.SUITS.forEach((s, j) => { CID[r + s] = i * 4 + j; }));
  class ShoeTest {
    constructor() { this.hyp = []; this.logF = 0; this.logP = 0; this.hands = 0; this.cards = 0; }
    add(list) {
      const ids = list.map(c => CID[c.r + c.s]).filter(x => x !== undefined);
      if (!ids.length) return;
      this.hands++; this.cards += ids.length;
      const fresh = () => ({ w: 0, s: new Uint8Array(52), n: 0 });
      const run = h => { let l = 0; for (const k of ids) { const left = DECKS - h.s[k]; if (left <= 0) return -Infinity; l += Math.log(left / (NC - h.n)); h.s[k]++; h.n++; } return l; };
      this.logF += run(fresh());
      const nx = [], z = fresh(); z.w = this.hyp.length ? Math.log(HAZARD) : 0;
      for (const h of this.hyp) { h.w += Math.log(1 - HAZARD); nx.push(h); }
      nx.push(z);
      let mx = -Infinity;
      for (const h of nx) { h.w += run(h); if (h.w > mx) mx = h.w; }
      let sum = 0; for (const h of nx) sum += Math.exp(h.w - mx);
      const lz = mx + Math.log(sum);
      this.logP += lz;
      this.hyp = nx.filter(h => (h.w -= lz) > -14).sort((a, b) => b.w - a.w).slice(0, 60);
    }
    // 沿用牌靴的證據（自然對數；>0 偏向沿用、<0 偏向每局重洗）
    evidence() { return this.logP - this.logF; }
    verdict() { const e = this.evidence(); return e >= 6.8 ? 'persistent' : e <= -2.4 ? 'fresh' : 'unknown'; }
    // 確認沿用時：剩餘牌組成的估計（對「上次洗牌是哪一局」的各種可能加權平均，給引擎用）
    shoe() {
      if (this.verdict() !== 'persistent') return null;
      const sh = E.freshShoe(DECKS);
      for (const h of this.hyp) {
        const w = Math.exp(h.w);
        E.RANKS.forEach((r, i) => E.SUITS.forEach((s, j) => { const x = w * h.s[i * 4 + j]; if (x) { sh.c[val(r)] -= x; sh.k[r + s] -= x; sh.n -= x; } }));
      }
      return sh;
    }
  }

  // 一局裡看得到的牌（玩家＋莊家）
  const seenCards = o => parse(o.p).concat(parse(o.d)).filter(c => c.s);
  function shoeTest(list) { const t = new ShoeTest(); for (const o of list) t.add(seenCards(o)); return t; }

  // ---------- 統計 ----------
  // 卡方檢定的 p 值（Wilson–Hilferty 近似）
  function chiP(x, k) { const z = (Math.cbrt(x / k) - (1 - 2 / (9 * k))) / Math.sqrt(2 / (9 * k)); return 1 - phi(z); }
  function phi(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }

  function summary(list) {
    const S = { n: list.length, known: 0, sum: 0, money: 0, checked: 0, match: 0, bad: [], decisions: 0, followed: 0, auto21: 0, ask21: 0, s17: 0, h17: 0, ranks: new Array(13).fill(0), rankN: 0 };
    for (const o of list) {
      const mp = o.m !== undefined && o.b ? o.m / o.b : null, pay = mp !== null ? mp : o.r !== undefined ? o.r : null;
      if (pay !== null) { S.known++; S.sum += pay; }
      if (o.m !== undefined) S.money += o.m;
      if (mp !== null && o.r !== undefined) { S.checked++; if (Math.abs(mp - o.r) < 0.02) S.match++; else S.bad.push(o); }
      const A = {}, Q = {}; (o.a || '').replace(/(\d)([HSD])/g, (m, k, a) => { A[k] = a; }); (o.q || '').replace(/(\d)([HSD])/g, (m, k, a) => { Q[k] = a; });
      for (const k in A) if (Q[k]) { S.decisions++; if (A[k] === Q[k]) S.followed++; }
      const p = parse(o.p), d = parse(o.d), pc = cards(p), t = E.handTotal(pc);
      if (p.length >= 3 && p.length < 5 && t.total === 21 && !o.x && !E.is777(pc) && !E.isSuited678(pc)) { if (o.k) S.ask21++; else if (d.length >= 2) S.auto21++; }
      for (let k = 2; k <= d.length; k++) { const h = E.handTotal(cards(d.slice(0, k))); if (h.soft && h.total === 17) { if (k === d.length) S.s17++; else S.h17++; break; } }
      // 發牌分布：你的前兩張＋莊家明牌（不受任何決定影響）
      for (const c of p.slice(0, 2).concat(d.slice(0, 1))) { S.ranks[E.RANKS.indexOf(c.r)]++; S.rankN++; }
    }
    S.expected = S.known * EV_PER_HAND; S.sd = Math.sqrt(S.known) * SD_PER_HAND;
    S.z = S.known ? (S.sum - S.expected) / S.sd : 0;
    const ex = S.rankN / 13; S.chi = ex ? S.ranks.reduce((a, x) => a + (x - ex) * (x - ex) / ex, 0) : 0;
    S.chiP = S.rankN >= 65 ? chiP(S.chi, 12) : null;
    return S;
  }

  const api = { Tracker, ShoeTest, shoeTest, summary, pack, parse, str, EV_PER_HAND, SD_PER_HAND };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BJGame = api;
})(typeof self !== 'undefined' ? self : this);
