import { isClockTime, isRealDate, isTimeZone, zonedToUtc } from "../calendar/time.js";
import type { Evidence } from "../calendar/envelopes.js";
import { DOC_TYPES } from "../document-vault/dto/document-metadata.dto.js";
import { PROFILE_KEYS } from "../profile/dto/find-fields.query.js";

/** 보낸 블록(가림 처리 후) */
export interface SentBlock {
  blockId: string;
  text: string;
}

export type EventKind = "DEADLINE" | "EVENT" | "REMINDER";
export type EventChange = "NEW" | "CHANGED" | "CANCELLED";
export type ConfirmationReason = "TIME_MISSING" | "TIMEZONE_UNCLEAR" | "DATE_AMBIGUOUS" | "EVIDENCE_WEAK";

export interface ValidInfoRequirement {
  key: string | null;
  label: string;
  required: boolean;
  evidence: Evidence;
}

export interface ValidDocumentRequirement {
  name: string;
  docType: string;
  required: boolean;
  evidence: Evidence;
}

export interface ValidEvent {
  kind: EventKind;
  change: EventChange;
  title: string;
  /** 실제 날짜일 때만 */
  date: string | null;
  location: string | null;
  evidence: Evidence;
  /** 정해진 시각. 정하지 못하면 모두 null */
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  /** 이전 시작 시각(변경·취소 안내의 짝 찾기용) */
  previousStartUtc: number | null;
  reasons: ConfirmationReason[];
  /** 시각을 정하지 못했을 때 description 첫 줄 */
  description: string | null;
}

export interface Uncertainty {
  target: string;
  reason: string;
}

export interface ValidatedAnalysis {
  summary: string | null;
  infoRequirements: ValidInfoRequirement[];
  documentRequirements: ValidDocumentRequirement[];
  events: ValidEvent[];
  uncertainties: Uncertainty[];
}

/** 응답 구조·열거값·길이가 틀렸다. 분석은 FAILED(AI_RESPONSE_INVALID)가 된다. */
export class AnalysisResultInvalid extends Error {
  constructor(where: string) {
    super(`invalid analysis result at ${where}`);
  }
}

const KINDS = ["DEADLINE", "EVENT", "REMINDER"] as const;
const CHANGES = ["NEW", "CHANGED", "CANCELLED"] as const;
const DOCUMENT_TYPES = [...DOC_TYPES, "TEMPLATE_FORM"] as const;
const INFO_KEYS = PROFILE_KEYS.filter((k) => k !== "CUSTOM");
const MAX_ITEMS = 50;
/** EVENT에 끝 시각이 없을 때 쓰는 길이(임의 값) */
export const DEFAULT_EVENT_SECONDS = 60 * 60;
/** DEADLINE·REMINDER는 [t, t+60초)로 저장한다(01 설계 7장). */
export const POINT_EVENT_SECONDS = 60;
export const EVIDENCE_NOT_FOUND = "근거 인용문을 원문에서 찾지 못했습니다.";

type Obj = Record<string, unknown>;

function obj(v: unknown, at: string): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new AnalysisResultInvalid(at);
  return v as Obj;
}
function arr(v: unknown, at: string): unknown[] {
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw new AnalysisResultInvalid(at);
  return v;
}
function str(v: unknown, max: number, at: string): string {
  if (typeof v !== "string" || v.length === 0 || v.length > max) throw new AnalysisResultInvalid(at);
  return v.normalize("NFC");
}
function optStr(v: unknown, max: number, at: string): string | null {
  return v === null || v === undefined ? null : str(v, max, at);
}
function bool(v: unknown, at: string): boolean {
  if (typeof v !== "boolean") throw new AnalysisResultInvalid(at);
  return v;
}
function oneOf<T extends string>(v: unknown, values: readonly T[], at: string): T {
  if (typeof v !== "string" || !values.includes(v as T)) throw new AnalysisResultInvalid(at);
  return v as T;
}
function evidence(v: unknown, at: string): Evidence {
  const o = obj(v, at);
  return { blockId: str(o.blockId, 16, `${at}.blockId`), quote: str(o.quote, 1000, `${at}.quote`) };
}

/**
 * C-04: AI 응답을 검증한다. 응답의 다른 필드(approved 등)는 읽지 않는다.
 * - 구조·열거값·길이가 틀리면 AnalysisResultInvalid
 * - 근거 blockId가 보낸 블록이 아니거나 인용문이 그 블록에 없으면 그 항목을 버리고 uncertainties에 남긴다
 * - 날짜·시각을 정하지 못하면 시각을 만들지 않고 확인 사유를 단다
 */
export function validateAnalysisResult(raw: unknown, sent: SentBlock[], timeZone: string): ValidatedAnalysis {
  const root = obj(raw, "root");
  const blocks = new Map(sent.map((b) => [b.blockId, b.text.normalize("NFC")]));
  const found = (e: Evidence): boolean => blocks.get(e.blockId)?.includes(e.quote) ?? false;
  const uncertainties: Uncertainty[] = [];
  const drop = (target: string) => uncertainties.push({ target, reason: EVIDENCE_NOT_FOUND });

  const summary = optStr(root.summary, 2000, "summary");

  const infoRequirements: ValidInfoRequirement[] = [];
  arr(root.infoRequirements, "infoRequirements").forEach((v, i) => {
    const at = `infoRequirements[${i}]`;
    const o = obj(v, at);
    const item = {
      key: o.key === null || o.key === undefined ? null : oneOf(o.key, INFO_KEYS, `${at}.key`),
      label: str(o.label, 200, `${at}.label`),
      required: bool(o.required, `${at}.required`),
      evidence: evidence(o.evidence, `${at}.evidence`),
    };
    if (found(item.evidence)) infoRequirements.push(item);
    else drop(item.label);
  });

  const documentRequirements: ValidDocumentRequirement[] = [];
  arr(root.documentRequirements, "documentRequirements").forEach((v, i) => {
    const at = `documentRequirements[${i}]`;
    const o = obj(v, at);
    const item = {
      name: str(o.name, 200, `${at}.name`),
      docType: oneOf(o.docType, DOCUMENT_TYPES, `${at}.docType`),
      required: bool(o.required, `${at}.required`),
      evidence: evidence(o.evidence, `${at}.evidence`),
    };
    if (found(item.evidence)) documentRequirements.push(item);
    else drop(item.name);
  });

  const events: ValidEvent[] = [];
  arr(root.events, "events").forEach((v, i) => {
    const at = `events[${i}]`;
    const o = obj(v, at);
    const kind = oneOf(o.kind, KINDS, `${at}.kind`);
    const change = oneOf(o.change, CHANGES, `${at}.change`);
    const title = str(o.title, 200, `${at}.title`);
    const date = optStr(o.date, 40, `${at}.date`);
    const startTime = optStr(o.startTime, 20, `${at}.startTime`);
    const endTime = optStr(o.endTime, 20, `${at}.endTime`);
    const zone = optStr(o.timeZone, 64, `${at}.timeZone`);
    const previousDate = optStr(o.previousDate, 40, `${at}.previousDate`);
    const previousStartTime = optStr(o.previousStartTime, 20, `${at}.previousStartTime`);
    const location = optStr(o.location, 300, `${at}.location`);
    const timeText = o.timeText === "" ? null : optStr(o.timeText, 200, `${at}.timeText`);
    const ev = evidence(o.evidence, `${at}.evidence`);
    if (!found(ev)) {
      drop(title);
      return;
    }

    const reasons: ConfirmationReason[] = [];
    let tz = timeZone;
    if (zone !== null) {
      if (isTimeZone(zone)) tz = zone;
      else reasons.push("TIMEZONE_UNCLEAR");
    }
    const realDate = date !== null && isRealDate(date) ? date : null;
    let startUtc: number | null = null;
    let endUtc: number | null = null;
    if (realDate === null) reasons.unshift("DATE_AMBIGUOUS");
    else if (startTime === null || !isClockTime(startTime)) reasons.unshift("TIME_MISSING");
    else {
      startUtc = zonedToUtc(realDate, startTime, tz);
      if (kind !== "EVENT") endUtc = startUtc + POINT_EVENT_SECONDS;
      else if (endTime !== null && isClockTime(endTime)) {
        endUtc = zonedToUtc(realDate, endTime, tz);
        // 끝이 시작보다 이르면 자정을 넘긴 일정으로 본다.
        if (endUtc <= startUtc) endUtc += 24 * 60 * 60;
      } else endUtc = startUtc + DEFAULT_EVENT_SECONDS;
    }
    const previousStartUtc =
      previousDate !== null && previousStartTime !== null && isRealDate(previousDate) && isClockTime(previousStartTime)
        ? zonedToUtc(previousDate, previousStartTime, tz)
        : null;
    // 원문 시각 표기도 근거 블록에 있는 글일 때만 남긴다.
    const description =
      startUtc === null && timeText !== null && blocks.get(ev.blockId)!.includes(timeText)
        ? `원문 시각: ${timeText}`
        : null;

    events.push({
      kind,
      change,
      title,
      date: realDate,
      location,
      evidence: ev,
      startUtc,
      endUtc,
      timeZone: startUtc === null ? null : tz,
      previousStartUtc,
      reasons,
      description,
    });
  });

  arr(root.uncertainties, "uncertainties").forEach((v, i) => {
    const o = obj(v, `uncertainties[${i}]`);
    uncertainties.push({
      target: str(o.target, 200, `uncertainties[${i}].target`),
      reason: str(o.reason, 500, `uncertainties[${i}].reason`),
    });
  });

  return { summary, infoRequirements, documentRequirements, events, uncertainties };
}
