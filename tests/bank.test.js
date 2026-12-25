// 執行：node tests/bank.test.js
const B = require('../js/bank.js'), assert = require('assert');
// 建議下注：餘額 ÷ 22、100 的倍數、最少 100；升注立刻升、低於 20 倍才降
for (const [bal, cur, want] of [[50, null, 100], [2199, null, 100], [4399, null, 100], [4400, null, 200], [10000, null, 400], [50000, null, 2200], [4000, 200, 200], [3999, 200, 100], [6600, 200, 300], [18200, 900, 900], [17900, 900, 800]]) assert.strictEqual(B.recommendBet(bal, cur), want, bal + '/' + cur);
// 破產機率：餘額越高越低，跟精確計算的幾個點一致
let p = 1.01; for (let b = 100; b < 300000; b = Math.ceil(b * 1.07)) { const q = B.ruinProb(b); assert.ok(q > 0 && q < p, 'ruin ' + b); p = q; }
for (const [b, q] of [[1000, 0.396], [10000, 0.0145], [50000, 0.0021]]) assert.ok(Math.abs(B.ruinProb(b) / q - 1) < 0.02, 'ruin ' + b);
assert.strictEqual(B.ruinProb(99), 1);
assert.ok(B.ruinProb(B.safeBalance(0.01)) <= 0.01);
// 價值曲線：餘額越高越好；資金充足時等於 ln
p = -9; for (let b = 100; b < 200000; b += 50) { const v = B.value(b); assert.ok(v > p, 'value ' + b); p = v; }
assert.ok(Math.abs(B.value(200000) - Math.log(200000)) < 1e-9);
// 注碼相對餘額很小 → 就是期望值；注碼 1/22 → 虧損的感受比獲利重
const u = B.makeUtil(1e8, 100); for (const x of [-2, -1, 1, 3, 20]) assert.ok(Math.abs(u(x) - x) < 1e-3);
const v = B.makeUtil(200000, 9000); assert.ok(v(2) < 2 && v(-2) < -2 && Math.abs(v(0)) < 1e-12);
assert.strictEqual(B.makeUtil(null, 100), B.defaultUtil); assert.strictEqual(B.makeUtil(1000, 0), B.defaultUtil);
console.log('bank tests passed');
