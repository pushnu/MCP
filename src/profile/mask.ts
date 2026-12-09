import type { ProfileKey } from "./dto/find-fields.query.js";

const stars = (n: number): string => "*".repeat(Math.max(n, 1));
/** 한글·이모지도 한 글자로 센다. */
const chars = (s: string): string[] => Array.from(s);

/** 첫 글자만 남긴다. */
function keepFirst(c: string[]): string {
  return c[0] + stars(c.length - 1);
}

/** 이름: 첫·끝 글자만 남긴다. 김로비 → 김*비 */
function maskName(c: string[]): string {
  return c[0] + stars(c.length - 2) + c[c.length - 1];
}

/** 전화: 가운데를 가린다. 010-1234-5678 → 010-****-5678 */
function maskPhone(value: string, c: string[]): string {
  const parts = value.split("-");
  if (parts.length === 3 && parts.every((p) => p.length > 0))
    return `${parts[0]}-${stars(parts[1]!.length)}-${parts[2]}`;
  if (c.length < 8) return keepFirst(c);
  return c.slice(0, 3).join("") + stars(c.length - 7) + c.slice(-4).join("");
}

/** 이메일: 앞 두 글자만 남긴다. roby@example.com → ro**@example.com */
function maskEmail(value: string, c: string[]): string {
  const at = value.lastIndexOf("@");
  if (at <= 0) return keepFirst(c);
  const local = chars(value.slice(0, at));
  const masked = local.length <= 2 ? stars(local.length) : local.slice(0, 2).join("") + stars(local.length - 2);
  return masked + value.slice(at);
}

/** 계좌번호: 끝 네 자리만 남긴다. 구분자(-, 공백)는 그대로 둔다. 123-456-789012 → ***-***-**9012 */
function maskAccount(c: string[]): string {
  const isSep = (ch: string): boolean => ch === "-" || ch === " ";
  const total = c.filter((ch) => !isSep(ch)).length;
  // 네 자리 이하면 남길 것이 원문 전체이므로 모두 가린다.
  let keep = total > 4 ? 4 : 0;
  const out = [...c];
  for (let i = out.length - 1; i >= 0; i--) {
    if (isSep(out[i]!)) continue;
    if (keep > 0) keep--;
    else out[i] = "*";
  }
  return out.join("");
}

/**
 * 화면 기본 표시용 마스킹. 어떤 값도 원문 전체가 그대로 나오지 않는다.
 * 두 글자 이하는 전부 가린다.
 */
export function maskValue(key: ProfileKey, value: string): string {
  const c = chars(value);
  if (c.length <= 2) return stars(c.length);
  switch (key) {
    case "NAME":
      return maskName(c);
    case "PHONE":
      return maskPhone(value, c);
    case "EMAIL":
      return maskEmail(value, c);
    case "BANK_ACCOUNT":
      return maskAccount(c);
    default:
      return keepFirst(c);
  }
}
