import { Injectable, Logger } from "@nestjs/common";

/**
 * 커밋 뒤 작업 목록. 모듈끼리 서로 부르는 고리를 끊기 위해 쓴다.
 * 예: B-02가 커밋 뒤 run("recheckOpen")을 부르고, DocumentModule이 시작할 때 register("recheckOpen", ...)를 한다.
 * 등록된 작업이 없으면 아무 일도 하지 않는다. 작업이 실패해도 원래 요청은 실패시키지 않는다.
 */
export type AfterCommitTask = "recheckOpen";

@Injectable()
export class AfterCommit {
  private readonly logger = new Logger("AfterCommit");
  private readonly tasks = new Map<AfterCommitTask, (() => void)[]>();

  register(task: AfterCommitTask, fn: () => void): void {
    const list = this.tasks.get(task) ?? [];
    list.push(fn);
    this.tasks.set(task, list);
  }

  /** 반드시 Db.tx가 끝난 뒤에 부른다. */
  run(task: AfterCommitTask): void {
    for (const fn of this.tasks.get(task) ?? []) {
      try {
        fn();
      } catch (e) {
        // 예외 메시지에는 개인정보가 섞일 수 있어 이름만 남긴다.
        this.logger.error(`${task} failed: ${e instanceof Error ? e.name : "UnknownError"}`);
      }
    }
  }
}
