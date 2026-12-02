// PC판 시험 — 가짜 로봇으로 연결·보내기·받기·페이지 이동·재연결·짝 해제·껐다 켜기까지.
//   cd desktop && npm install && node prepare.mjs && xvfb-run -a node test-fake-robot.cjs   (윈도우·맥은 xvfb-run 없이)
// 실제 블루투스(Web Bluetooth)는 못 본다 — 그건 PC 와 로봇으로 직접.
// 가짜 로봇: BLE 창의 Web Bluetooth 부분만 바꿔 끼우고 main·preload·kit 흐름을 끝까지 본다
const { _electron } = require('playwright');
const os = require('os'), fs = require('fs'), path = require('path');
(async () => {
  const dir = process.argv[2] || __dirname;
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'altino-ud-'));
  const app = await _electron.launch({ executablePath: dir + '/node_modules/electron/dist/electron', args: [dir, '--no-sandbox', '--user-data-dir=' + ud] });
  await new Promise(r => setTimeout(r, 3000));
  const p = app.windows().find(w => w.url().includes('altino://app'));
  const b = app.windows().find(w => w.url().includes('altino://ble'));
  let pass = 0, fail = 0; const ok = (n, c, x) => { if (c) { pass++; console.log('✓ ' + n); } else { fail++; console.log('✗ ' + n + (x ? ' → ' + x : '')); } };
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // 가짜 BLE: requestDevice 대신 — main 이 기기를 고르면(select callback) 연결됨을 알림
  await b.evaluate(() => {
    window.__tx = []; window.__req = 0;
    window.altinoRequest = () => { window.__req++; };
    window.altinoReconnect = () => window.bleIpc.send('ble:status', 'connected');
    window.altinoClose = () => { window.__closed = (window.__closed || 0) + 1; };
    window.altinoForget = () => {};
    window.bleIpc.onTx(b64 => window.__tx.push(b64));
  });
  // main 에서: 찾기 목록 이벤트를 흉내낸다
  const emitList = (list) => app.evaluate(({ BrowserWindow }, list) => {
    const bw = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('altino://ble'));
    bw.webContents.emit('select-bluetooth-device', { preventDefault() {} }, list, (id) => {
      if (id) bw.webContents.executeJavaScript(`window.bleIpc.send('ble:device',{name:''}); window.bleIpc.send('ble:status','connected');`);
      else bw.webContents.executeJavaScript(`window.bleIpc.send('ble:status','request-ended')`);
    });
  }, list);

  await p.evaluate(() => { location.href = 't02.html'; }); await new Promise(r => setTimeout(r, 1500));
  ok('처음엔 연결창이 뜸(짝 없음)', await p.isVisible('#kitScan'));
  ok('연결창이 찾기를 시작함(requestDevice)', (await b.evaluate(() => window.__req)) >= 1);
  await emitList([{ deviceId: 'AA:BB:CC:DD:EE:16', deviceName: 'ALTINO-NBF16' }, { deviceId: '11:22:33:44:55:66', deviceName: 'Galaxy Buds' }]);
  await new Promise(r => setTimeout(r, 500));
  const listTxt = await p.textContent('#kitScan');
  ok('알티노만 목록에 나옴', listTxt.includes('BF16') && !listTxt.includes('Galaxy'), listTxt.slice(0, 200));
  // 목록에서 로봇을 누른다
  await p.locator('#kitScan button', { hasText: 'BF16' }).first().click();
  await new Promise(r => setTimeout(r, 300));
  await emitList([{ deviceId: 'AA:BB:CC:DD:EE:16', deviceName: 'ALTINO-NBF16' }]);   // 찾기가 아직 살아 있으면 바로 골라짐
  await new Promise(r => setTimeout(r, 1200));
  ok('연결됨 표시', (await p.textContent('#kitStatus')).includes('연결됨'), await p.textContent('#kitStatus'));
  ok('짝 저장(getState)', JSON.parse(await p.evaluate(() => window.AltinoNative.getState())).address === 'AA:BB:CC:DD:EE:16');
  // 보내기: kit 가 주기적으로 프레임을 보낸다
  await new Promise(r => setTimeout(r, 800));
  const n = await b.evaluate(() => window.__tx.length);
  ok('프레임이 BLE 창까지 감', n > 0, String(n));
  const f0 = await b.evaluate(() => { const s = atob(window.__tx[window.__tx.length - 1]); return [s.length, s.charCodeAt(0), s.charCodeAt(s.length - 1)]; });
  ok('네오 26바이트 프레임(0x02 … 0x03)', f0[0] === 26 && f0[1] === 2 && f0[2] === 3, JSON.stringify(f0));
  // 받기: 54바이트 센서 프레임 → kit
  await b.evaluate(() => { const f = new Uint8Array(54); f[0] = 2; f[1] = 0x30; f[53] = 3; f[49] = 3; f[50] = 0x20; let s = ''; for (const x of f) s += String.fromCharCode(x); window.bleIpc.send('ble:data', btoa(s)); });
  await new Promise(r => setTimeout(r, 400));
  ok('받은 프레임이 화면으로 옴', await p.evaluate(() => !!window.__altinoKit && window.__altinoKit.connected === true));
  // 페이지를 옮겨도 연결 유지
  await p.evaluate(() => { location.href = 'school.html'; }); await new Promise(r => setTimeout(r, 1200));
  await p.evaluate(() => { location.href = 't03.html'; }); await new Promise(r => setTimeout(r, 1500));
  ok('다른 앱으로 옮겨도 연결됨', (await p.textContent('#kitStatus')).includes('연결됨'), await p.textContent('#kitStatus'));
  ok('연결창이 다시 뜨지 않음', !(await p.isVisible('#kitScan')));
  // 끊김 → 다시 붙기
  await b.evaluate(() => window.bleIpc.send('ble:status', 'lost'));
  await new Promise(r => setTimeout(r, 300));
  ok('끊기면 재연결 중 표시', (await p.textContent('#kitStatus')).includes('재연결'), await p.textContent('#kitStatus'));
  await new Promise(r => setTimeout(r, 2500));
  ok('들고 있던 기기로 다시 붙음', (await p.textContent('#kitStatus')).includes('연결됨'), await p.textContent('#kitStatus'));
  // 짝 해제
  await p.click('#kitStatus'); await new Promise(r => setTimeout(r, 300));
  await p.click('#kitScanUnbind'); await new Promise(r => setTimeout(r, 300));
  await p.click('#acYes'); await new Promise(r => setTimeout(r, 500));
  ok('짝 해제 → 짝 지워짐', JSON.parse(await p.evaluate(() => window.AltinoNative.getState())).address === '');
  // 앱 다시 켜도 짝 기억: 다시 짝 맺고 재시작
  await emitList([{ deviceId: 'AA:BB:CC:DD:EE:16', deviceName: 'ALTINO-NBF16' }]);
  await new Promise(r => setTimeout(r, 300));
  await p.locator('#kitScan button', { hasText: 'BF16' }).first().click(); await new Promise(r => setTimeout(r, 300));
  await emitList([{ deviceId: 'AA:BB:CC:DD:EE:16', deviceName: 'ALTINO-NBF16' }]); await new Promise(r => setTimeout(r, 800));
  ok('다시 짝', JSON.parse(await p.evaluate(() => window.AltinoNative.getState())).address === 'AA:BB:CC:DD:EE:16');
  ok('무에러', errs.length === 0, errs.join(' | '));
  await app.close();
  const app2 = await _electron.launch({ executablePath: dir + '/node_modules/electron/dist/electron', args: [dir, '--no-sandbox', '--user-data-dir=' + ud] });
  await new Promise(r => setTimeout(r, 3000));
  const p2 = app2.windows().find(w => w.url().includes('altino://app'));
  ok('껐다 켜도 짝 기억', JSON.parse(await p2.evaluate(() => window.AltinoNative.getState())).address === 'AA:BB:CC:DD:EE:16');
  ok('껐다 켜도 기록(localStorage) 남음', await p2.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('altino.'))));
  await app2.close();
  console.log(`PC판 시험: ${pass} 통과 / ${fail} 실패`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
