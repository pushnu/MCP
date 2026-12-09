import { Inject, Injectable } from "@nestjs/common";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { ApiError } from "../common/api-error.js";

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

@Injectable()
export class SystemDnsResolver extends DnsResolver {
  async resolve(hostname: string): Promise<string[]> {
    return (await lookup(hostname, { all: true, verbatim: true })).map((a) => a.address);
  }
}

/** 확인한 IP에 직접 연결한다. 인증서는 원래 이름(SNI)으로 검사한다. 다시 이름을 조회하지 않는다. */
@Injectable()
export class NodeHttpsTransport extends HttpsTransport {
  get(target: { url: URL; address: string }, signal: AbortSignal): Promise<HttpsResponse> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: target.address,
          servername: target.url.hostname.replace(/^\[|\]$/g, ""),
          port: 443,
          method: "GET",
          path: `${target.url.pathname}${target.url.search}`,
          headers: {
            Host: target.url.host,
            Accept: "text/calendar, */*;q=0.5",
            "Accept-Encoding": "gzip, deflate, br",
          },
          signal,
        },
        (res) => {
          const headers: Record<string, string | undefined> = {};
          for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(", ") : v;
          resolve({ status: res.statusCode ?? 0, headers, body: res });
        },
      );
      req.on("error", reject);
      req.end();
    });
  }
}

const notAllowed = (message = "허용하지 않는 주소입니다."): ApiError => new ApiError(400, "URL_NOT_ALLOWED", message);
const unavailable = (): ApiError => new ApiError(502, "EXTERNAL_UNAVAILABLE", "주소에서 일정을 받지 못했습니다.");
export const tooLarge = (): ApiError => new ApiError(413, "FILE_TOO_LARGE", "파일 크기 제한을 초과했습니다.");

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** 공인 주소가 아닌 범위(사설·루프백·링크 로컬·문서용·멀티캐스트 등) */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** 공인 주소인지. IPv4를 담은 IPv6(::ffff:…)는 막는다. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return false;
  if (family === 6 && /^::ffff:/i.test(ip)) return false;
  return !blocked.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** https, 443 포트, 계정 정보 없음만 허용한다. */
function allowedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw notAllowed("주소 형식을 확인해 주세요.");
  }
  if (url.protocol !== "https:") throw notAllowed("https 주소만 사용할 수 있습니다.");
  if (url.port !== "" && url.port !== "443") throw notAllowed("443 포트만 사용할 수 있습니다.");
  if (url.username !== "" || url.password !== "") throw notAllowed("계정 정보가 들어간 주소는 사용할 수 없습니다.");
  return url;
}

/**
 * 외부 주소에서 파일을 받는다(G-01 ICS URL).
 * - 이름을 조회해 나온 모든 IP가 공인 주소인지 확인하고 그 IP로만 연결한다(확인 뒤 다시 조회하지 않는다).
 * - 리디렉션은 직접 따라가며 최대 3번, 매번 같은 검사를 한다.
 * - 압축을 푼 뒤 크기로 제한한다. 시간 제한은 signal로 받는다.
 * 주소는 구독 토큰을 담을 수 있어 예외·로그에 넣지 않는다.
 */
@Injectable()
export class SafeFetch {
  constructor(
    @Inject(DnsResolver) private readonly dns: DnsResolver,
    @Inject(HttpsTransport) private readonly transport: HttpsTransport,
  ) {}

  async get(url: string, limits: { maxBytes: number; timeoutMs: number }, signal: AbortSignal): Promise<Buffer> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(limits.timeoutMs)]);
    let current = allowedUrl(url);
    for (let hop = 0; ; hop++) {
      const address = await this.publicAddress(current);
      let res: HttpsResponse;
      try {
        res = await this.transport.get({ url: current, address }, combined);
      } catch {
        throw unavailable();
      }
      if (REDIRECTS.has(res.status)) {
        res.body.destroy();
        const location = res.headers.location;
        if (hop >= MAX_REDIRECTS || location === undefined) throw unavailable();
        current = allowedUrl(new URL(location, current).toString());
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        res.body.destroy();
        throw unavailable();
      }
      return readLimited(res, limits.maxBytes);
    }
  }

  private async publicAddress(url: URL): Promise<string> {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let addresses: string[];
    if (isIP(host) !== 0) {
      addresses = [host];
    } else {
      try {
        addresses = await this.dns.resolve(host);
      } catch {
        throw unavailable();
      }
    }
    if (addresses.length === 0) throw unavailable();
    if (!addresses.every(isPublicAddress)) throw notAllowed();
    return addresses[0]!;
  }
}

/** 응답 본문을 압축을 풀며 읽는다. 푼 크기가 넘으면 중단한다. */
async function readLimited(res: HttpsResponse, maxBytes: number): Promise<Buffer> {
  const encoding = (res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  let stream: Readable = res.body;
  if (encoding === "gzip" || encoding === "x-gzip") stream = res.body.pipe(createGunzip());
  else if (encoding === "deflate") stream = res.body.pipe(createInflate());
  else if (encoding === "br") stream = res.body.pipe(createBrotliDecompress());
  else if (encoding !== "identity") {
    res.body.destroy();
    throw unavailable();
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buf = chunk as Buffer;
      total += buf.length;
      if (total > maxBytes) {
        res.body.destroy();
        stream.destroy();
        throw tooLarge();
      }
      chunks.push(buf);
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw unavailable();
  }
  return Buffer.concat(chunks);
}
