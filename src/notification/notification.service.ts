import { Inject, Injectable, Logger } from "@nestjs/common";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { AfterCommit } from "../core/after-commit.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { KeyStore } from "../core/key-store.js";
import type { FindNotificationsQuery } from "./dto/find-notifications.query.js";
import { NotificationRepository } from "./notification.repository.js";
import type { NewNotification, NotificationType } from "./notification.types.js";
import type { NotificationItemResponse, NotificationListResponse, UpdateNotificationResponse } from "./responses.js";

const toIso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** 잠금 중에는 payload를 열지 않고 종류별 고정 문구만 준다. */
export const LOCKED_TITLES: Record<NotificationType, string> = {
  MISSING_INFO: "확인할 준비 항목이 있습니다",
  MISSING_ATTACHMENT: "확인할 준비 항목이 있습니다",
  DEADLINE_SOON: "다가오는 마감이 있습니다",
  DOCUMENT_EXPIRING: "만료가 다가오는 문서가 있습니다",
  CALENDAR_CONFLICT: "확인할 일정 충돌이 있습니다",
  SOURCE_CHANGED: "바뀐 일정 안내가 있습니다",
  CONNECTOR_EXPIRED: "다시 연결이 필요한 서비스가 있습니다",
};

/**
 * refresh 때 실행할 조건 검사. 조건을 가진 모듈이 시작할 때 등록한다
 * (문서 만료는 DocumentVaultModule, 마감·일정 변경·충돌은 해당 모듈이 생기면 더한다).
 */
export type NotificationCheck = () => void;

@Injectable()
export class NotificationService {
  private readonly logger = new Logger("NotificationService");
  private readonly checks = new Map<string, NotificationCheck>();
  private refreshing = false;

  constructor(
    @Inject(NotificationRepository) private readonly repo: NotificationRepository,
    @Inject(Db) private readonly db: Db,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AfterCommit) private readonly afterCommit: AfterCommit,
  ) {}

  /** I-01 알림 목록. 해제된 알림은 빼고 최근 것부터 준다. */
  find(q: FindNotificationsQuery): NotificationListResponse {
    const filter = { status: q.status ?? null, type: q.type ?? null };
    const afterId = q.cursor === undefined ? null : (decodeCursor(q.cursor, filter, ["number"])[0] as number);
    const rows = this.repo.list({ status: q.status, type: q.type }, afterId, q.limit + 1);
    const page = rows.slice(0, q.limit);
    const unlocked = this.keys.unlocked;

    const items = page.map((r): NotificationItemResponse => {
      const view = unlocked
        ? this.repo.payload(r)
        : { title: LOCKED_TITLES[r.type], message: null, target: null, dueAt: null };
      return {
        notificationId: toApiId("NTF", r.publicId),
        type: r.type,
        title: view.title,
        message: view.message,
        target: view.target,
        dueAt: view.dueAt,
        status: r.status,
        createdAt: toIso(r.createdAt),
      };
    });
    const last = page.at(-1);
    return {
      items,
      unreadCount: this.repo.unreadCount(),
      nextCursor: rows.length > q.limit && last ? encodeCursor([last.id], filter) : null,
    };
  }

  /** I-02 읽음 처리. 암호문을 열지 않아 잠금 중에도 된다. 없거나 해제된 알림은 404 */
  setStatus(notificationId: string, status: "READ" | "UNREAD"): UpdateNotificationResponse {
    const uuid = fromApiId("NTF", notificationId);
    return this.db.tx(() => {
      const row = this.repo.setStatus(uuid, status, this.clock.now());
      if (!row) throw new ApiError(404, "NOT_FOUND", "알림을 찾을 수 없습니다.");
      return {
        notificationId,
        status: row.status,
        readAt: row.readAt === null ? null : toIso(row.readAt),
        unreadCount: this.repo.unreadCount(),
      };
    });
  }

  /** 같은 dedupeKey의 열린 알림이 있거나 잠금 중이면 만들지 않고 null. 새로 만들었으면 알림 ID(NTF_…). */
  open(n: NewNotification): string | null {
    if (!this.keys.unlocked) return null;
    const uuid = NotificationRepository.newId();
    const created = this.db.tx(() => this.repo.insert(uuid, n, this.clock.now()));
    return created ? toApiId("NTF", uuid) : null;
  }

  /** 조건이 사라진 알림을 목록에서 뺀다. */
  resolve(dedupeKey: string): void {
    this.db.tx(() => this.repo.resolve(dedupeKey, this.clock.now()));
  }

  /** 한 종류의 열린 알림 dedupeKey 목록 (조건 검사가 해제할 것을 찾을 때 쓴다). */
  openKeys(type: NotificationType, prefix = ""): string[] {
    return this.repo.openKeys(type, prefix);
  }

  registerCheck(name: string, check: NotificationCheck): void {
    this.checks.set(name, check);
  }

  /**
   * 잠금 해제 때와 1분마다 실행한다. 등록된 조건 검사(문서 만료 등)와 누락 재계산(recheckOpen).
   * 암호화가 필요하므로 잠금 중에는 하지 않고, 이전 실행이 끝나지 않았으면 건너뛴다.
   */
  refresh(): void {
    if (!this.keys.unlocked || this.refreshing) return;
    this.refreshing = true;
    try {
      for (const [name, check] of this.checks) {
        try {
          check();
        } catch (e) {
          // 예외 메시지에는 개인정보가 섞일 수 있어 이름만 남긴다.
          this.logger.error(`notification check ${name} failed: ${e instanceof Error ? e.name : "UnknownError"}`);
        }
      }
      this.afterCommit.run("recheckOpen");
    } finally {
      this.refreshing = false;
    }
  }
}
