import { Body, Controller, Get, Post } from "@nestjs/common";
import { IsString, Length } from "class-validator";
import request from "supertest";
import { AllowLocked } from "../src/common/access.js";
import { ApiError } from "../src/common/api-error.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

class EchoDto {
  @IsString() @Length(1, 10) name!: string;
}

/** 공통 동작만 확인하려고 만든 시험 전용 Controller */
@Controller("_test")
class ProbeController {
  @Get("unlocked")
  unlocked() {
    return { ok: true };
  }

  @AllowLocked()
  @Get("locked-ok")
  lockedOk() {
    return { ok: true };
  }

  @AllowLocked()
  @Post("echo")
  echo(@Body() dto: EchoDto) {
    return dto;
  }

  @AllowLocked()
  @Get("api-error")
  apiError() {
    throw new ApiError(409, "STALE_REVISION", "다른 곳에서 먼저 바뀌었습니다.");
  }

  @AllowLocked()
  @Get("crash")
  crash() {
    throw new Error("010-1234-5678 같은 값이 섞인 메시지");
  }
}

describe("기반: 세션·잠금·오류 형식", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp({ controllers: [ProbeController] });
  });
  afterEach(async () => {
    await t.close();
  });

  it("세션이 없으면 잠겨 있어도 423보다 401이 먼저 나온다", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/unlocked");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "SESSION_INVALID", message: expect.any(String) } });
  });

  it("틀린 토큰은 401", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/unlocked").set("Authorization", "Bearer wrong");
    expect(res.status).toBe(401);
  });

  it("세션은 맞고 잠겨 있으면 423 VAULT_LOCKED", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/unlocked").set(AUTH);
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe("VAULT_LOCKED");
  });

  it("잠금을 풀면 200", async () => {
    t.unlock();
    const res = await request(t.app.getHttpServer()).get("/api/_test/unlocked").set(AUTH);
    expect(res.status).toBe(200);
  });

  it("@AllowLocked는 잠금 중에도 200", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/locked-ok").set(AUTH);
    expect(res.status).toBe(200);
  });

  it("정의되지 않은 필드는 400 VALIDATION_ERROR와 필드 이름", async () => {
    const res = await request(t.app.getHttpServer()).post("/api/_test/echo").set(AUTH).send({ name: "kim", extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["extra"] } },
    });
  });

  it("ApiError는 정한 상태 코드와 형식으로 나간다", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/api-error").set(AUTH);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: "STALE_REVISION", message: "다른 곳에서 먼저 바뀌었습니다." } });
  });

  it("알 수 없는 예외는 500 INTERNAL_ERROR이고 원래 메시지를 내보내지 않는다", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/crash").set(AUTH);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: "INTERNAL_ERROR", message: expect.any(String) } });
    expect(JSON.stringify(res.body)).not.toContain("010-1234-5678");
  });

  it("없는 경로는 404 NOT_FOUND", async () => {
    const res = await request(t.app.getHttpServer()).get("/api/_test/nope").set(AUTH);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
