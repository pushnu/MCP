# 브랜치 규칙

## 전략

- 기본 브랜치는 **master 하나**다. master는 항상 `npm run check`가 통과하는 상태로 둔다.
- 작업은 최신 master에서 브랜치를 따서 하고, PR로 master에 합친다. master에 직접 push하지 않는다.
- PR 하나에는 기능 하나만 담는다.

## 이름

- 모두 소문자. 접두사 뒤에 `/`, 단어 사이에 `-`. 밑줄(`_`)은 쓰지 않는다.

| 접두사 | 용도 | 예 |
| --- | --- | --- |
| `feat/` | 기능 개발 (tasks의 기능 ID를 쓴다) | `feat/g-03`, `feat/a-01` |
| `fix/` | 버그 수정 | `fix/vault-unlock-retry` |
| `hotfix/` | 급한 수정 | `hotfix/session-guard` |
| `docs/` | 문서만 수정 | `docs/api-g-03` |
| `chore/` | 설정·패키지 | `chore/update-nest` |
| `exp/` | 실험 (합치지 않을 수 있음) | `exp/docx-library` |

```bash
git switch master
git pull
git switch -c feat/g-03
```

참고: https://itlab.tistory.com/m/153
