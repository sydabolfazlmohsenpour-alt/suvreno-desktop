'use strict';
/* رابط ایجنت داخل صفحه‌ی چت (از طرف اپ دسکتاپ تزریق می‌شود؛ لازم نیست سایت دوباره منتشر شود)
   - نوار بالای نوار پیام: مربع 🤖 + توضیحِ کاری که Suvreno همین الان می‌کند + دکمه‌ی «توقف» (مثل اپ اندروید)
   - کارتِ گزارش زنده داخل گفتگو: فقط توضیح اینکه Suvreno چه می‌کند (هر مرحله یک خط + ✓/✗)
   - هر رویداد ایجنت (started/step/ask/done/error/stopped/split) از طریق window.__svAgent.event(o) می‌رسد. */
const SCRIPT = String.raw`(function () {
  var V = 3;
  if (window.__svAgent && window.__svAgent.v === V) return;
  var S = (window.__svAgent && window.__svAgent.S) || { st: 'idle', rows: [], ans: '', hide: 0, stopping: false, card: null };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; }
  var CSS = '' +
    '#svAgBar{display:none;align-items:center;gap:10px;align-self:stretch;box-sizing:border-box;margin:0 0 8px;padding:8px 10px;border-radius:16px;border:1px solid rgba(var(--ac1-rgb,123,92,255),.55);background:var(--surface,#10151c);color:var(--text,#fff);direction:rtl}' +
    '#svAgBar.on{display:flex}#svAgBar.fixed{position:fixed;left:12px;right:12px;bottom:84px;z-index:99990}' +
    '#svAgChip{flex:none;position:relative;width:44px;height:44px;border-radius:12px;border:1px solid rgba(var(--ac1-rgb,123,92,255),.6);background:rgba(127,127,127,.12);color:inherit;font-size:21px;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;direction:ltr}' +
    '#svAgBar.run #svAgChip::after{content:"";position:absolute;top:5px;right:5px;width:8px;height:8px;border-radius:50%;background:#2ecc71;animation:svPulse 1.2s infinite}' +
    '#svAgBar.ask #svAgChip{border-color:#f5a623}#svAgBar.err #svAgChip{border-color:#c0392b}@keyframes svPulse{50%{opacity:.25}}' +
    '#svAgTxt{flex:1;min-width:0;line-height:1.55}#svAgTxt b{display:block;font-size:13.5px}#svAgTxt span{display:block;font-size:12.5px;opacity:.82;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}' +
    '#svAgStop{flex:none;min-height:44px;padding:0 16px;border-radius:12px;border:0;background:#c0392b;color:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer;display:none;white-space:nowrap}' +
    '#svAgBar.run #svAgStop,#svAgBar.ask #svAgStop{display:block}#svAgStop:disabled{opacity:.6;cursor:default}' +
    'body.sv-agent #agChip{display:none!important}' +
    '.sv-card{direction:rtl}.sv-card .svh{font-weight:700;margin-bottom:6px}.sv-card .svr{padding:5px 9px;margin-top:5px;border-radius:9px;background:rgba(0,0,0,.22);font-size:13.5px;line-height:1.7}' +
    '.sv-card .svr i{font-style:normal;margin-inline-end:6px}.sv-card .svr small{display:block;opacity:.7;font-size:12px}.sv-card .svr.ok i{color:#2ecc71}.sv-card .svr.bad i{color:#e74c3c}';
  function css() {
    if ($('svAgCss')) return;
    var s = document.createElement('style'); s.id = 'svAgCss'; s.textContent = CSS; (document.head || document.documentElement).appendChild(s);
  }
  function bar() {
    css();
    var b = $('svAgBar'); if (b && document.contains(b)) return b;
    var h = document.querySelector('.composer-wrap');
    b = document.createElement('div'); b.id = 'svAgBar';
    b.innerHTML = '<button type="button" id="svAgChip" aria-label="وضعیت ایجنت">🤖</button><div id="svAgTxt"><b></b><span></span></div><button type="button" id="svAgStop" title="Ctrl+Shift+X">⏹ توقف</button>';
    if (h) h.insertBefore(b, h.firstChild); else { b.className = 'fixed'; document.body.appendChild(b); }
    b.querySelector('#svAgChip').addEventListener('click', function () { var c = S.card; if (c && document.contains(c)) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    b.querySelector('#svAgStop').addEventListener('click', function () {
      if (S.stopping) return; S.stopping = true; render();
      try { var D = window.SuvrenoDesktop; if (D && D.agentStop) D.agentStop(); } catch (e) {}
    });
    return b;
  }
  function lastThink() { for (var i = S.rows.length - 1; i >= 0; i--) if (S.rows[i].k !== 'sys') return S.rows[i].t; return ''; }
  function render() {
    var b = bar(), st = S.st, on = st !== 'idle';
    b.className = (b.className.indexOf('fixed') >= 0 ? 'fixed ' : '') + (on ? 'on ' + st : '');
    document.body.classList.toggle('sv-agent', on);
    var chip = $('svAgChip'), tt = b.querySelector('#svAgTxt b'), ds = b.querySelector('#svAgTxt span'), sp = $('svAgStop');
    var icon = { run: '🤖', ask: '❓', done: '✅', err: '⚠️', stop: '⏹' }[st] || '🤖';
    var title = { run: 'Suvreno دارد روی کامپیوتر کار می‌کند', ask: 'Suvreno منتظر پاسخ توست', done: 'کار تموم شد', err: 'ایجنت متوقف شد', stop: 'متوقف شد؛ صفحه به حالت قبل برگشت' }[st] || '';
    if (S.stopping && (st === 'run' || st === 'ask')) { icon = '⏳'; title = 'در حال توقف…'; }
    chip.textContent = icon; tt.textContent = title;
    ds.textContent = clip(st === 'done' && S.ans ? S.ans : lastThink(), 160);
    sp.disabled = !!S.stopping; sp.textContent = S.stopping ? 'در حال توقف…' : '⏹ توقف';
  }
  function cardEl() {
    var c = S.card; if (c && document.contains(c)) return c;
    var w = $('messages'); if (!w) return null;
    var row = document.createElement('div'); row.className = 'message ai';
    var col = document.createElement('div'); col.className = 'bubble-col';
    c = document.createElement('div'); c.className = 'bubble ag-card sv-card';
    col.appendChild(c); row.appendChild(col); w.appendChild(row); S.card = c; return c;
  }
  function drawCard() {
    var c = cardEl(); if (!c) return;
    var head = { run: '🖥 ایجنت Suvreno در حال کار است…', ask: '❓ ایجنت منتظر پاسخ توست', done: '✅ کار ایجنت تمام شد', err: '⚠️ ایجنت متوقف شد', stop: '⏹ ایجنت متوقف شد' }[S.st] || '🖥 ایجنت Suvreno';
    var h = '<div class="svh">' + head + '</div>';
    for (var i = 0; i < S.rows.length; i++) {
      var r = S.rows[i];
      h += '<div class="svr ' + (r.res === '✓' ? 'ok' : r.res === '✗' ? 'bad' : '') + '"><i>' + (r.res || (r.k === 'sys' ? '•' : '…')) + '</i>' + esc(r.t) + (r.note ? '<small>' + esc(r.note) + '</small>' : '') + '</div>';
    }
    c.innerHTML = h;
    var w = $('messages'); if (w) w.scrollTop = w.scrollHeight;
  }
  function dedupeSay() {
    var s = window.__suvSay; if (!s || s.__sv) return;
    var f = function (x) { try { if (S.ans && String(x).indexOf(S.ans) >= 0) return; } catch (e) {} return s.apply(this, arguments); };
    f.__sv = 1; window.__suvSay = f;
  }
  function finishLater() {
    clearTimeout(S.hide);
    S.hide = setTimeout(function () { if (S.st === 'done' || S.st === 'stop' || S.st === 'err') { S.st = 'idle'; S.stopping = false; render(); } }, 14000);
  }
  function event(o) {
    if (!o || !o.type) return;
    var t = o.type, txt = o.text || '';
    /* بعد از پایان/توقف، رویدادهای دیررسیده وضعیت را دوباره «در حال کار» نکنند */
    if ((t === 'step' || t === 'ask') && (S.st === 'done' || S.st === 'stop' || S.st === 'err')) return;
    if (t === 'started') { clearTimeout(S.hide); S.st = 'run'; S.rows = []; S.ans = ''; S.stopping = false; S.card = null; S.rows.push({ k: 'sys', t: txt || 'ایجنت شروع کرد.' }); }
    else if (t === 'step') {
      var m = /^([✓✗])\s*/.exec(txt);
      if (o.k === 'res' || (m && S.rows.length)) {
        var last = S.rows[S.rows.length - 1];
        if (last && !last.res && last.k !== 'sys' && m) { last.res = m[1]; var nt = txt.replace(/^[✓✗]\s*/, ''); if (nt && nt !== last.t) last.note = clip(nt, 140); }
        else S.rows.push({ k: 'res', t: txt.replace(/^[✓✗]\s*/, ''), res: m ? m[1] : '' });
      } else S.rows.push({ k: 'think', t: clip(txt, 220) });
      if (S.st !== 'run' && S.st !== 'ask') S.st = 'run';
      if (S.st === 'ask') S.st = 'run';
    }
    else if (t === 'ask') { S.st = 'ask'; S.rows.push({ k: 'think', t: clip(txt, 220) }); }
    else if (t === 'done') { S.st = 'done'; S.ans = txt; dedupeSay(); S.rows.push({ k: 'sys', t: txt || 'کار تموم شد.', res: '✓' }); finishLater(); S.stopping = false; }
    else if (t === 'error') { S.st = 'err'; S.rows.push({ k: 'sys', t: txt || 'ایجنت متوقف شد.', res: '✗' }); finishLater(); S.stopping = false; }
    else if (t === 'stopped') { S.st = 'stop'; S.rows.push({ k: 'sys', t: txt || 'ایجنت متوقف شد.' }); finishLater(); S.stopping = false; }
    else if (t === 'split') { S.rows.push({ k: 'sys', t: o.on ? 'صفحه دو بخشی شد: چت اینجا، کار ایجنت در سمت دیگر.' : 'صفحه به حالت قبل برگشت.' }); }
    if (S.rows.length > 80) S.rows.shift();
    render(); drawCard();
  }
  window.__svAgent = { v: V, S: S, event: event, render: render };
})();`;

/* اسکریپت را (فقط روی صفحه‌ی Suvreno) تزریق می‌کند */
function inject(wc, isSuvrenoUrl) {
  try {
    if (!wc || wc.isDestroyed()) return Promise.resolve(false);
    if (isSuvrenoUrl && !isSuvrenoUrl(wc.getURL())) return Promise.resolve(false);
    return wc.executeJavaScript(SCRIPT).then(() => true).catch(() => false);
  } catch (e) { return Promise.resolve(false); }
}

module.exports = { inject, SCRIPT };
