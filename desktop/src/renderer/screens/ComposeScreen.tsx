import { useState } from "react";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { SaveChecklist, ScheduleFormCard } from "../components/ScheduleFormCard";
import { EMPTY_FORM, kstParts, type ScheduleForm } from "../lib/time";

/**
 * Figma "일정 · 직접 작성". 달력의 날짜를 누르면 연다.
 * 백엔드에는 직접 작성한 일정을 후보로 저장하는 API가 없다(API 명세 6장 '로컬 일정 직접 입력'은 이번 범위 밖).
 * 화면은 디자인대로 만들고 저장 버튼은 막아 둔다. API가 생기면 save를 연결한다.
 */
export function ComposeScreen({ date }: { date: string }) {
  const { go } = useApp();
  const p = kstParts(date);
  const [form, setForm] = useState<ScheduleForm>({ ...EMPTY_FORM, year: p.year, month: p.month, day: p.day });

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
        <Notice
          tone="info"
          message="직접 작성한 일정은 아직 저장할 수 없어요. 메일이나 Google Calendar에서 찾은 일정만 후보로 저장할 수 있어요."
        />
        <ScheduleFormCard
          heading="일정 직접 작성"
          description="날짜와 제목을 확인하고 후보로 저장해요."
          form={form}
          onChange={setForm}
          stretch
          actions={
            <>
              <Button onClick={() => go({ name: "schedule" })}>일정으로 돌아가기</Button>
              <Button variant="primary" style={{ minWidth: 224 }} disabled>
                일정 후보 저장
              </Button>
            </>
          }
        />
      </section>
    </>
  );
}
