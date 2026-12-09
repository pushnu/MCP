import { randomUUID } from "node:crypto";
import request from "supertest";
import { NotificationService } from "../src/notification/notification.service.js";
import type { NewNotification } from "../src/notification/notification.types.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const notice = (key: string): NewNotification => ({
  type: "MISSING_INFO",
  dedupeKey: key,
  payload: { title: "연락처 정보가 보관함에 없습니다", message: null, target: null, dueAt: null },
});

describe("I-02 알림 읽음 처리", () => {
  let t: TestApp;
  let notifications: NotificationService;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
    notifications = t.app.get(NotificationService);
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const patch = (id: string, body: object = { status: "READ" }) =>
    http().patch(`/api/notifications/${id}`).set(AUTH).send(body);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");

  it("세션 토큰이 없으면 401", async () => {
    const id = notifications.open(notice("a"))!;
    const res = await http().patch(`/api/notifications/${id}`).send({ status: "READ" });
    expect(res.status).toBe(401);
  });

  it("명세 예시와 같은 구조로 READ로 바꾼다", async () => {
    const id = notifications.open(notice("a"))!;
    const res = await patch(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ notificationId: id, status: "READ", readAt: iso(t.clock.now()), unreadCount: 0 });
  });

  it("두 번 READ로 바꿔도 readAt이 같다", async () => {
    const id = notifications.open(notice("a"))!;
    const first = await patch(id);
    t.clock.value += 600;
    const second = await patch(id);
    expect(second.body.readAt).toBe(first.body.readAt);
  });

  it("UNREAD로 되돌리면 readAt이 null이다", async () => {
    const id = notifications.open(notice("a"))!;
    await patch(id);
    const res = await patch(id, { status: "UNREAD" });
    expect(res.body).toEqual({ notificationId: id, status: "UNREAD", readAt: null, unreadCount: 1 });
  });

  it("잠금 중에도 200", async () => {
    const id = notifications.open(notice("a"))!;
    t.keys.close();
    const res = await patch(id);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("READ");
  });

  it("해제된 알림과 없는 알림은 404", async () => {
    const id = notifications.open(notice("a"))!;
    notifications.resolve("a");
    const resolved = await patch(id);
    expect(resolved.status).toBe(404);
    expect(resolved.body.error.code).toBe("NOT_FOUND");
    expect((await patch(`NTF_${randomUUID()}`)).status).toBe(404);
    expect((await patch("NTF001")).status).toBe(404);
  });

  it("unreadCount가 I-01과 같다", async () => {
    const a = notifications.open(notice("a"))!;
    notifications.open(notice("b"));
    notifications.open(notice("c"));
    notifications.resolve("c");
    const res = await patch(a);
    const list = await http().get("/api/notifications").set(AUTH);
    expect(res.body.unreadCount).toBe(1);
    expect(list.body.unreadCount).toBe(res.body.unreadCount);
  });

  it.each([
    ["status 없음", {}],
    ["허용하지 않은 status", { status: "DONE" }],
    ["정의되지 않은 본문 필드", { status: "READ", pinned: true }],
  ])("%s는 400", async (_name, body) => {
    const id = notifications.open(notice("a"))!;
    const res = await patch(id, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const id = notifications.open(notice("a"))!;
    const res = await http().patch(`/api/notifications/${id}?x=1`).set(AUTH).send({ status: "READ" });
    expect(res.status).toBe(400);
  });
});
