import request from "supertest";
import { addDays, localDate } from "../src/calendar/time.js";
import { AfterCommit } from "../src/core/after-commit.js";
import { NotificationService } from "../src/notification/notification.service.js";
import type { NewNotification } from "../src/notification/notification.types.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/notifications";

const missingAttachment = (key = "missing|ANL_x|FRQ_4"): NewNotification => ({
  type: "MISSING_ATTACHMENT",
  dedupeKey: key,
  payload: {
    title: "첨부할 사전 과제 파일이 보관함에 없습니다",
    message: "직무교육 제출 마감(12/4 18:00) 전에 사전 과제 파일을 등록해 주세요.",
    target: { type: "DOCUMENT_UPLOAD", id: "ASSIGNMENT", analysisId: "ANL_x" },
    dueAt: "2026-12-04T18:00:00+09:00",
  },
});
const missingInfo = (key = "missing|ANL_x|FRQ_2"): NewNotification => ({
  type: "MISSING_INFO",
  dedupeKey: key,
  payload: {
    title: "연락처가 비어 있습니다",
    message: null,
    target: { type: "PROFILE", id: "PHONE", analysisId: "ANL_x" },
    dueAt: null,
  },
});

describe("I-01 알림 목록 조회", () => {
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

  const list = (query = "") => request(t.app.getHttpServer()).get(`${URL}${query}`).set(AUTH);
  const isoNow = () => new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z");

  it("세션 토큰이 없으면 401", async () => {
    const res = await request(t.app.getHttpServer()).get(URL);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("SESSION_INVALID");
  });

  it("명세 예시와 같은 구조로 준다", async () => {
    const id = notifications.open(missingAttachment());
    const res = await list("?status=UNREAD");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          notificationId: id,
          type: "MISSING_ATTACHMENT",
          title: "첨부할 사전 과제 파일이 보관함에 없습니다",
          message: "직무교육 제출 마감(12/4 18:00) 전에 사전 과제 파일을 등록해 주세요.",
          target: { type: "DOCUMENT_UPLOAD", id: "ASSIGNMENT", analysisId: "ANL_x" },
          dueAt: "2026-12-04T18:00:00+09:00",
          status: "UNREAD",
          createdAt: isoNow(),
        },
      ],
      unreadCount: 1,
      nextCursor: null,
    });
    expect(id).toMatch(/^NTF_[0-9a-f-]{36}$/);
  });

  it("잠금 중 응답에 제목·내용·대상·마감이 없다", async () => {
    notifications.open(missingAttachment());
    t.keys.close();
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({
        type: "MISSING_ATTACHMENT",
        title: "확인할 준비 항목이 있습니다",
        message: null,
        target: null,
        dueAt: null,
        status: "UNREAD",
      }),
    ]);
    expect(JSON.stringify(res.body)).not.toContain("사전 과제");
    expect(res.body.unreadCount).toBe(1);
  });

  it("잠금 중에는 새 알림을 만들지 않는다", async () => {
    t.keys.close();
    expect(notifications.open(missingAttachment())).toBeNull();
    t.unlock();
    expect((await list()).body.items).toEqual([]);
  });

  it("같은 누락을 두 번 알려도 1개", async () => {
    expect(notifications.open(missingAttachment())).not.toBeNull();
    expect(notifications.open(missingAttachment())).toBeNull();
    const res = await list();
    expect(res.body.items).toHaveLength(1);
    expect(res.body.unreadCount).toBe(1);
  });

  it("조건이 충족되면 읽지 않았어도 목록에서 사라지고 unreadCount가 준다", async () => {
    notifications.open(missingAttachment());
    notifications.open(missingInfo());
    expect((await list()).body.unreadCount).toBe(2);

    notifications.resolve("missing|ANL_x|FRQ_4");
    const res = await list();
    expect(res.body.items.map((i: { type: string }) => i.type)).toEqual(["MISSING_INFO"]);
    expect(res.body.unreadCount).toBe(1);
  });

  it("해제된 뒤 다시 부족해지면 새 알림이 생긴다", async () => {
    const first = notifications.open(missingAttachment());
    notifications.resolve("missing|ANL_x|FRQ_4");
    const second = notifications.open(missingAttachment());
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect((await list()).body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([second]);
  });

  it("최근 것부터 주고 type·status로 거른다", async () => {
    const a = notifications.open(missingAttachment());
    const b = notifications.open(missingInfo());
    expect((await list()).body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([b, a]);

    const byType = await list("?type=MISSING_INFO");
    expect(byType.body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([b]);

    t.db.conn.prepare("UPDATE notifications SET status = 'READ', read_at = ? WHERE public_id = ?").run(1, a!.slice(4));
    const unread = await list("?status=UNREAD");
    expect(unread.body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([b]);
    expect(unread.body.unreadCount).toBe(1);
    const read = await list("?status=READ");
    expect(read.body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([a]);
    expect(read.body.items[0].status).toBe("READ");
  });

  it("limit과 cursor로 나눠 받는다", async () => {
    const ids = [1, 2, 3].map((n) => notifications.open(missingInfo(`k${n}`)));
    const first = await list("?limit=2");
    expect(first.body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([ids[2], ids[1]]);
    expect(first.body.nextCursor).toEqual(expect.any(String));

    const second = await list(`?limit=2&cursor=${first.body.nextCursor}`);
    expect(second.body.items.map((i: { notificationId: string }) => i.notificationId)).toEqual([ids[0]]);
    expect(second.body.nextCursor).toBeNull();

    const otherFilter = await list(`?limit=2&type=MISSING_INFO&cursor=${first.body.nextCursor}`);
    expect(otherFilter.status).toBe(400);
  });

  it.each([
    ["정의되지 않은 쿼리", "?page=1"],
    ["알 수 없는 status", "?status=DONE"],
    ["알 수 없는 type", "?type=OTHER"],
    ["limit 0", "?limit=0"],
    ["limit 101", "?limit=101"],
    ["깨진 cursor", "?cursor=abc"],
  ])("%s는 400", async (_name, query) => {
    const res = await list(query);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("I-01 알림 새로 고침 (refresh)", () => {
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
  const today = () => localDate(t.clock.now());
  async function uploadDocument(expiresAt: string | null): Promise<string> {
    const res = await http()
      .post("/api/vault/documents")
      .set(AUTH)
      .attach("files", sampleFiles.pdf(`roby id ${expiresAt}`), "id.pdf")
      .field(
        "metadata",
        JSON.stringify([{ title: "김로비 신분증", docType: "ID_CARD", issuedAt: null, expiresAt, tags: [] }]),
      );
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const open = () =>
    t.db.conn.prepare("SELECT type, dedupe_key FROM notifications WHERE resolved_at IS NULL ORDER BY id").all() as {
      type: string;
      dedupe_key: string;
    }[];

  it("문서 만료 30일 전부터 한 번만 알린다", async () => {
    const inWindow = await uploadDocument(addDays(today(), 30));
    await uploadDocument(addDays(today(), 31));
    notifications.refresh();
    notifications.refresh();
    expect(open()).toEqual([{ type: "DOCUMENT_EXPIRING", dedupe_key: `expiring|${inWindow}|${addDays(today(), 30)}` }]);

    const res = await http().get(URL).set(AUTH);
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({
        type: "DOCUMENT_EXPIRING",
        target: { type: "DOCUMENT", id: inWindow, analysisId: null },
      }),
    );
    expect(res.body.items[0].title).not.toContain("김로비");
  });

  it("문서를 지우면 만료 알림이 해제된다", async () => {
    const id = await uploadDocument(addDays(today(), 3));
    notifications.refresh();
    expect(open()).toHaveLength(1);

    const del = await http().delete(`/api/vault/documents/${id}?currentVersion=1`).set(AUTH);
    expect(del.status).toBe(200);
    notifications.refresh();
    expect(open()).toEqual([]);
  });

  it("하루가 지나 30일 안에 들어오면 그때 생긴다", async () => {
    await uploadDocument(addDays(today(), 31));
    notifications.refresh();
    expect(open()).toEqual([]);
    t.clock.value += 86_400;
    notifications.refresh();
    expect(open()).toHaveLength(1);
  });

  it("누락 재계산(recheckOpen)을 부른다", () => {
    const recheck = vi.fn();
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    notifications.refresh();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("잠금 중에는 아무것도 하지 않는다", async () => {
    await uploadDocument(addDays(today(), 3));
    const recheck = vi.fn();
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    t.keys.close();
    notifications.refresh();
    expect(recheck).not.toHaveBeenCalled();
    expect(open()).toEqual([]);
  });
});
