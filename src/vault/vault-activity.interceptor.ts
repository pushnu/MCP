import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";
import { KeyStore } from "../core/key-store.js";
import { AutoLockService } from "./auto-lock.service.js";

/**
 * 자동 잠금을 마지막 사용 기준으로 만든다(03 문서 "자동 잠금 기준").
 * 가드를 지난 요청(세션 확인됨)이 잠금이 풀린 동안 오면 예약을 같은 분 수로 다시 잡는다.
 */
@Injectable()
export class VaultActivityInterceptor implements NestInterceptor {
  constructor(
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(AutoLockService) private readonly autoLock: AutoLockService,
  ) {}

  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (this.keys.unlocked) this.autoLock.extend();
    return next.handle();
  }
}
