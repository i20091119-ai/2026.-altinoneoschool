// 앱 창(webapp 화면)에 태블릿 앱과 같은 window.AltinoNative · window.AltinoUpdate 를 넣는다.
// 약속(이름·돌려주는 값)은 android/…/AltinoBle.kt · AltinoUpdate.kt 와 같다.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('AltinoNative', {
  getState: () => ipcRenderer.sendSync('native:getState'),
  sendFrame: (b64) => ipcRenderer.sendSync('native:sendFrame', String(b64)),
  startScan: () => ipcRenderer.send('native:startScan'),
  stopScan: () => ipcRenderer.send('native:stopScan'),
  listDevices: () => { ipcRenderer.send('native:startScan'); return '[]'; },
  connectTo: (address) => ipcRenderer.send('native:connectTo', String(address)),
  connect: () => ipcRenderer.send('native:connect'),
  disconnect: () => ipcRenderer.send('native:disconnect'),
  unbind: () => ipcRenderer.send('native:unbind'),
  openBluetoothSettings: () => ipcRenderer.send('native:openBluetoothSettings'),
  getAppVersion: () => ipcRenderer.sendSync('native:getAppVersion'),
  platform: 'windows',
});

contextBridge.exposeInMainWorld('AltinoUpdate', {
  info: () => ipcRenderer.sendSync('update:info'),
  check: () => ipcRenderer.send('update:check'),
  download: (url) => ipcRenderer.send('update:download', String(url)),
  openReleasePage: () => ipcRenderer.send('update:openReleasePage'),
  openInstallPermission: () => {},
});
