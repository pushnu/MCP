import { Injectable } from "@nestjs/common";
import type { GoogleFeature } from "./envelopes.js";

/** OAuth state·code_verifier를 메모리에만 둔다(F-01·F-02). */
@Injectable()
export class OAuthStateStore {
  consume(_state: string): { codeVerifier: string; features: GoogleFeature[] } | null {
    return null;
  }
}
