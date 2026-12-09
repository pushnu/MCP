import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { toApiId } from "../common/ids.js";
import { addDays, localDate } from "../calendar/time.js";
import { Clock } from "../core/clock.js";
import { NotificationService } from "../notification/notification.service.js";
import { DocumentVaultRepository } from "./document-vault.repository.js";

/** 만료 며칠 전부터 알릴지 (I-01 명세: 문서 만료 30일 전) */
export const EXPIRING_NOTICE_DAYS = 30;
const PREFIX = "expiring|";

/**
 * I-01 DOCUMENT_EXPIRING. 알림 refresh 때마다 만료일이 오늘+30일 이하인 문서에 알림을 열고,
 * 문서가 지워졌거나 만료일이 바뀐 알림은 해제한다. 날짜는 이 PC의 현지 날짜다.
 */
@Injectable()
export class DocumentExpiryNotifier implements OnModuleInit {
  constructor(
    @Inject(DocumentVaultRepository) private readonly repo: DocumentVaultRepository,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.notifications.registerCheck("documentExpiring", () => this.check());
  }

  check(): void {
    const until = addDays(localDate(this.clock.now()), EXPIRING_NOTICE_DAYS);
    const wanted = new Set<string>();
    for (const d of this.repo.expiringBy(until)) {
      const documentId = toApiId("DOC", d.publicId);
      // 만료일을 키에 넣어, 새 버전으로 만료일이 바뀌면 새 알림이 된다.
      const key = `${PREFIX}${documentId}|${d.expiresOn}`;
      wanted.add(key);
      this.notifications.open({
        type: "DOCUMENT_EXPIRING",
        dedupeKey: key,
        payload: {
          // 문서 제목은 개인정보일 수 있어 종류 이름만 쓴다.
          title: `${d.typeLabel} 문서가 ${d.expiresOn}에 만료됩니다`,
          message: "새로 발급받은 문서를 보관함에 등록해 주세요.",
          target: { type: "DOCUMENT", id: documentId, analysisId: null },
          dueAt: null,
        },
      });
    }
    for (const key of this.notifications.openKeys("DOCUMENT_EXPIRING", PREFIX)) {
      if (!wanted.has(key)) this.notifications.resolve(key);
    }
  }
}
