// 執行：node tests/vision.test.js
// 用模板自己畫一張「像遊戲」的牌桌（不含任何真實截圖），確認找牌、讀牌、讀總點數、按鈕、下注額、餘額整條路都通。
const V = require('../js/vision.js'), T = require('../js/templates.js'), assert = require('assert');
const VAL = V.RANK_VAL;

function canvas(w, h, rgb) { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; } return { width: w, height: h, data: d }; }
function put(im, x, y, rgb, a) { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= im.width || y >= im.height) return; const p = (y * im.width + x) * 4; for (let k = 0; k < 3; k++) im.data[p + k] = im.data[p + k] * (1 - a) + rgb[k] * a; }
function rect(im, x, y, w, h, rgb, r) { for (let j = Math.round(y); j < Math.round(y + h); j++) for (let i = Math.round(x); i < Math.round(x + w); i++) { if (r) { const dx = Math.max(x + r - i - 0.5, 0, i + 0.5 - (x + w - r)), dy = Math.max(y + r - j - 0.5, 0, j + 0.5 - (y + h - r)); if (dx * dx + dy * dy > r * r) continue; } put(im, i, j, rgb, 1); } }
function glyph(im, t, tw, th, x, y, w, h, rgb) {
  for (let j = Math.floor(y); j < y + h; j++) for (let i = Math.floor(x); i < x + w; i++) {
    const fx = (i + 0.5 - x) / w * tw - 0.5, fy = (j + 0.5 - y) / h * th - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), g = (a, b) => (a < 0 || b < 0 || a >= tw || b >= th ? 0 : t.v[b * tw + a]);
    const a = (1 - fx + x0) * (1 - fy + y0) * g(x0, y0) + (fx - x0) * (1 - fy + y0) * g(x0 + 1, y0) + (1 - fx + x0) * (fy - y0) * g(x0, y0 + 1) + (fx - x0) * (fy - y0) * g(x0 + 1, y0 + 1);
    if (a > 0.02) put(im, i, j, rgb, Math.min(1, a * 1.1));
  }
}
const rankT = r => T.rank.find(t => t.label === r), suitT = s => T.suit.find(t => t.label === s), digT = d => T.digit.find(t => t.label === d);
function card(im, c, x, y, H) {
  const k = H / 400, red = c.s === 'H' || c.s === 'D' ? [200, 40, 43] : [10, 10, 10], w = 0.744 * H, ten = c.r === '10';
  rect(im, x - 1, y - 1, w + 2, H + 2, [70, 80, 60], 0.05 * H); rect(im, x, y, w, H, [240, 240, 240], 0.05 * H);
  glyph(im, rankT(c.r), 20, 30, x + (ten ? 14 : 26) * k, y + 12 * k, (ten ? 112 : 78) * k, 117 * k, red);
  glyph(im, suitT(c.s), 20, 20, x + 20 * k, y + 140 * k, 92 * k, 92 * k, red);
}
function text(im, s, x, y, h, rgb, gap) { for (const ch of s) { if (ch === ',') { rect(im, x, y + h * 0.88, h * 0.14, h * 0.3, rgb); x += h * 0.379; continue; } const t = digT(ch), w = h * t.aspect; glyph(im, t, 12, 18, x + (h * 0.757 - w) / 2, y, w, h, rgb); x += h * (gap || 0.757); } return x; }
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function draw(o) {
  const H = o.H, im = canvas(Math.round(9.25 * H), Math.round(4.8 * H), [58, 128, 14]), ax = 2.5 * H, ay = 1.85 * H, u = H / 121, X = x => ax + (x - 349) * u, Y = y => ay + (y - 1057) * u;
  const pill = (cx, cy, s) => { const w = (s.includes('/') ? 193 : 84) * u, h = 55 * u; rect(im, cx - w / 2, cy - h / 2, w, h, [0, 0, 0], h / 2); const gh = 26 * u; let tw = 0; for (const c of s) tw += c === '/' ? gh * 1.1 : gh * 0.757; let x = cx - tw / 2; for (const c of s) { if (c === '/') { const t = digT('/'), w = gh * 1.25 * t.aspect; glyph(im, t, 12, 18, x + gh * 0.3, cy - gh * 0.55, w, gh * 1.25, [230, 230, 230]); x += gh * 1.1; } else x = text(im, c, x, cy - gh / 2, gh, [230, 230, 230]); } };
  const dx = 499 - 11 * Math.max(0, o.d.length - 2), px = 497 - 11 * Math.max(0, o.p.length - 2);
  o.d.forEach((c, i) => { if (c === '?') { rect(im, X(dx + 43 * i) - 1, Y(874) - 1, 79 * u + 2, 106 * u + 2, [70, 80, 60], 4); rect(im, X(dx + 43 * i), Y(874), 79 * u, 106 * u, [236, 236, 236], 4); rect(im, X(dx + 43 * i) + 5 * u, Y(874) + 5 * u, 69 * u, 96 * u, [176, 28, 48]); } else card(im, c, X(dx + 43 * i), Y(878), 104 * u); });
  o.p.forEach((c, i) => card(im, c, X(px + 44 * i), Y(999), 121 * u));
  const lab = cs => { let h = 0, a = false; for (const c of cs) { h += VAL[c.r]; if (c.r === 'A') a = true; } return a && h + 10 < 21 ? `${h + 10}/${h}` : String(a && h + 10 === 21 ? 21 : h); };
  if (o.p.length) { pill(X(349), Y(1057), lab(o.p)); pill(X(349), Y(921), lab(o.d.filter(c => c !== '?'))); } else { pill(X(349), Y(1057), '0'); pill(X(349), Y(921), '0'); }
  const btn = (x, col) => rect(im, X(x - 71), Y(1153), 142 * u, 66 * u, col), on = o.btn !== 'off';
  btn(322, on ? [160, 55, 40] : [140, 140, 140]); btn(870, on ? [115, 175, 60] : [140, 140, 140]); if (o.btn === 'double') btn(1016, [115, 175, 60]);
  rect(im, X(764), Y(1093), 380 * u, 42 * u, [5, 5, 5]);
  const B = { a: [0.22, 0, 0.9, 0.17], b: [0.74, 0.1, 1, 0.46], c: [0.74, 0.54, 1, 0.9], d: [0.08, 0.83, 0.75, 1], e: [0, 0.54, 0.28, 0.9], f: [0, 0.1, 0.28, 0.46], g: [0.24, 0.43, 0.76, 0.57] };
  let q = o.bet; for (let k = 0; k < 14; k++) { const x0 = ax + (6.352 - 0.2007 * k - 0.0686 * Math.floor(k / 3)) * H, y0 = ay + 0.334 * H, w = 0.156 * H, h = 0.276 * H; for (const s of SEG7[q % 10]) { const b = B[s]; rect(im, x0 + b[0] * w, y0 + b[1] * h, (b[2] - b[0]) * w, (b[3] - b[1]) * h, [236, 216, 34]); } q = Math.floor(q / 10); }
  rect(im, 0, Y(1350), im.width, 60 * u, [45, 50, 48]); text(im, o.bal.toLocaleString('en-US'), X(106), Y(1366), 22 * u, [216, 216, 216]);
  if (o.dim) for (let i = 0; i < im.data.length; i++) if (i % 4 !== 3) im.data[i] *= o.dim;
  return { im, a: { x: ax, y: ay, H } };
}
const C = s => s.split(' ').map(x => (x === '?' ? x : { r: x.slice(0, -1), s: x.slice(-1) }));
const read = o => { const { im, a } = draw(Object.assign({ H: 121, btn: 'on', bet: 100, bal: 1464, p: [], d: [] }, o)); return V.readTable(im, { x: a.x + 2, y: a.y - 2, H: a.H }, T); };
const show = t => t.dealer.rank + t.dealer.suit + '|' + t.player.map(c => c.rank + c.suit).join(' ');

let n = 0;
for (const [H, dim] of [[121, 0], [121, 0.6], [70, 0]]) for (const [p, d, btn, dbl] of [
  ['JS 6D', 'AC ?', 'double', true], ['10H 2C', '9D ?', 'double', true], ['7S 7H', '10S ?', 'double', true], ['AH 5C 3D', 'KD ?', 'on', false], ['2S 3H 4D 8C', 'QH ?', 'on', false], ['KC 9S', '5H ?', 'double', true]]) {
  const t = read({ H, dim, p: C(p), d: C(d), btn, bet: 1200, bal: 26500 }), tag = `${p} v ${d} H${H} dim${dim}`;
  assert.ok(t.ok && t.consistent, tag + ' 要確認'); assert.strictEqual(show(t), d.split(' ')[0] + '|' + p, tag);
  assert.deepStrictEqual([t.buttons.state, t.buttons.dbl], ['on', dbl], tag + ' 按鈕'); assert.strictEqual(t.meter, 1200, tag + ' 下注額'); assert.strictEqual(t.balance, 26500, tag + ' 餘額'); n++;
}
// 莊家翻開後讀整手（含爆牌）
for (const d of ['6C 10D 9H', 'AC 6D', '2S 3H 4D 10C']) { const t = read({ p: C('10S 9H'), d: C(d), btn: 'off' }); assert.strictEqual(t.buttons.state, 'off'); assert.ok(t.dealerHand && t.dealerHand.ok, d); assert.strictEqual(t.dealerHand.cards.map(c => c.rank + c.suit).join(' '), d); n++; }
// 沒有牌、下注階段
{ const t = read({ bal: 987654, bet: 40000 }); assert.ok(!t.ok && t.empty); assert.deepStrictEqual([t.buttons.state, t.meter, t.balance], ['on', 40000, 987654]); }
// 少讀一位會讓建議下注整個錯掉：第一位被蓋住時要回傳 null，不能讀成比較小的數字
{ const { im, a } = draw({ H: 121, btn: 'on', bet: 100, bal: 474541, p: [], d: [] }); rect(im, a.x - 2.15 * 121, a.y + 2.36 * 121, 14, 60, [45, 50, 48]); const b = V.readTable(im, a, T).balance; assert.ok(b === null || b === 474541, '讀成 ' + b); }
// 一張讀不清楚 → 用總點數推算；差兩張以上就不能亂猜
const slot = (r, sc) => ({ rank: r, rankScore: Math.max(...Object.values(sc)), scores: sc });
assert.deepStrictEqual(V.decodeHand([slot('6', { 6: 0.62, 8: 0.6, 5: 0.5 }), slot('K', { K: 0.95 })], { value: 18, soft: false }).ranks, ['8', 'K']);
assert.strictEqual(V.decodeHand([slot('K', { K: 0.95 }), slot('9', { 9: 0.95 })], { value: 12, soft: false }), null);
assert.ok(V.totalMatches([1, 5], { value: 16, soft: true }) && !V.totalMatches([1, 5], { value: 16, soft: false }) && V.totalMatches([10, 6, 9], { value: 25, soft: false }) && V.totalMatches([1, 10], { value: 21, soft: false }));
assert.deepStrictEqual([V.parseOval([...'13/3']), V.parseOval([...'26']), V.parseOval([...'0'])].map(x => [x.value, !!x.soft]), [[13, true], [26, false], [0, false]]);
console.log('vision tests passed（' + n + ' 種牌面）');
