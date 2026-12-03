# 코드 컨벤션

팀원끼리 코드를 함께 보므로 같은 모양으로 쓴다. 대부분은 도구가 맞춰 준다.

| 규칙 | 예 | 지키는 방법 |
| --- | --- | --- |
| 문자열은 쌍따옴표 | `"hello"` | Prettier (`singleQuote: false`) |
| 문장 끝에 세미콜론 | `const a = 1;` | Prettier (`semi: true`) |
| 함수·변수 이름은 camelCase | `findCandidates`, `dueAt` | 리뷰 |
| 클래스·생성자 이름은 첫 글자 대문자 | `CandidateService` | 리뷰 |
| 한 줄에 한 문장 | | Prettier |
| 주석은 설명하는 구문과 같은 들여쓰기 | 아래 예 | Prettier |
| 연산자 사이에 공백 | `a + b + c` (O), `a+b+c` (X) | Prettier |
| 콤마 뒤에 공백 | `[1, 2, 3]` (O), `[1,2,3]` (X) | Prettier |

```ts
function someFunction() {
  // statement에 관한 주석
  statement();
}
```

- 저장할 때 자동으로 맞추려면 VS Code에서 Prettier 확장을 설치한다(`.vscode/extensions.json`에 추천으로 들어 있다).
- 직접 맞추려면 `npm run format`, 검사만 하려면 `npm run lint`.
- DB 표·열 이름은 SQL 원본을 따라 snake_case다(`due_at`). TypeScript로 옮길 때 camelCase로 바꾼다.

참고: https://ui.toast.com/fe-guide/ko_CODING-CONVENTION
