import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import type { SplitBlock } from "./block-splitter.js";
import type { ExtractedAttachment } from "./text-extractor.js";

export type SourceType = "MAIL_TEXT" | "MAIL_FILE" | "NOTICE_TEXT" | "NOTICE_FILE" | "MAIL_GMAIL";

/** sources.metadata_ciphertext 안의 봉투 */
export interface SourceEnvelope {
  title: string;
  sender: string | null;
  receivedAt: string | null;
  /** 파일로 받았으면 파일 이름과 형식 */
  fileName: string | null;
  mimeType: string | null;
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

@Injectable()
export class SourceRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 본문 HMAC이 같은 출처. 없으면 null */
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
    const sourceKey = s.contentHmac.toString("hex");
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
        this.crypto.sealJson({ fileName: a.fileName, mimeType: a.mimeType }, attachmentAad(attachmentId)),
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
