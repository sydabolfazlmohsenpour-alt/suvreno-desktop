'use strict';
/* ایجنت دسکتاپ Suvreno (روی ویندوز)
   - مغز (تصمیم‌گیری) روی Worker است؛ این فایل «دست‌ها» را دارد:
       ۱) فایل: خواندن/نوشتن/حذف فایل داخل «پوشه‌ی کاری»ی که کاربر انتخاب کرده
       ۲) باز کردن سایت در مرورگر پیش‌فرض و باز کردن چند برنامه‌ی مجاز
       ۳) کنترل موس و صفحه‌کلید (کلیک، تایپ، اسکرول، کلید) با خواندن عناصر صفحه از UI Automation ویندوز (hands.js)
     وقتی کار «بیرون از اپ» لازم باشد، صفحه دو بخش می‌شود (splitview.js): چت یک طرف، ایجنت طرف دیگر؛ و با توقف/پایان به حالت اول برمی‌گردد.
   - امنیت: مسیرهای فایل داخل پوشه‌ی کاری قفل‌اند، حذف همیشه «انتقال به سطل زباله» است، و حذف / جایگزین‌کردن فایل / باز کردن برنامه /
     کنترل موس و کلیک‌های حساس (پرداخت، ارسال، حذف…) با پنجره‌ی تأیید خودِ سیستم از کاربر پرسیده می‌شود. رمزها هرگز تایپ نمی‌شوند.
   - فقط صفحه‌های suvreno.ir اجازه‌ی استفاده از این پل را دارند. */
const { BrowserWindow, dialog, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const hands = require('./hands');
const split = require('./splitview');
const agentui = require('./agentui');

/* آدرس workers.dev در ایران اغلب فیلتر است؛ مثل net.js سایت، اول دامنه‌ی اختصاصی را امتحان می‌کنیم و اگر جواب نداد workers.dev */
let BASES = ['https://plus-api.suvreno.ir/', 'https://suvreno-plus.sydabolfazlmohsenpour.workers.dev/'];
let basePref = 0;
let ctx = { settings: {}, saveSettings() {}, userData: '' };

/* ---------- کمکی‌ها ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
const cfg = () => { if (!ctx.settings.agent || typeof ctx.settings.agent !== 'object') ctx.settings.agent = {}; return ctx.settings.agent; };
const persist = () => { try { ctx.saveSettings(); } catch (e) {} };
const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex').slice(0, 12);
const isFa = (s) => { let fa = 0, la = 0; for (const c of String(s || '')) { if (c >= '؀' && c <= 'ۿ') fa++; else if (/[A-Za-z]/.test(c)) la++; } return fa > 0 && fa * 2 >= la; };

/* برنامه‌های قابل باز شدن (فقط از همین فهرست؛ هرگز نامِ برنامه از مدل مستقیم اجرا نمی‌شود) */
const APPS = [
  [/notepad|نوت ?پد|دفترچه|یادداشت/i, 'notepad.exe', 'Notepad'],
  [/calc|ماشین ?حساب/i, 'calc.exe', 'Calculator'],
  [/paint|پینت|نقاشی/i, 'mspaint.exe', 'Paint'],
  [/explorer|اکسپلورر|فایل ?منیجر|file ?manager/i, 'explorer.exe', 'File Explorer'],
  [/chrome|کروم/i, 'chrome', 'Chrome', '--force-renderer-accessibility'],
  [/\bedge\b|مایکروسافت ?اج/i, 'msedge', 'Edge', '--force-renderer-accessibility'],
  [/firefox|فایرفاکس/i, 'firefox', 'Firefox'],
  [/winword|\bword\b|ورد/i, 'winword', 'Word'],
  [/excel|اکسل/i, 'excel', 'Excel'],
  [/powerpoint|powerpnt|پاورپوینت/i, 'powerpnt', 'PowerPoint'],
  [/vs ?code|visual studio code|ویژوال/i, 'code', 'VS Code'],
  [/spotify|اسپاتیفای/i, 'spotify', 'Spotify'],
  [/telegram|تلگرام/i, 'telegram', 'Telegram'],
  [/\bvlc\b/i, 'vlc', 'VLC'],
  [/snipping|اسنیپ|قیچی/i, 'snippingtool', 'Snipping Tool']
];
const findApp = (name) => { const n = String(name || ''); for (const a of APPS) if (a[0].test(n)) return { exe: a[1], label: a[2], args: a[3] || '' }; return null; };
const EXEC_EXT = new Set(['.exe', '.bat', '.cmd', '.com', '.scr', '.msi', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.lnk', '.hta', '.jar', '.reg', '.dll', '.cpl', '.url', '.msc', '.application', '.appref-ms', '.pif', '.gadget', '.sh', '.app']);

/* ---------- توکن (رمزگذاری‌شده با خودِ ویندوز، اگر در دسترس باشد) ---------- */
function getToken() {
  const a = cfg(); if (!a.token) return '';
  try {
    if (a.enc) return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(a.token, 'base64')) : '';
    return String(a.token);
  } catch (e) { return ''; }
}
function setToken(t) {
  const a = cfg();
  if (!t) { delete a.token; delete a.enc; }
  else {
    try {
      if (safeStorage.isEncryptionAvailable()) { a.token = safeStorage.encryptString(t).toString('base64'); a.enc = true; }
      else { a.token = t; a.enc = false; }
    } catch (e) { a.token = t; a.enc = false; }
  }
  persist();
}

/* ---------- پوشه‌ی کاری و مسیرهای امن ---------- */
function badWorkspace(dir) {
  const p = path.resolve(dir), low = p.toLowerCase();
  if (p === path.parse(p).root) return 'ریشه‌ی درایو';
  if (low === path.resolve(os.homedir()).toLowerCase()) return 'پوشه‌ی اصلی کاربر';
  const sys = [process.env.windir, process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
    .filter(Boolean).map((x) => path.resolve(x).toLowerCase());
  if (sys.some((s) => low === s || low.startsWith(s + path.sep))) return 'پوشه‌ی سیستم';
  if (process.env.APPDATA) {
    const ad = path.resolve(path.dirname(process.env.APPDATA)).toLowerCase();
    if (low === ad || low.startsWith(ad + path.sep)) return 'پوشه‌ی AppData';
  }
  if (low.split(path.sep).some((s) => s === '.ssh' || s === '.aws' || s === '.gnupg')) return 'پوشه‌ی کلیدها';
  return '';
}
function wsRoot() { const w = cfg().workspace; try { return w && fs.statSync(w).isDirectory() ? w : ''; } catch (e) { return ''; } }
const FILE_ACTS = new Set(['list', 'read', 'write', 'append', 'mkdir', 'move', 'delete', 'open_file']);
/* کارهایی که موس/کیبورد را به کار می‌برند */
const UI_ACTS = new Set(['click', 'dblclick', 'rclick', 'hover', 'type', 'scroll', 'key', 'back']);

/* مسیر نسبی ← مسیر کامل داخل پوشه‌ی کاری؛ هر خروج از پوشه خطا می‌دهد */
function resolveIn(rel, allowRoot) {
  const root = wsRoot(); if (!root) throw new Error('پوشه‌ی کاری انتخاب نشده است.');
  const r = String(rel == null ? '' : rel).replace(/\\/g, '/').trim();
  if (r === '' || r === '.') { if (allowRoot) return root; throw new Error('مسیر خالی است.'); }
  if (/^[a-zA-Z]:|^\//.test(r) || /[<>:"|?*\u0000-\u001f]/.test(r)) throw new Error('مسیر نامعتبر است.');
  const segs = r.split('/').filter((s) => s && s !== '.');
  if (!segs.length || segs.some((s) => s === '..' || /[. ]$/.test(s) || s.length > 120 || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(s))) throw new Error('مسیر نامعتبر است.');
  const full = path.resolve(root, ...segs), rr = path.relative(root, full);
  if (!rr || rr.startsWith('..') || path.isAbsolute(rr)) throw new Error('مسیر بیرون از پوشه‌ی کاری است.');
  let probe = full;
  while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) break; probe = up; }
  const r2 = path.relative(fs.realpathSync(root), fs.realpathSync(probe));
  if (r2.startsWith('..') || path.isAbsolute(r2)) throw new Error('مسیر بیرون از پوشه‌ی کاری است.');
  return full;
}
function treeText(root, maxEntries) {
  const lines = [], SKIP = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information']);
  (function walk(dir, depth, prefix) {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    ents.sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name));
    for (const e of ents) {
      if (lines.length >= maxEntries) return;
      if (SKIP.has(e.name)) continue;
      if (e.isDirectory()) { lines.push(prefix + e.name + '/'); if (depth < 2) walk(path.join(dir, e.name), depth + 1, prefix + e.name + '/'); }
      else { let sz = ''; try { sz = ' (' + fmtSize(fs.statSync(path.join(dir, e.name)).size) + ')'; } catch (e2) {} lines.push(prefix + e.name + sz); }
    }
  })(root, 1, '');
  if (lines.length >= maxEntries) lines.push('… (more items not shown)');
  return lines.join('\n') || '(empty folder)';
}

/* ---------- وضعیت اجرا ---------- */
let run = { active: false, stop: false, wc: null, ac: null, reply: null, approved: false, taskId: '', events: [], stopEmitted: false, uiOk: false, uiDenied: false, areaPx: null, pre: null, orig: new Map(), placed: new Set(), cur: null, reinject: null };
const strictOrigin = (u) => { try { const p = new URL(u); const h = p.hostname.toLowerCase(); return p.protocol === 'https:' && (h === 'suvreno.ir' || h.endsWith('.suvreno.ir')); } catch (e) { return false; } };

function emit(o) {
  if (run.stop && (o.type === 'step' || o.type === 'ask')) return; // بعد از توقف، فقط رویدادهای پایانی
  run.events.push(o); if (run.events.length > 60) run.events.shift();
  try {
    if (o.type === 'ask') { split.phase('ask'); split.caption(o.text); }
    else if (o.type === 'step') { split.phase('run'); if (o.k !== 'res') split.caption(o.text); }
  } catch (e) {}
  const wc = run.wc; if (!wc || wc.isDestroyed()) return;
  try {
    const js = JSON.stringify(JSON.stringify(o));
    wc.executeJavaScript('try{window.__svAgent&&window.__svAgent.event(' + js + ')}catch(e){};window.amAgentEvent&&window.amAgentEvent(' + js + ')').catch(() => {});
  } catch (e) {}
}
const win = () => { try { return run.wc && !run.wc.isDestroyed() ? BrowserWindow.fromWebContents(run.wc) : BrowserWindow.getFocusedWindow(); } catch (e) { return null; } };
async function box(opts) {
  const w = win(), o = Object.assign({ type: 'question', noLink: true, title: 'ایجنت Suvreno', cancelId: 1 }, opts);
  const r = w ? await dialog.showMessageBox(w, o) : await dialog.showMessageBox(o);
  return r.response;
}

async function api(body, ms) {
  const deadline = Date.now() + (ms || 60000);
  for (let k = 0; k < BASES.length; k++) {
    const idx = (basePref + k) % BASES.length, left = deadline - Date.now();
    if (left < 1500 && k > 0) break;
    const ac = new AbortController(); run.ac = ac;
    const tm = setTimeout(() => ac.abort(), Math.max(1500, k === 0 && BASES.length > 1 ? Math.min(left, 25000) : left));
    try {
      const r = await fetch(BASES[idx], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
      const j = await r.json();
      basePref = idx; return j;
    } catch (e) {
      if (run.stop) break;
    } finally { clearTimeout(tm); }
  }
  return { ok: false, error: 'NETWORK', message: run.stop ? 'متوقف شد.' : 'ارتباط با سرور Suvreno برقرار نشد؛ اینترنت را بررسی کن.' };
}

/* ---------- انتخاب پوشه ---------- */
async function pickWorkspace() {
  const w = win(); const opts = { title: 'پوشه‌ی کاری ایجنت Suvreno', buttonLabel: 'انتخاب این پوشه', properties: ['openDirectory', 'createDirectory'] };
  const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, message: 'پوشه‌ای انتخاب نشد.' };
  const dir = r.filePaths[0], bad = badWorkspace(dir);
  if (bad) {
    await box({ type: 'warning', buttons: ['باشه'], message: 'این پوشه مجاز نیست (' + bad + ')', detail: 'یک پوشه‌ی مشخص انتخاب کن؛ مثلاً یک پوشه‌ی تازه داخل Documents یا Desktop.' });
    return { ok: false, message: 'این پوشه مجاز نیست (' + bad + ').' };
  }
  cfg().workspace = dir; persist();
  return { ok: true, workspace: dir, name: path.basename(dir) };
}

/* =====================================================================
   بخش «صفحه و موس»: پنجره‌ها، خواندن عناصر، کلیک/تایپ/اسکرول/کلید
   ===================================================================== */
const SHELL_CLS = /^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|Windows\.UI\.Core\.CoreWindow|XamlExplorerHostIslandWindow|NotifyIconOverflowWindow|TopLevelWindowForOverflowXamlIsland)$/;
const BLOCK_PROC = /^(taskmgr|regedit|mmc|cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|conhost|msiexec|consent|logonui|securityhealthsystray|systemsettings|control|keepass|keepassxc|bitwarden|1password|lastpass|dashlane|authy|mstsc|wsl|bash)$/i;
const BLOCK_TITLE = /(درگاه\s*(?:امن\s*)?پرداخت|پرداخت\s*اینترنتی|شاپرک|shaparak|secure\s*payment|payment\s*gateway|enter\s*(?:your\s*)?card|\bcvv2?\b|رمز\s*(?:دوم|پویا))/i;
const SENSITIVE_RX = /(پرداخت|ثبت\s*(?:نهایی\s*)?سفارش|ثبت\s*نهایی|تأیید\s*(?:و\s*)?(?:نهایی|پرداخت)|تایید\s*(?:و\s*)?(?:نهایی|پرداخت)|خرید\s*نهایی|ارسال\s*(?:پیام|دیدگاه|نظر|فرم)?$|انتشار|منتشر|حذف|پاک\s*کردن|خروج\s*از\s*حساب|\bpay(?:ment)?\b|place\s*order|buy\s*now|purchase|checkout|publish|\bsend\b|\bpost\b|\bdelete\b|\bremove\b|submit|sign\s*out|log\s*out)/i;
const ADD_CART_RX = /(افزودن\s*به\s*سبد|اضافه\s*به\s*سبد|add\s*to\s*(?:cart|bag|basket))/i;
/* فقط کلیدهای عادی؛ بدون Win، بدون Ctrl+Alt، بدون Alt+F4 و پاک‌کردن اطلاعات مرورگر */
const KEY_RX = /^(?:(?:ctrl|shift|alt)\+){0,2}(?:enter|tab|esc|escape|space|backspace|delete|home|end|pageup|pagedown|left|right|up|down|f(?:[1-9]|1[0-2])|[a-z0-9])$/i;
const keyOk = (k) => {
  k = String(k || '').toLowerCase().replace(/\s+/g, '');
  if (!KEY_RX.test(k)) return false;
  const p = k.split('+');
  if (p.includes('ctrl') && p.includes('alt')) return false;
  if (p.includes('alt') && p[p.length - 1] === 'f4') return false;
  if (p.includes('ctrl') && p.includes('shift') && p[p.length - 1] === 'delete') return false;
  return true;
};

const guard = () => { if (run.stop || !split.isActive()) throw new Error('STOPPED'); };
const areaOf = (r) => Math.max(0, r.r - r.l) * Math.max(0, r.b - r.tp);
const interRect = (w, A) => ({ l: Math.max(w.l, A.x), tp: Math.max(w.tp, A.y), r: Math.min(w.r, A.x + A.width), b: Math.min(w.b, A.y + A.height) });

async function listWins() {
  const r = await hands.call('windows', [String(process.pid)], 15000);
  return (r.list || []).filter((w) => !SHELL_CLS.test(w.c));
}
function blockReason(w) {
  if (!w) return '';
  if (BLOCK_PROC.test(w.p || '')) return 'برنامه‌ی «' + (w.p || w.t) + '» برای امنیت از دسترس ایجنت خارج است.';
  if (BLOCK_TITLE.test(w.t || '')) return 'این پنجره صفحه‌ی بانک/پرداخت یا اطلاعات کارت است؛ برای امنیت خودت باید انجامش بدهی.';
  return '';
}

/* پنجره را داخل «ناحیه‌ی ایجنت» می‌گذارد (فقط یک‌بار برای هر پنجره)؛ وضعیت اولِ پنجره‌های قبلی برای بازگردانی ذخیره می‌شود */
async function placeWindow(w) {
  if (!run.areaPx || run.placed.has(w.h)) return;
  run.placed.add(w.h);
  const A = run.areaPx, L = A.x, T = A.y, R = A.x + A.width, B = A.y + A.height;
  const inside = w.l >= L - 14 && w.tp >= T - 14 && w.r <= R + 14 && w.b <= B + 14 && !w.z;
  if (inside) return;
  const big = (w.r - w.l) >= 300 && (w.b - w.tp) >= 200;
  const resize = !!(w.cap && !w.o && big);
  guard();
  const o = await hands.call('place', [String(w.h), String(L), String(T), String(R), String(B), resize ? '1' : '0'], 12000);
  if (run.pre && run.pre.has(w.h) && !run.orig.has(w.h)) run.orig.set(w.h, o);
  if (resize) { w.l = L; w.tp = T; w.r = R; w.b = B; w.z = 0; }
}
async function restoreWindows() {
  const items = Array.from(run.orig.entries()); run.orig = new Map();
  if (!items.length) return;
  for (const [h, o] of items) {
    try { await hands.call('unplace', [String(h), String(o.l), String(o.tp), String(o.r), String(o.b), o.z ? '1' : '0'], 6000); } catch (e) {}
  }
}

/* خواندن صفحه: پنجره‌ی بالایی + عناصر قابل کلیک (با شماره). نتیجه: { text, els, sig, map, win, blocked } */
async function uiSnapshot() {
  const A = run.areaPx, wl = await listWins();
  const empty = { text: 'SCREEN: no open window. Use open_url or open_app first.', els: [], sig: 'none', map: new Map(), win: null, blocked: '', title: '', proc: '' };
  if (!wl.length) return empty;
  const chosen = [wl[0]];
  if (wl[1] && areaOf(interRect(wl[0], A)) < 0.35 * A.width * A.height) chosen.push(wl[1]);
  for (const w of chosen) { try { await placeWindow(w); } catch (e) { if (e && e.message === 'STOPPED') throw e; } }
  const top = chosen[0];
  const blocked = blockReason(top);
  const map = new Map(), els = []; let txt = '', total = 0, err = '';
  if (!blocked) {
    let id = 0;
    for (let n = 0; n < chosen.length; n++) {
      guard();
      let s;
      try { s = await hands.call('snap', [String(chosen[n].h), String(A.x), String(A.y), String(A.x + A.width), String(A.y + A.height), n === 0 ? '70' : '25', n === 0 ? '1100' : '300'], 30000); }
      catch (e) { if (e && e.message === 'STOPPED') throw e; err = clip(e && e.message, 90); continue; }
      total += Number(s.total || 0);
      if (n === 0) txt = s.txt || '';
      for (const e of (s.els || [])) {
        id++;
        map.set(id, { h: chosen[n].h, rid: e.rid, t: e.t, x: e.x, v: e.v, k: e.k, pw: !!e.pw, b: [e.l, e.tp, e.r, e.b] });
        const o = { i: id, t: e.t, x: clip(e.x, 70) };
        if (e.v) o.v = clip(e.v, 60);
        if (e.k) o.k = 1;
        if (e.pw) o.pw = 1;
        o.b = [e.l, e.tp, e.r, e.b];
        els.push(o);
      }
    }
  }
  const others = wl.slice(0, 6).map((w, i) => (i + 1) + ') ' + clip(w.t, 60) + ' [' + w.p + ']').join('  ');
  const text = 'SCREEN WORK AREA (px): left ' + A.x + ', top ' + A.y + ', right ' + (A.x + A.width) + ', bottom ' + (A.y + A.height) + '.\n' +
    'ACTIVE WINDOW: "' + clip(top.t, 100) + '" [' + top.p + ']\nOPEN WINDOWS: ' + others + '\n' +
    (blocked ? 'SECURITY: ' + blocked + '\n' : '') +
    (err ? 'SCREEN READ PROBLEM: ' + err + ' (try keyboard shortcuts, scroll, or another window)\n' : '') +
    (blocked ? '' : 'ELEMENTS shown: ' + els.length + ' of ' + total + ' (use "id" from the els list; scroll to reveal more).\nVISIBLE TEXT: ' + clip(txt, 1100));
  const sig = md5(top.h + '|' + top.t + '|' + els.slice(0, 60).map((e) => e.t + ':' + e.x + ':' + (e.v || '') + ':' + (e.k || '')).join(';') + '|' + clip(txt, 300));
  return { text, els, sig, map, win: top, blocked, title: top.t, proc: top.p };
}

async function buildPage(lastResult) {
  const root = wsRoot();
  let ui = null;
  if (split.isActive() && run.areaPx && hands.available()) {
    try { ui = await uiSnapshot(); } catch (e) { if (e && e.message === 'STOPPED') ui = null; else ui = { text: 'SCREEN: could not read the screen (' + clip(e && e.message, 90) + ').', els: [], sig: 'err', map: new Map(), win: null, blocked: '', title: '', proc: '' }; }
  }
  run.cur = ui;
  const ws = root
    ? 'WORKSPACE FOLDER "' + path.basename(root) + '" (paths are relative to it). TREE:\n' + clip(treeText(root, 90), ui ? 900 : 1800)
    : 'WORKSPACE: none selected yet. If you need files, use a file action: the user will be asked to pick a folder.';
  const text = 'LAST RESULT:\n' + clip(lastResult || '(none)', ui ? 4500 : 9500) + (ui ? '\n\n' + ui.text : '') + '\n\n' + ws;
  return {
    url: ui && ui.proc ? ui.proc : '', title: ui && ui.title ? ui.title : (root ? path.basename(root) : '(no workspace folder)'),
    text, els: ui ? ui.els : [], sig: ui ? ui.sig : '', blocked: ui ? ui.blocked : ''
  };
}

/* هدف کلیک: از روی id عنصر (با مکان‌یابی دوباره‌ی زنده) یا مختصات x,y */
async function resolveTarget(a) {
  const A = run.areaPx; let x, y, el = null;
  if (a.id != null && a.id !== '') {
    el = run.cur && run.cur.map && run.cur.map.get(Number(a.id));
    if (!el) throw new Error('ELEMENT_NOT_FOUND: no element with id ' + a.id + '. Use ids from the latest els list.');
    let b = el.b;
    try {
      guard();
      const L = await hands.call('locate', [String(el.h), el.rid || ''], 12000);
      if (L.found) b = [L.l, L.tp, L.r, L.b];
      else if (L.reason === 'offscreen') throw new Error('ELEMENT_OFFSCREEN: scroll until it is visible.');
      else if (L.reason === 'gone' || L.reason === 'window') throw new Error('ELEMENT_GONE: the page changed; read the new els list.');
    } catch (e) { if (e && /^(ELEMENT_|STOPPED)/.test(e.message || '')) throw e; }
    const l = Math.max(b[0], A.x), t = Math.max(b[1], A.y), r = Math.min(b[2], A.x + A.width), bt = Math.min(b[3], A.y + A.height);
    if (r - l < 3 || bt - t < 3) throw new Error('ELEMENT_OUTSIDE_WORK_AREA: scroll or pick another element.');
    x = Math.round((l + r) / 2); y = Math.round((t + bt) / 2);
  } else if (isFinite(Number(a.x)) && isFinite(Number(a.y)) && a.x !== '' && a.y !== '') {
    x = Math.round(Number(a.x)); y = Math.round(Number(a.y));
  } else throw new Error('NO_TARGET: give an element "id" (or x and y inside the work area).');
  if (x < A.x + 2 || y < A.y + 2 || x > A.x + A.width - 2 || y > A.y + A.height - 2) throw new Error('OUTSIDE_WORK_AREA: x,y must be inside the work area.');
  return { x, y, el };
}
const glideMs = async (x, y) => {
  let d = 400; try { const c = await hands.call('cursor', [], 6000); d = Math.hypot(x - c.x, y - c.y); } catch (e) {}
  return Math.round(Math.max(260, Math.min(900, 220 + d * 0.32)));
};
async function doClick(t, btn, count) {
  guard();
  const ms = await glideMs(t.x, t.y);
  guard();
  await hands.call('click', [String(t.x), String(t.y), btn, String(count), String(ms)], 15000);
  split.ripple(t.x, t.y);
}
async function pressKey(k) { guard(); await hands.call('key', [k], 10000); }

/* مطمئن می‌شود پنجره‌ی هدف (نه چتِ خودمان) صفحه‌کلید را می‌گیرد */
async function ensureTargetFocus() {
  guard();
  let fg = null; try { fg = await hands.call('fg', [], 6000); } catch (e) { return; }
  const mine = fg && fg.pid === process.pid, want = run.cur && run.cur.win;
  if ((mine || !fg || !fg.h) && want) { guard(); await hands.call('focus', [String(want.h)], 8000); }
}

async function userHandoff(msg) {
  emit({ type: 'ask', text: msg });
  const v = await waitReply();
  return v !== null;
}

async function uiAct(a) {
  if (!hands.available()) return { ok: false, note: 'کنترل موس و صفحه‌کلید فقط روی ویندوز ممکن است.' };
  const sp = await ensureSplit(); if (!sp.ok) return sp;
  if (!run.cur || !run.cur.win) return { ok: false, note: 'NO_SCREEN_YET: the screen has not been read yet; wait for the next els list, then act.' };
  if (run.cur.blocked) return { ok: false, note: 'BLOCKED_WINDOW: ' + run.cur.blocked };
  const k = a.action;
  try {
    if (k === 'click' || k === 'dblclick' || k === 'rclick' || k === 'hover') {
      const t = await resolveTarget(a);
      if (k === 'hover') { guard(); await hands.call('move', [String(t.x), String(t.y), String(await glideMs(t.x, t.y))], 12000); await sleep(350); return { ok: true, note: 'موس روی «' + clip(t.el ? t.el.x : '', 40) + '» رفت.' }; }
      await doClick(t, k === 'rclick' ? 'r' : 'l', k === 'dblclick' ? 2 : 1);
      await sleep(k === 'click' ? 750 : 900);
      return { ok: true, note: (k === 'rclick' ? 'کلیک راست ' : k === 'dblclick' ? 'دوبار کلیک ' : 'کلیک ') + (t.el ? 'روی «' + clip(t.el.x, 40) + '»' : 'انجام شد') };
    }
    if (k === 'type') {
      let text = String(a.text == null ? '' : a.text).slice(0, 2000);
      if (!text) throw new Error('EMPTY_TEXT');
      let el = null;
      if (a.id != null && a.id !== '') {
        const t = await resolveTarget(a); el = t.el;
        if (el && el.pw) {
          await doClick(t, 'l', 1);
          const ok = await userHandoff('این کادر «رمز عبور» است و برای امنیت خودم چیزی در آن نمی‌نویسم. لطفاً خودت رمز را وارد کن، بعد اینجا بنویس «انجام شد».');
          if (!ok || run.stop) return { ok: false, note: 'STOPPED' };
          return { ok: true, note: 'USER_ENTERED_PASSWORD: the user typed the password; continue.' };
        }
        await doClick(t, 'l', 1);
        await sleep(150);
        if (a.replace !== false && el && (el.t === 'edit' || el.t === 'combo') && !a.append) await pressKey('ctrl+a');
      } else {
        await ensureTargetFocus();
      }
      for (let i = 0; i < text.length; i += 40) {
        guard();
        await hands.call('type', [text.slice(i, i + 40)], 15000);
      }
      if (a.enter) { await sleep(300); await pressKey('enter'); }
      await sleep(500);
      return { ok: true, note: 'نوشته شد: «' + clip(text, 50) + '»' + (a.enter ? ' و Enter' : '') };
    }
    if (k === 'scroll') {
      const dir = ['up', 'down', 'left', 'right'].includes(a.dir) ? a.dir : 'down';
      const A = run.areaPx; let x, y;
      if (a.id != null && a.id !== '') { const t = await resolveTarget(a); x = t.x; y = t.y; }
      else {
        const w = run.cur.win, ir = interRect(w, A);
        x = Math.round((ir.l + ir.r) / 2); y = Math.round((ir.tp + ir.b) / 2);
      }
      const n = Math.max(1, Math.min(15, Math.round(Number(a.amount) || 5)));
      const horizontal = dir === 'left' || dir === 'right';
      const signed = (dir === 'down' || dir === 'left') ? -n : n;
      guard();
      await hands.call('wheel', [String(x), String(y), horizontal ? 'h' : 'v', String(signed), String(await glideMs(x, y))], 20000);
      await sleep(600);
      return { ok: true, note: { up: 'اسکرول به بالا', down: 'اسکرول به پایین', left: 'کشیدن به چپ', right: 'کشیدن به راست' }[dir] };
    }
    if (k === 'key') {
      const key = String(a.key || a.text || '').toLowerCase().replace(/\s+/g, '');
      if (!keyOk(key)) return { ok: false, note: 'KEY_NOT_ALLOWED: use simple keys like enter, tab, esc, pagedown, ctrl+f, ctrl+a, ctrl+l.' };
      await ensureTargetFocus();
      await pressKey(key);
      await sleep(600);
      return { ok: true, note: 'کلید ' + key + ' زده شد.' };
    }
    if (k === 'back') {
      await ensureTargetFocus();
      await pressKey('alt+left');
      await sleep(900);
      return { ok: true, note: 'برگشت به صفحه‌ی قبل.' };
    }
    return { ok: false, note: 'UNKNOWN_ACTION' };
  } catch (e) {
    const m = e && e.message ? e.message : 'خطا';
    if (m === 'STOPPED') return { ok: false, note: 'متوقف شد.' };
    return { ok: false, note: clip(m, 160) };
  }
}

/* ---------- ورود/خروج از حالت دو بخشی ---------- */
async function ensureSplit() {
  if (split.isActive()) return { ok: true };
  if (run.uiDenied) return { ok: false, note: 'USER_DECLINED_UI_CONTROL: the user does not allow mouse/keyboard control; do not use click/type/scroll/key/open actions; finish with "done" and explain.' };
  if (!hands.available()) return { ok: false, note: 'کنترل موس و صفحه‌کلید فقط روی ویندوز ممکن است.' };
  if (!run.uiOk) {
    const r = await box({ type: 'warning', buttons: ['اجازه می‌دهم', 'نه، لغو'], defaultId: 1, message: 'ایجنت می‌خواهد موس و صفحه‌کلید را کنترل کند', detail: 'صفحه دو بخش می‌شود: چت Suvreno در یک طرف و ایجنت در طرف دیگر کلیک و تایپ می‌کند.\n\n• قبل از پرداخت، ارسال، انتشار و حذف از تو تأیید می‌گیرد.\n• رمز عبور را هرگز تایپ نمی‌کند.\n• هر لحظه با دکمه‌ی «توقف» در چت (یا Ctrl+Shift+X) متوقفش کن؛ صفحه به حالت اول برمی‌گردد.' });
    if (r !== 0) { run.uiDenied = true; return { ok: false, note: 'USER_DECLINED_UI_CONTROL: the user does not allow mouse/keyboard control; do not use click/type/scroll/key/open actions; finish with "done" and explain.' }; }
    run.uiOk = true;
  }
  if (run.stop) return { ok: false, note: 'متوقف شد.' };
  emit({ type: 'step', k: 'think', text: 'در حال آماده‌سازی کنترل موس و تقسیم صفحه…' });
  try { await hands.start(ctx.userData); }
  catch (e) { return { ok: false, note: 'کنترل موس روشن نشد (شاید PowerShell محدود شده): ' + clip(e && e.message, 90) }; }
  if (run.stop) return { ok: false, note: 'متوقف شد.' };
  const w = win(); if (!w || w.isDestroyed()) return { ok: false, note: 'پنجره‌ی Suvreno پیدا نشد.' };
  const inf = split.enter(w, { side: cfg().side === 'left' ? 'left' : 'right' });
  run.areaPx = inf.areaPx; run.placed = new Set(); run.orig = new Map();
  try { run.pre = new Set((await listWins()).map((x) => x.h)); } catch (e) { run.pre = new Set(); }
  emit({ type: 'split', on: true });
  return { ok: true };
}
async function leaveSplit() {
  const was = split.isActive();
  if (was) { try { split.leave(); } catch (e) {} }
  try { await restoreWindows(); } catch (e) {}
  if (was) emit({ type: 'split', on: false });
  run.areaPx = null; run.cur = null;
}

/* بعد از باز کردن سایت/برنامه: منتظر پنجره‌ی تازه (یا تغییر پنجره‌ی بالا) می‌شود و آن را داخل ناحیه‌ی ایجنت می‌گذارد */
async function afterLaunch(pre) {
  const preSet = new Set((pre || []).map((w) => w.h)), preTop = pre && pre[0] ? pre[0].t : '';
  const t0 = Date.now(); let wl = [];
  await sleep(900);
  while (!run.stop && Date.now() - t0 < 12000) {
    try { wl = await listWins(); } catch (e) { break; }
    const top = wl[0];
    if (top && (!preSet.has(top.h) || top.t !== preTop || Date.now() - t0 > 3500)) {
      try { await placeWindow(top); } catch (e) {}
      break;
    }
    await sleep(450);
  }
  await sleep(900);
}

/* =====================================================================
   اجرای کارها
   ===================================================================== */
const needsWs = (a) => FILE_ACTS.has(a);
function launchApp(app) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({ ok: false, note: 'باز کردن برنامه فقط روی ویندوز پشتیبانی می‌شود.' });
    execFile('cmd.exe', ['/d', '/s', '/c', 'start "" "' + app.exe + '"' + (app.args ? ' ' + app.args : '')], { windowsHide: true, windowsVerbatimArguments: true }, (err) => {
      resolve(err ? { ok: false, note: 'برنامه‌ی «' + app.label + '» باز نشد (شاید نصب نباشد).' } : { ok: true, note: 'برنامه‌ی «' + app.label + '» باز شد.' });
    });
  });
}
const labelOfEl = (a) => { if (a.id == null || a.id === '' || !run.cur || !run.cur.map) return ''; const e = run.cur.map.get(Number(a.id)); return e ? String(e.x || '') : ''; };

/* پیش‌بررسی: هر کاری که باید از کاربر پرسیده شود، متن پرسش را برمی‌گرداند */
function confirmText(a) {
  const p = a.path != null ? '«' + a.path + '»' : '';
  if (a.action === 'delete') return { head: 'انتقال به سطل زباله', msg: 'ایجنت می‌خواهد این مورد را به سطل زباله منتقل کند: ' + p, yes: 'انتقال به سطل زباله' };
  if (a.action === 'write' && fs.existsSync(resolveIn(a.path))) return { head: 'جایگزین‌کردن فایل', msg: 'فایل ' + p + ' از قبل وجود دارد. ایجنت می‌خواهد محتوای آن را با متن تازه جایگزین کند (محتوای قبلی از بین می‌رود).', yes: 'جایگزین کن' };
  if (a.action === 'open_app') { const ap = findApp(a.text); return { head: 'باز کردن برنامه', msg: 'ایجنت می‌خواهد برنامه‌ی «' + (ap ? ap.label : clip(a.text, 40)) + '» را باز کند.', yes: 'باز کن' }; }
  if (a.action === 'click' || a.action === 'dblclick' || a.action === 'rclick') {
    const label = labelOfEl(a), el = a.id != null && run.cur && run.cur.map ? run.cur.map.get(Number(a.id)) : null;
    if (label && label.length <= 45 && !ADD_CART_RX.test(label) && SENSITIVE_RX.test(label) && (!el || /^(button|link|menu|item)$/.test(el.t))) {
      return { head: 'تأیید کار حساس', msg: 'ایجنت می‌خواهد روی «' + label + '» کلیک کند. این کار ممکن است پرداخت، ارسال، انتشار یا حذف باشد.', yes: 'کلیک کن' };
    }
  }
  if (a.sensitive) return { head: 'تأیید کار حساس', msg: 'ایجنت این کار را حساس می‌داند و تأیید می‌خواهد:\n' + clip(a.thought || a.action + ' ' + (a.path || a.url || a.text || labelOfEl(a) || ''), 200), yes: 'انجام بده' };
  return null;
}
async function perform(a) {
  try {
    if (needsWs(a.action) && !wsRoot()) {
      const ok = await box({ buttons: ['انتخاب پوشه', 'لغو'], defaultId: 0, message: 'ایجنت برای این کار به یک پوشه‌ی کاری نیاز دارد', detail: 'فقط داخل پوشه‌ای که انتخاب می‌کنی فایل می‌خواند و می‌نویسد. برای امنیت بهتر است یک پوشه‌ی مخصوص (مثلاً داخل Documents) انتخاب کنی.' });
      if (ok !== 0) return { ok: false, note: 'کاربر پوشه‌ی کاری انتخاب نکرد.' };
      const pw = await pickWorkspace(); if (!pw.ok) return { ok: false, note: pw.message || 'پوشه‌ی کاری انتخاب نشد.' };
    }
    if (run.stop) return { ok: false, note: 'متوقف شد.' };
    const c = confirmText(a);
    if (c) {
      const r = await box({ type: 'warning', buttons: [c.yes, 'نه، لغو'], defaultId: 1, message: c.head, detail: c.msg });
      if (r !== 0) return { ok: false, note: 'کاربر اجازه نداد.' };
    }
    if (UI_ACTS.has(a.action)) return await uiAct(a);
    switch (a.action) {
      case 'wait': await sleep(1500); return { ok: true, note: 'کمی صبر شد.' };
      case 'list': {
        const p = resolveIn(a.path, true);
        if (!fs.statSync(p).isDirectory()) throw new Error('این یک پوشه نیست.');
        const ents = fs.readdirSync(p, { withFileTypes: true }).slice(0, 200);
        const body = ents.map((e) => { let sz = ''; if (!e.isDirectory()) { try { sz = ' (' + fmtSize(fs.statSync(path.join(p, e.name)).size) + ')'; } catch (x) {} } return (e.isDirectory() ? '[dir] ' : '[file] ') + e.name + sz; }).join('\n') || '(empty)';
        return { ok: true, note: ents.length + ' مورد', result: 'LIST of "' + (a.path || '.') + '":\n' + body };
      }
      case 'read': {
        const p = resolveIn(a.path), st = fs.statSync(p);
        if (!st.isFile()) throw new Error('این یک فایل نیست.');
        if (st.size > 5 * 1048576) throw new Error('فایل بزرگ‌تر از ۵ مگابایت است.');
        const buf = Buffer.alloc(Math.min(st.size, 200000)), fd = fs.openSync(p, 'r');
        try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
        if (buf.subarray(0, 4096).includes(0)) throw new Error('این فایل متنی نیست (باینری است).');
        let text = buf.toString('utf8'); if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        return { ok: true, note: 'خوانده شد (' + fmtSize(st.size) + ')', result: 'FILE "' + a.path + '" (' + fmtSize(st.size) + (st.size > buf.length ? ', only the first part is shown' : '') + '):\n' + clip(text, 9000) };
      }
      case 'write':
      case 'append': {
        const p = resolveIn(a.path), data = String(a.text == null ? '' : a.text);
        if (Buffer.byteLength(data) > 1000000) throw new Error('متن بیش از ۱ مگابایت است.');
        if (fs.existsSync(p) && !fs.statSync(p).isFile()) throw new Error('این مسیر یک پوشه است.');
        fs.mkdirSync(path.dirname(p), { recursive: true });
        if (a.action === 'append') fs.appendFileSync(p, data, 'utf8'); else fs.writeFileSync(p, data, 'utf8');
        return { ok: true, note: (a.action === 'append' ? 'به انتهای ' : 'نوشته شد: ') + a.path + ' (' + fmtSize(Buffer.byteLength(data)) + ')' };
      }
      case 'mkdir': { const p = resolveIn(a.path); fs.mkdirSync(p, { recursive: true }); return { ok: true, note: 'پوشه ساخته شد: ' + a.path }; }
      case 'move': {
        const from = resolveIn(a.path), to = resolveIn(a.to);
        if (!fs.existsSync(from)) throw new Error('مبدأ پیدا نشد.');
        if (fs.existsSync(to)) throw new Error('مقصد از قبل وجود دارد؛ نام دیگری بده.');
        fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to);
        return { ok: true, note: 'جابه‌جا شد: ' + a.path + ' ← ' + a.to };
      }
      case 'delete': {
        const p = resolveIn(a.path); if (!fs.existsSync(p)) throw new Error('مورد پیدا نشد.');
        await shell.trashItem(p); return { ok: true, note: 'به سطل زباله منتقل شد: ' + a.path };
      }
      case 'open_file': {
        const p = resolveIn(a.path, true);
        if (!fs.existsSync(p)) throw new Error('مورد پیدا نشد.');
        if (fs.statSync(p).isFile() && EXEC_EXT.has(path.extname(p).toLowerCase())) throw new Error('باز کردن برنامه و اسکریپت از این راه مجاز نیست.');
        const er = await shell.openPath(p); if (er) throw new Error('باز نشد.');
        return { ok: true, note: 'باز شد: ' + (a.path || 'پوشه‌ی کاری') };
      }
      case 'open_url': {
        let u; try { u = new URL(String(a.url || '')); } catch (e) { throw new Error('آدرس نامعتبر است.'); }
        if (u.protocol !== 'https:') throw new Error('فقط آدرس https مجاز است.');
        const useUi = hands.available() && !run.uiDenied && (await ensureSplit()).ok;
        const pre = useUi ? await listWins().catch(() => []) : null;
        await shell.openExternal(u.toString());
        if (useUi) await afterLaunch(pre);
        return { ok: true, note: 'در مرورگر باز شد: ' + u.hostname };
      }
      case 'open_app': {
        const ap = findApp(a.text);
        if (!ap) return { ok: false, note: 'این برنامه در فهرست مجاز نیست. مجازها: ' + APPS.map((x) => x[2]).join('، ') };
        const useUi = hands.available() && !run.uiDenied && (await ensureSplit()).ok;
        const pre = useUi ? await listWins().catch(() => []) : null;
        const res = await launchApp(ap);
        if (useUi && res.ok) await afterLaunch(pre);
        return res;
      }
      default: return { ok: false, note: 'کار ناشناخته.' };
    }
  } catch (e) {
    return { ok: false, note: clip(e && e.message ? e.message : 'خطا', 160) };
  }
}
const waitReply = () => new Promise((resolve) => {
  const tm = setTimeout(() => { run.reply = null; resolve(null); }, 15 * 60000);
  run.reply = (v) => { clearTimeout(tm); run.reply = null; resolve(v); };
});

/* توصیفِ فارسی یک کار (اگر مدل توضیح فارسی نداد) */
function describe(a) {
  const lb = labelOfEl(a);
  switch (a.action) {
    case 'click': return 'کلیک روی «' + (lb || 'این بخش') + '»';
    case 'dblclick': return 'دوبار کلیک روی «' + (lb || 'این بخش') + '»';
    case 'rclick': return 'کلیک راست روی «' + (lb || 'این بخش') + '»';
    case 'hover': return 'بردن موس روی «' + (lb || 'این بخش') + '»';
    case 'type': return 'نوشتن «' + clip(a.text, 50) + '»' + (lb ? ' در «' + lb + '»' : '');
    case 'scroll': return { up: 'اسکرول به بالا', left: 'کشیدن به چپ', right: 'کشیدن به راست' }[a.dir] || 'اسکرول به پایین';
    case 'key': return 'زدن کلید ' + clip(a.key || a.text, 20);
    case 'back': return 'برگشت به صفحه‌ی قبل';
    case 'open_url': return 'باز کردن سایت ' + clip(a.url, 60);
    case 'open_app': return 'باز کردن برنامه‌ی «' + clip(a.text, 30) + '»';
    case 'wait': return 'کمی صبر می‌کنم تا صفحه کامل شود';
    case 'list': return 'دیدن فهرست «' + (a.path || 'پوشه‌ی کاری') + '»';
    case 'read': return 'خواندن «' + clip(a.path, 50) + '»';
    case 'write': case 'append': return 'نوشتن در «' + clip(a.path, 50) + '»';
    case 'mkdir': return 'ساختن پوشه‌ی «' + clip(a.path, 50) + '»';
    case 'move': return 'جابه‌جا کردن «' + clip(a.path, 40) + '»';
    case 'delete': return 'انتقال «' + clip(a.path, 40) + '» به سطل زباله';
    case 'open_file': return 'باز کردن «' + clip(a.path || 'پوشه‌ی کاری', 50) + '»';
    default: return 'در حال انجام کار…';
  }
}

/* ---------- حلقه‌ی اصلی ---------- */
async function loop(tok, st) {
  const hist = [], keys = []; let last = '', ended = false, pend = null, soft = 0;
  const cap = Math.min(300, Math.max(90, (Number(st.maxSteps) || 0) + 3));
  const endTask = async (status) => {
    await leaveSplit();
    if (!ended) { ended = true; try { await api({ mode: 'agent-end', agentToken: tok, taskId: st.taskId, status }, 15000); } catch (e) {} }
  };
  emit({ type: 'started', text: 'ایجنت شروع کرد' + (st.maxSteps ? ' (حداکثر ' + st.maxSteps + ' مرحله).' : '.') });
  try {
    for (let i = 0; i < cap && !run.stop; i++) {
      const page = await buildPage(last);
      if (run.stop) break;
      if (pend && hist[pend.idx]) {
        const e = hist[pend.idx]; e.chg = page.sig !== pend.sig;
        const same = keys.slice(-3);
        if (!e.chg && same.length === 3 && same.every((k) => k === keys[keys.length - 1])) e.n = clip((e.n || '') + ' REPEATED_NO_EFFECT: this did not change anything 3 times; use a different element, scroll, or ask the user.', 160);
      }
      pend = null;
      if (page.blocked) {
        const ok = await userHandoff(page.blocked + ' وقتی کارت تمام شد اینجا بنویس «انجام شد».');
        if (!ok || run.stop) break;
        hist.push({ a: 'USER_REPLY', x: 'انجام شد', ok: true }); last = ''; continue;
      }
      const r = await api({ mode: 'agent-step', agentToken: tok, taskId: st.taskId, page: { url: page.url, title: page.title, text: page.text, els: page.els }, history: hist.slice(-8) }, 90000);
      if (run.stop) break;
      if (!r || !r.ok || !r.action) {
        const ec = r && r.error;
        if ((ec === 'AGENT_BAD_OUTPUT' || ec === 'AGENT_MODEL_FAILED') && ++soft <= 3) { emit({ type: 'step', k: 'think', text: 'دوباره تلاش می‌کنم…' }); await sleep(1800); continue; }
        if (ec === 'AGENT_UNAUTH') setToken('');
        await leaveSplit();
        emit({ type: 'error', text: (r && r.message) || 'ایجنت متوقف شد.' });
        if (!r || ec === 'NETWORK') await endTask('failed'); else ended = true;
        return;
      }
      soft = 0;
      const a = r.action;
      if (a.action === 'done') { ended = true; await leaveSplit(); emit({ type: 'done', text: a.answer || 'کار تموم شد.' }); return; }
      const thought = a.thought && isFa(a.thought) ? a.thought : describe(a);
      emit({ type: 'step', k: 'think', text: thought });
      if (a.action === 'ask') {
        emit({ type: 'ask', text: a.answer });
        const v = await waitReply();
        if (v === null) { if (!run.stop) { await leaveSplit(); emit({ type: 'stopped', text: 'پاسخی نرسید؛ ایجنت متوقف شد.' }); } await endTask('stopped'); return; }
        hist.push({ a: 'USER_REPLY', x: clip(v, 300) }); last = ''; continue;
      }
      const res = await perform(a);
      const isUi = UI_ACTS.has(a.action) || a.action === 'open_url' || a.action === 'open_app';
      const key = a.action + '|' + (a.id != null ? a.id : a.x != null ? a.x + ',' + a.y : a.text || a.url || a.key || a.dir || '');
      hist.push({ a: a.action, x: clip(a.id != null ? labelOfEl(a) || ('#' + a.id) : (a.path || a.url || a.text || a.key || a.dir || ''), 100), ok: res.ok, n: clip(res.note, 100) });
      keys.push(key);
      if (isUi && split.isActive()) pend = { idx: hist.length - 1, sig: page.sig };
      last = res.result || ((res.ok ? '✓ ' : '✗ FAILED: ') + res.note);
      emit({ type: 'step', k: 'res', text: (res.ok ? '✓ ' : '✗ ') + res.note });
      if (r.final) { ended = true; await leaveSplit(); emit({ type: 'done', text: 'کار تمام شد.' }); return; }
    }
    if (run.stop) { await endTask('stopped'); }
    else { await leaveSplit(); emit({ type: 'error', text: 'تعداد مرحله‌ها از حد گذشت؛ کار را کوتاه‌تر بگو.' }); await endTask('failed'); }
  } catch (e) {
    try { await leaveSplit(); } catch (x) {}
    if (!run.stop) emit({ type: 'error', text: 'خطای غیرمنتظره: ' + clip(e && e.message, 120) });
    await endTask('failed');
  } finally {
    try { await leaveSplit(); } catch (e) {}
    try { if (run.wc && !run.wc.isDestroyed() && run.reinject) run.wc.removeListener('did-finish-load', run.reinject); } catch (e) {}
    run.reinject = null; run.active = false; run.reply = null;
  }
}

async function start(wc, code, task) {
  if (run.active) return { ok: false, message: 'یک کار ایجنت در حال اجراست.' };
  task = clip(String(task || '').trim(), 600);
  if (task.length < 5) return { ok: false, message: 'کار را کامل‌تر بنویس.' };
  run.wc = wc; run.stop = false;
  let tok = getToken();
  code = String(code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  if (code) {
    const rr = await api({ mode: 'agent-pair-redeem', code, device: 'desktop' }, 25000);
    if (!rr || !rr.ok || !rr.token) return { ok: false, message: (rr && rr.message) || 'اتصال برقرار نشد.' };
    setToken(rr.token); tok = rr.token;
  }
  if (!tok) return { ok: false, needPair: true, message: 'اول باید این دستگاه به حساب Suvreno وصل شود.' };
  if (!run.approved) {
    const ws = wsRoot();
    const r = await box({ buttons: ['اجازه می‌دهم', 'لغو'], defaultId: 1, message: 'ایجنت Suvreno اجازه می‌خواهد روی این کامپیوتر کار کند', detail: 'کار: ' + clip(task, 220) + '\n\nپوشه‌ی کاری: ' + (ws || 'هنوز انتخاب نشده (در صورت نیاز از تو می‌پرسد)') + '\n\nایجنت فقط داخل پوشه‌ی کاری فایل می‌خواند و می‌نویسد. حذف (به سطل زباله)، جایگزین‌کردن فایل و باز کردن برنامه‌ها همیشه از تو تأیید می‌گیرد.\nاگر کار بیرون از اپ لازم باشد، صفحه دو بخش می‌شود و ایجنت با موس و صفحه‌کلید کار می‌کند؛ برای آن هم جداگانه اجازه می‌گیرد. هر لحظه می‌توانی متوقفش کنی (دکمه‌ی توقف یا Ctrl+Shift+X).' });
    if (r !== 0) return { ok: false, message: 'لغو شد.' };
    run.approved = true;
  }
  const caps = hands.available() ? ['ui1', 'mouse1', 'keys1'] : [];
  const st = await api({ mode: 'agent-start', agentToken: tok, task, device: 'desktop', caps }, 25000);
  if (!st || !st.ok) {
    if (st && st.error === 'AGENT_UNAUTH') { setToken(''); return { ok: false, needPair: true, message: 'اتصال قبلی معتبر نیست؛ دوباره وصل می‌شوم.' }; }
    return { ok: false, message: (st && st.message) || 'شروع نشد.' };
  }
  run.active = true; run.taskId = st.taskId; run.events = []; run.stopEmitted = false; run.uiOk = false; run.uiDenied = false;
  run.areaPx = null; run.pre = null; run.orig = new Map(); run.placed = new Set(); run.cur = null;
  /* رابط چت (مربع + توضیح + دکمه‌ی توقف) را تزریق می‌کنیم و اگر صفحه وسط کار دوباره بارگذاری شد، دوباره می‌گذاریم */
  await agentui.inject(wc, strictOrigin);
  run.reinject = () => {
    agentui.inject(wc, strictOrigin).then(() => {
      for (const o of run.events) { try { wc.executeJavaScript('window.__svAgent&&window.__svAgent.event(' + JSON.stringify(JSON.stringify(o)) + ')').catch(() => {}); } catch (e) {} }
    });
  };
  try { wc.on('did-finish-load', run.reinject); } catch (e) {}
  if (hands.available()) hands.start(ctx.userData).catch(() => {}); // هم‌زمان با اولین پاسخ مدل کامپایل می‌شود
  loop(tok, st);
  return { ok: true, taskId: st.taskId, maxSteps: st.maxSteps, tier: st.tierLabel || '', quota: st.quota || null };
}
function stop() {
  if (!run.active) { try { split.leave(); } catch (e) {} return { ok: true }; }
  run.stop = true;
  try { if (run.ac) run.ac.abort(); } catch (e) {}
  if (run.reply) run.reply(null);
  /* صفحه همین الان به حالت اول برمی‌گردد؛ بازگرداندن پنجره‌های دیگر کمی بعد توسط حلقه انجام می‌شود */
  let wasSplit = false; try { wasSplit = split.leave(); } catch (e) {}
  if (wasSplit) emit({ type: 'split', on: false });
  if (!run.stopEmitted) { run.stopEmitted = true; emit({ type: 'stopped', text: 'ایجنت متوقف شد.' }); }
  return { ok: true };
}
/* خروج کامل برنامه: همه‌چیز را همزمان به حالت اول برمی‌گرداند */
function shutdown() { run.stop = true; try { split.leave(); } catch (e) {} try { hands.kill(); } catch (e) {} }

/* ---------- ثبت IPC ---------- */
function register(o) {
  ctx = { settings: o.settings, saveSettings: o.saveSettings, userData: o.userData || '' };
  const { ipcMain } = o;
  const ok = (e) => strictOrigin(e.senderFrame ? e.senderFrame.url : e.sender.getURL());
  ipcMain.handle('sd:agent-state', (e) => {
    if (!ok(e)) return { available: false };
    const ws = wsRoot();
    return { available: true, hasToken: !!getToken(), running: run.active, split: split.isActive(), workspace: ws, workspaceName: ws ? path.basename(ws) : '' };
  });
  ipcMain.handle('sd:agent-start', (e, code, task) => ok(e) ? start(e.sender, code, task) : { ok: false, message: 'مجاز نیست.' });
  ipcMain.handle('sd:agent-stop', (e) => ok(e) ? stop() : { ok: false });
  ipcMain.handle('sd:agent-reply', (e, text) => { if (!ok(e)) return { ok: false }; if (run.reply) { run.reply(clip(String(text || ''), 600)); return { ok: true }; } return { ok: false }; });
  ipcMain.handle('sd:agent-forget', (e) => { if (!ok(e)) return { ok: false }; stop(); setToken(''); return { ok: true }; });
  ipcMain.handle('sd:agent-pick', async (e) => { if (!ok(e)) return { ok: false }; run.wc = e.sender; return pickWorkspace(); });
  ipcMain.handle('sd:open-url', async (e, u) => {
    if (!ok(e)) return false;
    try { const p = new URL(String(u)); if (p.protocol !== 'https:') return false; await shell.openExternal(p.toString()); return true; } catch (x) { return false; }
  });
}

module.exports = {
  register, stop, shutdown,
  isRunning: () => run.active,
  splitActive: () => split.isActive(),
  __test: { resolveIn, badWorkspace, perform, buildPage, loop, start, stop, findApp, treeText, cfg, keyOk, blockReason, confirmText, setApi: (u) => { BASES = Array.isArray(u) ? u : [u]; basePref = 0; }, runState: () => run, setCtx: (c) => { ctx = c; } }
};
