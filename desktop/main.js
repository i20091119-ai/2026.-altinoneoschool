// ═══════════════════════════════════════════════════════════════════
// 알티노 로봇학교 — 윈도우 PC판 (Electron)
//
// 태블릿 앱(android/)과 같은 webapp/ 화면을 그대로 띄우고, 태블릿 앱이 넣어 주던
// window.AltinoNative · window.AltinoUpdate 를 PC 에서 똑같이 만들어 준다.
// 그래서 webapp/ 은 고칠 것이 없다(kit.js 는 AltinoNative 가 있으면 실제 로봇으로 동작).
//
//  [앱 창: webapp 화면] ──AltinoNative──▶ [main.js] ──IPC──▶ [숨은 BLE 창: ble.js]
//                       ◀─__altinoOn*()──            ◀──────  Web Bluetooth(GATT)
//
// 왜 숨은 창이 따로 있나: 수업 화면은 앱(t01.html → school.html …)을 옮길 때마다 페이지가
// 새로 열린다. 블루투스 연결을 화면 페이지가 들고 있으면 옮길 때마다 끊긴다.
// 태블릿 앱은 네이티브(AltinoBle.kt)가 연결을 들고 있고, PC판은 숨은 창이 들고 있다.
//
// 로봇 고르기: Web Bluetooth 는 원래 크롬이 기기 고르는 창을 띄운다. Electron 은 그 대신
// 'select-bluetooth-device' 로 찾은 기기 목록을 넘겨준다 → 그 목록을 우리 연결창(kit.js)에
// __altinoOnScan 으로 보내고, 사용자가 고른 기기를 callback 으로 돌려준다.
// ═══════════════════════════════════════════════════════════════════
'use strict';
const { app, BrowserWindow, protocol, net, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const REPO = 'i20091119-ai/2026.-altinoneoschool';
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
// AltinoBle.kt 와 같은 이름 접두 — 이 이름의 기기만 연결창에 보인다
const NAME_PREFIXES = ['ALTINO-NEO', 'ALTINO-LITE', 'ALTINO-N', 'ALTINO-L', 'ALTINO', 'RN4678', 'RNBT', 'SMARTFARM', 'REALFARM'];
const SCAN_MS = 10000;          // 스캔은 10초 뒤 저절로 멈춤(태블릿과 같음)
const CONNECT_DEADLINE_MS = 12000;

protocol.registerSchemesAsPrivileged([
  // standard + secure: localStorage 가 앱을 껐다 켜도 남고, Web Bluetooth 가 허용되는 '안전한 출처'
  { scheme: 'altino', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// webapp 위치: 설치본은 resources/webapp, 개발 중엔 desktop/webapp(prepare 로 복사) 또는 ../webapp
function webRoot() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'webapp');
  const local = path.join(__dirname, 'webapp');
  return fs.existsSync(local) ? local : path.join(__dirname, '..', 'webapp');
}

let appWin = null, bleWin = null;

// ── 짝(바인딩) 저장: 태블릿의 SharedPreferences 대신 사용자 폴더의 json ──────────
const bindFile = () => path.join(app.getPath('userData'), 'ble.json');
let bound = { address: '', name: '' };
function loadBound() { try { const b = JSON.parse(fs.readFileSync(bindFile(), 'utf8')); if (b && typeof b.address === 'string') bound = { address: b.address, name: b.name || '' }; } catch (e) {} }
function saveBound() { try { fs.writeFileSync(bindFile(), JSON.stringify(bound)); } catch (e) {} }

// ── 앱 창으로 콜백(태블릿의 evaluateJavascript 와 같은 자리) ─────────────────
function toApp(js) {
  if (!appWin || appWin.isDestroyed()) return;
  appWin.webContents.executeJavaScript(js).catch(() => {});   // 페이지 옮기는 중이면 버림 — 새 페이지가 getState 로 다시 읽는다
}
function status(s) { toApp(`window.__altinoOnStatus && window.__altinoOnStatus(${JSON.stringify(s)});`); }

// ── 연결 상태 ────────────────────────────────────────────────────────────
const ble = {
  connected: false,
  connecting: false,
  wantConnect: false,       // 사용자가 연결을 원함(끊기면 다시 붙음)
  scanning: false,
  seen: new Set(),
  names: {},                // deviceId → 이름
  selectCb: null,           // 'select-bluetooth-device' 의 callback(살아 있는 requestDevice 하나)
  target: '',               // 이 기기가 목록에 나오면 바로 고른다
  deviceId: '',             // 숨은 창이 지금 들고 있는 기기
  scanTimer: null, deadline: null, retryTimer: null, attempts: 0,
};

function bleCall(fn, ...args) {
  if (!bleWin || bleWin.isDestroyed()) return;
  // userGesture=true — requestDevice 는 원래 '사용자가 누른 순간'에만 허용된다
  bleWin.webContents.executeJavaScript(`window.${fn}(${args.map(a => JSON.stringify(a)).join(',')})`, true).catch(() => {});
}
function request() { bleCall('altinoRequest'); }          // 이미 진행 중이면 ble.js 가 무시
function cancelRequest() { const cb = ble.selectCb; ble.selectCb = null; if (cb) { try { cb(''); } catch (e) {} } }

function onDeviceList(event, list, callback) {
  event.preventDefault();
  ble.selectCb = callback;
  for (const d of list) {
    const name = d.deviceName || ble.names[d.deviceId] || '';
    if (!name || !NAME_PREFIXES.some(p => name.toUpperCase().startsWith(p))) continue;
    ble.names[d.deviceId] = name;
    if (ble.scanning && !ble.seen.has(d.deviceId)) {
      ble.seen.add(d.deviceId);
      const o = JSON.stringify({ name, address: d.deviceId, rssi: 0 });
      toApp(`window.__altinoOnScan && window.__altinoOnScan(${JSON.stringify(o)});`);
    }
    if (ble.target && d.deviceId === ble.target) {
      ble.selectCb = null;
      if (bound.address === d.deviceId && !bound.name) { bound.name = name; saveBound(); }
      callback(d.deviceId);                // → ble.js 의 requestDevice 가 이 기기로 끝남 → 연결
      return;
    }
  }
}

function stopScan() {
  clearTimeout(ble.scanTimer);
  if (!ble.scanning) return;
  ble.scanning = false;
  if (!ble.target) cancelRequest();        // 연결하려고 기다리는 중이 아니면 찾기를 끝낸다
}
function startScan() {
  if (ble.connecting) return;              // 연결 절차 중에는 건드리지 않음
  ble.scanning = true; ble.seen.clear();
  status('scanning');
  request();
  clearTimeout(ble.scanTimer);
  ble.scanTimer = setTimeout(stopScan, SCAN_MS);
}

function openConnection() {
  const addr = bound.address; if (!addr) { status('error:no-bound'); return; }
  clearTimeout(ble.retryTimer);
  ble.connecting = true;
  status('connecting');
  if (ble.deviceId === addr) { bleCall('altinoReconnect'); }   // 들고 있는 기기 → 바로 다시 붙기
  else {
    if (ble.deviceId) bleCall('altinoForget');
    ble.target = addr;
    // 스캔하던 찾기가 아직 살아 있고 그 목록에서 고른 거면 바로 그 기기로 끝낸다
    if (ble.selectCb && ble.names[addr]) { const cb = ble.selectCb; ble.selectCb = null; cb(addr); }
    else request();
  }
  clearTimeout(ble.deadline);
  ble.deadline = setTimeout(() => {         // 기한 안에 못 붙으면 찾기를 멈추고 다시 시도 예약
    if (ble.connected) return;
    ble.connecting = false; ble.target = '';
    cancelRequest();
    bleCall('altinoClose');
    scheduleReconnect();
  }, CONNECT_DEADLINE_MS);
}
function scheduleReconnect() {
  if (!ble.wantConnect || ble.connected || ble.connecting) return;
  ble.attempts++;
  const idx = Math.min(ble.attempts, 5);
  const delay = Math.min(800 * (1 << (idx - 1)), 10000) + Math.floor(Math.random() * 1200);   // AltinoBle.kt 와 같은 백오프
  status('reconnecting:' + ble.attempts);
  clearTimeout(ble.retryTimer);
  ble.retryTimer = setTimeout(() => { if (ble.wantConnect && !ble.connected && !ble.connecting) openConnection(); }, delay);
}
function closeAll() {
  ble.wantConnect = false; ble.connecting = false; ble.target = '';
  clearTimeout(ble.retryTimer); clearTimeout(ble.deadline);
  stopScan(); cancelRequest();
  bleCall('altinoClose');
  ble.connected = false;
}

// 숨은 창 → main
ipcMain.on('ble:device', (e, d) => { ble.deviceId = ble.target || ble.deviceId; ble.target = ''; });
ipcMain.on('ble:status', (e, s) => {
  if (s === 'connected') {
    clearTimeout(ble.deadline);
    ble.connected = true; ble.connecting = false; ble.attempts = 0;
    if (!ble.wantConnect) { bleCall('altinoClose'); ble.connected = false; return; }   // 그새 해제됨
    status('connected');
  } else if (s === 'lost') {                 // 로봇이 꺼짐·멀어짐 → 다시 붙기
    const was = ble.connected;
    ble.connected = false; ble.connecting = false;
    if (ble.wantConnect) scheduleReconnect(); else if (was) status('disconnected');
  } else if (s === 'failed') {               // 연결 절차 실패
    clearTimeout(ble.deadline);
    ble.connected = false; ble.connecting = false;
    scheduleReconnect();
  } else if (s === 'request-ended') {        // 찾기가 아무것도 고르지 않고 끝남
    if (ble.target && ble.connecting) { /* 기한 타이머가 처리 */ }
  } else if (s.startsWith('error:')) {
    ble.connected = false; ble.connecting = false; ble.target = '';
    clearTimeout(ble.deadline);
    status(s);
  }
});
ipcMain.on('ble:data', (e, b64) => {
  if (!/^[A-Za-z0-9+/=]*$/.test(b64)) return;
  toApp(`window.__altinoOnData && window.__altinoOnData('${b64}');`);
});

// 앱 창의 AltinoNative → main (preload-app.js)
ipcMain.on('native:getState', (e) => { e.returnValue = JSON.stringify({ connected: ble.connected, address: bound.address, name: bound.name }); });
ipcMain.on('native:getAppVersion', (e) => { e.returnValue = app.getVersion(); });
ipcMain.on('native:sendFrame', (e, b64) => {
  if (!ble.connected) { e.returnValue = false; return; }
  if (bleWin && !bleWin.isDestroyed()) bleWin.webContents.send('ble:tx', b64);
  e.returnValue = true;
});
ipcMain.on('native:startScan', () => startScan());
ipcMain.on('native:stopScan', () => stopScan());
ipcMain.on('native:connectTo', (e, address) => {
  if (typeof address !== 'string' || !address) return;
  if (address !== bound.address) bound = { address, name: ble.names[address] || '' };
  else if (!bound.name) bound.name = ble.names[address] || '';
  saveBound();
  ble.wantConnect = true; ble.attempts = 0;
  if (ble.connected && ble.deviceId === address) { stopScan(); status('connected'); return; }
  if (ble.connected) { bleCall('altinoClose'); ble.connected = false; }
  ble.connecting = false;
  openConnection();
  stopScan();   // openConnection 이 target 을 정한 뒤에 — 그래야 살아 있는 찾기를 취소하지 않는다
});
ipcMain.on('native:connect', () => {
  if (!bound.address) { status('error:no-bound'); return; }
  ble.wantConnect = true;
  if (ble.connected) { status('connected'); return; }
  if (!ble.connecting) openConnection();
});
ipcMain.on('native:disconnect', () => { closeAll(); status('disconnected'); });
ipcMain.on('native:unbind', () => {
  const wasScanning = ble.scanning;
  closeAll();
  bleCall('altinoForget'); ble.deviceId = '';
  bound = { address: '', name: '' }; saveBound();
  status('disconnected');
  if (wasScanning) setTimeout(startScan, 300);   // 연결창은 열린 채 — 새 로봇을 바로 고를 수 있게 계속 찾는다
});
ipcMain.on('native:openBluetoothSettings', () => { shell.openExternal('ms-settings:bluetooth').catch(() => {}); });

// ── 업데이트(태블릿의 AltinoUpdate.kt 와 같은 약속) ─────────────────────────
const currentCode = () => { const m = /(\d+)\s*$/.exec(app.getVersion()); return m ? +m[1] : 0; };
function emitUpdate(fn, obj) { toApp(`if(window.${fn})window.${fn}(${JSON.stringify(JSON.stringify(obj))});`); }
let updBusy = false;
ipcMain.on('update:info', (e) => { e.returnValue = JSON.stringify({ code: currentCode(), name: app.getVersion(), canInstall: true }); });
ipcMain.on('update:openReleasePage', () => { shell.openExternal(RELEASES_PAGE).catch(() => {}); });
ipcMain.on('update:check', async () => {
  if (updBusy) { emitUpdate('__altinoOnUpdate', { ok: false, error: '이미 진행 중이에요' }); return; }
  updBusy = true;
  try {
    // 태블릿 APK 가 먼저 올라가고 PC 설치 파일은 조금 뒤에 붙는다 → exe 가 있는 가장 새 릴리스를 고른다
    const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('서버 응답 ' + r.status);
    const rels = await r.json();
    let pick = null;
    for (const rel of rels) {
      if (rel.draft || rel.prerelease) continue;
      const a = (rel.assets || []).find(x => /\.exe$/i.test(x.name));
      if (a) { pick = { rel, a }; break; }
    }
    if (!pick) throw new Error('릴리스에 PC 설치 파일(exe)이 없어요');
    const m = /(\d+)\s*$/.exec(pick.rel.tag_name || '');
    if (!m) throw new Error('릴리스 태그를 이해하지 못했어요: ' + pick.rel.tag_name);
    emitUpdate('__altinoOnUpdate', {
      ok: true, newer: +m[1] > currentCode(), code: +m[1], name: String(pick.rel.tag_name).replace(/^v/, ''),
      notes: String(pick.rel.body || '').slice(0, 600), size: pick.a.size, file: pick.a.name, url: pick.a.browser_download_url,
    });
  } catch (err) {
    emitUpdate('__altinoOnUpdate', { ok: false, error: '업데이트를 확인하지 못했어요 (' + (err && err.message || err) + ')' });
  } finally { updBusy = false; }
});
ipcMain.on('update:download', async (e, url) => {
  if (typeof url !== 'string' || !url.startsWith('https://github.com/' + REPO + '/releases/download/')) return;
  try {
    const r = await net.fetch(url);
    if (!r.ok || !r.body) throw new Error('받기 실패 ' + r.status);
    const total = +r.headers.get('content-length') || 0;
    const out = path.join(app.getPath('temp'), path.basename(new URL(url).pathname));
    const fh = fs.createWriteStream(out);
    let got = 0, lastPct = -1;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      got += value.length; fh.write(Buffer.from(value));
      const pct = total ? Math.min(99, Math.floor(got * 100 / total)) : 0;
      if (pct !== lastPct) { lastPct = pct; toApp(`if(window.__altinoOnUpdateProgress)window.__altinoOnUpdateProgress(${pct});`); }
    }
    await new Promise((res, rej) => { fh.on('error', rej); fh.end(res); });
    toApp('if(window.__altinoOnUpdateProgress)window.__altinoOnUpdateProgress(100);');
    // 설치 파일을 열고 앱을 닫는다 — 설치가 끝나면 새 버전이 저절로 열린다(기록은 그대로)
    setTimeout(async () => { await shell.openPath(out); app.quit(); }, 1200);
  } catch (err) {
    emitUpdate('__altinoOnUpdate', { ok: false, error: String(err && err.message || err) });
  }
});

// ── 창 ──────────────────────────────────────────────────────────────────
function createWindows() {
  bleWin = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-ble.js'), backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  bleWin.webContents.on('select-bluetooth-device', onDeviceList);
  bleWin.loadURL('altino://ble/ble.html');

  appWin = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, minWidth: 900, minHeight: 600,
    title: '알티노 로봇학교', autoHideMenuBar: true, backgroundColor: '#fff7ea',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload-app.js'), contextIsolation: true, sandbox: true },
  });
  // 바깥 링크(릴리스 페이지 등)는 기본 브라우저로
  appWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url).catch(() => {}); return { action: 'deny' }; });
  appWin.webContents.on('will-navigate', (e, url) => { if (/^https?:/.test(url)) { e.preventDefault(); shell.openExternal(url).catch(() => {}); } });
  appWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') appWin.setFullScreen(!appWin.isFullScreen());
  });
  appWin.loadURL('altino://app/school.html');
  appWin.on('closed', () => { appWin = null; closeAll(); if (bleWin && !bleWin.isDestroyed()) bleWin.destroy(); app.quit(); });
}

app.whenReady().then(() => {
  loadBound();
  const DESK = __dirname;
  protocol.handle('altino', (req) => {
    const u = new URL(req.url);
    const root = u.host === 'ble' ? DESK : webRoot();
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (!rel) rel = u.host === 'ble' ? 'ble.html' : 'school.html';
    if (u.host === 'ble' && !['ble.html', 'ble.js'].includes(rel)) return new Response('not found', { status: 404 });
    const file = path.resolve(root, rel);
    if (!file.startsWith(path.resolve(root) + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindows();
});
app.on('window-all-closed', () => app.quit());
