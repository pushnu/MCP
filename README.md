# NestJS Todo API

NestJS 학습을 위한 간단한 Todo CRUD API입니다. 사용자, 인증 세션, 사용자별 Todo를 PostgreSQL에 저장합니다. 서버 재시작 후에도 데이터가 유지됩니다.

## 실행 방법

```powershell
npm install
# .env.example을 참고해 .env 설정
npm run db:migrate
npm run start:dev
```

서버는 기본적으로 `http://localhost:3000`에서 실행됩니다.

## API

| 메서드   | 주소         | 기능              |
| -------- | ------------ | ----------------- |
| `POST`   | `/todos`     | Todo 생성         |
| `GET`    | `/todos`     | 내 Todo 목록 조회 |
| `GET`    | `/todos/:id` | Todo 단건 조회    |
| `PATCH`  | `/todos/:id` | Todo 수정         |
| `DELETE` | `/todos/:id` | Todo 삭제         |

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

| 메서드 | 주소           | 기능                         |
| ------ | -------------- | ---------------------------- |
| POST   | /auth/register | 이메일과 비밀번호로 회원가입 |
| POST   | /auth/login    | 로그인 및 Bearer 토큰 발급   |
| GET    | /auth/me       | 현재 사용자 조회             |
| POST   | /auth/logout   | 현재 토큰 폐기 (204)         |

회원가입과 로그인 요청 예시:

```json
{ "email": "test@example.com", "password": "test-password-123" }
```

비밀번호는 8~128자이며 scrypt로 해시합니다. 이메일은 앞뒤 공백 제거 및 소문자 처리합니다.
로그인 응답의 `accessToken`을 `Authorization: Bearer <accessToken>` 헤더로 전달합니다.
토큰 유효시간은 1시간이며 Swagger의 Authorize 버튼에서도 사용할 수 있습니다.

사용자와 세션은 PostgreSQL의 app_private 스키마에 저장됩니다. 서버를 재시작해도 사용자와 유효한 세션이 유지됩니다.
모든 Todo API는 Bearer 인증이 필요합니다. 소유자는 로그인 사용자로 자동 지정하며 본인의 Todo만 조회·수정·삭제할 수 있습니다. 타인의 Todo와 존재하지 않는 Todo는 404를 반환합니다. 로그인 시도 제한과 Refresh 토큰은 아직 적용하지 않았습니다.

## PostgreSQL 연결

1. `.env.example`을 참고해 `.env`에 Supabase Session pooler의 DATABASE_URL을 입력합니다.
2. Supabase Database Settings의 SSL Configuration에서 CA 인증서를 다운로드하여 `certs/supabase-ca.crt`에 저장하고, `.env`에 `DATABASE_CA_CERT_PATH=certs/supabase-ca.crt`를 추가합니다.
3. `npm run db:migrate`로 사용자·세션·Todo 테이블을 생성합니다. 마이그레이션은 재실행 가능합니다.
4. `npm run start:dev`로 서버를 실행합니다.

연결은 TLS 인증서와 호스트명을 검증합니다. DB 연결에 실패하면 서버 시작을 중단합니다.
사용자·세션·Todo 테이블은 Supabase Data API에 노출하지 않는 app_private 스키마에 생성합니다.
일반 테스트는 DB 및 서비스 대역을 사용하므로 원격 DB 데이터를 변경하지 않습니다.

실제 DB 및 인증 API 검증은 `npm run db:verify`로 실행합니다. 임시 사용자를 생성하여 회원가입, 로그인, 앱 재시작 후 세션 유지, 로그아웃, 만료, Todo CRUD, 사용자 간 접근 차단, 재시작 후 Todo 유지를 검사하고 임시 데이터를 삭제합니다.
