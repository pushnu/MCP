import { Injectable } from "@nestjs/common";
import { crc32, deflateRawSync } from "node:zlib";
import { zipEntryNames } from "../document-vault/file-type.js";
import { readZipEntry } from "../source/text-extractor.js";

/** 칸 자리표시: {{fieldKey}} (앞뒤 공백 허용) */
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const HAS_PLACEHOLDER = /\{\{\s*[A-Za-z0-9_]+\s*\}\}/;
/** 값을 넣는 XML: 본문·머리글·바닥글 */
const PART = /^word\/(document|header\d*|footer\d*)\.xml$/;
/** XML 1.0에서 쓸 수 없는 제어 문자 (탭·줄바꿈 제외) */
// oxlint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

interface TextRun {
  /** 문단 안에서 <w:t …>…</w:t> 전체의 위치 */
  start: number;
  end: number;
  text: string;
}

/**
 * DOCX 양식의 {{fieldKey}} 자리에 값을 글자로 넣는다(D-03). 동기 함수라 트랜잭션 안에서 쓸 수 있다.
 * - 값은 XML로 이스케이프하고 줄바꿈은 <w:br/>로 바꾼다. 값 안의 {{…}}는 다시 바꾸지 않는다.
 * - Word가 자리표시를 여러 run으로 쪼갠 문단은 그 문단의 글자를 첫 run에 모은다(서식은 첫 run을 따른다).
 * - values에 없는 자리표시는 그대로 둔다.
 */
@Injectable()
export class DocxRenderer {
  render(template: Buffer, values: Record<string, string>): Buffer {
    const names = zipEntryNames(template);
    if (!names || !names.includes("word/document.xml")) throw new Error("template is not a DOCX file");
    const entries = names.map((name) => {
      const data = readZipEntry(template, name);
      if (data === null) throw new Error("template entry cannot be read");
      return { name, data: PART.test(name) ? Buffer.from(fillXml(data.toString("utf8"), values), "utf8") : data };
    });
    return writeZip(entries);
  }
}

/** 문단(<w:p>)마다 자리표시를 채운다. */
export function fillXml(xml: string, values: Record<string, string>): string {
  return xml.replace(/<w:p(?=[\s>])[\s\S]*?<\/w:p>/g, (p) => fillParagraph(p, values));
}

function fillParagraph(p: string, values: Record<string, string>): string {
  const runs: TextRun[] = [];
  for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)) {
    runs.push({ start: m.index, end: m.index + m[0].length, text: decodeXml(m[1]!) });
  }
  const joined = runs.map((r) => r.text).join("");
  if (!HAS_PLACEHOLDER.test(joined)) return p;

  // 자리표시가 run 하나 안에 모두 있으면 run마다 바꾸고, 쪼개져 있으면 첫 run에 모은다.
  const texts = splitFree(runs) ? runs.map((r) => r.text) : runs.map((_, i) => (i === 0 ? joined : ""));
  let out = "";
  let last = 0;
  runs.forEach((r, i) => {
    out += p.slice(last, r.start) + `<w:t xml:space="preserve">${renderText(texts[i]!, values)}</w:t>`;
    last = r.end;
  });
  return out + p.slice(last);
}

/** 모든 자리표시가 run 경계를 넘지 않는지 */
function splitFree(runs: TextRun[]): boolean {
  const joined = runs.map((r) => r.text).join("");
  const bounds: number[] = [];
  let pos = 0;
  for (const r of runs) {
    pos += r.text.length;
    bounds.push(pos);
  }
  for (const m of joined.matchAll(PLACEHOLDER)) {
    const start = m.index;
    const end = start + m[0].length;
    if (bounds.some((b) => b > start && b < end)) return false;
  }
  return true;
}

/** 글자를 XML로. 자리표시는 값으로 바꾸고 값의 줄바꿈은 <w:br/>로 */
function renderText(text: string, values: Record<string, string>): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += escapeXml(text.slice(last, m.index));
    const value = Object.hasOwn(values, m[1]!) ? values[m[1]!]! : null;
    out += value === null ? escapeXml(m[0]) : valueXml(value);
    last = m.index + m[0].length;
  }
  return out + escapeXml(text.slice(last));
}

function valueXml(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(INVALID_XML, "")
    .split("\n")
    .map(escapeXml)
    .join('</w:t><w:br/><w:t xml:space="preserve">');
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function decodeXml(s: string): string {
  return s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);/g, (all, e: string) => {
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    if (e === "amp") return "&";
    const code = e.startsWith("#x") ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** 항목을 deflate로 압축한 ZIP을 만든다. */
function writeZip(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
