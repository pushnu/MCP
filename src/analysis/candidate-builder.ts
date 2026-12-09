import { normalizeTitle } from "../calendar/envelopes.js";
import type { Uncertainty, ValidEvent } from "./analysis-result.validator.js";
import type { IngestItem } from "./candidate-ingest.service.js";
import type { ActiveEvent } from "./candidate.repository.js";

export interface MatchContext {
  /** 같은 Gmail 스레드의 출처에 연결된 활성 일정 */
  linkedEvents: ActiveEvent[];
  /** 시작 시각이 같은 활성 일정과 제목 */
  eventsStartingAt(utc: number): (ActiveEvent & { title: string })[];
}

export const CANCEL_NOT_MATCHED = "취소 안내와 짝지을 등록 일정을 찾지 못했습니다.";

/**
 * 검증한 일정을 후보로 바꾼다. 변경·취소 안내는 프로그램이 대상 일정을 찾는다(AI가 준 ID는 쓰지 않는다).
 * ① 같은 스레드의 출처에 연결된 활성 일정 중 종류가 같은 것 ② 없으면 정규화한 제목과 이전 시작 시각이 같은 활성 일정.
 * 정확히 1개일 때만 UPDATE·CANCEL. 아니면 변경은 EVIDENCE_WEAK인 CREATE, 취소는 uncertainties.
 */
export function buildCandidates(
  events: ValidEvent[],
  ctx: MatchContext,
): { items: IngestItem[]; uncertainties: Uncertainty[] } {
  const items: IngestItem[] = [];
  const uncertainties: Uncertainty[] = [];
  const seen = new Map<string, number>();

  for (const e of events) {
    // 종류·날짜·근거 블록이 같은 항목이 한 결과에 여러 개면 순번으로 나눈다.
    const base = `${e.kind}|${e.date ?? ""}|${e.evidence.blockId}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    const envelope = {
      title: e.title,
      location: e.location,
      description: e.description,
      evidence: [e.evidence],
      externalUid: null,
      excludeReason: null,
    };
    const item: IngestItem = {
      itemKey: `${base}|${nth}`,
      kind: e.kind,
      changeType: "CREATE",
      envelope,
      startUtc: e.startUtc,
      endUtc: e.endUtc,
      timeZone: e.timeZone,
      allDayStartOn: null,
      allDayEndOn: null,
      targetEventId: null,
      baseEventRevision: null,
      confirmationReasons: [...e.reasons],
    };

    if (e.change === "NEW") {
      items.push(item);
      continue;
    }
    const target = findTarget(e, ctx);
    if (e.change === "CHANGED") {
      if (target)
        items.push({ ...item, changeType: "UPDATE", targetEventId: target.id, baseEventRevision: target.revision });
      else items.push({ ...item, confirmationReasons: [...item.confirmationReasons, "EVIDENCE_WEAK"] });
      continue;
    }
    if (!target) {
      uncertainties.push({ target: e.title, reason: CANCEL_NOT_MATCHED });
      continue;
    }
    // 취소는 대상 일정의 시간을 그대로 쓴다.
    items.push({
      ...item,
      changeType: "CANCEL",
      startUtc: target.startUtc,
      endUtc: target.endUtc,
      timeZone: target.timeZone,
      allDayStartOn: target.allDayStartOn,
      allDayEndOn: target.allDayEndOn,
      targetEventId: target.id,
      baseEventRevision: target.revision,
      confirmationReasons: [],
    });
  }
  return { items, uncertainties };
}

function findTarget(e: ValidEvent, ctx: MatchContext): ActiveEvent | null {
  const sameThread = ctx.linkedEvents.filter((x) => x.kind === e.kind);
  if (sameThread.length > 0) return sameThread.length === 1 ? sameThread[0]! : null;
  if (e.previousStartUtc === null) return null;
  const title = normalizeTitle(e.title);
  const byTitle = ctx.eventsStartingAt(e.previousStartUtc).filter((x) => normalizeTitle(x.title) === title);
  return byTitle.length === 1 ? byTitle[0]! : null;
}
