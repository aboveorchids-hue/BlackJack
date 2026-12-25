/*
 * 21 點最優解引擎
 *
 * 規則：6 副牌、莊家 S17（軟 17 停）、莊家明牌 A／10 先檢查 BJ（有 BJ 立刻結束）、不能分牌、
 * 只有兩張牌時可加倍且只補一張、五龍（5 張未爆）1 賠 3、777 1 賠 10、同花 678 1 賠 15、
 * 加倍後湊成 777／同花 678 時整筆（原注＋加倍注）照特殊賠率。
 *
 * 每一手都用目前看得到的牌，把「之後所有可能的牌」精確算完（不是模擬）。
 * util(x) 是「這一局輸贏 x 注」對你的價值：不給就是單純期望值；給餘額曲線（bank.js）就是「長期成長最快」的打法。
 *
 * 牌的表示：{ v: 1..10（A=1，10/J/Q/K=10）, r: 'A','2'..'10','J','Q','K', s: 'S'|'H'|'D'|'C'|null }
 */
(function (root) {
  'use strict';

  const DEFAULT_RULES = {
    decks: 6,
    peek: true,            // 莊家明牌 A／10 先查 BJ
    stop21: false,         // true＝補到 21 點遊戲會自動停（只影響更前面的決策，差別極小）
    canDouble: true,       // 目前能不能加倍（餘額不夠或沒有按鈕時設 false）
    charlie5: 3,           // 五龍賠率（0＝關閉）
    triple7: 10,           // 777 賠率（0＝關閉）
    suited678: 15,         // 同花 678 賠率（0＝關閉）
    doubleBonusFull: true, // 加倍後特殊牌型以全注計算
    bjPays: 1.5,
  };

  const RANK_VALUE = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, T: 10, J: 10, Q: 10, K: 10 };
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUITS = ['S', 'H', 'D', 'C'];

  function card(rank, suit) {
    const r = String(rank).toUpperCase() === 'T' ? '10' : String(rank).toUpperCase();
    if (!(r in RANK_VALUE)) throw new Error('bad rank ' + rank);
    return { v: RANK_VALUE[r], r, s: suit || null };
  }

  function handTotal(cards) {
    let hard = 0, ace = false;
    for (const c of cards) { hard += c.v; if (c.v === 1) ace = true; }
    const soft = ace && hard + 10 <= 21;
    return { hard, total: soft ? hard + 10 : hard, soft, ace };
  }

  function isSuited678(cards) {
    if (cards.length !== 3) return false;
    const vs = cards.map(c => c.v).sort((a, b) => a - b);
    return vs[0] === 6 && vs[1] === 7 && vs[2] === 8 && !!cards[0].s && cards.every(c => c.s === cards[0].s);
  }
  const is777 = cards => cards.length === 3 && cards.every(c => c.v === 7);

  // ---------- 牌靴（剩餘牌組成） ----------
  // c[1..10]＝各點數剩幾張；k＝各「點數＋花色」剩幾張（同花 678 與洗牌偵測用）
  function freshShoe(decks) {
    const d = decks || 6, c = new Array(11).fill(0), k = {};
    for (let v = 1; v <= 9; v++) c[v] = 4 * d;
    c[10] = 16 * d;
    for (const r of RANKS) for (const s of SUITS) k[r + s] = d;
    return { c, k, n: 52 * d };
  }
  function removeCard(shoe, card_) {
    if (shoe.c[card_.v] > 0) { shoe.c[card_.v]--; shoe.n--; }
    if (card_.s) { const id = card_.r + card_.s; if (shoe.k[id] > 0) shoe.k[id]--; }
    return shoe;
  }
  const cloneShoe = s => ({ c: s.c.slice(), k: Object.assign({}, s.k), n: s.n });

  // ---------- 莊家結果分布（含移除效果） ----------
  // 回傳 [P17, P18, P19, P20, P21, P爆]，peek 時已排除莊家 BJ
  const POW = (() => { const a = [0]; for (let v = 1; v <= 10; v++) a[v] = Math.pow(13, v - 1); return a; })();
  const BUST_VEC = [0, 0, 0, 0, 0, 1];
  const FINAL_VEC = {};
  for (let t = 17; t <= 21; t++) { const a = [0, 0, 0, 0, 0, 0]; a[t - 17] = 1; FINAL_VEC[t] = a; }

  function dealerProbs(C, N, up, peek) {
    const memo = new Map();
    function rec(hard, ace, key, n) {
      if (hard > 21) return BUST_VEC;
      const best = ace && hard + 10 <= 21 ? hard + 10 : hard;
      if (best >= 17) return FINAL_VEC[best];
      let m = memo.get(key);
      if (m) return m;
      m = [0, 0, 0, 0, 0, 0];
      for (let v = 1; v <= 10; v++) {
        const cnt = C[v];
        if (cnt <= 0) continue;
        const p = cnt / n;
        C[v] = cnt - 1;
        const r = rec(hard + v, ace || v === 1, key + POW[v], n - 1);
        C[v] = cnt;
        for (let i = 0; i < 6; i++) m[i] += p * r[i];
      }
      memo.set(key, m);
      return m;
    }
    const out = [0, 0, 0, 0, 0, 0];
    const exc = peek ? (up === 1 ? 10 : up === 10 ? 1 : 0) : 0;
    const denom = N - (exc ? C[exc] : 0);
    for (let h = 1; h <= 10; h++) {
      const cnt = C[h];
      if (h === exc || cnt <= 0) continue;
      const p = cnt / denom;
      C[h] = cnt - 1;
      const r = rec(up + h, up === 1 || h === 1, POW[h], N - 1);
      C[h] = cnt;
      for (let i = 0; i < 6; i++) out[i] += p * r[i];
    }
    return out;
  }

  // ---------- 主分析 ----------
  // opts: { rules, util, shoe（扣牌前的牌靴，預設全新 6 副）, seen（其他看得到的牌） }
  // 回傳 ev（期望值，單位：注）與 u（util 的值）；best＝u 最大的動作，evBest＝期望值最大的動作
  function analyze(playerCards, upCard, opts) {
    const o = opts || {};
    const R = Object.assign({}, DEFAULT_RULES, o.rules || {});
    const U = o.util || (x => x);
    const up = upCard.v, n0 = playerCards.length, t0 = handTotal(playerCards);
    const res = { total: t0.total, soft: t0.soft, n: n0, up, ev: {}, u: {}, best: null, evBest: null, note: null };

    if (t0.hard > 21) { res.best = 'BUST'; res.note = '已爆牌'; return res; }
    if (n0 === 2 && t0.total === 21) { res.best = 'BJ'; res.note = 'BLACKJACK'; return res; }
    if (R.triple7 && is777(playerCards)) { res.best = 'DONE'; res.note = '777'; return res; }
    if (R.suited678 && isSuited678(playerCards)) { res.best = 'DONE'; res.note = '同花678'; return res; }
    if (n0 >= 5) { res.best = 'DONE'; res.note = '五龍'; return res; }

    const shoe = cloneShoe(o.shoe || freshShoe(R.decks));
    for (const c of [upCard].concat(playerCards, o.seen || [])) removeCard(shoe, c);
    const C = shoe.c;
    let N = 0;
    for (let v = 1; v <= 10; v++) { if (C[v] < 0) C[v] = 0; N += C[v]; }

    // 各種結局的價值（u）與輸贏（e）
    const S = R.suited678, T7 = R.triple7, C5 = R.charlie5;
    const dS = R.doubleBonusFull ? 2 * S : S + 1, d7 = R.doubleBonusFull ? 2 * T7 : T7 + 1;
    const uL = U(-1), uP = U(0), uW = U(1), uL2 = U(-2), uW2 = U(2), u5 = U(C5);

    // 特殊牌型候選（只在兩張時）
    let need777 = false, need678 = 0, frac678 = 0;
    if (n0 === 2) {
      const a = playerCards[0], b = playerCards[1];
      if (T7 && a.v === 7 && b.v === 7) need777 = true;
      if (S && a.s && a.s === b.s && a.v !== b.v && a.v >= 6 && a.v <= 8 && b.v >= 6 && b.v <= 8) {
        need678 = 21 - a.v - b.v;  // 6+7→8、6+8→7、7+8→6
        const left = shoe.k[String(need678) + a.s];
        frac678 = C[need678] > 0 ? Math.min(1, left / C[need678]) : 0;
      }
    }

    // 下一張牌的機率（考慮「莊家已確認不是 BJ」→ 暗牌不會是某個點數）
    const EXC = R.peek ? (up === 1 ? 10 : up === 10 ? 1 : 0) : 0;
    function drawProbs(n) {
      const denom = n - (EXC ? C[EXC] : 0), p = new Array(11).fill(0);
      for (let v = 1; v <= 10; v++) if (C[v] > 0) p[v] = (C[v] - (v === EXC ? 0 : C[v] / denom)) / (n - 1);
      return p;
    }

    // 停牌的勝／和／敗機率（依剩餘牌快取）
    const standCache = new Map();
    function standAt(key, total, n) {
      let w = standCache.get(key);
      if (!w) {
        const d = dealerProbs(C, n, up, R.peek);
        let win = d[5], push = 0, lose = 0;
        for (let t = 17; t <= 21; t++) { const p = d[t - 17]; if (total > t) win += p; else if (total < t) lose += p; else push += p; }
        standCache.set(key, w = [win, push, lose]);
      }
      return w;
    }
    const best21 = (h, a) => a && h + 10 <= 21 ? h + 10 : h;

    // 節點價值 [u, e]：在停牌與補牌之間選 u 較大的
    const memo = new Map();
    function V(hard, ace, k, key, n) {
      const m = memo.get(key);
      if (m) return m;
      const t = best21(hard, ace), s = standAt(key, t, n);
      let best = [s[0] * uW + s[1] * uP + s[2] * uL, s[0] - s[2]];
      if (hard < 21 && !(R.stop21 && t === 21)) { const h = hit(hard, ace, k, key, n, false); if (h[0] > best[0]) best = h; }
      memo.set(key, best);
      return best;
    }
    function hit(hard, ace, k, key, n, atRoot) {
      const p = drawProbs(n);
      let u = 0, e = 0;
      for (let v = 1; v <= 10; v++) {
        if (p[v] <= 0) continue;
        const nh = hard + v, na = ace || v === 1;
        let xu, xe;
        if (nh > 21) { xu = uL; xe = -1; }
        else if (atRoot && need777 && v === 7) { xu = U(T7); xe = T7; }
        else if (k + 1 >= 5 && C5) { xu = u5; xe = C5; }
        else {
          C[v]--;
          let r;
          if (k + 1 >= 5) { const s = standAt(key + POW[v], best21(nh, na), n - 1); r = [s[0] * uW + s[1] * uP + s[2] * uL, s[0] - s[2]]; }
          else r = V(nh, na, k + 1, key + POW[v], n - 1);
          C[v]++;
          xu = r[0]; xe = r[1];
        }
        if (atRoot && need678 === v) { xu = frac678 * U(S) + (1 - frac678) * xu; xe = frac678 * S + (1 - frac678) * xe; }
        u += p[v] * xu; e += p[v] * xe;
      }
      return [u, e];
    }
    function dbl(hard, ace, n) {
      const p = drawProbs(n);
      let u = 0, e = 0;
      for (let v = 1; v <= 10; v++) {
        if (p[v] <= 0) continue;
        const nh = hard + v, na = ace || v === 1;
        let xu, xe;
        if (nh > 21) { xu = uL2; xe = -2; }
        else if (need777 && v === 7) { xu = U(d7); xe = d7; }
        else {
          C[v]--;
          const s = standAt(POW[v], best21(nh, na), n - 1);
          C[v]++;
          xu = s[0] * uW2 + s[1] * uP + s[2] * uL2; xe = 2 * (s[0] - s[2]);
        }
        if (need678 === v) { xu = frac678 * U(dS) + (1 - frac678) * xu; xe = frac678 * dS + (1 - frac678) * xe; }
        u += p[v] * xu; e += p[v] * xe;
      }
      return [u, e];
    }

    const s0 = standAt(0, t0.total, N);
    const acts = { S: [s0[0] * uW + s0[1] * uP + s0[2] * uL, s0[0] - s0[2]] };
    acts.H = t0.hard < 21 ? hit(t0.hard, t0.ace, n0, 0, N, true) : [uL, -1];
    if (n0 === 2) acts.D = dbl(t0.hard, t0.ace, N);
    res.ev = { stand: acts.S[1], hit: acts.H[1] }; res.u = { stand: acts.S[0], hit: acts.H[0] };
    if (acts.D) { res.ev.double = acts.D[1]; res.u.double = acts.D[0]; }
    const order = ['S', 'H'].concat(n0 === 2 && R.canDouble ? ['D'] : []);
    const pick = i => { let b = 'S'; for (const a of order) if (acts[a][i] > acts[b][i] + 1e-12) b = a; return b; };
    res.best = pick(0); res.evBest = pick(1);
    res.bestEV = acts[res.best][1]; res.maxEV = acts[res.evBest][1];
    const us = order.map(a => acts[a][0]).sort((a, b) => b - a);
    res.margin = us[0] - us[1];                      // 與次佳的差距（越小越接近）
    res.canDouble = n0 === 2 && R.canDouble;
    if (need777) res.note = '777 機會';
    if (need678 && frac678 > 0) res.note = '同花678 機會';
    return res;
  }

  // ---------- 一局結束後，照規則應該輸贏幾注 ----------
  // dealer：莊家全部的牌；doubled：有沒有加倍。看不到完整莊家手牌（還沒到 17 點）時回傳 null
  function settle(player, dealer, doubled, rulesIn) {
    const R = Object.assign({}, DEFAULT_RULES, rulesIn || {}), m = doubled ? 2 : 1;
    const p = handTotal(player), d = handTotal(dealer);
    const dBJ = dealer.length === 2 && d.total === 21;
    if (player.length === 2 && p.total === 21) return dealer.length < 2 ? null : dBJ ? 0 : R.bjPays;
    if (dBJ) return -1;
    if (p.hard > 21) return -m;
    if (is777(player) && R.triple7) return m * R.triple7;
    if (isSuited678(player) && R.suited678) return m * R.suited678;
    if (player.length >= 5 && R.charlie5) return R.charlie5;
    if (dealer.length < 2 || (d.hard <= 21 && d.total < 17)) return null;
    if (d.hard > 21 || p.total > d.total) return m;
    return p.total < d.total ? -m : 0;
  }

  const ACTION_LABEL = { H: '補牌', S: '不補牌', D: '加倍', BUST: '爆牌', BJ: 'BLACKJACK', DONE: '已獲勝' };

  const api = { analyze, settle, card, handTotal, isSuited678, is777, dealerProbs, freshShoe, removeCard, cloneShoe, DEFAULT_RULES, ACTION_LABEL, SUITS, RANKS, RANK_VALUE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BJEngine = api;
})(typeof self !== 'undefined' ? self : this);
