import type { Type } from "@nestjs/common";
import { Readable } from "node:stream";
import { DnsResolver, HttpsTransport, type HttpsResponse } from "../../src/calendar-import/safe-fetch.js";

/** 가짜 이름 조회. 등록하지 않은 이름은 실패한다. */
export class FakeDns extends DnsResolver {
  hosts = new Map<string, string[]>();
  resolve = vi.fn(async (hostname: string) => {
    const ips = this.hosts.get(hostname);
    if (!ips) throw new Error("ENOTFOUND");
    return ips;
  });
}

export interface FakeReply {
  status?: number;
  headers?: Record<string, string>;
  body?: Buffer | string;
  /** 응답 전에 기다릴 시간(ms). signal이 취소되면 실패한다. */
  delayMs?: number;
}

/** 가짜 HTTPS. 주소(URL)마다 답을 정한다. */
export class FakeHttps extends HttpsTransport {
  replies = new Map<string, FakeReply>();
  get = vi.fn(async (target: { url: URL; address: string }, signal: AbortSignal): Promise<HttpsResponse> => {
    const reply = this.replies.get(target.url.toString());
    if (!reply) throw new Error("ECONNREFUSED");
    if (reply.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, reply.delayMs);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
    }
    return {
      status: reply.status ?? 200,
      headers: reply.headers ?? { "content-type": "text/calendar" },
      body: Readable.from([Buffer.from(reply.body ?? "")]),
    };
  });
}

export const netOverrides = (dns: FakeDns, https: FakeHttps): [Type, unknown][] => [
  [DnsResolver as unknown as Type, dns],
  [HttpsTransport as unknown as Type, https],
];
