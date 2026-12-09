import { Injectable } from "@nestjs/common";
import type { ProfileKey } from "../profile/dto/find-fields.query.js";

export type RedactionType = "NAME" | "PHONE" | "EMAIL" | "ADDRESS" | "ACCOUNT_NUMBER" | "ID_NUMBER";

/** 명세의 redactions[] 순서 */
const TYPE_ORDER: RedactionType[] = ["NAME", "PHONE", "EMAIL", "ADDRESS", "ACCOUNT_NUMBER", "ID_NUMBER"];

export interface Block {
  blockId: string;
  text: string;
}

/** 보관함에 저장된 값 하나 */
export interface KnownValue {
  key: ProfileKey;
  value: string;
}

/** 보관함 항목 중 가리는 키와 그 종류·표시. 나머지 키(학교·전공·생년월일·직접 입력)는 명세의 종류에 없어 가리지 않는다. */
const KNOWN_KEYS: Partial<Record<ProfileKey, { type: RedactionType; label: string }>> = {
  NAME: { type: "NAME", label: "[이름]" },
  PHONE: { type: "PHONE", label: "[전화번호]" },
  EMAIL: { type: "EMAIL", label: "[이메일]" },
  ADDRESS: { type: "ADDRESS", label: "[주소]" },
  BANK_ACCOUNT: { type: "ACCOUNT_NUMBER", label: "[계좌번호]" },
  STUDENT_ID: { type: "ID_NUMBER", label: "[학번]" },
};

/** 보관함에 없어도 형태로 가리는 값. 위에서부터 차례로 바꾼다. */
const PATTERNS: { type: RedactionType; label: string; regex: RegExp; accept?: (match: string) => boolean }[] = [
  // 주민등록번호: 생년월일 6자리(월 01~12, 일 01~31) + 성별 자리 1~8 + 6자리
  {
    type: "ID_NUMBER",
    label: "[주민등록번호]",
    regex: /(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)/g,
    accept: (m) => {
      const month = Number(m.slice(2, 4));
      const day = Number(m.slice(4, 6));
      return month >= 1 && month <= 12 && day >= 1 && day <= 31;
    },
  },
  // 국내 전화번호: 0으로 시작하는 2~3자리 + 3~4자리 + 4자리
  { type: "PHONE", label: "[전화번호]", regex: /(?<![\d-])0\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}(?![\d-])/g },
  { type: "EMAIL", label: "[이메일]", regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  // 계좌번호: 하이픈으로 묶은 숫자 10~16자리, 또는 붙여 쓴 10~14자리. 날짜(8자리)는 걸리지 않는다.
  {
    type: "ACCOUNT_NUMBER",
    label: "[계좌번호]",
    regex: /(?<![\d-])\d{2,6}(?:-\d{2,6}){1,3}(?![\d-])|(?<!\d)\d{10,14}(?!\d)/g,
    accept: (m) => {
      const digits = m.replace(/-/g, "").length;
      return digits >= 10 && digits <= 16;
    },
  },
];

/** 이보다 짧은 보관함 값은 다른 낱말 속에서 잘못 걸리기 쉬워 정확 일치로 가리지 않는다. */
const MIN_KNOWN_LENGTH = 2;

/**
 * 외부 AI로 보내기 전에 개인정보를 가린다.
 * ① 보관함 값과 정확히 같은 문자열(긴 값부터) ② 전화·이메일·계좌번호·주민등록번호 형태.
 * 보관함에 없는 다른 사람의 이름·주소는 찾지 못하므로, 화면에서 사용자가 전송 본문을 직접 확인해야 한다.
 */
@Injectable()
export class Redactor {
  redact(blocks: Block[], known: KnownValue[]): { blocks: Block[]; redactions: { type: string; count: number }[] } {
    const counts = new Map<RedactionType, number>();
    const add = (type: RedactionType, n: number) => counts.set(type, (counts.get(type) ?? 0) + n);

    const dictionary = known
      .map((k) => ({ ...KNOWN_KEYS[k.key], value: k.value.normalize("NFC").trim() }))
      .filter((k): k is { type: RedactionType; label: string; value: string } => k.type !== undefined)
      .filter((k) => Array.from(k.value).length >= MIN_KNOWN_LENGTH)
      .sort((a, b) => b.value.length - a.value.length);

    const out = blocks.map((b) => {
      let text = b.text;
      for (const k of dictionary) {
        const parts = text.split(k.value);
        if (parts.length > 1) {
          add(k.type, parts.length - 1);
          text = parts.join(k.label);
        }
      }
      for (const p of PATTERNS) {
        text = text.replace(p.regex, (m) => {
          if (p.accept && !p.accept(m)) return m;
          add(p.type, 1);
          return p.label;
        });
      }
      return { blockId: b.blockId, text };
    });

    return {
      blocks: out,
      redactions: TYPE_ORDER.filter((type) => counts.has(type)).map((type) => ({ type, count: counts.get(type)! })),
    };
  }
}
