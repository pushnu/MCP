import { randomBytes, randomUUID } from "node:crypto";
import { DEFAULT_SCRYPT, VaultCrypto, type ScryptParams } from "./vault-crypto.js";

// 단위 시험은 빠른 값으로 돌린다. 실제 값(N=2^17)은 아래 한 시험과 HTTP 시험이 쓴다.
const FAST: ScryptParams = { n: 2 ** 10, r: 8, p: 1 };

describe("VaultCrypto", () => {
  const crypto = new VaultCrypto();
  const salt = randomBytes(16);

  describe("deriveKek", () => {
    it("같은 입력이면 같은 32바이트 키를 만든다", async () => {
      const a = await crypto.deriveKek("roby-demo-password", salt, FAST);
      const b = await crypto.deriveKek("roby-demo-password", salt, FAST);
      expect(a).toHaveLength(32);
      expect(a.equals(b)).toBe(true);
    });

    it("비밀번호, salt, KDF 값이 다르면 다른 키를 만든다", async () => {
      const base = await crypto.deriveKek("roby-demo-password", salt, FAST);
      const others = await Promise.all([
        crypto.deriveKek("roby-demo-passwore", salt, FAST),
        crypto.deriveKek("roby-demo-password", randomBytes(16), FAST),
        crypto.deriveKek("roby-demo-password", salt, { ...FAST, n: 2 ** 11 }),
      ]);
      for (const other of others) expect(other.equals(base)).toBe(false);
    });

    it("NFKC로 정규화해서 조합형과 완성형 입력이 같은 키가 된다", async () => {
      const composed = await crypto.deriveKek("로비-demo-é", salt, FAST);
      const decomposed = await crypto.deriveKek("로비-demo-é".normalize("NFD"), salt, FAST);
      expect(composed.equals(decomposed)).toBe(true);
    });

    it("기본 값(N=2^17, r=8, p=1)으로도 메모리 한도 오류 없이 끝난다", async () => {
      expect(DEFAULT_SCRYPT).toEqual({ n: 131072, r: 8, p: 1 });
      const kek = await crypto.deriveKek("roby-demo-password", salt, DEFAULT_SCRYPT);
      expect(kek).toHaveLength(32);
    }, 30_000);
  });

  describe("wrapDek / unwrapDek", () => {
    const vaultId = randomUUID();
    const kek = randomBytes(32);
    const dek = randomBytes(32);

    it("감싼 값은 61바이트(0x01 | nonce | tag | 암호문)이고 다시 풀면 같은 DEK다", () => {
      const blob = crypto.wrapDek(dek, kek, vaultId);
      expect(blob).toHaveLength(61);
      expect(blob[0]).toBe(1);
      expect(blob.includes(dek)).toBe(false);
      expect(crypto.unwrapDek(blob, kek, vaultId)?.equals(dek)).toBe(true);
    });

    it("부를 때마다 nonce가 달라 결과가 다르다", () => {
      const a = crypto.wrapDek(dek, kek, vaultId);
      const b = crypto.wrapDek(dek, kek, vaultId);
      expect(a.equals(b)).toBe(false);
      expect(a.subarray(1, 13).equals(b.subarray(1, 13))).toBe(false);
    });

    it("키가 다르면 null", () => {
      const blob = crypto.wrapDek(dek, kek, vaultId);
      expect(crypto.unwrapDek(blob, randomBytes(32), vaultId)).toBeNull();
    });

    it("vaultId가 다르면 null", () => {
      const blob = crypto.wrapDek(dek, kek, vaultId);
      expect(crypto.unwrapDek(blob, kek, randomUUID())).toBeNull();
    });

    it("한 바이트라도 바뀌면 null", () => {
      const blob = crypto.wrapDek(dek, kek, vaultId);
      for (const index of [1, 13, 29, 60]) {
        const changed = Buffer.from(blob);
        changed[index] = changed[index]! ^ 1;
        expect(crypto.unwrapDek(changed, kek, vaultId)).toBeNull();
      }
    });

    it("형식(버전, 길이)이 다르면 null", () => {
      const blob = crypto.wrapDek(dek, kek, vaultId);
      const otherVersion = Buffer.from(blob);
      otherVersion[0] = 2;
      expect(crypto.unwrapDek(otherVersion, kek, vaultId)).toBeNull();
      expect(crypto.unwrapDek(blob.subarray(0, 60), kek, vaultId)).toBeNull();
      expect(crypto.unwrapDek(Buffer.concat([blob, Buffer.alloc(1)]), kek, vaultId)).toBeNull();
      expect(crypto.unwrapDek(Buffer.alloc(0), kek, vaultId)).toBeNull();
    });
  });
});
