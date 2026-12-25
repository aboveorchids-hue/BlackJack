// 重新產生 js/chart-data.js（策略表）。執行：node tools/gen-chart.js
// 以「注碼＝餘額 1/22、長期成長最快」為準；同一格裡不同的牌組合依出現機率加權，取多數的動作。
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), B = require('../js/bank.js');
const UPS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'], c = E.card, name = v => (v === 1 ? 'A' : String(v));
const CNT = v => (v === 10 ? 96 : 24), OFF = ['S', 'H', 'D', 'C'];
const best = (cards, up) => E.analyze(cards, c(up, 'S'), { util: B.defaultUtil }).best;

// 列出 n 張牌的所有點數組合（不同花色），附上出現機率的權重
function combos(n) {
  const out = [];
  (function rec(from, left, vs, w) {
    if (!left) { out.push({ vs, w }); return; }
    for (let v = from; v <= 10; v++) {
      const k = vs.filter(x => x === v).length;
      rec(v, left - 1, vs.concat(v), w * (CNT(v) - k) / (k + 1));
    }
  })(1, n, [], 1);
  return out;
}
const rows = [];
function addRow(group, label, list) {   // list: [{ vs, w }] 或 [{ cards, w }]
  rows.push({ group, label, cells: UPS.map(up => {
    const s = {}; let tot = 0;
    for (const x of list) { const a = best(x.cards || x.vs.map((v, i) => c(name(v), OFF[i])), up); s[a] = (s[a] || 0) + x.w; tot += x.w; }
    const k = Object.keys(s).sort((a, b) => s[b] - s[a]);
    return { a: k[0], p: +(s[k[0]] / tot).toFixed(2), alt: k[1] || null };
  }) });
}
const total = vs => E.handTotal(vs.map(v => c(name(v))));
const two = combos(2), three = combos(3).filter(x => !x.vs.every(v => v === 7)), four = combos(4);
for (let t = 5; t <= 20; t++) addRow('兩張牌', '硬 ' + t, two.filter(x => { const h = total(x.vs); return !h.soft && h.total === t && !(x.vs[0] === 7 && x.vs[1] === 7); }));
for (const k of [9, 8, 7, 6, 5, 4, 3, 2, 1]) addRow('兩張牌', 'A,' + name(k), two.filter(x => x.vs[0] === 1 && x.vs[1] === k));
for (let t = 9; t <= 20; t++) addRow('三張牌', '硬 ' + t, three.filter(x => { const h = total(x.vs); return !h.soft && h.total === t; }));
for (let t = 13; t <= 21; t++) addRow('三張牌', '軟 ' + t, three.filter(x => { const h = total(x.vs); return h.soft && h.total === t; }));
for (let t = 12; t <= 21; t++) addRow('四張牌', '硬 ' + t, four.filter(x => { const h = total(x.vs); return !h.soft && h.total === t; }));
for (let t = 14; t <= 21; t++) addRow('四張牌', '軟 ' + t, four.filter(x => { const h = total(x.vs); return h.soft && h.total === t; }));
addRow('特殊牌型', '7,7', [{ cards: [c('7', 'S'), c('7', 'H')], w: 1 }]);
for (const [a, b] of [['6', '7'], ['6', '8'], ['7', '8']]) addRow('特殊牌型', `同花 ${a},${b}`, [{ cards: [c(a, 'S'), c(b, 'S')], w: 1 }]);

if (require.main === module) {
  const js = '/* 自動產生（node tools/gen-chart.js）：策略表。注碼＝餘額 1/22、長期成長最快；p<1 代表依實際牌而異，以即時計算為準 */\n(function(root){const D=' + JSON.stringify({ ups: UPS, rows }) + ';if(typeof module!=="undefined"&&module.exports)module.exports=D;else root.BJChart=D;})(typeof self!=="undefined"?self:this);\n';
  fs.writeFileSync(path.join(__dirname, '..', 'js', 'chart-data.js'), js);
  console.log('rows', rows.length, 'bytes', js.length);
}
