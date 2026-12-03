# 02 공통 코드 기준

44개 기능이 함께 쓰는 코드다. 여러 사람이나 AI가 나눠 만들어도 세션·잠금·암호화·승인 검사가 달라지지 않도록 **이 파일들은 그대로 옮겨 쓰고**, 기능별 작업에서는 고치지 않는다. 고쳐야 하면 이 문서부터 고친다.

> **저장소 기준:** 이 코드는 `src/`에 그대로 들어가 있고, 팀 컨벤션에 맞춰 Prettier가 쌍따옴표로 바꿨다. 내용이 다르면 `src/`의 실제 파일이 기준이다.
>
> `ExecutionCommand.approvalId`는 API ID(`APR_…`)가 아니라 `fromApiId("APR", id)`로 바꾼 UUID를 넣는다.

검증 환경: Windows 10, Node 24.16, NestJS 12.6.3, TypeScript 6.0.3(strict), better-sqlite3 13.2.0. 이 문서의 코드를 추출해 타입 검사와 HTTP·암호화·실행 검사 시험을 통과했다. Electron 안에서의 실행은 아직 확인하지 않았다.

- Nest 12는 ESM이라 상대 경로 import에 `.js`를 붙인다.
- 생성자 주입은 `@Inject(클래스)`를 명시한다. Vitest 변환기가 타입 메타데이터를 내지 않아도 동작하게 하기 위해서다.
- Guard는 `AppModule`에 `APP_GUARD`로 **AppSessionGuard → VaultUnlockedGuard 순서**로 등록한다. 401이 423보다 먼저 나와야 한다.

## 오류

### src/common/api-error.ts

```ts
import { HttpException } from '@nestjs/common';

export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);
  }
}
```

### src/common/api-exception.filter.ts

```ts
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from './api-error.js';

const BY_STATUS: Record<number, [string, string]> = {
  400: ['VALIDATION_ERROR', '요청 값을 확인해 주세요.'],
  404: ['NOT_FOUND', '요청한 리소스를 찾을 수 없습니다.'],
  413: ['FILE_TOO_LARGE', '파일 크기 제한을 초과했습니다.'],
  415: ['UNSUPPORTED_FILE_TYPE', '지원하지 않는 파일 형식입니다.'],
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Api');

  catch(e: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof ApiError) {
      res.status(e.getStatus()).json(e.getResponse());
      return;
    }
    const raw = e instanceof HttpException ? e.getStatus() : 500;
    const status = BY_STATUS[raw] ? raw : 500;
    const [code, message] = BY_STATUS[raw] ?? ['INTERNAL_ERROR', '서버 내부 처리 오류입니다.'];
    // 예외 메시지에는 개인정보가 섞일 수 있어 예외 이름만 남긴다.
    if (status >= 500) this.logger.error(e instanceof Error ? e.name : 'UnknownError');
    res.status(status).json({ error: { code, message } });
  }
}
```

## 키와 접근 검사

### src/core/key-store.ts

```ts
import { Injectable } from '@nestjs/common';
import { hkdfSync } from 'node:crypto';
import { ApiError } from '../common/api-error.js';

/** 잠금 해제 동안에만 메모리에 키를 둔다. */
@Injectable()
export class KeyStore {
  private dek: Buffer | null = null;

  get unlocked(): boolean {
    return this.dek !== null;
  }

  open(dek: Buffer): void {
    this.close();
    this.dek = Buffer.from(dek);
  }

  close(): void {
    this.dek?.fill(0);
    this.dek = null;
  }

  assertUnlocked(): void {
    if (!this.dek) throw new ApiError(423, 'VAULT_LOCKED', '보관함 잠금을 해제해 주세요.');
  }

  subkey(purpose: 'field-enc' | 'hmac'): Buffer {
    this.assertUnlocked();
    return Buffer.from(hkdfSync('sha256', this.dek!, Buffer.alloc(0), `roby/v1/${purpose}`, 32));
  }
}
```

### src/common/access.ts

```ts
import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { KeyStore } from '../core/key-store.js';
import { ApiError } from './api-error.js';

export const APP_SESSION_TOKEN = Symbol('APP_SESSION_TOKEN');
const NO_SESSION = 'roby:noSession';
const ALLOW_LOCKED = 'roby:allowLocked';

/** F-02 전용: 앱 세션 토큰을 검사하지 않는다. */
export const NoSession = () => SetMetadata(NO_SESSION, true);
/** 명세의 사용자 값이 '앱 세션'인 API: 잠금 중에도 호출할 수 있다. */
export const AllowLocked = () => SetMetadata(ALLOW_LOCKED, true);

const digest = (s: string) => createHash('sha256').update(s).digest();

@Injectable()
export class AppSessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_SESSION_TOKEN) private readonly token: string,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(NO_SESSION, [ctx.getHandler(), ctx.getClass()])) return true;
    const header = ctx.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    if (!timingSafeEqual(digest(header), digest(`Bearer ${this.token}`)))
      throw new ApiError(401, 'SESSION_INVALID', '앱 세션이 유효하지 않습니다.');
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
```

### src/core/field-crypto.ts

```ts
import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { ApiError } from '../common/api-error.js';
import { KeyStore } from './key-store.js';

/** BLOB = 0x01 | nonce(12) | tag(16) | 암호문. AAD = "표|public_id|버전|칸" */
@Injectable()
export class FieldCrypto {
  constructor(@Inject(KeyStore) private readonly keys: KeyStore) {}

  seal(plain: Buffer | string, aad: string): Buffer {
    const nonce = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keys.subkey('field-enc'), nonce);
    c.setAAD(Buffer.from(aad));
    const body = Buffer.concat([c.update(typeof plain === 'string' ? Buffer.from(plain) : plain), c.final()]);
    return Buffer.concat([Buffer.from([1]), nonce, c.getAuthTag(), body]);
  }

  open(blob: Buffer, aad: string): Buffer {
    const key = this.keys.subkey('field-enc');
    try {
      if (blob.length < 29 || blob[0] !== 1) throw new Error('format');
      const d = createDecipheriv('aes-256-gcm', key, blob.subarray(1, 13), { authTagLength: 16 });
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(blob.subarray(13, 29));
      return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
    } catch {
      throw new ApiError(422, 'INTEGRITY_FAILED', '저장된 자료의 무결성을 확인할 수 없습니다.');
    }
  }

  sealJson(value: unknown, aad: string): Buffer {
    return this.seal(JSON.stringify(value), aad);
  }

  openJson<T>(blob: Buffer, aad: string): T {
    return JSON.parse(this.open(blob, aad).toString('utf8')) as T;
  }

  hmac(data: Buffer | string, purpose: string): Buffer {
    return createHmac('sha256', this.keys.subkey('hmac')).update(`${purpose}\n`).update(data).digest();
  }
}
```

## DB

### src/core/db.ts

```ts
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import Database from 'better-sqlite3';

export const DB_PATH = Symbol('DB_PATH');

@Injectable()
export class Db implements OnApplicationShutdown {
  readonly conn: Database.Database;

  constructor(@Inject(DB_PATH) path: string) {
    this.conn = new Database(path);
    this.conn.pragma('foreign_keys = ON');
    this.conn.pragma('journal_mode = WAL');
    this.conn.pragma('secure_delete = ON');
    this.conn.pragma('busy_timeout = 3000');
  }

  /** BEGIN IMMEDIATE. 콜백 안에서는 await를 쓰지 않는다. 이미 트랜잭션 안이면 그대로 합류한다. */
  tx<T>(fn: () => T): T {
    if (this.conn.inTransaction) return fn();
    return this.conn
      .transaction(() => {
        const result = fn();
        if (result instanceof Promise) throw new Error('tx callback must be synchronous');
        return result;
      })
      .immediate();
  }

  /** files: 번호 순서의 SQL 전문. files[0]을 실행하면 user_version이 1이 된다. */
  migrate(files: string[]): void {
    const current = () => this.conn.pragma('user_version', { simple: true }) as number;
    if (current() > files.length) throw new Error('DB schema is newer than this app');
    for (let v = current(); v < files.length; v++) {
      try {
        this.conn.exec(files[v]!);
      } catch (e) {
        if (this.conn.inTransaction) this.conn.exec('ROLLBACK');
        throw e;
      }
      if (current() !== v + 1) throw new Error(`migration ${v + 1} did not set user_version`);
    }
  }

  onApplicationShutdown(): void {
    this.conn.close();
  }
}
```

## 승인 실행

### src/core/execution.service.ts

```ts
import { Inject, Injectable } from '@nestjs/common';
import { ApiError } from '../common/api-error.js';
import { Db } from './db.js';
import { FieldCrypto } from './field-crypto.js';

export type ActionType = 'DOCUMENT_DRAFT' | 'CALENDAR_CREATE' | 'CALENDAR_UPDATE' | 'CALENDAR_DELETE';

export interface ExecutionCommand {
  approvalId: string;
  operationId: string;
  actionType: ActionType;
  /** H-03·H-04의 URL eventId. 승인 대상과 같아야 한다. */
  targetId?: string;
}

export interface ExecutionOutcome<T> {
  status: number;
  body: T;
}

interface ApprovalRow {
  id: number;
  public_id: string;
  action_type: string;
  status: string;
  scope_ciphertext: Buffer;
  expires_at: number;
}

interface OperationRow {
  approval_public_id: string;
  action_type: string;
  target_id: string | null;
  status: string;
  result_ciphertext: Buffer | null;
}

@Injectable()
export class ExecutionService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /**
   * HTTP와 MCP가 함께 쓰는 유일한 실행 입구.
   * verify: 고정한 버전과 현재 버전 비교(다르면 throw). run: 실제 변경. 둘 다 동기 함수이고 한 트랜잭션이다.
   */
  execute<S extends { targetId?: string }, T extends object>(
    cmd: ExecutionCommand,
    handler: { verify(scope: S): void; run(scope: S): ExecutionOutcome<T> },
  ): ExecutionOutcome<T & { alreadyProcessed: boolean }> {
    return this.db.tx(() => {
      const c = this.db.conn;
      const aad = `operations|${cmd.operationId}|1|result`;
      const target = cmd.targetId ?? null;

      const prev = c
        .prepare(
          `SELECT a.public_id AS approval_public_id, o.action_type, o.target_id, o.status, o.result_ciphertext
             FROM operations o JOIN approvals a ON a.id = o.approval_id
            WHERE o.operation_id = ?`,
        )
        .get(cmd.operationId) as OperationRow | undefined;
      if (prev) {
        if (prev.approval_public_id !== cmd.approvalId || prev.action_type !== cmd.actionType || prev.target_id !== target)
          throw new ApiError(409, 'OPERATION_MISMATCH', '같은 실행 ID에 다른 요청입니다.');
        if (prev.status !== 'SUCCEEDED' || !prev.result_ciphertext)
          throw new ApiError(409, 'RECONCILIATION_REQUIRED', '이전 실행 결과를 먼저 확인해야 합니다.');
        return { status: 200, body: { ...this.crypto.openJson<T>(prev.result_ciphertext, aad), alreadyProcessed: true } };
      }

      const a = c.prepare('SELECT * FROM approvals WHERE public_id = ?').get(cmd.approvalId) as ApprovalRow | undefined;
      if (!a) throw new ApiError(404, 'NOT_FOUND', '승인 요청을 찾을 수 없습니다.');
      if (a.status === 'INVALIDATED')
        throw new ApiError(409, 'STALE_APPROVAL', '승인 이후 자료가 바뀌었습니다. 다시 승인해 주세요.');
      const now = Math.floor(Date.now() / 1000);
      if (a.status !== 'APPROVED' || a.expires_at <= now)
        throw new ApiError(403, 'APPROVAL_REQUIRED', '유효한 승인이 필요합니다.');
      if (a.action_type !== cmd.actionType) throw new ApiError(403, 'SCOPE_MISMATCH', '승인한 동작과 다릅니다.');
      const scope = this.crypto.openJson<S>(a.scope_ciphertext, `approvals|${a.public_id}|1|scope`);
      if ((scope.targetId ?? null) !== target) throw new ApiError(403, 'SCOPE_MISMATCH', '승인한 대상과 다릅니다.');

      handler.verify(scope);
      c.prepare(
        `INSERT INTO operations(operation_id, approval_id, action_type, target_id, status) VALUES (?, ?, ?, ?, 'RUNNING')`,
      ).run(cmd.operationId, a.id, cmd.actionType, target);
      const out = handler.run(scope);
      c.prepare(
        `UPDATE operations SET status = 'SUCCEEDED', http_status = ?, result_ciphertext = ?, finished_at = ? WHERE operation_id = ?`,
      ).run(out.status, this.crypto.sealJson(out.body, aad), now, cmd.operationId);
      c.prepare(`UPDATE approvals SET status = 'COMPLETED' WHERE id = ?`).run(a.id);
      return { status: out.status, body: { ...out.body, alreadyProcessed: false } };
    });
  }
}
```

실행이 예외로 끝나면 변경·실행 기록·승인 상태가 모두 되돌아간다. 그래서 **실패·차단 감사 기록은 `execute` 바깥에서** 예외를 잡아 별도 트랜잭션으로 남기고 예외를 다시 던진다. 성공 기록은 `run` 안에서 같은 트랜잭션으로 남긴다.

## 앱 설정

### src/configure-app.ts

```ts
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ApiError } from './common/api-error.js';
import { ApiExceptionFilter } from './common/api-exception.filter.js';

/** main.ts와 시험이 같은 설정을 쓰도록 한곳에 둔다. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) =>
        new ApiError(400, 'VALIDATION_ERROR', '요청 값을 확인해 주세요.', { fields: errors.map((e) => e.property) }),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
}
```

### src/common/query.ts

```ts
import { Transform } from 'class-transformer';

/** 쿼리 문자열 'true'·'false'만 boolean으로 바꾼다. 나머지는 그대로 둬서 @IsBoolean()이 400을 내게 한다. */
export const QueryBoolean = () =>
  Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) =>
    obj[key] === 'true' ? true : obj[key] === 'false' ? false : obj[key],
  );
```

### src/common/validators.ts

```ts
import { plainToInstance } from 'class-transformer';
import { registerDecorator, validateSync } from 'class-validator';
import { ApiError } from './api-error.js';

const isDateOnly = (v: unknown): boolean => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** 실제로 있는 날짜의 YYYY-MM-DD. DB는 날짜 형식을 검사하지 않으므로 앱에서 반드시 검사한다. */
export const IsDateOnly = () => (target: object, propertyName: string) =>
  registerDecorator({
    name: 'isDateOnly',
    target: target.constructor,
    propertyName,
    validator: { validate: isDateOnly, defaultMessage: () => `${propertyName} must be YYYY-MM-DD` },
  });

/** multipart 안의 JSON, E-01의 target, F-02의 쿼리처럼 ValidationPipe 밖의 값을 검증한다. */
export function validateInto<T extends object>(cls: new () => T, value: unknown): T {
  const bad = (fields: string[]) => new ApiError(400, 'VALIDATION_ERROR', '요청 값을 확인해 주세요.', { fields });
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw bad([]);
  const obj = plainToInstance(cls, value);
  const errors = validateSync(obj, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
  if (errors.length) throw bad(errors.map((e) => e.property));
  return obj;
}
```

### src/common/ids.ts

```ts
import { ApiError } from './api-error.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export type IdPrefix = 'VLT' | 'DOC' | 'SRC' | 'ATT' | 'PRV' | 'ANL' | 'PRP' | 'DRF' | 'APR' | 'CND' | 'EVT' | 'IMP' | 'NTF' | 'LOG';

/** DB의 public_id(UUID) ↔ API ID. 행 번호는 API에 내보내지 않는다. */
export const toApiId = (prefix: IdPrefix, uuid: string): string => `${prefix}_${uuid}`;

export function fromApiId(prefix: IdPrefix, id: string): string {
  const m = new RegExp(`^${prefix}_(${UUID})$`).exec(id);
  if (!m) throw new ApiError(404, 'NOT_FOUND', '요청한 리소스를 찾을 수 없습니다.');
  return m[1]!;
}

/** 양식(TPL)과 양식 요구사항(FRQ)은 지우지 않으므로 행 번호를 그대로 쓴다. */
export function fromRowId(prefix: 'TPL' | 'FRQ', id: string): number {
  const m = new RegExp(`^${prefix}_([1-9]\\d{0,14})$`).exec(id);
  if (!m) throw new ApiError(404, 'NOT_FOUND', '요청한 리소스를 찾을 수 없습니다.');
  return Number(m[1]);
}
```

### src/common/cursor.ts

```ts
import { createHash } from 'node:crypto';
import { ApiError } from './api-error.js';

const fp = (filter: unknown) => createHash('sha256').update(JSON.stringify(filter)).digest('base64url').slice(0, 16);

/** keys: 마지막 행의 정렬 값들. filter: limit·cursor를 뺀 조회 조건. */
export const encodeCursor = (keys: (string | number)[], filter: unknown): string =>
  Buffer.from(JSON.stringify([fp(filter), ...keys])).toString('base64url');

export function decodeCursor(cursor: string, filter: unknown, types: ('string' | 'number')[]): (string | number)[] {
  const bad = () => new ApiError(400, 'VALIDATION_ERROR', '커서를 확인해 주세요.', { fields: ['cursor'] });
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw bad();
  }
  if (!Array.isArray(raw) || raw.length !== types.length + 1 || raw[0] !== fp(filter)) throw bad();
  const keys = raw.slice(1) as (string | number)[];
  if (keys.some((k, i) => typeof k !== types[i] || (typeof k === 'number' && !Number.isSafeInteger(k)))) throw bad();
  return keys;
}
```

쿼리의 숫자는 `@Type(() => Number)`를 쓴다. `enableImplicitConversion`은 `'false'`를 `true`로 바꾸므로 켜지 않는다.

---

[← 구현 계획 메인으로](README.md)
