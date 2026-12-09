import { Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";

export type CancelResult = "CANCELLED" | "COMPLETED_BEFORE_LOCK";
export type InterruptResult = CancelResult | "RECONCILIATION_REQUIRED";

/** 잠금 때 취소를 요청할 진행 중 외부 작업(AI 분석, Google 호출, ICS 다운로드) */
export interface LockableJob {
  /** 실행 식별자. 개인정보를 넣지 않는다. */
  operationId: string;
  /** 작업 종류 코드(예: ANALYSIS, DRAFT_CREATE, EVENT_CREATE) */
  type: string;
  cancel(): Promise<CancelResult>;
}

export interface InterruptedOperation {
  operationId: string;
  type: string;
  result: InterruptResult;
}

/** 03 보완점 "임의로 정한 값": 잠금 때 진행 중 작업을 기다리는 시간, 작업마다 3초 */
const WAIT_MS = 3_000;

/**
 * 진행 중 외부 작업 목록. 작업을 시작하는 쪽이 register하고, 끝나면 돌려받은 함수로 지운다.
 * 잠금(A-04, 자동 잠금, 종료)은 interruptAll로 모두에게 취소를 요청한다.
 */
@Injectable()
export class LockRegistry {
  private readonly jobs = new Set<LockableJob>();
  private locking = false;

  /** 잠그는 동안에는 새 작업을 받지 않고 423을 던진다. 돌려받은 함수를 부르면 목록에서 빠진다. */
  register(job: LockableJob): () => void {
    if (this.locking) throw new ApiError(423, "VAULT_LOCKED", "보관함 잠금을 해제해 주세요.");
    const entry = { ...job };
    this.jobs.add(entry);
    return () => {
      this.jobs.delete(entry);
    };
  }

  /** 등록된 모든 작업에 동시에 취소를 요청하고 작업마다 최대 3초 기다린다. 끝나면 목록을 비운다. */
  async interruptAll(): Promise<InterruptedOperation[]> {
    this.locking = true;
    try {
      const jobs = [...this.jobs];
      return await Promise.all(
        jobs.map(async (job) => ({ operationId: job.operationId, type: job.type, result: await this.interrupt(job) })),
      );
    } finally {
      this.jobs.clear();
      this.locking = false;
    }
  }

  private async interrupt(job: LockableJob): Promise<InterruptResult> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<InterruptResult>((resolve) => {
      timer = setTimeout(() => resolve("RECONCILIATION_REQUIRED"), WAIT_MS);
    });
    try {
      const cancelled = Promise.resolve()
        .then(() => job.cancel())
        .catch((): InterruptResult => "RECONCILIATION_REQUIRED");
      return await Promise.race([cancelled, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
