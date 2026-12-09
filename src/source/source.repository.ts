import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import type { SplitBlock } from "./block-splitter.js";
import type { ExtractedAttachment } from "./text-extractor.js";

export type SourceType =
  "MAIL_TEXT" | "MAIL_FILE" | "NOTICE_TEXT" | "NOTICE_FILE" | "MAIL_GMAIL" | "ICS" | "GOOGLE_CALENDAR";

/** 일정 수집(G-01·G-02) 내부용 출처. 출처 API로는 보이지 않는다. */
export const INTERNAL_SOURCE_TYPES: readonly SourceType[] = ["ICS", "GOOGLE_CALENDAR"];

/** sources.metadata_ciphertext 안의 봉투 */
export interface SourceEnvelope {
  title: string;
  sender: string | null;
  receivedAt: string | null;
  /** 파일로 받았으면 파일 이름과 형식 */
  fileName: string | null;
  mimeType: string | null;
  /** MAIL_GMAIL만 (F-06) */
  gmail?: { messageId: string; threadId: string } | null;
  /** ICS URL 수집(G-01)의 주소. 구독 토큰이 들어 있을 수 있어 여기(암호문)에만 둔다. */
  calendarUrl?: string | null;
}

export interface SourceBlockRow {
  blockKey: string;
  ordinal: number;
  role: string;
  text: string;
}

export interface SourceAttachmentRow {
  publicId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  imported: boolean;
  /** Gmail 첨부만 */
  partId: string | null;
}

export interface SourceRecord {
  id: number;
  publicId: string;
  sourceType: SourceType;
  envelope: SourceEnvelope;
  contentHmac: Buffer;
  blockCount: number;
  /** 초 단위 UTC */
  createdAt: number;
}

export interface NewSource {
  sourceType: SourceType;
  envelope: SourceEnvelope;
  contentHmac: Buffer;
  blocks: SplitBlock[];
  attachments: ExtractedAttachment[];
  now: number;
  /** Gmail에서 가져온 메일(F-06). calendar_sources.source_key는 메일 ID HMAC이다. */
  gmail?: { externalIdHmac: Buffer; threadHmac: Buffer };
}

interface SourceRaw {
  id: number;
  public_id: string;
  source_type: SourceType;
  metadata_ciphertext: Buffer;
  content_hmac: Buffer;
  created_at: number;
  block_count: number;
}

/** AAD = "sources|public_id|1|metadata" */
export const sourceAad = (publicId: string): string => `sources|${publicId}|1|metadata`;
/** AAD = "source_blocks|sourceId|블록키|text" (sourceId는 sources.public_id) */
export const blockAad = (sourcePublicId: string, blockKey: string): string =>
  `source_blocks|${sourcePublicId}|${blockKey}|text`;
/** AAD = "source_attachments|public_id|1|metadata" */
export const attachmentAad = (publicId: string): string => `source_attachments|${publicId}|1|metadata`;
/** AAD = "source_attachments|public_id|1|content" */
export const attachmentContentAad = (publicId: string): string => `source_attachments|${publicId}|1|content`;

@Injectable()
export class SourceRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** public_id로 출처 하나. 없으면 null */
  findByPublicId(publicId: string): SourceRecord | null {
    const row = this.db.conn
      .prepare(
        `SELECT s.id, s.public_id, s.source_type, s.metadata_ciphertext, s.content_hmac, s.created_at,
                (SELECT count(*) FROM source_blocks b WHERE b.source_id = s.id) AS block_count
           FROM sources s WHERE s.public_id = ?`,
      )
      .get(publicId) as SourceRaw | undefined;
    return row ? this.toRecord(row) : null;
  }

  /** 블록을 ordinal 순으로 복호화한다. 다른 블록의 암호문을 옮겨 붙이면 AAD가 달라 422 */
  findBlocks(source: SourceRecord): SourceBlockRow[] {
    const rows = this.db.conn
      .prepare(
        "SELECT block_key, ordinal, role, text_ciphertext FROM source_blocks WHERE source_id = ? ORDER BY ordinal",
      )
      .all(source.id) as { block_key: string; ordinal: number; role: string; text_ciphertext: Buffer }[];
    return rows.map((r) => ({
      blockKey: r.block_key,
      ordinal: r.ordinal,
      role: r.role,
      text: this.crypto.open(r.text_ciphertext, blockAad(source.publicId, r.block_key)).toString("utf8"),
    }));
  }

  countAttachments(sourceId: number): number {
    return (
      this.db.conn.prepare("SELECT count(*) AS n FROM source_attachments WHERE source_id = ?").get(sourceId) as {
        n: number;
      }
    ).n;
  }

  /** 첨부 목록(등록 순). 내용은 읽지 않는다. */
  findAttachments(sourceId: number): SourceAttachmentRow[] {
    const rows = this.db.conn
      .prepare(
        `SELECT public_id, metadata_ciphertext, size_bytes, content_ciphertext IS NOT NULL AS imported
           FROM source_attachments WHERE source_id = ? ORDER BY id`,
      )
      .all(sourceId) as { public_id: string; metadata_ciphertext: Buffer; size_bytes: number; imported: number }[];
    return rows.map((r) => {
      const meta = this.crypto.openJson<{ fileName: string; mimeType: string; partId?: string }>(
        r.metadata_ciphertext,
        attachmentAad(r.public_id),
      );
      return {
        publicId: r.public_id,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        sizeBytes: r.size_bytes,
        imported: r.imported === 1,
        partId: meta.partId ?? null,
      };
    });
  }

  /**
   * 이 출처로 만든 분석의 public_id(만든 순).
   * AnalysisModule(C-04)이 생기면 Service 호출로 바꾼다. 그 모듈이 SourceModule을 쓰므로 고리가 생기면 이대로 둔다.
   */
  findAnalysisIds(sourceId: number): string[] {
    const rows = this.db.conn
      .prepare("SELECT public_id FROM analyses WHERE source_id = ? ORDER BY created_at, id")
      .all(sourceId) as { public_id: string }[];
    return rows.map((r) => r.public_id);
  }

  calendarLink(sourceId: number): { calendarSourceId: number; threadHmac: Buffer | null } {
    const r = this.db.conn
      .prepare("SELECT calendar_source_id, thread_hmac FROM sources WHERE id = ?")
      .get(sourceId) as { calendar_source_id: number; thread_hmac: Buffer | null };
    return { calendarSourceId: r.calendar_source_id, threadHmac: r.thread_hmac };
  }

  calendarSourceIdsInThread(threadHmac: Buffer): number[] {
    return (
      this.db.conn
        .prepare("SELECT DISTINCT calendar_source_id AS id FROM sources WHERE thread_hmac = ?")
        .all(threadHmac) as {
        id: number;
      }[]
    ).map((r) => r.id);
  }

  identity(sourceId: number): { publicId: string; contentHmac: Buffer } {
    const r = this.db.conn.prepare("SELECT public_id, content_hmac FROM sources WHERE id = ?").get(sourceId) as {
      public_id: string;
      content_hmac: Buffer;
    };
    return { publicId: r.public_id, contentHmac: r.content_hmac };
  }

  /** 본문 HMAC이 같은 출처. 없으면 null */
  /** 외부 ID(Gmail 메일 ID)의 HMAC으로 찾은 출처의 public_id. 없으면 null */
  publicIdByExternalHmac(hmac: Buffer): string | null {
    const r = this.db.conn.prepare("SELECT public_id FROM sources WHERE external_id_hmac = ?").get(hmac) as
      { public_id: string } | undefined;
    return r?.public_id ?? null;
  }

  /** 외부 ID(Gmail 메일 ID)의 HMAC으로 출처 하나. 없으면 null */
  findByExternalHmac(hmac: Buffer): SourceRecord | null {
    const row = this.db.conn
      .prepare(
        `SELECT s.id, s.public_id, s.source_type, s.metadata_ciphertext, s.content_hmac, s.created_at,
                (SELECT count(*) FROM source_blocks b WHERE b.source_id = s.id) AS block_count
           FROM sources s WHERE s.external_id_hmac = ?`,
      )
      .get(hmac) as SourceRaw | undefined;
    return row ? this.toRecord(row) : null;
  }

  /**
   * 일정 수집(G-01·G-02)용 출처. calendar_sources 하나에 sources 행 하나만 둔다. Db.tx 안에서 부른다.
   * content_hmac은 종류와 source_key의 HMAC이다(본문이 없다).
   */
  ensureCalendarSource(s: {
    sourceType: "ICS" | "GOOGLE_CALENDAR";
    kind: "ics" | "api";
    sourceKey: string;
    contentHmac: Buffer;
    envelope: SourceEnvelope;
    now: number;
  }): { sourceRowId: number; publicId: string; calendarSourceId: number } {
    const c = this.db.conn;
    c.prepare("INSERT INTO calendar_sources(kind, source_key) VALUES (?, ?) ON CONFLICT DO NOTHING").run(
      s.kind,
      s.sourceKey,
    );
    const calendar = c
      .prepare("SELECT id FROM calendar_sources WHERE kind = ? AND source_key = ?")
      .get(s.kind, s.sourceKey) as { id: number };
    const existing = c
      .prepare("SELECT id, public_id FROM sources WHERE calendar_source_id = ? AND source_type = ?")
      .get(calendar.id, s.sourceType) as { id: number; public_id: string } | undefined;
    if (existing) {
      // 주소 등 메타데이터는 최신 값으로 바꿔 둔다.
      c.prepare("UPDATE sources SET metadata_ciphertext = ? WHERE id = ?").run(
        this.crypto.sealJson(s.envelope, sourceAad(existing.public_id)),
        existing.id,
      );
      return { sourceRowId: existing.id, publicId: existing.public_id, calendarSourceId: calendar.id };
    }
    const publicId = randomUUID();
    const { lastInsertRowid } = c
      .prepare(
        `INSERT INTO sources(public_id, source_type, calendar_source_id, metadata_ciphertext, content_hmac, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        publicId,
        s.sourceType,
        calendar.id,
        this.crypto.sealJson(s.envelope, sourceAad(publicId)),
        s.contentHmac,
        s.now,
      );
    return { sourceRowId: Number(lastInsertRowid), publicId, calendarSourceId: calendar.id };
  }

  /** 첨부 내용(복호화). 아직 가져오지 않았으면 null */
  attachmentContent(publicId: string): Buffer | null {
    const r = this.db.conn
      .prepare("SELECT content_ciphertext FROM source_attachments WHERE public_id = ?")
      .get(publicId) as { content_ciphertext: Buffer | null } | undefined;
    if (!r?.content_ciphertext) return null;
    return this.crypto.open(r.content_ciphertext, attachmentContentAad(publicId));
  }

  /** 첨부 내용을 암호화해 저장한다. 이미 있으면 그대로 둔다. Db.tx 안에서 부른다. */
  saveAttachmentContent(publicId: string, content: Buffer, now: number): void {
    this.db.conn
      .prepare(
        `UPDATE source_attachments SET content_ciphertext = ?, imported_at = ?
          WHERE public_id = ? AND content_ciphertext IS NULL`,
      )
      .run(this.crypto.seal(content, attachmentContentAad(publicId)), now, publicId);
  }

  findByContentHmac(hmac: Buffer): SourceRecord | null {
    const row = this.db.conn
      .prepare(
        `SELECT s.id, s.public_id, s.source_type, s.metadata_ciphertext, s.content_hmac, s.created_at,
                (SELECT count(*) FROM source_blocks b WHERE b.source_id = s.id) AS block_count
           FROM sources s WHERE s.content_hmac = ?`,
      )
      .get(hmac) as SourceRaw | undefined;
    return row ? this.toRecord(row) : null;
  }

  /** calendar_sources·sources·블록·첨부 목록을 저장한다. Db.tx 안에서 부른다. */
  insert(s: NewSource): SourceRecord {
    const c = this.db.conn;
    const kind = s.sourceType.startsWith("MAIL") ? "mail" : "notice";
    const sourceKey = (s.gmail?.externalIdHmac ?? s.contentHmac).toString("hex");
    // 같은 키의 행이 남아 있으면 그 행을 쓴다.
    c.prepare("INSERT INTO calendar_sources(kind, source_key) VALUES (?, ?) ON CONFLICT DO NOTHING").run(
      kind,
      sourceKey,
    );
    const calendar = c
      .prepare("SELECT id FROM calendar_sources WHERE kind = ? AND source_key = ?")
      .get(kind, sourceKey) as { id: number };

    const publicId = randomUUID();
    const { lastInsertRowid } = c
      .prepare(
        `INSERT INTO sources(public_id, source_type, calendar_source_id, metadata_ciphertext, content_hmac,
                             external_id_hmac, thread_hmac, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        publicId,
        s.sourceType,
        calendar.id,
        this.crypto.sealJson(s.envelope, sourceAad(publicId)),
        s.contentHmac,
        s.gmail?.externalIdHmac ?? null,
        s.gmail?.threadHmac ?? null,
        s.now,
      );
    const id = Number(lastInsertRowid);

    const insertBlock = c.prepare(
      "INSERT INTO source_blocks(source_id, block_key, ordinal, role, text_ciphertext) VALUES (?, ?, ?, ?, ?)",
    );
    s.blocks.forEach((b, i) =>
      insertBlock.run(
        id,
        b.blockKey,
        i + 1,
        b.role,
        this.crypto.seal(Buffer.from(b.text, "utf8"), blockAad(publicId, b.blockKey)),
      ),
    );

    const insertAttachment = c.prepare(
      "INSERT INTO source_attachments(public_id, source_id, metadata_ciphertext, size_bytes) VALUES (?, ?, ?, ?)",
    );
    for (const a of s.attachments) {
      const attachmentId = randomUUID();
      insertAttachment.run(
        attachmentId,
        id,
        this.crypto.sealJson(
          { fileName: a.fileName, mimeType: a.mimeType, ...(a.partId === undefined ? {} : { partId: a.partId }) },
          attachmentAad(attachmentId),
        ),
        a.sizeBytes,
      );
    }

    return {
      id,
      publicId,
      sourceType: s.sourceType,
      envelope: s.envelope,
      contentHmac: s.contentHmac,
      blockCount: s.blocks.length,
      createdAt: s.now,
    };
  }

  private toRecord(r: SourceRaw): SourceRecord {
    return {
      id: r.id,
      publicId: r.public_id,
      sourceType: r.source_type,
      envelope: this.crypto.openJson<SourceEnvelope>(r.metadata_ciphertext, sourceAad(r.public_id)),
      contentHmac: r.content_hmac,
      blockCount: r.block_count,
      createdAt: r.created_at,
    };
  }
}
