import { useState, type ReactNode } from "react";
import { daysInMonth, hasDate, hasStartTime, type AmPm, type ScheduleForm } from "../lib/time";

interface Props {
  heading: string;
  description: string;
  form: ScheduleForm;
  onChange: (form: ScheduleForm) => void;
  disabled?: boolean;
  /** 카드 아래 버튼 줄. 없으면 두지 않는다(창 아래 버튼을 쓰는 경우). */
  actions?: ReactNode;
  /** 버튼 줄을 카드 맨 아래에 붙인다(직접 작성 화면). */
  stretch?: boolean;
  children?: ReactNode;
}

const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MONTHS = HOURS;

/** Figma "일정 입력": 제목 · 날짜(연·월·일) · 시작/종료 시간(오전/오후·시·분) · 장소. */
export function ScheduleFormCard({
  heading,
  description,
  form,
  onChange,
  disabled,
  actions,
  stretch,
  children,
}: Props) {
  const [thisYear] = useState(() => new Date().getFullYear());
  const baseYear = form.year ?? thisYear;
  const years = Array.from(new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, baseYear])).sort(
    (a, b) => a - b,
  );
  const days = form.year !== null && form.month !== null ? daysInMonth(form.year, form.month) : 31;
  const set = (patch: Partial<ScheduleForm>) => onChange({ ...form, ...patch });

  return (
    <div className="card" style={stretch ? { flex: "1 1 auto" } : undefined}>
      <h2 className="mail-subject">{heading}</h2>
      <p className="card-desc">{description}</p>
      {children}
      <div className="divider" />
      <fieldset className="form" disabled={disabled} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="field">
          <span className="field-label">일정 제목</span>
          <input
            className="input"
            value={form.title}
            maxLength={200}
            onChange={(e) => set({ title: e.target.value })}
          />
        </label>
        <div className="field">
          <span className="field-label">날짜</span>
          <div className="inline-fields">
            <NumberSelect
              label="연도"
              placeholder="연도 선택"
              value={form.year}
              options={years}
              format={(y) => `${y}년`}
              onChange={(year) => set({ year })}
            />
            <NumberSelect
              label="월"
              placeholder="월 선택"
              value={form.month}
              options={MONTHS}
              format={(m) => `${m}월`}
              onChange={(month) => set({ month })}
            />
            <NumberSelect
              label="일"
              placeholder="일 선택"
              value={form.day !== null && form.day <= days ? form.day : null}
              options={Array.from({ length: days }, (_, i) => i + 1)}
              format={(d) => `${d}일`}
              onChange={(day) => set({ day })}
            />
          </div>
        </div>
        <div className="time-fields">
          <TimeFields
            label="시작 시간 (선택)"
            ampm={form.startAmPm}
            hour={form.startHour}
            minute={form.startMinute}
            onChange={(v) => set({ startAmPm: v.ampm, startHour: v.hour, startMinute: v.minute })}
          />
          <TimeFields
            label="종료 시간 (선택)"
            ampm={form.endAmPm}
            hour={form.endHour}
            minute={form.endMinute}
            onChange={(v) => set({ endAmPm: v.ampm, endHour: v.hour, endMinute: v.minute })}
          />
        </div>
        <label className="field">
          <span className="field-label">장소 (선택)</span>
          <input
            className="input"
            value={form.location}
            maxLength={200}
            onChange={(e) => set({ location: e.target.value })}
          />
        </label>
      </fieldset>
      {stretch && <div style={{ flex: "1 1 auto" }} />}
      {actions != null && (
        <>
          <div className="divider" />
          <div className="form-actions">{actions}</div>
        </>
      )}
    </div>
  );
}

function TimeFields(props: {
  label: string;
  ampm: AmPm;
  hour: number | null;
  minute: number | null;
  onChange: (v: { ampm: AmPm; hour: number | null; minute: number | null }) => void;
}) {
  const { ampm, hour, minute, onChange } = props;
  const minutes = minute !== null && !MINUTES.includes(minute) ? [...MINUTES, minute].sort((a, b) => a - b) : MINUTES;
  return (
    <div className="field">
      <span className="field-label">{props.label}</span>
      <div className="inline-fields tight">
        <select
          className={ampm === "" ? "select is-empty" : "select"}
          aria-label={`${props.label} 오전/오후`}
          value={ampm}
          onChange={(e) => onChange({ ampm: e.target.value as AmPm, hour, minute })}
        >
          <option value="">오전/오후</option>
          <option value="AM">오전</option>
          <option value="PM">오후</option>
        </select>
        <NumberSelect
          label={`${props.label} 시`}
          placeholder="시 선택"
          value={hour}
          options={HOURS}
          format={(h) => `${h}시`}
          onChange={(h) => onChange({ ampm, hour: h, minute })}
        />
        <NumberSelect
          label={`${props.label} 분`}
          placeholder="분 선택"
          value={minute}
          options={minutes}
          format={(m) => `${String(m).padStart(2, "0")}분`}
          onChange={(m) => onChange({ ampm, hour, minute: m })}
        />
      </div>
    </div>
  );
}

function NumberSelect(props: {
  label: string;
  placeholder: string;
  value: number | null;
  options: number[];
  format: (n: number) => string;
  onChange: (n: number | null) => void;
}) {
  return (
    <select
      className={props.value === null ? "select is-empty" : "select"}
      aria-label={props.label}
      value={props.value === null ? "" : String(props.value)}
      onChange={(e) => props.onChange(e.target.value === "" ? null : Number(e.target.value))}
    >
      <option value="">{props.placeholder}</option>
      {props.options.map((n) => (
        <option key={n} value={n}>
          {props.format(n)}
        </option>
      ))}
    </select>
  );
}

/** Figma "저장 전 확인": 제목·날짜·시간을 채웠는지 보여준다. */
export function SaveChecklist({ form, compact }: { form: ScheduleForm; compact?: boolean }) {
  const titleOk = form.title.trim() !== "";
  return (
    <div className={compact ? "check-list compact" : "check-list"}>
      <div className="check-row">
        <span>일정 제목</span>
        <span className={titleOk ? `badge${compact ? " badge-ok" : ""}` : "badge badge-muted"}>
          {titleOk ? "확인됨" : "입력 필요"}
        </span>
      </div>
      <div className="check-row">
        <span>날짜</span>
        <span className={hasDate(form) ? `badge${compact ? " badge-ok" : ""}` : "badge badge-muted"}>
          {hasDate(form) ? "확인됨" : "선택 필요"}
        </span>
      </div>
      <div className="check-row">
        <span>시작·종료 시간 (선택)</span>
        <span
          className={
            hasStartTime(form) ? `badge${compact ? " badge-ok" : ""}` : `badge ${compact ? "badge-ok" : "badge-muted"}`
          }
        >
          {hasStartTime(form) ? "확인됨" : "시간 미정"}
        </span>
      </div>
    </div>
  );
}
