import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { detectFileType } from "../document-vault/file-type.js";
import { TemplateRepository } from "./template.repository.js";

/** 앱에 포함된 양식 폴더. 시험에서는 임시 폴더로 바꾼다. */
export const TEMPLATE_DIR = Symbol("TEMPLATE_DIR");
export const DEFAULT_TEMPLATE_DIR = join(import.meta.dirname, "..", "..", "assets", "templates");

/** 양식 code는 폴더 이름이 되므로 글자·숫자·_·-만 허용한다. */
const SAFE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

export interface TemplateAsset {
  docx: Buffer;
  labels: Record<string, string>;
}

/**
 * 양식 파일: <TEMPLATE_DIR>/<code>/v<version>.docx 와 <code>/labels.json.
 * 경로는 DB의 code·version으로만 만들고 요청 값은 쓰지 않는다.
 */
@Injectable()
export class TemplateAssets implements OnModuleInit {
  private readonly labelCache = new Map<string, Record<string, string>>();

  constructor(
    @Inject(TEMPLATE_DIR) private readonly dir: string,
    @Inject(TemplateRepository) private readonly templates: TemplateRepository,
  ) {}

  /**
   * 앱 시작 검사 (main.ts에서 마이그레이션 뒤 listen이 이 단계를 부른다).
   * 양식 파일이 없거나 칸 이름이 form_requirements와 다르면 예외로 시작을 중단한다.
   */
  onModuleInit(): void {
    this.labelCache.clear();
    const keysByCode = new Map<string, Set<string>>();
    for (const t of this.templates.all()) {
      this.load(t.code, t.version);
      const keys = keysByCode.get(t.code) ?? new Set<string>();
      for (const key of this.templates.targetKeys(t.id)) keys.add(key);
      keysByCode.set(t.code, keys);
    }
    for (const [code, keys] of keysByCode) {
      const unknown = Object.keys(this.labels(code)).filter((key) => !keys.has(key));
      if (unknown.length > 0) {
        throw new Error(`template ${code}: labels.json has keys not in form_requirements: ${unknown.join(", ")}`);
      }
    }
  }

  /** 양식 파일 하나와 칸 이름. 동기 함수라 트랜잭션 안에서도 쓸 수 있다. */
  load(code: string, version: number): TemplateAsset {
    const docx = readFileSync(join(this.folder(code), `v${version}.docx`));
    if (detectFileType(docx, `v${version}.docx`) !== "docx") {
      throw new Error(`template ${code} v${version}: not a DOCX file`);
    }
    return { docx, labels: this.labels(code) };
  }

  /** labels.json: { "<target_key>": "칸 이름" } */
  labels(code: string): Record<string, string> {
    const cached = this.labelCache.get(code);
    if (cached) return cached;
    const raw = JSON.parse(readFileSync(join(this.folder(code), "labels.json"), "utf8")) as unknown;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error(`template ${code}: labels.json must be an object`);
    }
    const labels: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error(`template ${code}: label for ${key} must be a non-empty string`);
      }
      labels[key] = value;
    }
    this.labelCache.set(code, labels);
    return labels;
  }

  private folder(code: string): string {
    if (!SAFE_CODE.test(code)) throw new Error("template code is not a safe folder name");
    return join(this.dir, code);
  }
}
