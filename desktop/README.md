# 알티노 로봇학교 — 윈도우 PC판

태블릿 앱과 **같은 화면(`webapp/`)** 을 윈도우 프로그램으로 감싼 것. PC 블루투스(BLE)로 알티노에 붙는다.

- 받기: 릴리스(`releases/latest`)의 `altino-pc-v1.0.xxxx-setup.exe` → 실행하면 설치되고 바로 열린다(관리자 권한 불필요).
  서명이 없는 프로그램이라 처음에 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**.
- 필요: 윈도우 10 이상, 블루투스 4.0(BLE)이 되는 PC(노트북 대부분 내장. 없으면 USB 블루투스 동글).
- 업데이트: 로봇학교 첫 화면 `🔄 업데이트 확인` → 새 설치 파일을 받아 실행(기록은 그대로).
- 전체 화면: F11.

## 구조
- `main.js` — 창 두 개. 앱 창은 `altino://app/school.html`, 숨은 창(`ble.html`·`ble.js`)이 Web Bluetooth 연결을 들고 있다(앱을 옮겨도 안 끊김).
- `preload-app.js` — 태블릿 앱과 같은 `window.AltinoNative`·`window.AltinoUpdate` 를 넣는다 → `webapp/` 은 고칠 것 없음.
- 로봇 찾기: Electron 의 `select-bluetooth-device` 목록을 kit 연결창(`__altinoOnScan`)으로 보낸다.
- 짝(고른 로봇)은 사용자 폴더 `ble.json`, 기록(localStorage)은 Electron 사용자 폴더에 남는다.

## 개발
```
cd desktop && npm install
npm start                      # webapp 복사 후 실행
npm test                       # 가짜 로봇 시험(리눅스는 xvfb-run -a npm test)
npm run dist                   # 윈도우 설치 파일(윈도우에서. CI 가 main 에서 자동으로 만든다)
```
실제 블루투스 연결은 시험 도구로 못 본다 — PC 와 로봇으로 직접 확인.
