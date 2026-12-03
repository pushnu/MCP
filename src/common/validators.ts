import { plainToInstance } from "class-transformer";
import { registerDecorator, validateSync } from "class-validator";
import { ApiError } from "./api-error.js";

const isDateOnly = (v: unknown): boolean => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** 실제로 있는 날짜의 YYYY-MM-DD. DB는 날짜 형식을 검사하지 않으므로 앱에서 반드시 검사한다. */
export const IsDateOnly = () => (target: object, propertyName: string) =>
  registerDecorator({
    name: "isDateOnly",
    target: target.constructor,
    propertyName,
    validator: { validate: isDateOnly, defaultMessage: () => `${propertyName} must be YYYY-MM-DD` },
  });

/** multipart 안의 JSON, E-01의 target, F-02의 쿼리처럼 ValidationPipe 밖의 값을 검증한다. */
export function validateInto<T extends object>(cls: new () => T, value: unknown): T {
  const bad = (fields: string[]) => new ApiError(400, "VALIDATION_ERROR", "요청 값을 확인해 주세요.", { fields });
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad([]);
  const obj = plainToInstance(cls, value);
  const errors = validateSync(obj, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
  if (errors.length) throw bad(errors.map((e) => e.property));
  return obj;
}
