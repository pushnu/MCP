import { createHash } from "node:crypto";
import { ApiError } from "./api-error.js";

const fp = (filter: unknown) => createHash("sha256").update(JSON.stringify(filter)).digest("base64url").slice(0, 16);

/** keys: 마지막 행의 정렬 값들. filter: limit·cursor를 뺀 조회 조건. */
export const encodeCursor = (keys: (string | number)[], filter: unknown): string =>
  Buffer.from(JSON.stringify([fp(filter), ...keys])).toString("base64url");

export function decodeCursor(cursor: string, filter: unknown, types: ("string" | "number")[]): (string | number)[] {
  const bad = () => new ApiError(400, "VALIDATION_ERROR", "커서를 확인해 주세요.", { fields: ["cursor"] });
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw bad();
  }
  if (!Array.isArray(raw) || raw.length !== types.length + 1 || raw[0] !== fp(filter)) throw bad();
  const keys = raw.slice(1) as (string | number)[];
  if (keys.some((k, i) => typeof k !== types[i] || (typeof k === "number" && !Number.isSafeInteger(k)))) throw bad();
  return keys;
}
