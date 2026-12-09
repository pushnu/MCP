import { useState } from "react";
import { messageOf } from "../api/client";
import { createCandidate, TIME_ZONE } from "../api/endpoints";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { SaveChecklist, ScheduleFormCard } from "../components/ScheduleFormCard";
import { EMPTY_FORM, kstParts, scheduleBody, type ScheduleForm } from "../lib/time";

/**
 * Figma "일정 · 직접 작성". 달력의 날짜를 누르면 연다.
 * 저장하면 G-07로 일정 후보를 만들고 달력으로 돌아간다. Google Calendar에 넣는 것은 다른 후보처럼 승인 뒤다.
 */
export function ComposeScreen({ date }: { date: string }) {
  const { go, markSaved } = useApp();
  const p = kstParts(date);
  const [form, setForm] = useState<ScheduleForm>({ ...EMPTY_FORM, year: p.year, month: p.month, day: p.day });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const r = scheduleBody(form);
    if (!r.ok) return setError(r.message);
    setBusy(true);
    setError(null);
    try {
      const created = await createCandidate({ ...r.body, kind: "EVENT", timeZone: TIME_ZONE });
      markSaved(created.candidateId);
      go({ name: "schedule" });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="split-list" aria-label="달력 작성 정보">
        <h1 className="split-title-sm">달력</h1>
        <div className="card">
          <p className="card-title-sm">저장 전 확인</p>
          <SaveChecklist form={form} compact />
        </div>
      </section>
      <section className="split-main" aria-label="일정 후보 검토">
        <div className="split-caption">
          <span>일정 후보 검토</span>
          <small>달력에서 직접 작성</small>
        </div>
        <Notice message={error} />
        <ScheduleFormCard
          heading="일정 직접 작성"
          description="날짜와 제목을 확인하고 후보로 저장해요."
          form={form}
          onChange={setForm}
          stretch
          actions={
            <>
              <Button onClick={() => go({ name: "schedule" })}>일정으로 돌아가기</Button>
              <Button variant="primary" style={{ minWidth: 224 }} disabled={busy} onClick={() => void save()}>
                일정 후보 저장
              </Button>
            </>
          }
        />
      </section>
    </>
  );
}
