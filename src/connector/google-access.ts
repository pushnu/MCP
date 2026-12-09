import { Injectable } from "@nestjs/common";
import type { GoogleFeature } from "./envelopes.js";

/** Google API 호출에 쓸 토큰을 준다(F-04에서 구현). */
@Injectable()
export class GoogleAccess {
  withToken<T>(_feature: GoogleFeature, _call: (token: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    throw new Error("not implemented");
  }
}
