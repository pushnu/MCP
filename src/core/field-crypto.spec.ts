import { randomBytes } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { FieldCrypto } from "./field-crypto.js";
import { KeyStore } from "./key-store.js";

describe("FieldCrypto", () => {
  const keys = new KeyStore();
  const crypto = new FieldCrypto(keys);
  const AAD = "personal_fields|PHONE|1|value";

  beforeEach(() => keys.open(randomBytes(32)));

  it("암호화한 값을 같은 AAD로 연다", () => {
    const blob = crypto.seal("010-0000-0000", AAD);
    expect(crypto.open(blob, AAD).toString("utf8")).toBe("010-0000-0000");
  });

  it("암호문을 한 바이트라도 바꾸면 422 INTEGRITY_FAILED", () => {
    const blob = crypto.seal("010-0000-0000", AAD);
    blob[blob.length - 1]! ^= 0xff;
    expect(() => crypto.open(blob, AAD)).toThrow(expect.objectContaining({ code: "INTEGRITY_FAILED" }));
  });

  it("다른 행·버전의 AAD로는 열리지 않는다", () => {
    const blob = crypto.seal("010-0000-0000", AAD);
    expect(() => crypto.open(blob, "personal_fields|PHONE|2|value")).toThrow(ApiError);
  });

  it("잠금 중에는 423 VAULT_LOCKED", () => {
    keys.close();
    expect(() => crypto.seal("x", AAD)).toThrow(expect.objectContaining({ code: "VAULT_LOCKED" }));
  });
});
