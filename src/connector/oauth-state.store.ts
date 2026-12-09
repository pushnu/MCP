import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Clock } from "../core/clock.js";
import type { ConnectorStatus } from "./connector.repository.js";
import type { GoogleFeature } from "./envelopes.js";

/** 로그인 대기 유효 시간(초) */
export const OAUTH_STATE_TTL_SECONDS = 600;

interface Pending {
  state: string;
  codeVerifier: string;
  features: GoogleFeature[];
  /** 로그인 주소에 넣은 redirect_uri. 토큰 교환에 똑같이 써야 한다. */
  redirectUri: string;
  /** 시작 전 상태. 끝나지 않으면 여기로 되돌린다. */
  previousStatus: ConnectorStatus;
  expiresAt: number;
}

const base64url = (b: Buffer): string => b.toString("base64url");

/**
 * OAuth state·code_verifier를 메모리에만 10분 둔다(F-01·F-02). DB·로그·응답에 verifier를 넣지 않는다.
 * 대기는 하나뿐이다. 새로 시작하면 이전 state는 무효다.
 */
@Injectable()
export class OAuthStateStore {
  private pending: Pending | null = null;

  constructor(@Inject(Clock) private readonly clock: Clock) {}

  issue(
    features: GoogleFeature[],
    previousStatus: ConnectorStatus,
    redirectUri: string,
  ): { state: string; codeChallenge: string } {
    const state = base64url(randomBytes(32));
    const codeVerifier = base64url(randomBytes(32));
    this.pending = {
      state,
      codeVerifier,
      features,
      redirectUri,
      previousStatus,
      expiresAt: this.clock.now() + OAUTH_STATE_TTL_SECONDS,
    };
    return { state, codeChallenge: base64url(createHash("sha256").update(codeVerifier).digest()) };
  }

  /** state가 맞고 만료 전이면 꺼내면서 지운다(한 번만 사용). 없거나 만료면 null */
  consume(
    state: string,
  ): { codeVerifier: string; features: GoogleFeature[]; redirectUri: string; previousStatus: ConnectorStatus } | null {
    const p = this.pending;
    if (!p || !sameText(p.state, state)) return null;
    // 만료된 대기는 takeExpired가 이전 상태로 되돌리도록 남겨 둔다. 다시 쓸 수는 없다.
    if (p.expiresAt <= this.clock.now()) return null;
    this.pending = null;
    return {
      codeVerifier: p.codeVerifier,
      features: p.features,
      redirectUri: p.redirectUri,
      previousStatus: p.previousStatus,
    };
  }

  /** 대기 중이면 시작 전 상태. 없으면 null */
  previousStatus(): ConnectorStatus | null {
    return this.pending?.previousStatus ?? null;
  }

  /** 대기를 버린다(F-04 해제). 늦게 온 콜백은 state가 맞지 않아 400이 된다. */
  clear(): void {
    this.pending = null;
  }

  /** 만료된 대기를 지우고 그 시작 전 상태를 돌려준다. 만료된 대기가 없으면 null */
  takeExpired(): ConnectorStatus | null {
    const p = this.pending;
    if (!p || p.expiresAt > this.clock.now()) return null;
    this.pending = null;
    return p.previousStatus;
  }
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
