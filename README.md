# 홍만봇 API

홍만이의 감정을 기록 및 조회하는 NestJS 기반 CRUD API.
## 실행방법
npm install 하고 npm run start:dev 하면 서버 켜짐.
http://localhost:3000/hongmanapi 들어가면 Swagger로 바로 테스트 가능.
## 기능
- 감정 등록, (Post/hongman-mood)
- 전체 조회, (Get/hongman-mood)
- 특정 번호로 조회, (GET /hongman-mood/:id)
- 수정, (PUT /hongman-mood/:id)
- 삭제, (DELETE /hongman-mood/:id)
- 내가 등록한 감정으로 검색 가능 ex)슬픈 -> 슬픈 홍만이 (GET /hongman-mood/search?emotion=)
## 저장하는 데이터
- emotion: 감정 (슬픈,기쁜,삐진,화난...)
- imageUrl: 그런 표정의 홍만 사진
- comment: 한마디씩 해주는 거 ex) 슬픈 홍만이..
## 느낀점
그냥 공부하는 것보다 홍만이로 간단하게 공부하니까 재밌더라 너도 해봐 홍만
## 배운점
- Controller/Service/DTO/Interface 역할 구분
- GET/POST/PUT/DELETE 언제 쓰는지
- Swagger로 API 테스트하는 법
## 막힌점
- 파일 저장 안 해서 계속 에러남
- DTO랑 interface 이름 헷갈림
- 라우트 순서 잘못 둬서 검색 기능 안 됨
