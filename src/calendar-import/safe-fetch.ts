import type { Readable } from "node:stream";

/** 이름 조회. 시험에서는 가짜로 바꾼다(실제 DNS 금지). */
export abstract class DnsResolver {
  abstract resolve(hostname: string): Promise<string[]>;
}

export interface HttpsResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: Readable;
}

/** 이미 확인한 IP로만 연결하는 HTTPS GET. 시험에서는 가짜로 바꾼다(실제 네트워크 금지). */
export abstract class HttpsTransport {
  abstract get(target: { url: URL; address: string }, signal: AbortSignal): Promise<HttpsResponse>;
}
