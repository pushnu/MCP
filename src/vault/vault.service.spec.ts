import type { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../core/clock.js";
import type { Db } from "../core/db.js";
import { KeyStore } from "../core/key-store.js";
import type { NotificationService } from "../notification/notification.service.js";
import type { AutoLockService } from "./auto-lock.service.js";
import { LockRegistry } from "./lock-registry.js";
import { VaultCrypto } from "./vault-crypto.js";
import type { VaultRepository } from "./vault.repository.js";
import { blockSeconds, VaultService } from "./vault.service.js";

const PASSWORD = "roby-demo-password";

function build(options: { exists?: boolean; inserted?: boolean; auditFails?: boolean } = {}) {
  const calls: string[] = [];
  const db = {
    tx: vi.fn(<T>(fn: () => T): T => {
      calls.push("tx:begin");
      const result = fn();
      calls.push("tx:commit");
      return result;
    }),
  };
  const repo = {
    exists: vi.fn(() => options.exists ?? false),
    insert: vi.fn(() => {
      calls.push("insert");
      return options.inserted ?? true;
    }),
  };
  const audit = {
    write: vi.fn(() => {
      calls.push("audit");
      if (options.auditFails) throw new Error("audit");
    }),
  };
  const keys = new KeyStore();
  const open = vi.spyOn(keys, "open").mockImplementation(() => {
    calls.push("open");
  });
  const autoLock = {
    onExpire: vi.fn(),
    schedule: vi.fn(() => {
      calls.push("schedule");
      return new Date(0);
    }),
  };
  const crypto = new VaultCrypto();
  // 단위 시험에서는 scrypt를 돌리지 않는다.
  const deriveKek = vi.spyOn(crypto, "deriveKek").mockImplementation(() => Promise.resolve(Buffer.alloc(32, 7)));
  const service = new VaultService(
    db as unknown as Db,
    new Clock(),
    keys,
    audit as unknown as AuditService,
    repo as unknown as VaultRepository,
    crypto,
    autoLock as unknown as AutoLockService,
    { refresh: vi.fn() } as unknown as NotificationService,
    new LockRegistry(),
  );
  return { service, calls, repo, audit, open, autoLock, deriveKek };
}

describe("VaultService.setup", () => {
  it("저장과 감사 기록을 한 트랜잭션에서 하고, 커밋한 뒤에만 키를 열고 자동 잠금을 예약한다", async () => {
    const t = build();
    const res = await t.service.setup(PASSWORD, PASSWORD);
    expect(res.status).toBe("UNLOCKED");
    expect(t.calls).toEqual(["tx:begin", "insert", "audit", "tx:commit", "open", "schedule"]);
    expect(t.autoLock.schedule).toHaveBeenCalledWith(30);
    expect(t.audit.write).toHaveBeenCalledWith({
      actor: "USER",
      channel: "HTTP",
      action: "VAULT_SETUP",
      result: "SUCCEEDED",
      targetType: "VAULT",
      targetId: res.vaultId,
    });
  });

  it("이미 설정되어 있으면 키 파생 전에 409", async () => {
    const t = build({ exists: true });
    await expect(t.service.setup(PASSWORD, PASSWORD)).rejects.toMatchObject({ code: "VAULT_ALREADY_INITIALIZED" });
    expect(t.deriveKek).not.toHaveBeenCalled();
    expect(t.calls).toEqual([]);
  });

  it("확인 값이 다르면 400이고 아무것도 저장하지 않는다", async () => {
    const t = build();
    const error = await t.service.setup(PASSWORD, `${PASSWORD}!`).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(400);
    expect((error as ApiError).details).toEqual({ fields: ["passwordConfirm"] });
    expect(JSON.stringify((error as ApiError).getResponse())).not.toContain(PASSWORD);
    expect(t.deriveKek).not.toHaveBeenCalled();
    expect(t.calls).toEqual([]);
  });

  it("키 파생 사이에 다른 요청이 먼저 저장하면 409이고 키를 열지 않는다", async () => {
    const t = build({ inserted: false });
    await expect(t.service.setup(PASSWORD, PASSWORD)).rejects.toMatchObject({ code: "VAULT_ALREADY_INITIALIZED" });
    expect(t.audit.write).not.toHaveBeenCalled();
    expect(t.open).not.toHaveBeenCalled();
    expect(t.autoLock.schedule).not.toHaveBeenCalled();
  });

  it("트랜잭션이 실패하면 키를 열지 않는다", async () => {
    const t = build({ auditFails: true });
    await expect(t.service.setup(PASSWORD, PASSWORD)).rejects.toThrow();
    expect(t.open).not.toHaveBeenCalled();
    expect(t.autoLock.schedule).not.toHaveBeenCalled();
  });

  it("끝나면 여기서 만든 KEK와 DEK 버퍼를 지운다", async () => {
    const t = build();
    const kek = Buffer.alloc(32, 7);
    t.deriveKek.mockResolvedValueOnce(kek);
    let dekAtOpen: Buffer | undefined;
    let dekRef: Buffer | undefined;
    t.open.mockImplementation((dek: Buffer) => {
      dekRef = dek;
      dekAtOpen = Buffer.from(dek);
    });
    await t.service.setup(PASSWORD, PASSWORD);
    expect(dekAtOpen!.equals(Buffer.alloc(32))).toBe(false);
    expect(dekRef!.equals(Buffer.alloc(32))).toBe(true);
    expect(kek.equals(Buffer.alloc(32))).toBe(true);
  });
});

describe("blockSeconds", () => {
  it("4번까지는 막지 않고 5번째부터 30초, 이후 두 배씩, 최대 15분", () => {
    expect([0, 1, 4].map(blockSeconds)).toEqual([0, 0, 0]);
    expect([5, 6, 7, 8, 9].map(blockSeconds)).toEqual([30, 60, 120, 240, 480]);
    expect([10, 11, 100, 10_000].map(blockSeconds)).toEqual([900, 900, 900, 900]);
  });
});
