// 執行：node tests/game.test.js
const G = require('../js/game.js'), E = require('../js/engine.js'), assert = require('assert');
let seed = 5; const R = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const C = s => G.parse(s).map(c => Object.assign(c, { q: 0.2 }));

// ---------- 一局一局的追蹤：用「每幀看到什麼」的腳本餵進去 ----------
function play(script, start) {
  const hands = [], T = new G.Tracker({ onHand: h => { if (!hands.includes(h)) hands.push(h); } }); let t = 0;
  T.balance(start, 0);
  for (const [ms, f] of script) {
    if (typeof f === 'number') { T.balance(f, t); continue; }
    if (ms === 'advise') { const st = T.start.bind(T), [, n, a] = script.find(q => q[0] === 'advise'); T.start = g => { st(g); if (!T.hadAdvice) { T.hadAdvice = true; T.advise(n, a); } }; continue; }
    for (const end = t + ms; t < end; t += 60) T.feed(Object.assign({ t, table: false, box: false, btn: null, player: null, pOk: false, up: null, uOk: false, dealer: null, bet: null }, f));
  }
  return { hands, T };
}
const on = (p, up, bet, extra) => Object.assign({ table: true, btn: 'on', player: C(p), pOk: true, up: C(up)[0], uOk: true, bet }, extra);
const off = (p, up, bet, dealer) => on(p, up, bet, { btn: 'off', dealer: dealer ? C(dealer) : null });
const bet0 = { box: true, btn: 'on' }, dark = {};
// 停牌贏：10,000 → 扣 400 → 派彩
let x = play([[300, bet0], [0, 9600], [200, { box: true, btn: 'off' }], [900, on('10S 9H', '6C', 400)], [600, off('10S 9H', '6C', 400, '6C 10D 10H')], [900, dark], [600, bet0], [0, 10400], [500, bet0], [0, 9900], [500, off('2S 3H', '9C', 500)]], 10000);
assert.strictEqual(x.hands.length, 1); let h = x.hands[0];
assert.deepStrictEqual([G.str(h.player), G.str(h.dealer), h.bet, h.dbl, h.pay, h.money], ['10S 9H', '6C 10D 10H', 400, false, 1, 400]);
assert.deepStrictEqual(h.acts, { 2: 'S' });
assert.strictEqual(x.T.total(), 10400, '桌上籌碼要算進總餘額');
// 加倍輸：餘額扣兩次；中間蓋板閃一下又看到同一手牌，不能重複記
x = play([[300, bet0], [0, 9600], [900, on('6S 5H', '5C', 400)], [0, 9200], [400, off('6S 5H 3C', '5C', 400)], [500, off('6S 5H 3C', '5C', 400, '5C 10D 4S')], [500, { box: true, btn: 'off' }], [200, off('6S 5H 3C', '5C', 400, '5C 10D 4S')], [600, bet0], [300, bet0], [0, 8800], [300, off('2S 3H', '9C', 400)]], 10000);
assert.strictEqual(x.hands.length, 1); h = x.hands[0];
assert.deepStrictEqual([h.dbl, h.pay, h.money, h.acts[2]], [true, -2, -800, 'D']);
// 派彩和下一局的下注疊在一起（玩很快）：用規則推回正確的輸贏
x = play([[300, bet0], [0, 9600], [900, on('10S 9H', '6C', 400)], [600, off('10S 9H', '6C', 400, '6C 10D 10H')], [400, bet0], [600, on('10S 8H', '9C', 400)], [0, 10000], [300, on('10S 8H', '9C', 400)]], 10000);
assert.strictEqual(x.hands[0].money, 400); assert.strictEqual(x.T.total(), 10400);
// 和局又馬上下同樣的注：餘額數字完全沒變，還是要知道新的一局已經扣了注
x = play([[300, bet0], [0, 9600], [900, on('10S 9H', '6C', 400)], [600, off('10S 9H', '6C', 400, '6C 10D 3H')], [300, bet0], [900, on('10S 8H', '9C', 400)], [600, off('10S 8H', '9C', 400, '9C 10D')], [900, bet0], [0, 9200], [300, on('5S 8H', '9C', 400)]], 10000);
assert.deepStrictEqual(x.hands.map(h => [h.pay, h.money]), [[0, 0], [-1, -400]]); assert.strictEqual(x.T.total(), 9600);
// 自動接著發牌：上一局的牌還在桌上就扣了下一局的注 → 不能當成加倍
x = play([[300, bet0], [0, 9600], [900, on('10S 5H', '6C', 400)], [300, on('10S 5H 2D', '6C', 400)], [600, off('10S 5H 2D', '6C', 400, '6C 10D 5H')], [0, 9200], [300, off('10S 5H 2D', '6C', 400, '6C 10D 5H')], [900, on('10S 8H', '9C', 400)]], 10000);
assert.strictEqual(x.hands.length, 1); assert.deepStrictEqual([x.hands[0].dbl, x.hands[0].pay, x.hands[0].money], [false, -1, -400]); assert.strictEqual(G.str(x.T.cur.player), '10S 8H'); assert.strictEqual(x.T.total(), 9600);
// 加倍的第二次扣款來得比較晚（莊家已經停牌）→ 還是要算加倍
x = play([[300, bet0], [0, 9600], ['advise', 2, 'D'], [900, on('6S 5H', '6C', 400)], [300, off('6S 5H 10D', '6C', 400)], [600, off('6S 5H 10D', '6C', 400, '6C 10D 2H')], [0, 9200], [400, off('6S 5H 10D', '6C', 400, '6C 10D 2H')], [900, bet0], [0, 10800], [500, bet0], [0, 10400], [300, on('5S 8H', '9C', 400)]], 10000);
assert.deepStrictEqual([x.hands.length, x.hands[0].dbl, x.hands[0].pay, x.hands[0].money], [1, true, 2, 800]);
// 打到一半才開始分享：第一次讀到的餘額已經扣過注
{ const T = new G.Tracker({}); T.balance(9600, 0, true); for (let t = 60; t < 600; t += 60) T.feed({ t, table: true, btn: 'on', player: C('10S 9H'), pOk: true, up: C('6C')[0], uOk: true, dealer: null, bet: 400 }); assert.deepStrictEqual([T.total(), T.bet(), T.doubled()], [10000, 400, false]); }
// 莊家停牌、輸贏已定 → 牌還沒收掉就能算出下一局的餘額
x = play([[300, bet0], [0, 9600], [900, on('10S 9H', '6C', 400)], [600, off('10S 9H', '6C', 400, '6C 10D 10H')]], 10000);
{ let e = null; for (let t = 5000; t < 5600; t += 60) e = x.T.decided(t); assert.strictEqual(e, 10400); }
x = play([[300, bet0], [0, 9600], [900, on('10S 9H', '6C', 400)], [600, off('10S 9H', '6C', 400, '6C 10D')]], 10000);
{ let e = null; for (let t = 5000; t < 5600; t += 60) e = x.T.decided(t); assert.strictEqual(e, null, '莊家還沒打完不能先算'); }
// 補到 21 點後按鈕還亮著 → 記下「還能選擇」
x = play([[300, bet0], [900, on('10S 5H', '10C', 100)], [1500, on('10S 5H 6D', '10C', 100)], [500, off('10S 5H 6D', '10C', 100, '10C 7D')], [600, bet0]], 10000);
assert.strictEqual(x.hands[0].ask21, true); assert.strictEqual(x.hands[0].pay, 1);
// 存檔格式來回一致
const o = G.pack(Object.assign(x.hands[0], { at: 1700000000000 })); assert.deepStrictEqual([o.p, o.d, o.b, o.r, o.k, o.q], ['10S 5H 6D', '10C 7D', 100, 1, 1, '2H']);
assert.deepStrictEqual(G.parse('10S AH').map(c => c.r + c.s), ['10S', 'AH']);

// ---------- 洗牌檢查：模擬「每局重洗」與「牌靴沿用」 ----------
function newShoe() { const a = []; for (let d = 0; d < 6; d++) for (const r of E.RANKS) for (const s of E.SUITS) a.push(r + s); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const tot = a => E.handTotal(a.map(q => E.card(q.slice(0, -1), q.slice(-1))));
function deal(shoe) { const p = [shoe.pop(), shoe.pop()], d = [shoe.pop(), shoe.pop()]; let q = ''; while (p.length < 5 && tot(p).total < 15) { q += p.length + 'H'; p.push(shoe.pop()); } while (tot(d).total < 17) d.push(shoe.pop());
  const r = E.settle(p.map(z => E.card(z.slice(0, -1), z.slice(-1))), d.map(z => E.card(z.slice(0, -1), z.slice(-1))), false); return { t: 1, p: p.join(' '), d: d.join(' '), b: 100, q, r, m: r * 100 }; }
const run = (n, persistent) => { let s = newShoe(); const L = []; for (let i = 0; i < n; i++) { if (!persistent || s.length < 80) s = newShoe(); L.push(deal(s)); } return L; };
let okF = 0, okP = 0; for (let i = 0; i < 12; i++) { if (G.shoeTest(run(150, false)).verdict() === 'fresh') okF++; if (G.shoeTest(run(150, true)).verdict() === 'persistent') okP++; }
assert.ok(okF >= 11 && okP === 12, `fresh ${okF}/12 persistent ${okP}/12`);
// 沿用時估出來的剩餘牌要接近真實的剩餘牌（比「全新 6 副牌」準）
{
  let better = 0;
  for (let i = 0; i < 12; i++) {
    let s = newShoe(); const L = []; while (L.length < 120 || s.length > 170) { if (s.length < 80) s = newShoe(); L.push(deal(s)); }
    const est = G.shoeTest(L).shoe(), real = new Array(11).fill(0); for (const z of s) real[E.RANK_VALUE[z.slice(0, -1)]]++;
    const err = (c, n) => real.reduce((a, r, v) => a + (v ? Math.abs(r / s.length - c[v] / n) : 0), 0), fr = E.freshShoe(6);
    if (est && err(est.c, est.n) < err(fr.c, fr.n)) better++;
    if (est) assert.ok(E.analyze([E.card('10', 'S'), E.card('6', 'H')], E.card('9', 'C'), { shoe: est }).best);
  }
  assert.ok(better >= 10, '剩餘牌估計 ' + better + '/12');
} assert.strictEqual(G.shoeTest(run(120, false)).shoe(), null);

// ---------- 統計 ----------
const L = run(400, false), S = G.summary(L); assert.strictEqual(S.n, 400); assert.strictEqual(S.match, S.checked); assert.ok(S.h17 === 0 && S.s17 > 0 && S.chiP > 0.0005);
L[3].m += 100; assert.strictEqual(G.summary(L).bad.length, 1, '賠率不符要抓出來');
const biased = run(400, false).map(z => Object.assign({}, z, { p: 'KS ' + z.p.split(' ').slice(1).join(' ') })); assert.ok(G.summary(biased).chiP < 0.001, '發牌不平均要抓出來');
console.log('game tests passed（洗牌判斷：重洗 ' + okF + '/12、沿用 ' + okP + '/12）');
