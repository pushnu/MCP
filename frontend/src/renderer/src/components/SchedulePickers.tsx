import { hasTimeParts, twoDigits, type DateParts, type TimeParts } from "./scheduleSelection";

const monthNumbers = Array.from({ length: 12 }, (_, index) => index + 1);
const minuteNumbers = Array.from({ length: 60 }, (_, index) => index);

function daysInMonth(year: string, month: string): number {
  return year && month ? new Date(Number(year), Number(month), 0).getDate() : 0;
}

function Choice({
  label,
  name,
  value,
  options,
  onChange,
  disabled = false,
  required = true
}: {
  label: string;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
}): React.JSX.Element {
  return (
    <select
      aria-label={label}
      required={required}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      <option value="">{name}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function DatePicker({
  value,
  onChange
}: {
  value: DateParts;
  onChange: (value: DateParts) => void;
}): React.JSX.Element {
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 10 }, (_, index) => currentYear + index);
  const days = Array.from(
    { length: daysInMonth(value.year, value.month) },
    (_, index) => index + 1
  );

  function updateDate(next: Partial<DateParts>): void {
    const updated = { ...value, ...next };
    if (Number(updated.day) > daysInMonth(updated.year, updated.month)) updated.day = "";
    onChange(updated);
  }

  return (
    <fieldset className="schedule-choice">
      <legend>날짜</legend>
      <div className="schedule-choice-group">
        <Choice
          label="연도"
          name="연도 선택"
          value={value.year}
          options={years.map((year) => ({ value: String(year), label: year + "년" }))}
          onChange={(year) => updateDate({ year })}
        />
        <Choice
          label="월"
          name="월 선택"
          value={value.month}
          options={monthNumbers.map((month) => ({ value: twoDigits(month), label: month + "월" }))}
          onChange={(month) => updateDate({ month })}
        />
        <Choice
          label="일"
          name="일 선택"
          value={value.day}
          disabled={days.length === 0}
          options={days.map((day) => ({ value: twoDigits(day), label: day + "일" }))}
          onChange={(day) => updateDate({ day })}
        />
      </div>
    </fieldset>
  );
}

export function TimePicker({
  label,
  value,
  onChange
}: {
  label: string;
  value: TimeParts;
  onChange: (value: TimeParts) => void;
}): React.JSX.Element {
  const hasTime = hasTimeParts(value);
  return (
    <fieldset className="schedule-choice">
      <legend>{label} (선택)</legend>
      <div className="schedule-choice-group">
        <Choice
          label={label + " 오전 또는 오후"}
          name="오전/오후"
          required={hasTime}
          value={value.period}
          options={[
            { value: "am", label: "오전" },
            { value: "pm", label: "오후" }
          ]}
          onChange={(period) => onChange({ ...value, period })}
        />
        <Choice
          label={label + " 시"}
          name="시 선택"
          required={hasTime}
          value={value.hour}
          options={monthNumbers.map((hour) => ({ value: String(hour), label: hour + "시" }))}
          onChange={(hour) => onChange({ ...value, hour })}
        />
        <Choice
          label={label + " 분"}
          name="분 선택"
          required={hasTime}
          value={value.minute}
          options={minuteNumbers.map((minute) => ({
            value: twoDigits(minute),
            label: twoDigits(minute) + "분"
          }))}
          onChange={(minute) => onChange({ ...value, minute })}
        />
      </div>
      {hasTime && (
        <button
          type="button"
          className="text-button"
          aria-label={label + " 지우기"}
          onClick={() => onChange({ period: "", hour: "", minute: "" })}
        >
          시간 지우기
        </button>
      )}
    </fieldset>
  );
}
