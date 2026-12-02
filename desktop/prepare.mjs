// webapp/ 을 desktop/webapp 으로 복사 — 설치 파일에 화면을 담기 위해(태블릿 APK 가 assets 로 복사하는 것과 같다)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'webapp'), dst = path.join(here, 'webapp');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log('webapp 복사:', fs.readdirSync(dst).length, '개 →', dst);
