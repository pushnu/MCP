# RObY 프론트엔드

RObY는 메일을 확인하고, 일정 후보를 정리하고, 개인 자료를 보관하는 Windows PC 앱입니다. `frontend/`에는 React 화면과 Electron 앱이 있고, 저장소 루트에는 NestJS 로컬 서버가 있습니다.

## 처음 실행하기

Windows PowerShell과 PATH에 등록된 Node.js 24가 필요합니다. 저장소 루트에서 실행하세요.

```powershell
npm ci
npm run build
$env:ROBY_BACKEND_ENTRY = (Resolve-Path .\dist\main.js).Path

Set-Location frontend
npm ci
npm run dev
```

Electron 창이 열리면 **설정 → 로컬 서버 상태**에서 서버·DB 상태를 확인할 수 있습니다. 새 DB에서는 보관함 상태가 `UNINITIALIZED`(초기 설정 전)로 표시됩니다. 앱이 Node.js로 서버를 실행하고 세션 토큰을 자동 전달합니다.

화면과 PC 앱 기능만 개발할 때는 PowerShell에서 `Remove-Item Env:ROBY_BACKEND_ENTRY -ErrorAction SilentlyContinue`을 실행한 뒤 `frontend/`에서 `npm run dev`를 실행하세요. Gmail 연결, 자료, 로컬 서버 상태 등 앱 기능은 Electron 창에서 확인할 수 있습니다.

## 화면과 API 연결 상태

현재 팀 백엔드에서 실제로 응답하는 기능 API는 **A-01**입니다. 아래 표는 화면에서 지금 할 수 있는 동작과 이후에 연결할 API를 기준으로 정리했습니다.

| 화면 | 지금 되는 동작 | 팀 백엔드와 연결할 범위 |
| --- | --- | --- |
| 작업 · Gmail | Electron에서 Google에 연결해 최근 메일 10개, 전체 기간 검색과 추가 결과, 메일 본문·첨부 조회 및 저장 | F-01~F-09 · Google 연결, 검색, 상세·첨부, 분석용 메일 가져오기 |
| 일정 | 월간 달력에서 날짜를 누르거나 메일에서 후보 작성 가능. 날짜 필수, 시작·종료 시간 선택. 이번 실행에서 만든 로컬 초안은 수정·삭제 가능 | G-02·G-03·G-07·H-02 호출 구현 · Google 일정 가져오기, 후보 조회·생성, 등록 일정 조회. 백엔드 구현이 필요함 |
| 내 자료 | Electron에서 파일 추가, 지원 형식의 앱 안 미리보기, 내보내기, 휴지통 이동·복원·영구 삭제. 암호화된 PC 보관 파일은 재시작 후에도 조회 가능 | B-04~B-13 · 팀 보관함, 문서 상세·버전, 미리보기와 휴지통 |
| 처리 기록 | 이번 앱 실행에서 작업한 내역 조회 및 필터 | I-03 · 백엔드 감사 기록 조회 |
| 설정 | A-01로 서버·DB·보관함 상태 조회. Gmail·Calendar 읽기 권한은 Electron에서 설정 가능 | A-02~A-04 · 팀 보관함 설정·잠금. F-01~F-04 · 서버의 Google 연결. I-01·I-02·I-04·I-05 · 알림과 갱신 |

일정 화면에서 G-03 또는 H-02 중 한쪽이 아직 구현되지 않았으면 조회할 수 있는 목록은 표시하고, 사용할 수 없는 조회를 안내합니다. G-07이 아직 구현되지 않았으면 직접 입력한 내용을 이번 실행의 초안으로 표시합니다. 후보 상세·수정·삭제, 충돌 확인, 승인 후 정식 등록에는 G-04~G-06·G-08·E-01~E-03·H-01 연동이 필요합니다.

Gmail과 Google Calendar의 **PC 앱 연결**은 기존 시연 경로입니다. 처음 연결할 때 앱에서 데스크톱 OAuth JSON을 선택하고 등록된 테스트 계정으로 로그인합니다. OAuth JSON이나 토큰은 개인 PC에 저장하세요. 달력의 **Google 일정 가져오기**에는 팀 백엔드의 Google 연결과 G-02 구현이 필요합니다.

일정·메일 첨부·문서 미리보기 및 휴지통에 쓰인 일부 API는 Notion v2에 추가된 항목입니다. [저장소 API 명세](../docs/api/README.md) · [구현 작업 목록](../tasks/README.md) · [Notion API 명세 v2](https://app.notion.com/p/API-429dded07c7d81b09875e131a511a875)

## 검증

- 저장소 루트의 `npm run check`는 백엔드 타입·린트·테스트를 실행합니다.
- `frontend/`의 `npm run check`는 프론트 포맷·린트·타입·빌드를 검사합니다.
- 루트에서 `npm run build`를 실행한 뒤 `frontend/`의 `node scripts/check-backend.mjs`를 실행하면, 임시 DB를 사용해 실제 로컬 서버의 A-01 응답을 확인합니다.

