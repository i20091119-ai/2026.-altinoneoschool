// t00 견본 앱 전용 시험 — 조종 패드(S3)와 공용 데이터.
// 새 앱에 패드가 있으면 이 파일을 tests/tNN.mjs 로 복사해 아래 APP 과 버튼 id 를 바꿔 쓴다.
// (견본 기능 — 음표·카운터 등 — 을 지웠으면 그 시험도 지운다)
//   node tests/t00.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const APP = 't00';                       // ← 내 앱 번호로
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'webapp');
const STUB = fs.readFileSync(path.join(ROOT, 'tests', 'stub.js'), 'utf8');
let chromium;
try { ({ chromium } = await import('playwright')); }
catch (e) { ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs')); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = path.join(WEB, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(WEB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const BASE = 'http://localhost:' + server.address().port;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('✓ ' + n); } else { fail++; console.log('✗ ' + n + (x ? '  → ' + x : '')); } };
const br = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await br.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
await ctx.addInitScript(STUB);
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE + `/${APP}.html`); await p.waitForTimeout(600);
await p.evaluate(() => window.__feed({}));
const tail = (n) => p.evaluate((k) => window.__tx.slice(-k), n);
const press = async (sel) => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); return b; };

// S3 — 누르는 동안만, 미끄러져도 유지, 떼면 정지
const ub = await p.locator('#d-up').boundingBox();
ok('S3 패드 버튼이 충분히 큼(가로 80·세로 60 이상)', ub.width >= 80 && ub.height >= 60, `${Math.round(ub.width)}x${Math.round(ub.height)}`);
ok('S3 패드에 touch-action:none', await p.evaluate(() => getComputedStyle(document.getElementById('d-up')).touchAction === 'none'));
ok('S3 패드가 스크롤 상자 안에 있지 않음', await p.evaluate(() => {
  for (let e = document.getElementById('d-up').parentElement; e; e = e.parentElement) {
    const ov = getComputedStyle(e).overflowY; if (ov === 'auto' || ov === 'scroll') return false;
  } return true; }));
await press('#d-up'); await p.waitForTimeout(400);
ok('S3 누르는 동안 전진', (await tail(2)).every(v => v > 0), JSON.stringify(await tail(2)));
await p.mouse.move(ub.x + ub.width / 2 + 90, ub.y + ub.height / 2 + 50); await p.waitForTimeout(300);
ok('S3 손가락이 버튼 밖으로 미끄러져도 유지', (await tail(2)).every(v => v > 0), JSON.stringify(await tail(2)));
await p.mouse.up(); await p.waitForTimeout(350);
ok('S3 떼면 정지', (await tail(2)).every(v => v === 0), JSON.stringify(await tail(2)));

// S2 — 앱이 등록한 창(문제창)이 떠 있으면 패드를 눌러도 안 움직임
await p.click('#openQuiz'); await p.waitForTimeout(200);
await p.evaluate(() => { window.__tx.length = 0; window.__altinoKit.drive(300, 0); });
await p.waitForTimeout(350);
ok('S2 kit.block 으로 등록한 창이 떠 있으면 정지', (await tail(3)).every(v => v === 0), JSON.stringify(await tail(3)));
await p.click('#quizClose');

// 공용 데이터 — 모둠 이름·성장기록부·저장 이름공간
await p.fill('#teamIn', '번개호'); await p.click('#teamSet'); await p.waitForTimeout(150);
ok('모둠 이름이 공용 키에 저장', await p.evaluate(() => localStorage.getItem('altino.team.name') === '번개호'));
ok('모둠 이름이 상단 칩에 표시', (await p.textContent('#kitTeam')).includes('번개호'));
await p.click('#recAdd'); await p.waitForTimeout(150);
const rec = await p.evaluate(() => JSON.parse(localStorage.getItem('altino.record') || '[]'));
ok('성장기록부에 앱 번호와 함께 기록', rec.length === 1 && rec[0].app === APP && rec[0].title.length > 0, JSON.stringify(rec));
await p.click('#cntUp'); await p.click('#cntUp'); await p.waitForTimeout(100);
ok(`앱 저장값은 altino.${APP}.* 에`, await p.evaluate((a) => localStorage.getItem(`altino.${a}.cnt`) === '2', APP));
await p.click('#cntReset'); await p.waitForTimeout(200);
ok('초기화는 확인창을 거친다(kit.confirm)', await p.isVisible('#altinoConfirm'));
await p.click('#acYes'); await p.waitForTimeout(150);
ok('확인하면 초기화', (await p.textContent('#cnt')).trim() === '0');

// kit 1.1 — 정지는 불빛도 끄고 onRunEnd 를 부른다 · 소리만 끄기 · 공용 데이터
const last = () => p.evaluate(() => { const f = window.__txFrames.at(-1); return f ? { m: window.__tx.at(-1), snd: f[19], led: (f[20] << 8) | f[21] } : null; });
await p.click('#ledOn'); await p.click('#autoRun'); await p.waitForTimeout(300);
await p.evaluate(() => window.__altinoKit.stop()); await p.waitForTimeout(250);   // 앱의 멈춤 버튼이 아니라 kit.stop 만
let L = await last();
ok('kit.stop: 정지 + 불빛 끔', L.m === 0 && L.led === 0, JSON.stringify(L));
ok('kit.stop: 실행 중이었으면 onRunEnd 로 화면이 돌아옴', await p.isVisible('#autoRun') && !(await p.isVisible('#autoStop')));
await p.evaluate(() => { const k = window.__altinoKit; k.drive(300, 0); k.beep(37, 5000); }); await p.waitForTimeout(250);
ok('kit.beep 이 울림', (await last()).snd === 37, JSON.stringify(await last()));
await p.evaluate(() => window.__altinoKit.beepOff()); await p.waitForTimeout(250);
L = await last();
ok('kit.beepOff: 소리만 끄고 바퀴는 그대로', L.snd === 0 && L.m === 300, JSON.stringify(L));
await p.evaluate(() => window.__altinoKit.stop());
ok('kit.share: 주인 앱이 아니면 못 씀', await p.evaluate(() => window.__altinoKit.share.set('faces', { x: 1 }) === false && localStorage.getItem('altino.share.faces') === null));
await p.evaluate(() => localStorage.setItem('altino.share.signals', JSON.stringify({ 안녕: ['ls'] })));
ok('kit.share: 읽기는 모든 앱, 없는 이름은 기본값', await p.evaluate(() => { const s = window.__altinoKit.share; return s.get('signals', {}).안녕[0] === 'ls' && s.get('nope', 7) === 7; }));
await p.evaluate(() => localStorage.removeItem('altino.share.signals'));

// kit 1.2 — 기종 찾기: 이름은 라이트인데 로봇이 네오 프레임에만 답하면 네오로 맞추고 로봇 주소별로 적어 둔다
{
  const c2 = await br.newContext({ viewport: { width: 1280, height: 800 } });
  await c2.addInitScript(() => { window.__STUB_CFG = { connected: true, address: 'AA:BB:CC:DD:EE:99', name: 'ALTINO-LITE-X99' }; });
  await c2.addInitScript(STUB);
  await c2.addInitScript(() => { setInterval(() => window.__feed && window.__feed({}), 100); });   // 네오(54바이트)로만 답하는 로봇
  const q = await c2.newPage(); const e2 = []; q.on('pageerror', e => e2.push(e.message));
  await q.goto(BASE + `/${APP}.html`); await q.waitForTimeout(800);
  const len = () => q.evaluate(() => window.__txFrames.at(-1).length);
  ok('기종 찾기: 이름이 ALTINO-L… 이면 처음엔 라이트 22바이트', (await len()) === 22, String(await len()));
  await q.waitForTimeout(3200);
  ok('답이 없으면 다음 기종 → 네오 26바이트로 맞춤', (await len()) === 26 && (await q.evaluate(() => window.__altinoKit.model)) === 'neo', String(await len()));
  ok('맞춘 기종을 로봇 주소별로 적어 둠', (await q.evaluate(() => localStorage.getItem('altino.model.AA:BB:CC:DD:EE:99'))) === 'neo');
  await q.reload(); await q.waitForTimeout(800);
  ok('다음엔 적어 둔 기종으로 바로(네오 26바이트)', (await len()) === 26);
  ok('무에러(기종 찾기)', e2.length === 0, e2.join(' | '));
  await c2.close();
}

// 연결창 → 짝 해제: 확인창이 연결창 위에 떠서 바로 누를 수 있어야 한다(2026-12-01, 전엔 연결창 밑에 깔림)
await p.click('#kitStatus'); await p.waitForTimeout(200);
await p.click('#kitScanUnbind'); await p.waitForTimeout(200);
ok('짝 해제 확인창이 연결창 위(맨 위)에 뜸', await p.evaluate(() => {
  const b = document.getElementById('acYes').getBoundingClientRect();
  const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return !!top && !!top.closest('#altinoConfirm');
}));
await p.click('#acNo'); await p.waitForTimeout(200);
await p.click('#kitScanClose'); await p.waitForTimeout(200);

// 망가진 저장값 방어 — store.num 이 범위로 자른다
await p.evaluate((a) => localStorage.setItem(`altino.${a}.speed`, '"-999"'), APP);
await p.reload(); await p.waitForTimeout(500);
ok('망가진 저장값은 범위로 잘림', (await p.textContent('#spdVal')).trim() === '0', await p.textContent('#spdVal'));
ok('무에러', errs.length === 0, errs.join(' | '));
console.log('──────────────'); console.log(`${APP} 앱 시험: ${pass} 통과 / ${fail} 실패`);
await br.close(); server.close(); process.exit(fail ? 1 : 0);
