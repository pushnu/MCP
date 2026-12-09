/** 국내 전화번호: 0으로 시작, 구분자 '-'는 있어도 없어도 된다. 예: 010-1234-5678, 02-123-4567, 01012345678 */
const PHONE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;
/** 공백 없는 로컬 부분 @ 점이 하나 이상인 도메인 */
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isRealDate = (v: string): boolean => {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** B-02: PHONE·EMAIL·BIRTH_DATE는 형식을 검사한다. 나머지 키는 길이 검사(DTO)만 한다. */
export function validateFieldValue(key: string, value: string): boolean {
  switch (key) {
    case "PHONE":
      return PHONE.test(value);
    case "EMAIL":
      return value.length <= 254 && EMAIL.test(value);
    case "BIRTH_DATE":
      return isRealDate(value);
    default:
      return true;
  }
}
