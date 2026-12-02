// 숨은 창에서 Web Bluetooth 로 로봇과 GATT 연결을 들고 있는다(화면 페이지가 바뀌어도 안 끊김).
// 특성 고르기·나눠 쓰기·최신 프레임만 보내기는 android/…/AltinoBle.kt 와 같은 규칙.
'use strict';
(function () {
  const SVC_UART = '49535343-fe7d-4ae5-8fa9-9fafd205e455';          // ISSC 투명 UART (오케스트라2에서 확정)
  const PREFERRED_WRITE = '49535343-8841-43f4-a8d4-ecbe34729bb3';   // 앱→로봇
  const PREFERRED_NOTIFY = '49535343-1e4d-4bd9-ba61-23c647249616';  // 로봇→앱
  const HINT = [PREFERRED_WRITE, PREFERRED_NOTIFY,
    '0000ffe1-0000-1000-8000-00805f9b34fb',     // HM-10
    '6e400002-b5a3-f393-e0a9-e50e24dcca9e',     // Nordic UART TX
    '6e400003-b5a3-f393-e0a9-e50e24dcca9e'];    // Nordic UART RX
  const OPTIONAL = [SVC_UART, '0000ffe0-0000-1000-8000-00805f9b34fb', '6e400001-b5a3-f393-e0a9-e50e24dcca9e'];
  const PREFIXES = ['ALTINO', 'RN4678', 'RNBT', 'SMARTFARM', 'REALFARM'];
  const CHUNK = 20;   // MTU 를 모르면 23-3=20 바이트씩(긴 프레임은 나눠 씀 — 로봇이 이어 붙인다)

  const send = (ch, v) => window.bleIpc.send(ch, v);
  let device = null, wch = null, nch = null;
  let requesting = false, manualClose = false, opening = false;
  let busy = false, pending = null;

  function toB64(dv) { let s = ''; for (let i = 0; i < dv.byteLength; i++) s += String.fromCharCode(dv.getUint8(i)); return btoa(s); }
  function fromB64(b) { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  function onLost() {
    wch = null; nch = null; busy = false; pending = null;
    if (manualClose) return;
    send('ble:status', 'lost');
  }
  function onNotify(e) { send('ble:data', toB64(e.target.value)); }

  async function pick(server) {
    const services = await server.getPrimaryServices();
    let w = null, n = null; const writable = [], notifiable = [];
    for (const svc of services) {
      let chars = []; try { chars = await svc.getCharacteristics(); } catch (e) { continue; }
      for (const ch of chars) {
        const p = ch.properties, id = ch.uuid.toLowerCase();
        const canW = p.write || p.writeWithoutResponse, canN = p.notify || p.indicate;
        if (canW) writable.push(ch);
        if (canN) notifiable.push(ch);
        if (id === PREFERRED_WRITE) w = ch;
        if (id === PREFERRED_NOTIFY) n = ch;
        if (!w && canW && HINT.includes(id)) w = ch;
        if (!n && canN && HINT.includes(id)) n = ch;
      }
    }
    if (!w || !n) { const both = writable.find(c => notifiable.includes(c)); if (both) { w = w || both; n = n || both; } }
    return { w: w || writable[0] || null, n: n || notifiable[0] || null };
  }

  async function open() {
    if (!device || opening) return;
    opening = true; manualClose = false;
    try {
      const server = await timeout(device.gatt.connect(), 10000);
      const { w, n } = await timeout(pick(server), 8000);
      if (!w || !n) throw new Error('no-uart');
      wch = w; nch = n;
      nch.removeEventListener('characteristicvaluechanged', onNotify);
      nch.addEventListener('characteristicvaluechanged', onNotify);
      await timeout(nch.startNotifications(), 5000);
      send('ble:status', 'connected');
    } catch (e) {
      try { if (device && device.gatt.connected) { manualClose = true; device.gatt.disconnect(); } } catch (x) {}
      wch = null; nch = null;
      send('ble:status', 'failed');
    } finally { opening = false; }
  }

  async function pump(f) {
    busy = true;
    try {
      for (let i = 0; i < f.length; i += CHUNK) {
        const part = f.slice(i, i + CHUNK);
        if (!wch) break;
        if (wch.properties.writeWithoutResponse) await wch.writeValueWithoutResponse(part);
        else await wch.writeValueWithResponse(part);
      }
    } catch (e) { /* 한 프레임 실패는 버린다 — 다음 프레임(100ms 뒤)이 같은 명령을 다시 보낸다 */ }
    busy = false;
    if (pending) { const p = pending; pending = null; pump(p); }
  }
  window.bleIpc.onTx((b64) => {
    if (!wch) return;
    let f; try { f = fromB64(b64); } catch (e) { return; }
    if (busy) { pending = f; return; }   // 보내는 중이면 최신 것만 남김(코얼레싱)
    pump(f);
  });

  // ── main 이 부르는 것들 ────────────────────────────────────────────
  window.altinoRequest = async function () {
    if (requesting) return;
    if (!navigator.bluetooth) { send('ble:status', 'error:no-bluetooth'); return; }
    try {
      if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) { send('ble:status', 'error:bluetooth-off'); return; }
    } catch (e) {}
    requesting = true;
    try {
      const d = await navigator.bluetooth.requestDevice({ filters: PREFIXES.map(p => ({ namePrefix: p })), optionalServices: OPTIONAL });
      requesting = false;
      if (device && device !== d) { try { manualClose = true; device.gatt.disconnect(); } catch (e) {} }
      device = d;
      device.removeEventListener('gattserverdisconnected', onLost);
      device.addEventListener('gattserverdisconnected', onLost);
      send('ble:device', { name: d.name || '' });
      open();
    } catch (e) {
      requesting = false;
      send('ble:status', 'request-ended');
    }
  };
  window.altinoReconnect = function () { if (device) open(); else send('ble:status', 'failed'); };
  window.altinoClose = function () {
    manualClose = true; pending = null;
    try { if (device && device.gatt.connected) device.gatt.disconnect(); } catch (e) {}
    wch = null; nch = null;
  };
  window.altinoForget = function () { window.altinoClose(); device = null; };
})();
