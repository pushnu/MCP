# 양식 파일

앱에 포함하는 서류 양식이다. `form_templates`의 `code`·`version`으로만 경로를 만든다.

```
assets/templates/<code>/v<version>.docx
assets/templates/<code>/labels.json   { "<target_key>": "칸 이름" }
```

- `labels.json`의 키는 그 `code`의 `form_requirements.target_key` 중 하나여야 한다. 없는 칸 이름은 `field_types.label`을 쓴다.
- 앱 시작 때 DB의 모든 양식(이전 버전 포함)에 파일이 있는지, 칸 이름이 맞는지 검사하고 다르면 시작하지 않는다.
- 시연용 양식과 요구사항 자료는 아직 없다 (`docs/plan/03-open-issues.md` N-01).
