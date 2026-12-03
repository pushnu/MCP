import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { KeyStore } from "../core/key-store.js";
import { ApiError } from "./api-error.js";

export const APP_SESSION_TOKEN = Symbol("APP_SESSION_TOKEN");
const NO_SESSION = "roby:noSession";
const ALLOW_LOCKED = "roby:allowLocked";

/** F-02 전용: 앱 세션 토큰을 검사하지 않는다. */
export const NoSession = () => SetMetadata(NO_SESSION, true);
/** 명세의 사용자 값이 '앱 세션'인 API: 잠금 중에도 호출할 수 있다. */
export const AllowLocked = () => SetMetadata(ALLOW_LOCKED, true);

const digest = (s: string) => createHash("sha256").update(s).digest();

@Injectable()
export class AppSessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_SESSION_TOKEN) private readonly token: string,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(NO_SESSION, [ctx.getHandler(), ctx.getClass()])) return true;
    const header = ctx.switchToHttp().getRequest<Request>().headers.authorization ?? "";
    if (!timingSafeEqual(digest(header), digest(`Bearer ${this.token}`)))
      throw new ApiError(401, "SESSION_INVALID", "앱 세션이 유효하지 않습니다.");
    return true;
  }
}

@Injectable()
export class VaultUnlockedGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(KeyStore) private readonly keys: KeyStore,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_LOCKED, [ctx.getHandler(), ctx.getClass()])) return true;
    this.keys.assertUnlocked();
    return true;
  }
}
