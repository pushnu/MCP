import { useCallback, useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { deleteProfileField, listProfileFields, saveProfileFields } from "../api/endpoints";
import type { ProfileField } from "../api/types";
import {
  categoryLabel,
  PROFILE_CATEGORIES,
  PROFILE_KEYS,
  profileKeyOf,
  type ProfileCategory,
  type ProfileKey,
} from "../lib/labels";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { Notice } from "./Notice";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** 개인정보 항목 수정 칸. 기존 항목이면 fieldId·revision이 있다. */
export interface FieldForm {
  fieldId: string | null;
  revision: number | null;
  key: ProfileKey;
  label: string;
  category: ProfileCategory;
  value: string;
  validUntil: string;
}

/** 칸을 B-02 항목 하나로. 맞지 않으면 화면에 보일 문구 */
export function fieldItem(f: FieldForm) {
  const value = f.value.trim();
  if (value === "") return { ok: false as const, message: "값을 입력해 주세요." };
  if (value.length > 1000) return { ok: false as const, message: "값은 1,000자까지 쓸 수 있어요." };
  const label = f.label.trim();
  if (f.key === "CUSTOM" && (label === "" || label.length > 50)) {
    return { ok: false as const, message: "항목 이름을 50자 안으로 입력해 주세요." };
  }
  if (f.validUntil !== "" && !DATE_ONLY.test(f.validUntil)) {
    return { ok: false as const, message: "유효기간 날짜를 확인해 주세요." };
  }
  return {
    ok: true as const,
    item: {
      fieldId: f.fieldId,
      key: f.key,
      label: f.key === "CUSTOM" ? label : null,
      category: f.key === "CUSTOM" ? f.category : (profileKeyOf(f.key)?.category ?? "ETC"),
      value,
      validUntil: f.validUntil === "" ? null : f.validUntil,
      revision: f.revision,
    },
  };
}

/**
 * 내 자료 · 개인정보 항목(B-01~B-03). Figma에 없는 화면이라 "보관한 파일" 카드와 같은 모양으로 둔다.
 * 값은 기본으로 가려서 받고(B-01 reveal=false), "보기"를 누른 항목만 원문을 받아 화면 메모리에 둔다.
 */
export function ProfileCard() {
  const [fields, setFields] = useState<ProfileField[] | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<FieldForm | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listProfileFields();
      setFields(r.items);
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 원문 하나를 받는다. 같은 키(CUSTOM 등)의 다른 항목은 쓰지 않는다. */
  async function original(f: ProfileField): Promise<string | null> {
    const r = await listProfileFields(true, [f.key]);
    return r.items.find((x) => x.fieldId === f.fieldId)?.value ?? null;
  }

  async function toggle(f: ProfileField) {
    setError(null);
    if (f.fieldId in revealed) {
      const { [f.fieldId]: _, ...rest } = revealed;
      return setRevealed(rest);
    }
    try {
      const value = await original(f);
      if (value !== null) setRevealed({ ...revealed, [f.fieldId]: value });
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function startEdit(f: ProfileField) {
    setError(null);
    try {
      const value = await original(f);
      setEditing({
        fieldId: f.fieldId,
        revision: f.revision,
        key: (profileKeyOf(f.key)?.key ?? "CUSTOM") as ProfileKey,
        label: f.label,
        category: f.category as ProfileCategory,
        value: value ?? "",
        validUntil: f.validUntil ?? "",
      });
    } catch (e) {
      setError(messageOf(e));
    }
  }

  function startAdd() {
    const used = new Set(fields?.map((f) => f.key));
    const first = PROFILE_KEYS.find((k) => k.key === "CUSTOM" || !used.has(k.key))!;
    setEditing({
      fieldId: null,
      revision: null,
      key: first.key,
      label: "",
      category: first.category,
      value: "",
      validUntil: "",
    });
  }

  async function save(form: FieldForm): Promise<string | null> {
    const r = fieldItem(form);
    if (!r.ok) return r.message;
    try {
      const saved = await saveProfileFields([r.item]);
      const result = saved.items[0]?.result;
      setInfo(result === "UNCHANGED" ? "바뀐 내용이 없어요." : "개인정보를 암호화해 저장했어요.");
      setEditing(null);
      setRevealed({});
      await load();
      return null;
    } catch (e) {
      return messageOf(e);
    }
  }

  async function remove(f: ProfileField) {
    setError(null);
    try {
      await deleteProfileField(f.fieldId, f.revision);
      setConfirming(null);
      setInfo(`${f.label} 항목을 삭제했어요.`);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const usedKeys = new Set(fields?.map((f) => f.key));

  return (
    <section className="card" aria-label="개인정보 항목">
      <div className="row">
        <div className="row-info">
          <h2 className="card-title">개인정보 항목</h2>
          <p className="card-desc">서류에 채울 정보예요. 값은 이 PC에 암호화해 보관하고 기본으로 가려서 보여줘요.</p>
        </div>
        <Button onClick={startAdd}>항목 추가</Button>
      </div>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      {fields !== null && fields.length === 0 && (
        <>
          <div className="divider" />
          <p className="empty">저장한 개인정보가 없어요. 항목 추가를 눌러 이름·연락처 등을 넣어 보세요.</p>
        </>
      )}
      {fields?.map((f) => (
        <div key={f.fieldId}>
          <div className="divider" />
          <div className="row file-row">
            <div className="row-info">
              <p className="row-title">{f.label}</p>
              <p className="row-sub">
                {revealed[f.fieldId] ?? f.value} · {categoryLabel(f.category)}
                {f.validUntil !== null && ` · ${f.validUntil}까지`}
              </p>
            </div>
            {confirming === f.fieldId ? (
              <div className="actions">
                <span className="confirm-text">삭제하면 되돌릴 수 없어요.</span>
                <Button onClick={() => setConfirming(null)}>취소</Button>
                <Button variant="danger" onClick={() => void remove(f)}>
                  삭제 확인
                </Button>
              </div>
            ) : (
              <div className="actions">
                <Button onClick={() => void toggle(f)}>{f.fieldId in revealed ? "가리기" : "보기"}</Button>
                <Button onClick={() => void startEdit(f)}>수정</Button>
                <Button variant="danger" onClick={() => setConfirming(f.fieldId)}>
                  삭제
                </Button>
              </div>
            )}
          </div>
        </div>
      ))}
      {editing !== null && (
        <FieldEditor initial={editing} usedKeys={usedKeys} onSave={save} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function FieldEditor({
  initial,
  usedKeys,
  onSave,
  onClose,
}: {
  initial: FieldForm;
  usedKeys: Set<string>;
  onSave: (f: FieldForm) => Promise<string | null>;
  onClose: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = initial.fieldId === null;
  const set = (patch: Partial<FieldForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit() {
    setBusy(true);
    setError(await onSave(form));
    setBusy(false);
  }

  return (
    <Modal title={isNew ? "개인정보 항목 추가" : `${initial.label} 수정`} onClose={onClose} closeLabel="취소">
      <div className="form">
        {isNew && (
          <label className="field">
            <span className="field-label">항목</span>
            <select
              className="select"
              value={form.key}
              onChange={(e) => {
                const k = profileKeyOf(e.target.value)!;
                set({ key: k.key, category: k.category });
              }}
            >
              {PROFILE_KEYS.filter((k) => k.key === "CUSTOM" || !usedKeys.has(k.key)).map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {form.key === "CUSTOM" && (
          <div className="inline-fields">
            <label className="field">
              <span className="field-label">항목 이름</span>
              <input
                className="input"
                value={form.label}
                maxLength={50}
                onChange={(e) => set({ label: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">분류</span>
              <select
                className="select"
                value={form.category}
                onChange={(e) => set({ category: e.target.value as ProfileCategory })}
              >
                {PROFILE_CATEGORIES.map((c) => (
                  <option key={c.category} value={c.category}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <label className="field">
          <span className="field-label">값</span>
          <input
            className="input"
            value={form.value}
            maxLength={1000}
            autoComplete="off"
            onChange={(e) => set({ value: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">유효기간 (선택)</span>
          <input
            className="input"
            type="date"
            value={form.validUntil}
            onChange={(e) => set({ validUntil: e.target.value })}
          />
        </label>
      </div>
      <Notice message={error} />
      <div className="form-actions">
        <Button variant="primary" onClick={() => void submit()} disabled={busy}>
          암호화해 저장
        </Button>
      </div>
    </Modal>
  );
}
