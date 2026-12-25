(function () {
  'use strict';
  const E = window.BJEngine, B = window.BJBank, G = window.BJGame, CH = window.BJChart, A = window.BJAudio, CAP = window.BJCapture;
  const VERSION = '12';
  const $ = id => document.getElementById(id);
  const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RED = { H: 1, D: 1 };
  const LABEL = { H: '補牌', S: '不補牌', D: '加倍', BJ: 'BLACKJACK', DONE: '已獲勝', BUST: '爆牌' };
  const isMove = a => a === 'H' || a === 'S' || a === 'D';

  // ---------- 設定 ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('bj_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('bj_' + k, JSON.stringify(v)); } catch (e) { /* 私密模式 */ } },
  };
  const settings = { beep: store.get('beep', true), voice: store.get('voice', true), preview: store.get('preview', false), vol: store.get('vol', 0.8) };
  try { localStorage.removeItem('bj_learned'); } catch (e) { /* v8 以前的牌面學習資料，已不使用 */ }

  const fmt = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);
  const fmtN = n => Math.round(n).toLocaleString('en-US');
  const fmtPct = p => p >= 0.1 ? Math.round(p * 100) + '%' : p >= 0.01 ? (p * 100).toFixed(1) + '%' : p >= 0.0001 ? (p * 100).toFixed(2) + '%' : '<0.01%';
  const cardText = c => c.r + (c.s ? SUIT_SYM[c.s] : '');
  const esc = s => String(s).replace(/[&<>]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]));

  let activeTab = 'live';

  // ---------- 建議卡 ----------
  function renderAdvice(res, player, up, o) {
    o = o || {};
    $('advice').className = 'advice ' + (isMove(res.best) ? res.best : '') + (o.unconfirmed ? ' unconf' : '');
    $('adviceAction').textContent = LABEL[res.best] || res.best;
    const t = E.handTotal(player);
    $('adviceHand').textContent = `你 ${player.map(cardText).join(' ')} ＝ ${t.total}${t.soft ? '（軟）' : ''}　｜　莊家 ${up.r}`;
    const ev = res.ev || {}, parts = [];
    for (const [k, a, name, cls] of [['hit', 'H', '補牌', 'c-hit'], ['stand', 'S', '不補', 'c-stand'], ['double', 'D', '加倍', 'c-double']]) {
      if (ev[k] === undefined || (a === 'D' && !res.canDouble)) continue;
      parts.push(`${name} <b class="${res.best === a ? cls : ''}">${fmt(ev[k])}</b>`);
    }
    $('adviceEv').innerHTML = parts.length ? '這一局平均輸贏（注）　' + parts.join('　') : '';
    const notes = [];
    if (o.unconfirmed) notes.push('⚠ 讀牌未確認，請看一下下面的牌（點牌可修正）');
    if (res.note) notes.push(res.note);
    if (isMove(res.best) && res.evBest !== res.best) notes.push(`${LABEL[res.evBest]}平均多贏 ${(res.maxEV - res.bestEV).toFixed(2)} 注，但輸贏太大；以你的餘額，${LABEL[res.best]}長期成長較快`);
    else if (res.margin !== undefined && res.margin < 0.01 && isMove(res.best)) notes.push('兩個選擇很接近');
    if (player.length === 2 && !res.canDouble && isMove(res.best) && o.live) notes.push('目前不能加倍');
    if (player.length === 4 && res.best === 'H') notes.push('再一張不爆＝五龍 1 賠 3');
    if (o.counting) notes.push('已計入前幾局出過的牌');
    $('adviceNote').textContent = notes.join('・');
  }
  function renderMessage(cls, big, small) {
    $('advice').className = 'advice ' + cls;
    $('adviceAction').textContent = big;
    $('adviceHand').textContent = small || '';
    $('adviceEv').textContent = '';
    $('adviceNote').textContent = '';
  }
  function setStatus(cls, text) { const s = $('status'); if (s.textContent !== text) s.textContent = text; s.className = 'status ' + cls; }

  // ---------- 牌局紀錄 ----------
  const LOG_MAX = 3000, SHOE_LOOKBACK = 500;
  let log = store.get('hands', []);
  if (!Array.isArray(log)) log = [];
  let shoe = G.shoeTest(log.slice(-SHOE_LOOKBACK));
  const saveLog = () => { if (log.length > LOG_MAX) log = log.slice(-LOG_MAX); store.set('hands', log); };

  // ---------- 資金：餘額與下注建議（餘額 1/22） ----------
  const RUIN_LIMIT = 0.01, SAFE_BAL = B.safeBalance(RUIN_LIMIT);
  const bank = { cand: { v: null, n: 0, t0: 0 }, value: null, source: null, start: null, rec: null, pending: false, meter: null, mcand: { v: null, n: 0, t0: 0 }, said: null, settleAt: 0 };

  const tracker = new G.Tracker({
    onHand(h) {
      if (h.player.length < 2 || !h.up) return;
      if (!h.at) h.at = Date.now();
      const o = G.pack(h);
      if (h.rec) { for (const k of Object.keys(h.rec)) delete h.rec[k]; Object.assign(h.rec, o); } else log.push(h.rec = o);
      saveLog();
      shoe = G.shoeTest(log.slice(-SHOE_LOOKBACK));
      live.offHands++;
      live.shown = null;
      if (activeTab === 'log') renderLog();
    },
    onMoney(h) { if (h.rec && h.bet) { h.rec.m = h.money; saveLog(); if (activeTab === 'log') renderLog(); } },
  });

  // 桌上籌碼也算你的錢：遊戲一放注就先從餘額扣掉，輸贏要等這局結束才確定
  const totalNow = () => tracker.total() != null && bank.source === 'auto' ? tracker.total() : bank.value;

  // 自動讀到的餘額：同一個數字穩定一小段時間才採用（遊戲有數字跳動的動畫）；暴增暴減要等更久
  function feedBalance(v, now) {
    if (v == null || !isFinite(v)) return;
    const c = bank.cand;
    if (c.v !== v) { bank.cand = { v, n: 1, t0: now }; return; }
    c.n++;
    if (v === bank.value && bank.source === 'auto' && tracker.value === v) return;
    // 暴增暴減、或派彩動畫跑到一半（介於舊餘額和算好的新餘額之間）卡住的數字：要停更久才信
    const e = tracker.cur ? null : tracker.expectedAfter();
    const big = bank.value != null && (v < bank.value * 0.5 || v > bank.value * 2 + 1000 || (e != null && v > bank.value && v < e));
    if (c.n >= (big ? 8 : 3) && now - c.t0 >= (big ? 2000 : 350)) setBank(v, 'auto', now);
  }
  function setBank(v, source, now) {
    if (source === 'auto') tracker.balance(v, now, live.stage === 'play' || live.stage === 'deal');   // 牌局中途才開始讀：這局的注已經先扣掉了
    bank.value = v; bank.source = source;
    if (source === 'manual' && bank.start == null) bank.start = v;
    if (!tracker.cur && tracker.staked === 0 && live.stage !== 'deal') recomputeBet(v);
    renderBank();
  }
  function recomputeBet(bal, over) {
    if (bal == null) return;
    // 剛開始時沒有「上一次的建議」：你目前的注如果還在合理範圍（餘額 ≥ 20 倍）就當作現在這一級
    const cur = bank.rec != null ? bank.rec : bank.meter && bank.meter * B.DOWN <= bal ? bank.meter : null;
    const rec = B.recommendBet(bal, cur);
    if (rec !== bank.rec) { bank.rec = rec; bank.pending = true; }
    renderBank();
    maybeAnnounceBet(over);
  }
  // 牌收掉的那一刻：照規則算出這局輸贏後的餘額，不等派彩動畫跑完就先提醒（一定在下一局發牌前）
  function afterHand(now) {
    const e = tracker.expectedAfter();
    if (e != null) { bank.settleAt = 0; recomputeBet(e); } else bank.settleAt = now + 900;
  }

  // 黃色數字（目前下注額）
  function feedMeter(t, now) {
    const c = bank.mcand;
    if (t.meter == null) return;
    if (c.v !== t.meter) { bank.mcand = { v: t.meter, n: 1, t0: now }; return; }
    c.n++;
    if (c.n >= 3 && now - c.t0 >= 250 && bank.meter !== t.meter) { bank.meter = t.meter; renderBank(); }
    // 下注階段（沒有牌、按鈕亮著）：你放的注跟建議不同時提醒一次
    if (live.stage === 'bet' && !tracker.cur && bank.rec != null && t.meter > 0 && c.n >= 6 && now - c.t0 >= 1500 && !bank.settleAt) {
      const s = bank.said;
      if (t.meter !== bank.rec && s && (s.rec !== bank.rec || (s.meter != null && s.meter !== t.meter))) sayBet();   // 剛提醒過、注還沒動就不重複唸
      bank.said = { rec: bank.rec, meter: t.meter };
    }
  }

  function renderBank() {
    if (bank.value == null) return;
    const tot = totalNow(), rec = bank.rec != null ? bank.rec : B.recommendBet(tot, null);
    $('bankbar').classList.remove('hidden');
    $('bankVal').textContent = fmtN(tot);
    $('bankSrc').textContent = bank.source === 'manual' ? '（手動）' : '';
    const pl = bank.start == null ? 0 : tot - bank.start, plEl = $('bankPL');
    plEl.textContent = (pl > 0 ? '+' : pl < 0 ? '−' : '') + fmtN(Math.abs(pl));
    plEl.className = pl > 0 ? 'c-hit' : pl < 0 ? 'c-stand' : '';
    $('bankBet').textContent = fmtN(rec);
    const cur = tracker.cur ? tracker.bet() : bank.meter;
    $('bankCur').textContent = cur && cur !== rec ? `（目前 ${fmtN(cur)}）` : '';
    const pr = B.ruinProb(tot), rEl = $('bankRuin');
    rEl.textContent = fmtPct(pr);
    rEl.className = pr > RUIN_LIMIT ? 'c-stand' : 'c-hit';
    $('bankWarn').textContent = pr > RUIN_LIMIT ? `⚠ 破產機率高於 1%，餘額到 ${fmtN(SAFE_BAL)} 才會降到 1% 以下` : '';
  }

  // 換注提醒只在「這局輸贏已定」到「下一局發牌前」發出，不蓋過補牌／不補的提示音；已經是建議的注碼就不用說
  function maybeAnnounceBet(over) {
    if (!bank.pending || bank.rec == null || (tracker.cur && !over)) return;
    bank.pending = false;
    if ((tracker.cur ? tracker.bet() : bank.meter) === bank.rec) { bank.said = { rec: bank.rec, meter: bank.rec }; return; }
    sayBet();
  }
  function sayBet() {
    const bar = $('bankbar'); bar.classList.remove('flash'); void bar.offsetWidth; bar.classList.add('flash');
    bank.said = { rec: bank.rec, meter: null };
    A.say('B', '下注 ' + bank.rec, { beep: settings.beep, voice: settings.voice });
  }

  // 這一手要用的「輸贏價值」與能不能加倍
  function context(t) {
    const total = totalNow(), bet = tracker.bet() || bank.meter || bank.rec;
    const util = total && bet ? B.makeUtil(Math.max(total, bet), bet) : B.defaultUtil;
    let can = t && t.buttons ? t.buttons.dbl : null;
    if (can == null) can = bank.value == null || !bet || bank.source !== 'auto' ? true : bank.value >= (tracker.staked > 0 ? bet : 2 * bet);
    const sh = shoe.shoe();
    return { opts: { util, rules: { canDouble: can }, shoe: sh || undefined }, counting: !!sh };
  }

  // ---------- 即時判斷 ----------
  const video = $('video');
  const capture = new CAP.Capture(video, store.get('orientModes', {}), m => store.set('orientModes', m));
  const live = {
    key: null, n: 0, t0: 0, onAt: 0, frame: null, geo: null,     // 目前讀到的牌、連續幾幀、從什麼時候開始
    shown: null, shownConf: true,                                // 已經報過的那一手
    turnAt: -1e9, okAt: 0, offHands: 0, btnWorks: false, cardsAt: -1e9,
    stage: null,                                                 // 'bet' 下注中、'deal' 發牌中（還沒看到牌）、'play' 桌上有牌
  };
  let overrides = { raw: null, map: {} };
  let current = null;      // 目前顯示的讀牌（供修正）

  // 套用使用者的點牌修正，整理成引擎要的格式
  function viewOf(t) {
    const raw = t.dealer.rank + '|' + t.player.map(c => c.rank).join(',');
    // 同一手牌多補一張時，之前的修正繼續有效；換一手牌就清掉
    if (overrides.raw !== raw) overrides = { raw, map: overrides.raw && raw.startsWith(overrides.raw + ',') ? overrides.map : {} };
    const o = overrides.map, fixedAny = Object.keys(o).length > 0;
    const player = t.player.map((c, i) => ({ r: o[i] || c.rank, s: c.suit, q: c.fail || c.wasFail ? 0 : c.suitMargin || 0 }));
    const up = { r: o.D || t.dealer.rank, s: t.dealer.suit };
    const ok = up.r && player.every(c => c.r);
    const vals = player.map(c => E.RANK_VALUE[c.r]);
    // 花色只影響「同花 678」：兩張都在 6～8 而且同花色才算不同的情況
    const s678 = player.length === 2 && vals.every(v => v >= 6 && v <= 8) && player[0].s === player[1].s ? '同花' : '';
    return { player, up, ok, conf: t.consistent || fixedAny, totalOk: t.totalOk === true || fixedAny, key: ok ? E.RANK_VALUE[up.r] + '|' + vals.join(',') + s678 : null };
  }

  function handle(t, now) {
    const repeat = t === live.frame;
    live.frame = t;
    const v = t.ok ? viewOf(t) : null;
    if (t.ok) live.okAt = live.cardsAt = now;
    if (t.empty) live.okAt = now;
    live.stage = t.ok ? 'play' : !t.empty ? null : t.buttons.state === 'on' ? 'bet' : t.buttons.state === 'off' ? 'deal' : null;

    const had = tracker.cur;
    tracker.feed({
      t: now, table: t.ok, box: t.empty, btn: t.buttons.state, bet: t.meter,
      player: v && v.ok ? v.player : null, pOk: !!(v && v.ok && v.totalOk), up: v && v.ok ? v.up : null, uOk: t.dealerOk === true || !!overrides.map.D,
      dealer: t.dealerHand && t.dealerHand.ok ? t.dealerHand.cards.map(c => ({ r: c.rank, s: c.suit })) : null,
    });
    if (bank.start == null && bank.source === 'auto' && tracker.value != null && !tracker.late) { bank.start = totalNow(); renderBank(); }   // 「本次」從第一次讀到完整餘額開始算
    if (had && !tracker.cur) afterHand(now);
    else if (tracker.cur && bank.source === 'auto') {          // 莊家牌面一確定輸贏就先算好下一局的注，不等牌收掉（「加速」會自動接著發牌）
      const e = tracker.decided(now);
      if (e != null) recomputeBet(e, true);
    }
    if (bank.settleAt && now >= bank.settleAt && !tracker.cur) { bank.settleAt = 0; if (bank.value != null) recomputeBet(bank.value); }
    feedBalance(t.balance, now);
    feedMeter(t, now);

    // 是不是輪到你：按鈕（紅＋綠）亮著最準；看不出按鈕時才用「莊家還有一張蓋牌」判斷
    const btn = t.ok ? t.buttons.state : null;
    if (btn === 'on') { live.btnWorks = true; live.offHands = 0; } else if (live.offHands >= 2) live.btnWorks = false;
    const n = v ? v.player.length : 0;
    const possible = !!(v && v.ok && t.readable && n >= 2 && n <= 4 && (btn === 'on' || (t.hidden && t.geomErr < 0.15)));
    if (!possible) { live.key = null; live.n = 0; idle(t, now); return; }

    if (live.key === v.key) { if (!repeat) live.n++; } else { live.key = v.key; live.n = 1; live.t0 = now; live.onAt = 0; }
    if (btn === 'on') { if (!live.onAt) live.onAt = now; } else live.onAt = 0;
    const held = now - live.t0, stable = live.n >= 2 || held >= 150;
    // 沒對上總點數時（可能發牌動畫還沒跑完）：牌的位置也要連續不動才算
    const g = [t.P.x0, t.P.y0, t.P.w, t.D.x0, t.D.w], tol = Math.max(1.5, 0.02 * t.P.h);
    const still = live.geo && live.geo.every((x, i) => Math.abs(x - g[i]) <= tol);
    live.geo = g;
    const unsureOk = still && live.n >= 4 && held >= 350;

    const total = E.handTotal(v.player.map(c => E.card(c.r, c.s))).total;
    const doubled = n === 3 && tracker.doubled();
    let ready;
    // 按鈕亮著、兩個總點數都對上、每張牌都看得很清楚 → 一幀就夠；否則要連續兩幀一致
    const clear = v.conf && t.totalOk === true && t.dealerOk === true && !t.fixed.length && t.dealer.rankScore > 0.75 && t.player.every(c => c.rankScore > 0.75);
    if (btn === 'on') {
      ready = v.conf ? stable || clear : unsureOk;
      const on = now - live.onAt;
      if (n >= 3 && total === 21 && on < 500) ready = false;                                   // 21 點通常會自動停牌
      if (n === 3 && tracker.cur && tracker.cur.advice[2] === 'D' && on < 600) ready = false;  // 剛加倍完，按鈕還沒變灰
    } else if (btn === null) ready = v.conf ? stable && held >= (live.btnWorks ? 400 : 120) : unsureOk && held >= 500;
    else ready = !live.btnWorks && v.conf && held >= 1500;                                      // 按鈕顏色判斷失靈時的保險
    if (btn !== 'on' && n >= 3 && total === 21) ready = false;
    if (doubled) ready = false;
    if (!ready) { if (v.key !== live.shown) idle(t, now); else if (btn === 'on') live.turnAt = now; return; }

    live.turnAt = now;
    if (v.key === live.shown) {
      if (v.conf && !live.shownConf) { live.shownConf = true; if (activeTab !== 'manual') show(t, v, false); }
      return;
    }
    live.shown = v.key; live.shownConf = v.conf;
    show(t, v, true);
  }

  function idle(t, now) {
    if (now - live.turnAt < 1200) return;
    if (live.shown !== null) { live.shown = null; $('advice').classList.add('stale'); }
    const lost = !t.ok && !t.empty && now - live.okAt > 8000;
    setStatus(lost ? 'warn' : 'on', lost ? '找不到牌桌' : '等待你的回合…');
    if (activeTab !== 'manual' && !['H', 'S', 'D'].some(k => $('advice').classList.contains(k))) {
      renderMessage('empty', '—', lost ? '畫面上找不到牌桌：確認遊戲有在螢幕上、沒被擋住' : '等待你的回合…');
    }
  }

  function show(t, v, withCue) {
    const player = v.player.map(c => E.card(c.r, c.s)), up = E.card(v.up.r, v.up.s), ctx = context(t);
    const res = E.analyze(player, up, ctx.opts);
    current = { t, v };
    if (isMove(res.best)) {
      tracker.advise(player.length, res.best);
      if (withCue) A.cue(res.best, { beep: settings.beep, voice: settings.voice, uncertain: !v.conf });
    }
    if (withCue && !v.conf) takeSnapshot(t);
    if (activeTab === 'manual') return;
    renderAdvice(res, player, up, { unconfirmed: !v.conf, live: true, counting: ctx.counting });
    renderReadout(t, v);
    setStatus(v.conf ? 'turn' : 'warn', v.conf ? '輪到你' : '輪到你・讀牌未確認');
  }

  // ---------- 回報：保存最近一次「讀牌未確認」時的原始畫面 ----------
  let snap = null; // { file, name }
  function takeSnapshot(t) {
    try {
      const d = new Date(), pad = n => String(n).padStart(2, '0');
      const read = t.dealer.rank + t.dealer.suit + '_' + t.player.map(x => (x.readAs || x.rank) + x.suit).join('-');
      const name = `bj_${d.getMonth() + 1}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${read}_框${t.ovalP ? t.ovalP.text.replace('/', 's') : 'x'}.jpg`;
      capture.snapshot().toBlob(b => { if (b) { snap = { file: new File([b], name, { type: 'image/jpeg' }), name }; $('reportBtn').classList.remove('hidden'); } }, 'image/jpeg', 0.92);
    } catch (e) { /* 忽略 */ }
  }
  function shareFile(file, name, title) {
    const data = { files: [file], title };
    if (navigator.canShare && navigator.canShare(data)) navigator.share(data).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); }
  }

  function renderReadout(t, v) {
    $('readout').classList.remove('hidden');
    const chip = (c, r, pos) => {
      const el = document.createElement('button');
      el.className = 'chip' + (c.suit && RED[c.suit] ? ' red' : '') + (c.rankScore < 0.75 && !c.inferred ? ' low' : '') + (c.inferred ? ' inferred' : '') + (overrides.map[pos] ? ' fixed' : '');
      el.textContent = r + (c.suit ? SUIT_SYM[c.suit] : '');
      el.onclick = () => openPicker(pos, r);
      return el;
    };
    const d = $('readDealer'), p = $('readPlayer');
    d.innerHTML = ''; p.innerHTML = '';
    d.appendChild(chip(t.dealer, v.up.r, 'D'));
    t.player.forEach((c, i) => p.appendChild(chip(c, v.player[i].r, i)));
  }

  function openPicker(pos, now) {
    const keys = $('pickerKeys');
    keys.innerHTML = '';
    for (const rk of E.RANKS) {
      const b = document.createElement('button');
      b.className = 'key' + (rk === now ? ' sel' : '');
      b.textContent = rk;
      b.onclick = () => {
        $('picker').classList.add('hidden');
        if (rk === now || !current) return;
        overrides.map[pos] = rk;   // 只修正這一手，不學習
        const v = viewOf(current.t);
        live.shown = v.key; live.shownConf = true;
        show(current.t, v, true);  // 立即用修正後的牌重算
      };
      keys.appendChild(b);
    }
    $('picker').classList.remove('hidden');
  }
  $('pickerCancel').onclick = () => $('picker').classList.add('hidden');

  // 顯示擷取畫面（只畫牌桌那一塊）
  const pctx = $('preview').getContext('2d');
  function drawPreview(t) {
    const c = $('preview'), src = capture.lock ? capture.roi : capture.work;
    if (!src.width) return;
    if (c.width !== src.width) c.width = src.width;
    if (c.height !== src.height) c.height = src.height;
    pctx.drawImage(src, 0, 0);
    if (!t.ok || !capture.lock) return;
    pctx.lineWidth = 3;
    for (const [g, col] of [[t.D, '#ffcc33'], [t.P, '#3ddc84']]) { pctx.strokeStyle = col; pctx.strokeRect(g.x0, g.y0, g.w, g.h); }
  }

  // ---------- 主迴圈 ----------
  let stream = null, running = false, wakeLock = null, loopTimer = null, ticks = 0, cost = 0;
  function loop() {
    if (!running) return;
    const t0 = performance.now();
    if (video.paused && video.srcObject) video.play().catch(() => {});
    try {
      const t = capture.read(t0);
      if (t) {
        handle(t, performance.now());
        if (settings.preview && ticks % 3 === 0) drawPreview(t);
        if (++ticks % 12 === 0) $('diag').textContent = `v${VERSION}・${capture.describe(t0)}・每次 ${Math.round(cost)} 毫秒`;
      }
    } catch (e) { console.error(e); }
    const dt = performance.now() - t0;
    cost = cost ? cost * 0.95 + dt * 0.05 : dt;
    // 桌上有牌時每秒看 20 次左右，沒牌時 8 次；處理得慢就自動放慢，留時間給瀏覽器
    loopTimer = setTimeout(loop, Math.max(12, dt * 0.35, (t0 - live.cardsAt < 2500 ? 50 : 120) - dt));
  }

  async function start() {
    A.unlock();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      $('unsupported').classList.remove('hidden');
      setStatus('warn', '不支援螢幕分享');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: false });
    } catch (e) {
      setStatus('warn', '螢幕分享被取消');
      return;
    }
    video.srcObject = stream;
    try { await video.play(); } catch (e) { /* iOS 有時不需要 */ }
    stream.getVideoTracks()[0].addEventListener('ended', stop);
    capture.begin();
    Object.assign(live, { key: null, n: 0, frame: null, geo: null, shown: null, turnAt: -1e9, okAt: performance.now(), offHands: 0, btnWorks: false, cardsAt: -1e9 });
    Object.assign(bank, { cand: { v: null, n: 0, t0: 0 }, mcand: { v: null, n: 0, t0: 0 }, meter: null, said: null, settleAt: performance.now() + 2500, rec: null, pending: false, start: bank.source === 'manual' ? bank.value : null });
    tracker.reset();
    running = true;
    $('startBtn').disabled = true; $('stopBtn').disabled = false;
    setStatus('on', '偵測中…');
    renderMessage('empty', '—', '切回遊戲，輪到你時會出聲提示');
    requestWakeLock();
    loop();
  }

  function stop() {
    running = false;
    clearTimeout(loopTimer);
    capture.end();
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; video.srcObject = null;
    $('startBtn').disabled = false; $('stopBtn').disabled = true;
    setStatus('idle', '已停止');
    live.shown = null;
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* */ } wakeLock = null; }
  }

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* 不支援就算了 */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && running) requestWakeLock(); });

  // ---------- 手動輸入 ----------
  const manual = { up: null, cards: [], suit: null };
  function buildManual() {
    const dk = $('mDealer');
    for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10']) {
      const b = document.createElement('button'); b.className = 'key'; b.textContent = r; b.dataset.r = r;
      b.onclick = () => { manual.up = r; dk.querySelectorAll('.key').forEach(k => k.classList.toggle('sel', k.dataset.r === r)); manualUpdate(); };
      dk.appendChild(b);
    }
    const rk = $('mRanks');
    for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10']) {
      const b = document.createElement('button'); b.className = 'key'; b.textContent = r;
      b.onclick = () => { if (manual.cards.length >= 4) return; manual.cards.push({ r, s: manual.suit }); manualUpdate(); };
      rk.appendChild(b);
    }
    const sk = $('mSuits');
    for (const [s, t] of [[null, '不分'], ['S', '♠'], ['H', '♥'], ['D', '♦'], ['C', '♣']]) {
      const b = document.createElement('button'); b.className = 'key' + (s && RED[s] ? ' red' : '') + (s === null ? ' sel' : ''); b.textContent = t;
      b.onclick = () => { manual.suit = s; sk.querySelectorAll('.key').forEach(k => k.classList.remove('sel')); b.classList.add('sel'); };
      sk.appendChild(b);
    }
    $('mUndo').onclick = () => { manual.cards.pop(); manualUpdate(); };
    $('mClear').onclick = () => { manual.cards = []; manualUpdate(); };
  }
  function manualUpdate() {
    const h = $('mHand'); h.innerHTML = '';
    manual.cards.forEach(c => { const el = document.createElement('span'); el.className = 'chip' + (c.s && RED[c.s] ? ' red' : ''); el.textContent = cardText(c); h.appendChild(el); });
    if (!manual.up || manual.cards.length < 2) { renderMessage('empty', '—', !manual.up ? '先選莊家明牌' : '再選你的牌（至少兩張）'); return; }
    const up = E.card(manual.up, null), player = manual.cards.map(c => E.card(c.r, c.s));
    const total = totalNow(), bet = bank.meter || bank.rec;
    renderAdvice(E.analyze(player, up, { util: total && bet ? B.makeUtil(total, bet) : B.defaultUtil }), player, up);
  }

  // ---------- 策略表 ----------
  function buildChart() {
    const box = $('chart'), groups = [];
    for (const row of CH.rows) { let g = groups.find(x => x.name === row.group); if (!g) groups.push(g = { name: row.group, rows: [] }); g.rows.push(row); }
    for (const g of groups) {
      const h = document.createElement('div'); h.className = 'chart-group'; h.textContent = g.name; box.appendChild(h);
      const t = document.createElement('table'); t.className = 'chart';
      t.innerHTML = '<tr><th>你＼莊</th>' + CH.ups.map(u => `<th>${u}</th>`).join('') + '</tr>' +
        g.rows.map(r => '<tr><td class="rowh">' + r.label + '</td>' + r.cells.map(c => c ? `<td class="${c.a}">${c.a}${c.p < 0.999 ? '<span class="v">*</span>' : ''}</td>` : '<td></td>').join('') + '</tr>').join('');
      box.appendChild(t);
    }
  }

  // ---------- 紀錄分頁 ----------
  const sgn = x => (x > 0 ? '+' : x < 0 ? '−' : '') + (Math.round(Math.abs(x) * 10) / 10).toLocaleString('en-US');
  function renderLog() {
    const S = G.summary(log), row = (k, v, note, cls) => `<div class="stat"><span class="k">${k}</span><span class="v ${cls || ''}">${v}</span>${note ? `<span class="n">${note}</span>` : ''}</div>`;
    let h = '';
    if (!S.n) h = '<p class="muted">還沒有紀錄。開始螢幕分享後，每打完一局會自動記一筆。</p>';
    else {
      const z = Math.abs(S.z), mood = S.known < 30 ? '局數還少，先當參考' : z < 2 ? '在正常的運氣範圍內' : S.z < 0 ? '比預期差很多，超出一般運氣（請把紀錄傳給我檢查）' : '比預期好很多';
      h += row('已記錄', `${S.n} 局`, S.known < S.n ? `其中 ${S.known} 局知道輸贏` : '');
      h += row('實際輸贏', `${sgn(S.sum)} 注`, `預期 ${sgn(S.expected)} 注，正負 ${sgn(2 * S.sd).replace('+', '')} 注以內都算正常運氣 → ${mood}`, S.sum > 0 ? 'c-hit' : S.sum < 0 ? 'c-stand' : '');
      if (S.decisions) h += row('照建議打', fmtPct(S.followed / S.decisions), `${S.followed}／${S.decisions} 次決定`);
      if (S.checked) h += row('賠率核對', S.match === S.checked ? '全部符合' : `${S.checked - S.match} 局不符`, `餘額變化與規則算出來的一致：${S.match}／${S.checked} 局`, S.match === S.checked ? 'c-hit' : 'c-stand');
      const vd = shoe.verdict(), ev = shoe.evidence();
      h += row('洗牌方式', vd === 'fresh' ? '每局重新洗牌' : vd === 'persistent' ? '牌靴沿用' : '還不確定', vd === 'persistent' ? '已自動把前幾局出過的牌算進建議' : vd === 'fresh' ? '不必記牌，每局單獨計算就是最好的打法' : `已看 ${shoe.hands} 局（通常要 40～80 局），目前${ev > 1 ? '偏向沿用' : ev < -1 ? '偏向每局重洗' : '看不出來'}`);
      if (S.chiP !== null) h += row('發牌分布', S.chiP > 0.01 ? '正常' : '不太正常', `你的前兩張＋莊家明牌共 ${S.rankN} 張，13 種點數平均嗎？（隨機時有 ${fmtPct(Math.max(S.chiP, 0.0001))} 的機會比現在更不平均）`, S.chiP > 0.01 ? '' : 'c-stand');
      h += row('補到 21 點', S.auto21 + S.ask21 === 0 ? '還沒遇到' : S.ask21 ? '還能選擇' : '自動停牌', S.auto21 + S.ask21 ? `${S.auto21 + S.ask21} 次` : '');
      h += row('莊家軟 17', S.s17 + S.h17 === 0 ? '還沒遇到' : S.h17 ? `會補牌（${S.h17} 次）` : '停牌', S.h17 ? '⚠ 跟規則說明不同，請把紀錄傳給我' : S.s17 ? `${S.s17} 次，符合規則` : '', S.h17 ? 'c-stand' : '');
    }
    $('logStats').innerHTML = h;
    const name = { H: '補', S: '停', D: '加倍' };
    $('logList').innerHTML = log.slice(-40).reverse().map(o => {
      const pc = G.parse(o.p).map(c => E.card(c.r, c.s)), bust = E.handTotal(pc).hard > 21, bj = pc.length === 2 && E.handTotal(pc).total === 21;
      const d = new Date(o.t), acts = bj ? 'BJ' : (o.q || '').replace(/\d/g, '').split('').map(a => name[a]).concat(bust ? ['爆'] : []).filter(Boolean).join('→') || '—';
      const pay = o.m !== undefined && o.b ? o.m / o.b : o.r, off = o.m !== undefined && o.b && o.r !== undefined && Math.abs(o.m / o.b - o.r) > 0.02;
      const sym = s => esc(s).replace(/(\S+?)([SHDC])(?= |$)/g, (m, r, u) => `<i class="${RED[u] ? 'r' : ''}">${r}${SUIT_SYM[u]}</i>`);
      return `<tr><td>${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</td><td>${sym(o.p)}</td><td>${sym(o.d)}</td><td>${acts}</td><td>${o.b ? fmtN(o.b) : ''}</td><td class="${pay > 0 ? 'c-hit' : pay < 0 ? 'c-stand' : ''}">${pay === undefined ? '？' : pay === 0 ? '和' : sgn(pay)}${off ? '⚠' : ''}</td></tr>`;
    }).join('');
    $('logTable').classList.toggle('hidden', !log.length);
    $('logExport').disabled = $('logClear').disabled = !log.length;
  }
  function exportLog() {
    const head = '時間,你的牌,莊家的牌,原注,加倍,建議,動作,照規則輸贏(注),餘額變化\n';
    const csv = '\ufeff' + head + log.map(o => [new Date(o.t).toLocaleString('zh-TW', { hour12: false }).replace(/,/g, ''), o.p, o.d, o.b || '', o.x ? '是' : '', o.a || '', o.q || '', o.r === undefined ? '' : o.r, o.m === undefined ? '' : o.m].join(',')).join('\n');
    const name = `bj_log_${log.length}.csv`;
    shareFile(new File([csv], name, { type: 'text/csv' }), name, '21 點牌局紀錄');
  }
  $('logExport').onclick = exportLog;
  $('logClear').onclick = () => { if (window.confirm(`確定要清掉全部 ${log.length} 局紀錄嗎？`)) { log = []; saveLog(); shoe = G.shoeTest([]); renderLog(); } };

  // ---------- 分頁與設定 ----------
  document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
    const was = activeTab;
    activeTab = b.dataset.tab;
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
    for (const id of ['live', 'manual', 'log', 'chart', 'help']) $('tab-' + id).classList.toggle('hidden', id !== activeTab);
    if (activeTab === 'manual') manualUpdate();
    else if (was === 'manual') { live.shown = null; renderMessage('empty', '—', running ? '等待你的回合…' : '按「開始螢幕分享」後切回遊戲'); }
    if (activeTab === 'log') renderLog();
  });
  function bindOpt(id, key, after) {
    const el = $(id);
    if (el.type === 'checkbox') el.checked = settings[key]; else el.value = settings[key];
    el.addEventListener('input', () => { settings[key] = el.type === 'checkbox' ? el.checked : +el.value; store.set(key, settings[key]); if (after) after(); });
  }
  bindOpt('optBeep', 'beep');
  bindOpt('optVoice', 'voice');
  bindOpt('optPreview', 'preview', () => $('preview').classList.toggle('hidden', !settings.preview));
  bindOpt('optVol', 'vol', () => A.setVolume(settings.vol));
  $('balApply').onclick = () => {
    const v = Math.round(Number(String($('balInput').value).replace(/[^0-9]/g, '')));
    if (!v) return;
    A.unlock();
    bank.cand = { v: null, n: 0, t0: 0 };
    setBank(v, 'manual', performance.now()); recomputeBet(v);
    $('balInput').value = '';
  };
  $('balReset').onclick = () => { if (bank.value != null) { bank.start = totalNow(); renderBank(); } };
  $('bankbar').onclick = () => { document.querySelector('.tab[data-tab="live"]').click(); $('balInput').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  A.setVolume(settings.vol);
  $('preview').classList.toggle('hidden', !settings.preview);
  $('startBtn').onclick = start;
  $('reportBtn').onclick = () => { if (snap) shareFile(snap.file, snap.name, '21 點小助手讀錯畫面'); };
  $('stopBtn').onclick = stop;
  $('testBtn').onclick = () => {
    A.unlock();
    ['H', 'S', 'D'].forEach((a, i) => setTimeout(() => A.cue(a, { beep: settings.beep, voice: settings.voice }), i * 1600));
  };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) $('unsupported').classList.remove('hidden');

  buildManual();
  buildChart();

  // 自動化測試用
  window.__bj = { E, B, G, settings, bank, live, tracker, capture, handle, dump: () => ({ log, bank: { value: bank.value, total: totalNow(), rec: bank.rec, meter: bank.meter }, cost, ticks: capture.ticks, frames: capture.frames, shoe: { e: shoe.evidence(), v: shoe.verdict() } }) };
})();
