'use strict';
/* پوشش بارگذاری/عدم‌اتصال (هم‌ریشه با LoadingOverlay.kt در اپ اندروید)
   - LOADING : همان طرح؛ نوار متحرک پیش می‌رود
   - FAILED  : نوار حذف می‌شود و پیام + دکمه‌ی «تلاش دوباره» می‌آید؛ با کلیک، بارگذاری دوباره و با نوار متحرک
   - HIDDEN  : صفحه کامل بارگذاری شد؛ نوار پر می‌شود و پوشش محو می‌شود
   پوشش یک WebContentsView روی صفحه‌ی اصلی پنجره است. */
const { WebContentsView, ipcMain } = require('electron');
const path = require('path');

const STALL_MS = 10000;   // اگر این مدت هیچ پیشرفتی نبود
const MAX_MS = 25000;     // سقف کل انتظار
const ctrls = new Map();  // webContents.id ← کنترلر

ipcMain.on('splash:ready', (e) => { const c = ctrls.get(e.sender.id); if (c) c.ready(); });
ipcMain.on('splash:retry', (e) => { const c = ctrls.get(e.sender.id); if (c) c.retryClicked(); });

function attach(win, opts) {
  opts = opts || {};
  const view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'splash-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  view.setBackgroundColor('#020318');
  win.contentView.addChildView(view);
  const wc = view.webContents;
  let state = 'loading', percent = 5, message = '', isReady = false, reset = true;
  let startedAt = Date.now(), lastEvent = Date.now(), tick = null, hideTimer = null, minMs = opts.minMs || 0, shownAt = Date.now();

  const layout = () => { try { if (win.isDestroyed()) return; const [w, h] = win.getContentSize(); view.setBounds({ x: 0, y: 0, width: w, height: h }); } catch (e) {} };
  const send = () => { if (isReady && !wc.isDestroyed()) wc.send('splash:state', { state, percent, message, reset }); reset = false; };
  const stopTick = () => { if (tick) { clearInterval(tick); tick = null; } };

  const c = {
    wc, view,
    onRetry: null, onTimeout: null,
    get state() { return state; },
    ready() { isReady = true; send(); if (opts.onReady) opts.onReady(); },
    retryClicked() { if (state === 'failed' && c.onRetry) c.onRetry(); },
    /* بارگذاری از صفر (شروع یا «تلاش دوباره») */
    showLoading() {
      clearTimeout(hideTimer); stopTick();
      state = 'loading'; percent = 5; message = ''; reset = true; startedAt = lastEvent = Date.now();
      view.setVisible(true); layout(); send();
      tick = setInterval(() => {
        if (state !== 'loading') return stopTick();
        const now = Date.now();
        if (now - lastEvent > STALL_MS || now - startedAt > MAX_MS) { if (c.onTimeout) c.onTimeout(); else c.fail(); return; }
        percent += (88 - percent) * 0.06; send();
      }, 250);
    },
    /* نشانه‌ی پیشرفتِ واقعی (رویدادهای بارگذاری)؛ درصد فقط بالا می‌رود و مهلت «گیرکردن» از نو شروع می‌شود */
    bump(p) { if (state !== 'loading') return; lastEvent = Date.now(); if (p > percent) { percent = p; send(); } },
    fail(text) {
      clearTimeout(hideTimer); stopTick();
      state = 'failed'; message = text || ''; view.setVisible(true); layout(); send();
    },
    /* صفحه کامل بارگذاری شد */
    dismiss() {
      if (state !== 'loading') return;
      const wait = Math.max(0, minMs - (Date.now() - shownAt)); minMs = 0; // حداقل زمان نمایش فقط بار اول
      stopTick(); state = 'dismiss'; percent = 100;
      setTimeout(() => {
        if (state !== 'dismiss') return;
        send();
        hideTimer = setTimeout(() => { if (state === 'dismiss') { try { view.setVisible(false); if (!win.isDestroyed()) win.webContents.focus(); } catch (e) {} } }, 520);
      }, wait);
    },
    destroy() { stopTick(); clearTimeout(hideTimer); ctrls.delete(wc.id); try { win.contentView.removeChildView(view); } catch (e) {} try { wc.close(); } catch (e) {} }
  };
  ctrls.set(wc.id, c);
  win.on('resize', layout); win.on('maximize', layout); win.on('unmaximize', layout); win.on('enter-full-screen', layout); win.on('leave-full-screen', layout);
  win.once('closed', () => { stopTick(); clearTimeout(hideTimer); ctrls.delete(wc.id); });
  layout();
  wc.loadFile(path.join(__dirname, 'splash.html'));
  wc.once('did-finish-load', () => { if (opts.onLoaded) opts.onLoaded(); });
  return c;
}
module.exports = { attach };
