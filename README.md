# NestJS Todo API

NestJS 학습을 위한 간단한 Todo CRUD API입니다. 현재 Todo 데이터는 메모리에 저장되므로 서버를 재시작하면 초기화됩니다.

## 실행 방법

```powershell
npm install
npm run start:dev
```

서버는 기본적으로 `http://localhost:3000`에서 실행됩니다.

## API

| 메서드 | 주소 | 기능 |
|---|---|---|
| `POST` | `/todos` | Todo 생성 |
| `GET` | `/todos` | 전체 Todo 조회 |
| `GET` | `/todos/:id` | Todo 단건 조회 |
| `PATCH` | `/todos/:id` | Todo 수정 |
| `DELETE` | `/todos/:id` | Todo 삭제 |

## Swagger

서버 실행 후 다음 주소에서 API 문서를 확인하고 요청을 테스트할 수 있습니다.

```text
http://localhost:3000/api
```

## 테스트

```powershell
npm test
npm run test:e2e
npm run lint
npm run build
```
