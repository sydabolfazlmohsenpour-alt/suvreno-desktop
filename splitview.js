'use strict';
/* حالت دو بخشی (Split View) برای ایجنت دسکتاپ
   - پنجره‌ی Suvreno (چت) به یک طرفِ صفحه می‌رود و بقیه‌ی صفحه «ناحیه‌ی کار ایجنت» می‌شود.
   - روی ناحیه‌ی ایجنت یک پوشش شفافِ «کلیک‌ناپذیر» (click-through) می‌آید: قاب درخشان، توضیح کار فعلی، و موج کوچک روی هر کلیک.
   - با leave() همه‌چیز دقیقاً به حالت قبل برمی‌گردد (اندازه، جای پنجره، بزرگ‌شده/تمام‌صفحه بودن، «همیشه روی بقیه»). leave() چندبار صدا زده شود اشکالی ندارد. */
const { BrowserWindow, screen } = require('electron');

let st = null; // { win, saved, areaDip, areaPx, chatDip, ov, ovReady, queue }

const OV_HTML = '<!doctype html><html lang="fa"><head><meta charset="utf-8"><style>' +
  'html,body{margin:0;height:100%;overflow:hidden;background:transparent;font-family:"Segoe UI",Tahoma,sans-serif;user-select:none;cursor:default}' +
  '#fr{position:fixed;inset:0;box-sizing:border-box;border:3px solid #7B5CFF;border-radius:8px;box-shadow:inset 0 0 26px rgba(123,92,255,.55),inset 0 0 90px rgba(59,140,255,.16);animation:pl 1.9s ease-in-out infinite alternate}' +
  '#fr.ask{border-color:#F5A623;box-shadow:inset 0 0 26px rgba(245,166,35,.55),inset 0 0 90px rgba(245,166,35,.14)}' +
  '@keyframes pl{from{opacity:.55}to{opacity:1}}' +
  '#tag{position:fixed;top:12px;left:50%;transform:translateX(-50%);direction:rtl;display:flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;background:rgba(10,12,28,.86);border:1px solid rgba(123,92,255,.75);color:#fff;font-size:13px;font-weight:600;white-space:nowrap}' +
  '#dot{width:9px;height:9px;border-radius:50%;background:#2ecc71;animation:bl 1.1s infinite}@keyframes bl{50%{opacity:.25}}' +
  '#cap{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:78%;direction:rtl;text-align:center;padding:10px 20px;border-radius:18px;background:rgba(10,12,28,.9);border:1px solid rgba(123,92,255,.7);color:#fff;font-size:15px;line-height:1.7;opacity:0;transition:opacity .25s}' +
  '#cap.on{opacity:1}' +
  '.rp{position:fixed;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:3px solid #38A8FF;background:rgba(123,92,255,.35);animation:rp .75s ease-out forwards;pointer-events:none}' +
  '@keyframes rp{to{transform:scale(4.2);opacity:0}}' +
  '</style></head><body><div id="fr"></div><div id="tag"><span id="dot"></span><span id="tg">Suvreno در حال کار است</span></div><div id="cap"></div>' +
  '<script>var cap=document.getElementById("cap"),fr=document.getElementById("fr"),tg=document.getElementById("tg"),tm=0;' +
  'window.say=function(t){if(!t){cap.className="";return}cap.textContent=t;cap.className="on";clearTimeout(tm);tm=setTimeout(function(){cap.className=""},9000)};' +
  'window.phase=function(p){fr.className=p==="ask"?"ask":"";tg.textContent=p==="ask"?"Suvreno منتظر پاسخ توست":"Suvreno در حال کار است"};' +
  'window.ripple=function(x,y){var d=document.createElement("div");d.className="rp";d.style.left=x+"px";d.style.top=y+"px";document.body.appendChild(d);setTimeout(function(){d.remove()},800)};' +
  '</script></body></html>';

const px = (rectDip, win) => {
  try { if (typeof screen.dipToScreenRect === 'function') { const r = screen.dipToScreenRect(win || null, rectDip); if (r && isFinite(r.width)) return r; } } catch (e) {}
  return { x: rectDip.x, y: rectDip.y, width: rectDip.width, height: rectDip.height };
};

function makeOverlay(area) {
  const ov = new BrowserWindow({
    x: area.x, y: area.y, width: area.width, height: area.height,
    frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, show: false, alwaysOnTop: true, fullscreenable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  try { ov.setIgnoreMouseEvents(true); } catch (e) {}
  try { ov.setAlwaysOnTop(true, 'floating'); } catch (e) {}
  try { ov.setBounds(area); } catch (e) {}
  st.ovReady = false; st.queue = [];
  ov.webContents.once('did-finish-load', () => {
    if (!st || st.ov !== ov) return;
    st.ovReady = true;
    for (const js of st.queue) { try { ov.webContents.executeJavaScript(js).catch(() => {}); } catch (e) {} }
    st.queue = [];
    try { if (!ov.isDestroyed()) ov.showInactive(); } catch (e) {}
  });
  ov.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(OV_HTML)).catch(() => {});
  return ov;
}
function ovRun(js) {
  if (!st || !st.ov || st.ov.isDestroyed()) return;
  if (!st.ovReady) { st.queue.push(js); return; }
  try { st.ov.webContents.executeJavaScript(js).catch(() => {}); } catch (e) {}
}

/* win: پنجره‌ی چت؛ opts.side: 'right' | 'left' (پیش‌فرض right، چون Suvreno فارسی است) */
function enter(win, opts) {
  if (st) return st.info;
  opts = opts || {};
  const saved = { bounds: win.getBounds(), max: win.isMaximized(), full: win.isFullScreen(), aot: win.isAlwaysOnTop(), min: win.isMinimized() };
  if (saved.min) win.restore();
  if (saved.full) win.setFullScreen(false);
  if (saved.max) win.unmaximize();
  const wa = screen.getDisplayMatching(saved.bounds).workArea;
  let chatW = Math.round(wa.width * (opts.ratio || 0.36));
  chatW = Math.max(440, Math.min(chatW, 640));
  chatW = Math.min(chatW, Math.floor(wa.width * 0.5));
  const right = opts.side !== 'left';
  const chatDip = { x: right ? wa.x + wa.width - chatW : wa.x, y: wa.y, width: chatW, height: wa.height };
  const areaDip = { x: right ? wa.x : wa.x + chatW, y: wa.y, width: wa.width - chatW, height: wa.height };
  st = { win, saved, areaDip, chatDip, areaPx: px(areaDip, win), ov: null, ovReady: false, queue: [] };
  st.info = { areaDip, areaPx: st.areaPx, chatDip, chatPx: px(chatDip, win) };
  try { win.setBounds(chatDip); } catch (e) {}
  try { win.setAlwaysOnTop(true, 'floating'); } catch (e) {}
  try { win.show(); } catch (e) {}
  try { st.ov = makeOverlay(areaDip); } catch (e) { st.ov = null; }
  return st.info;
}

function leave() {
  if (!st) return false;
  const s = st; st = null;
  try { if (s.ov && !s.ov.isDestroyed()) { s.ov.setIgnoreMouseEvents(true); s.ov.destroy(); } } catch (e) {}
  const w = s.win;
  if (w && !w.isDestroyed()) {
    try { w.setAlwaysOnTop(!!s.saved.aot); } catch (e) {}
    try { w.setBounds(s.saved.bounds); } catch (e) {}
    try { if (s.saved.max) w.maximize(); } catch (e) {}
    try { if (s.saved.full) w.setFullScreen(true); } catch (e) {}
  }
  return true;
}

const isActive = () => !!st;
const info = () => (st ? st.info : null);
const caption = (text) => { if (st) ovRun('window.say(' + JSON.stringify(String(text || '').slice(0, 140)) + ')'); };
const phase = (p) => { if (st) ovRun('window.phase(' + JSON.stringify(p === 'ask' ? 'ask' : 'run') + ')'); };
/* x و y: پیکسل واقعی صفحه */
function ripple(x, y) {
  if (!st) return;
  let p = { x, y };
  try { if (typeof screen.screenToDipPoint === 'function') p = screen.screenToDipPoint({ x, y }); } catch (e) {}
  ovRun('window.ripple(' + Math.round(p.x - st.areaDip.x) + ',' + Math.round(p.y - st.areaDip.y) + ')');
}

module.exports = { enter, leave, isActive, info, caption, phase, ripple };
