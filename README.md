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

## 인증 API

| 메서드 | 주소 | 기능 |
|---|---|---|
| POST | /auth/register | 이메일과 비밀번호로 회원가입 |
| POST | /auth/login | 로그인 및 Bearer 토큰 발급 |
| GET | /auth/me | 현재 사용자 조회 |
| POST | /auth/logout | 현재 토큰 폐기 (204) |

회원가입과 로그인 요청 예시:

```json
{ "email": "test@example.com", "password": "test-password-123" }
```

비밀번호는 8~128자이며 scrypt로 해시합니다. 이메일은 앞뒤 공백 제거 및 소문자 처리합니다.
로그인 응답의 `accessToken`을 `Authorization: Bearer <accessToken>` 헤더로 전달합니다.
토큰 유효시간은 1시간이며 Swagger의 Authorize 버튼에서도 사용할 수 있습니다.

현재 사용자와 세션은 메모리에 저장되어 재시작하면 초기화됩니다. DB 연결 시 UsersRepository를 교체하고 세션 저장소도 영속화해야 합니다.
기존 Todo API는 공개 상태를 유지합니다. 사용자별 Todo 및 로그인 시도 제한은 아직 적용하지 않았습니다.
