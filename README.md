# MCP Security Gateway

사용자의 요청과 MCP Tool Call이 일치하는지 검사하는 Intent-Aware Security Gateway입니다.

현재 저장소는 NestJS 프레임워크와 테스트 환경만 구성한 초기 단계입니다. PostgreSQL, Prisma, MCP SDK, LLM API는 실제 기능을 구현하는 Issue에서 필요한 설정과 함께 추가합니다.

## 시작하기

```bash
npm install
npm run start:dev
```

서버가 실행되면 `GET http://localhost:3000/api/health`로 상태를 확인할 수 있습니다.

## 테스트

```bash
npm test
npm run test:e2e
npm run build
```

## 현재 구조

```text
src/
├─ health/              # 서버 상태 확인
├─ app.module.ts        # 최상위 NestJS 모듈
└─ main.ts              # 애플리케이션 진입점
test/                   # E2E 테스트
```

## 다음 단계의 모듈 경계

기능이 실제로 추가될 때 아래 모듈을 각각 생성합니다.

```text
src/
├─ gateway/             # Tool Call 수신, 검사 흐름 조정, 최종 판단
├─ policy/              # Rule/Policy 기반 검사
├─ mcp/                 # MCP Client/Server 연결과 Tool Call 전달
├─ llm/                 # 사용자 의도와 Tool Call의 의미 비교
└─ audit/               # 판단 결과 및 실행 이력 기록
```

초기 요청 흐름은 `gateway → policy → (필요 시) llm → mcp → audit`을 기준으로 합니다.
