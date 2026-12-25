// 執行：node tests/engine.test.js
const E = require('../js/engine.js'), B = require('../js/bank.js');
const assert = require('assert'), fs = require('fs'), path = require('path');
const c = E.card, ups = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'];
const row = (cards, opts) => ups.map(u => E.analyze(cards, c(u, 'S'), opts).best).join('');

// 1) 關掉特殊賠率、只看期望值 → 必須等於 6 副牌 S17 標準基本策略
const plain = { rules: { charlie5: 0, triple7: 0, suited678: 0 } };
assert.strictEqual(row([c('6', 'H'), c('3', 'C')], plain), 'HDDDDHHHHH', 'hard 9');
assert.strictEqual(row([c('6', 'H'), c('4', 'C')], plain), 'DDDDDDDDHH', 'hard 10');
assert.strictEqual(row([c('6', 'H'), c('5', 'C')], plain), 'DDDDDDDDDH', 'hard 11');
assert.strictEqual(row([c('10', 'H'), c('6', 'C')], plain), 'SSSSSHHHHH', 'hard 16');
assert.strictEqual(row([c('A', 'H'), c('7', 'C')], plain), 'SDDDDSSHHH', 'A7');

// 2) 本遊戲規則、只看期望值
assert.strictEqual(row([c('7', 'H'), c('7', 'C')]), 'DDDDDDDDDD', '7-7 期望值最高是加倍');
assert.strictEqual(row([c('6', 'H'), c('7', 'H')]), 'HHHDDHHHHH', '同花 6-7');
assert.strictEqual(row([c('2', 'H'), c('4', 'C'), c('5', 'D'), c('6', 'S')]), 'HHHHHHHHHH', '四張硬 17 補');

// 3) 注碼 1/22、長期成長最快
const g = { util: B.defaultUtil };
assert.strictEqual(row([c('7', 'H'), c('7', 'C')], g), 'HHHHHHHHHH', '7-7 補牌');
assert.strictEqual(row([c('6', 'H'), c('5', 'C')], g), 'DDDDDDHHHH', 'hard 11');
assert.strictEqual(E.analyze([c('7', 'H'), c('7', 'C')], c('6', 'S'), g).evBest, 'D');
for (const [bal, bet, want] of [[8800, 400, 'H'], [10000, 400, 'H'], [10800, 400, 'D'], [13000, 400, 'D']]) assert.strictEqual(E.analyze([c('7', 'H'), c('7', 'C')], c('6', 'S'), { util: B.makeUtil(bal, bet) }).best, want, `7-7 對 6：餘額 ${bal}、注 ${bet}`);
assert.strictEqual(E.analyze([c('6', 'H'), c('5', 'C')], c('6', 'S'), { util: B.defaultUtil, rules: { canDouble: false } }).best, 'H', '不能加倍時不建議加倍');

// 4) 手算核對
const r = E.analyze([c('9', 'H'), c('2', 'C')], c('A', 'S'));
assert.ok(Math.abs(r.ev.double - 0.1215) < 0.002, 'double 11 vs A ' + r.ev.double);
const s = E.analyze([c('9', 'H'), c('2', 'C'), c('10', 'D')], c('A', 'S'));      // 停在 21 對 A：1 − P(莊 21)
assert.ok(Math.abs(s.ev.stand - 0.9225) < 0.001, 'stand 21 vs A ' + s.ev.stand);

// 5) 跟另一套獨立寫的 C++ 精確計算逐筆比對（隨機手牌、四種風險偏好、兩種 21 點規則）
const P = t => { const m = /^(.+)([SHDC])$/.exec(t); return c(m[1], m[2]); };
const U = [undefined, 22, 40, 32].map(k => k && (x => Math.log1p(x / k) * k));
let n = 0;
for (const line of fs.readFileSync(path.join(__dirname, 'fixture-engine.txt'), 'utf8').trim().split('\n')) {
  const [p, up, ut, st, u, e, best] = line.split(';'), pl = p.split(' ').map(P);
  const q = E.analyze(pl, P(up), { util: U[+ut], rules: { stop21: st === '1' } });
  const a = u.split(',').map(Number), b = e.split(',').map(Number), near = (x, y) => Math.abs(x - y) < 1e-9;
  assert.ok(near(q.u.stand, a[0]) && near(q.u.hit, a[1]) && near(q.ev.stand, b[0]) && near(q.ev.hit, b[1]), line);
  if (pl.length === 2) assert.ok(near(q.u.double, a[2]) && near(q.ev.double, b[2]), line);
  assert.strictEqual(q.best, best, line);
  n++;
}

// 6) 牌靴沿用時：剩下的牌變了，結果要跟著變（10 點很多 → 12 點對 4 停得更穩、11 點加倍更好）
const rich = E.freshShoe(6); for (let i = 0; i < 40; i++) E.removeCard(rich, c(String(2 + i % 5), 'SHDC'[i % 4]));
const n0 = E.analyze([c('6', 'H'), c('5', 'C')], c('6', 'S')), n1 = E.analyze([c('6', 'H'), c('5', 'C')], c('6', 'S'), { shoe: rich });
assert.ok(n1.ev.double > n0.ev.double + 0.02);

// 7) 結算
const H = t => t.split(' ').map(P);
for (const [p, d, x, want] of [['AS KH', '9C 5D', 0, 1.5], ['AS KH', 'AC KD', 0, 0], ['10S 9H', 'AC KD', 0, -1], ['10S 9H 5C', '10C', 0, -1], ['7S 7H 7D', '6C', 1, 20], ['6H 7H 8H', '9C', 0, 15], ['2S 3H 2D 4C 5H', '10C', 0, 3],
  ['6S 5H 10C', '5C 10D 8S', 1, 2], ['10S 7H', '6C AD', 0, 0], ['10S 7H', '10C 5D', 0, null]]) assert.strictEqual(E.settle(H(p), H(d), !!x), want, p + ' v ' + d);
console.log('engine tests passed（獨立對照 ' + n + ' 手）');
