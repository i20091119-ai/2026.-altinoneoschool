// 숨은 BLE 창 ↔ main 통로
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bleIpc', {
  send: (ch, v) => { if (['ble:status', 'ble:data', 'ble:device'].includes(ch)) ipcRenderer.send(ch, v); },
  onTx: (fn) => ipcRenderer.on('ble:tx', (e, b64) => fn(b64)),
});
