'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('SuvSplash', {
  onState: (cb) => { ipcRenderer.on('splash:state', (e, s) => { try { cb(s); } catch (x) {} }); ipcRenderer.send('splash:ready'); },
  retry: () => ipcRenderer.send('splash:retry')
});
