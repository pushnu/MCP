# RObY 프론트엔드

RObY는 메일을 확인하고, 일정 후보를 작성하고, 개인 자료를 보관하는 Windows 앱입니다. 화면 코드는 `frontend/`에 있습니다. 로컬 서버는 저장소 루트에서 빌드합니다.

## 실행

Node.js 24가 설치된 Windows PowerShell에서 저장소 루트를 열고 실행합니다.

```powershell
npm ci
npm run build
$env:ROBY_BACKEND_ENTRY = (Resolve-Path .\dist\main.js).Path

Set-Location frontend
npm ci
npm run dev
```

앱 창이 열리면 **설정 → 로컬 서버 상태**에서 서버와 DB 상태를 확인합니다. 새 DB의 보관함에는 **최초 설정 필요**가 표시됩니다.

화면만 확인할 때는 `Set-Location frontend`부터 실행합니다. 같은 PowerShell에서 이전에 서버 경로를 설정했다면 `Remove-Item Env:ROBY_BACKEND_ENTRY -ErrorAction SilentlyContinue`로 환경 변수를 먼저 지웁니다.

## 화면별 확인 방법

| 메뉴 | 확인 방법 |
| --- | --- |
| 작업 | Gmail을 연결하면 최근 받은 메일 10개가 표시됩니다. 이전 메일은 제목이나 보낸 사람을 검색한 뒤 열어서 본문과 첨부파일을 확인합니다. |
| 일정 | 달력에서 날짜를 선택하거나 메일에서 후보를 만듭니다. 시작 시간과 종료 시간은 비워도 됩니다. 서버에 직접 작성 API가 없으면 이번 실행의 초안으로 저장되며, 목록에서 수정하거나 삭제할 수 있습니다. |
| 내 자료 | **파일 추가**로 보관하고 지원 형식은 앱 안에서 미리 봅니다. 내보내기와 휴지통 이동, 복원, 영구 삭제도 지원합니다. 보관 파일은 PC에 암호화해 저장하므로 앱을 다시 열어도 남습니다. |
| 처리 기록 | 이번 실행에서 처리한 작업을 확인합니다. 필터로 원하는 종류의 기록을 볼 수 있습니다. |
| 설정 | 로컬 서버와 DB, 보관함 상태를 확인하고 PC 앱의 Google 연결을 관리합니다. |

Google Calendar 연결을 확인하려면 Gmail을 설정한 Google Cloud 프로젝트에서 **Google Calendar API**를 활성화합니다. RObY의 **설정 → Google Calendar → 연결**에서 기존 데스크톱 OAuth JSON을 선택하고 테스트 계정으로 로그인합니다. 이 연결은 캘린더 목록을 읽을 수 있는지 확인합니다. 달력에 일정을 가져오려면 서버의 G-02가 필요합니다. OAuth JSON과 토큰은 개인 PC에 보관합니다.

## 백엔드 연동

현재 로컬 서버에서는 **A-01 앱 상태 조회**를 확인할 수 있습니다. 화면에서 사용하는 기존 경로와 후속 연동 범위는 아래와 같습니다.

| 화면 | 연결할 API |
| --- | --- |
| 작업 | **F-01~F-09**. Google 연결, 메일 검색, 상세와 첨부, 선택한 메일 가져오기. 지금은 Electron에서 Google API를 호출합니다. |
| 일정 | **G-02, G-03, G-07, H-02**는 호출 코드를 연결했습니다. 서버에서 조회 API 중 하나만 제공하면 해당 목록부터 표시됩니다. 후보 편집과 삭제, 충돌 확인, 승인 후 등록은 G-04~G-06, G-08, E-01~E-03, H-01이 필요합니다. |
| 내 자료 | **B-04~B-13**. 팀 보관함, 문서 버전, 미리보기와 휴지통. 지금은 Electron에서 PC에 저장합니다. |
| 처리 기록 | **I-03**. 서버에 쌓인 실행 기록 조회. |
| 설정 | **A-02~A-04, I-01, I-02, I-04, I-05**. 팀 보관함 설정과 잠금, 알림과 갱신. |

메일 상세와 첨부, 후보 직접 작성과 삭제, 자료 미리보기와 휴지통의 일부 API는 Notion v2에 추가되어 있습니다. [저장소 API 명세](../docs/api/README.md), [작업 목록](../tasks/README.md), [Notion API 명세 v2](https://app.notion.com/p/API-429dded07c7d81b09875e131a511a875)

## 검사

- 백엔드 검사. 저장소 루트에서 `npm run check`
- 프론트 검사. `frontend/`에서 `npm run check`
- 실제 서버 상태 조회. 루트에서 `npm run build`를 실행한 뒤 `frontend/`에서 `node scripts/check-backend.mjs`
