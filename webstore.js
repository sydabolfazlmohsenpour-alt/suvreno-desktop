'use strict';
/* فایل‌های سایت (chat.suvreno.ir) داخل خودِ اپ ویندوز — هم‌ریشه با WebStore.kt در اپ اندروید.

   ترتیب پاسخ به هر درخواستِ GET به https://chat.suvreno.ir/… :
     ۱) آخرین نسخه‌ی کاملِ دانلودشده  (userData/web)
     ۲) فایل‌های همراه برنامه          (پوشه‌ی web کنار برنامه)
     ۳) اگر در هیچ‌کدام نبود → از شبکه (مثل قبل)
   origin همان https://chat.suvreno.ir می‌ماند؛ پس ورود کاربر و localStorage تغییری نمی‌کند.

   آپدیت: در پس‌زمینه /web/manifest از Worker خوانده می‌شود؛ فقط فایل‌های تغییرکرده دانلود، با sha256 سنجیده و در
   userData/web/blobs/<sha> نوشته می‌شوند. فقط وقتی «همه‌ی» فایل‌ها کامل و سالم بود، current.json به‌صورت اتمیک عوض می‌شود.
   اگر دانلود ناقص ماند، current.json قبلی (نسخه‌ی کامل قبلی) دست‌نخورده می‌ماند و همان نشان داده می‌شود.
   نسخه‌ی تازه فقط هنگام «شروع/تلاش دوباره‌ی» بارگذاری فعال می‌شود تا وسط یک نشست صفحه نیمه‌نیمه نشود. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOST = 'chat.suvreno.ir';
const MAIN = ['https://api.suvreno.ir/', 'https://suvreno.sydabolfazlmohsenpour.workers.dev/']; // دامنه‌ی اختصاصی اول؛ workers.dev در ایران اغلب فیلتر است
const MAX_FILE = 2 * 1024 * 1024;
const CHECK_GAP = 50 * 60 * 1000;   // کمی کمتر از ۱ ساعت تا لرزشِ زمان‌سنج بررسی را رد نکند
const EVERY = 60 * 60 * 1000;       // هر ۱ ساعت
const GC_AGE = 2 * 24 * 60 * 60 * 1000;
const DENY = /^(worker|plus-worker|connect-worker|suvreno-admin-sw)\.js$|^panel-.*|^version\.json$|^assetlinks\.json$|.*\.(zip|md|yml|yaml|sql|apk|exe)$/;
const SHA = /^[0-9a-f]{64}$/;
/* service worker سایت داخل اپ فقط یک نسخه‌ی خنثی است: فایل‌ها را خودِ اپ می‌دهد و کشِ قدیمی نباید جلوی نسخه‌ی تازه را بگیرد */
const NOOP_SW = "self.addEventListener('install',function(){self.skipWaiting()});" +
  "self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(k){" +
  "return Promise.all(k.map(function(n){return caches.delete(n)}))}).then(function(){return self.clients.claim()}))});";

let userDir = '', bundledDir = '', bundled = {}, served = {}, best = 0, updating = false, timer = null;
let fetchImpl = null; // برای تست

const webDir = () => path.join(userDir, 'web');
const blobDir = () => path.join(webDir(), 'blobs');
const currentFile = () => path.join(webDir(), 'current.json');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const F = () => fetchImpl || ((u, o) => require('electron').net.fetch(u, Object.assign({ bypassCustomProtocolHandlers: true }, o)));

function readMap(text) {
  const o = JSON.parse(text).files || {}, out = {};
  for (const k of Object.keys(o)) if (typeof o[k] === 'string' && o[k]) out[k] = o[k];
  return out;
}

/* userData: پوشه‌ی داده‌ی برنامه؛ bundled: پوشه‌ی web همراه برنامه (و web-index.json کنارش) */
function init(userData, bundledRoot) {
  userDir = userData; bundledDir = path.join(bundledRoot, 'web');
  try { bundled = readMap(fs.readFileSync(path.join(bundledRoot, 'web-index.json'), 'utf8')); } catch (e) { bundled = {}; }
  activate();
  try { gc(); } catch (e) {}
}

/* آخرین نسخه‌ی «کامل» را فعال می‌کند (اگر حتی یک بلاب کم یا خراب باشد، نسخه‌ی ناقص نادیده گرفته می‌شود) */
function activate() {
  let map = {};
  try {
    const f = currentFile();
    if (fs.existsSync(f)) {
      const m = readMap(fs.readFileSync(f, 'utf8'));
      if (Object.values(m).every((s) => SHA.test(s) && fs.existsSync(path.join(blobDir(), s)))) map = m;
    }
  } catch (e) { map = {}; }
  served = map;
}

function gc() {
  const keep = new Set(Object.values(served)), now = Date.now();
  let names = []; try { names = fs.readdirSync(blobDir()); } catch (e) { return; }
  for (const n of names) {
    const p = path.join(blobDir(), n);
    let st; try { st = fs.statSync(p); } catch (e) { continue; }
    const stale = now - st.mtimeMs > GC_AGE;
    if (n.endsWith('.part')) { if (stale) try { fs.unlinkSync(p); } catch (e) {} }
    else if (!keep.has(n) && stale) try { fs.unlinkSync(p); } catch (e) {}
  }
}

/* ---------- پاسخ به درخواست‌ها ---------- */
const MIME = { html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', ico: 'image/x-icon' };
const mimeOf = (p) => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
const isText = (m) => m.startsWith('text/') || m === 'application/json' || m === 'image/svg+xml';

function readFileFor(p) {
  const sha = served[p];
  if (sha) { try { return fs.readFileSync(path.join(blobDir(), sha)); } catch (e) {} }
  try { return fs.readFileSync(path.join(bundledDir, p)); } catch (e) { return null; }
}

/* اگر فایل را داریم Response می‌دهد؛ وگرنه null (یعنی از شبکه) */
function handle(request) {
  try {
    if (String(request.method).toUpperCase() !== 'GET') return null;
    const u = new URL(request.url);
    if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== HOST) return null;
    if (request.headers && request.headers.has && request.headers.has('range')) return null;
    let p; try { p = decodeURIComponent(u.pathname).replace(/^\/+/, ''); } catch (e) { return null; }
    if (!p || p.endsWith('/')) p += 'index.html';
    if (p.includes('..') || p.includes('\\') || p.startsWith('.')) return null;
    if (DENY.test(p.split('/').pop())) return null;

    let name = p, buf;
    if (p === 'sw.js') buf = Buffer.from(NOOP_SW, 'utf8');
    else {
      buf = readFileFor(name);
      if (!buf && !p.split('/').pop().includes('.')) { name = p + '.html'; buf = readFileFor(name); } // صفحه‌ی «login» بدون .html
      if (!buf) return null;
    }
    const mime = p === 'sw.js' ? 'text/javascript' : mimeOf(name);
    return new Response(buf, { status: 200, headers: { 'Content-Type': mime + (isText(mime) ? '; charset=utf-8' : ''), 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } });
  } catch (e) { return null; }
}

/* ---------- آپدیت خودکار ---------- */
async function getBytes(p, readMs, maxBytes, accept) {
  for (let n = 0; n < MAIN.length; n++) {
    const i = (best + n) % MAIN.length, ac = new AbortController();
    const tm = setTimeout(() => ac.abort(), MAIN.length > 1 && n === 0 ? Math.min(readMs, 12000) : readMs);
    try {
      const r = await F()(MAIN[i] + p, { method: 'GET', cache: 'no-store', headers: { 'Cache-Control': 'no-cache' }, signal: ac.signal });
      if (r.status !== 200) continue;
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > maxBytes) continue;
      if (accept(b)) { best = i; return b; }
    } catch (e) { /* مسیر بعدی */ } finally { clearTimeout(tm); }
  }
  return null;
}

async function update(force) {
  const pf = path.join(userDir, 'web-state.json'); let st = {};
  try { st = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch (e) {}
  const now = Date.now();
  if (!force && now - (st.lastOk || 0) < CHECK_GAP) return 'skip';
  const mb = await getBytes('web/manifest', 20000, 1000000, (b) => b.length > 0 && b.slice(0, 40).toString('utf8').trimStart().startsWith('{'));
  if (!mb) return 'nomanifest';
  const j = JSON.parse(mb.toString('utf8'));
  if (!j.ok || !j.version || !Array.isArray(j.files)) return 'badmanifest';

  const target = {};
  for (const o of j.files) {
    if (!o) continue;
    const p = String(o.path || ''), sha = String(o.sha256 || '').toLowerCase(), size = Number(o.size || 0);
    if (!p || p.includes('..') || p.includes('\\') || p.startsWith('/') || p.startsWith('.')) continue;
    if (!SHA.test(sha) || DENY.test(p.split('/').pop()) || size > MAX_FILE) continue;
    target[p] = sha;
  }
  if (!Object.keys(target).length) return 'empty';
  try {
    if (JSON.parse(fs.readFileSync(currentFile(), 'utf8')).version === j.version) { saveState(pf, now); return 'same'; }
  } catch (e) {}

  fs.mkdirSync(blobDir(), { recursive: true });
  const files = {};
  for (const p of Object.keys(target)) {
    const sha = target[p];
    if (bundled[p] === sha) continue;           // همان فایل همراه برنامه است
    files[p] = sha;
    const blob = path.join(blobDir(), sha);
    if (fs.existsSync(blob)) continue;
    const bytes = await getBytes('web/f/' + p.split('/').map(encodeURIComponent).join('/'), 30000, MAX_FILE + 1024, () => true);
    if (!bytes || sha256(bytes) !== sha) return 'partial'; // ناقص/ناهمخوان: نسخه‌ی قبلی دست‌نخورده می‌ماند
    const part = blob + '.part';
    fs.writeFileSync(part, bytes);
    fs.renameSync(part, blob);
  }
  const tmp = currentFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: j.version, ts: now, files }), 'utf8');
  try { fs.renameSync(tmp, currentFile()); } catch (e) { try { fs.unlinkSync(currentFile()); } catch (x) {} fs.renameSync(tmp, currentFile()); }
  saveState(pf, now);
  return 'updated';
}
function saveState(pf, now) { try { fs.writeFileSync(pf, JSON.stringify({ lastOk: now }), 'utf8'); } catch (e) {} }

function checkForUpdate(force) {
  if (updating) return Promise.resolve('busy');
  updating = true;
  return update(force).catch(() => 'error').finally(() => { updating = false; });
}
/* شروع: چند ثانیه بعد از باز شدن (تا صفحه‌ی اول بدون رقابت بالا بیاید)، و هر ۱ ساعت (برنامه در سینی می‌ماند) */
function start() {
  if (timer) return;
  setTimeout(() => checkForUpdate(false), 2500).unref();
  timer = setInterval(() => checkForUpdate(false), EVERY);
  if (timer.unref) timer.unref();
}

module.exports = { init, activate, handle, start, checkForUpdate, __test: { update, setFetch: (f) => { fetchImpl = f; }, served: () => served, setMain: (a) => { MAIN.length = 0; MAIN.push(...a); }, getBytes } };
