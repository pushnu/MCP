import { Transform } from "class-transformer";

/** 쿼리 문자열 'true'·'false'만 boolean으로 바꾼다. 나머지는 그대로 둬서 @IsBoolean()이 400을 내게 한다. */
export const QueryBoolean = () =>
  Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) =>
    obj[key] === "true" ? true : obj[key] === "false" ? false : obj[key],
  );
