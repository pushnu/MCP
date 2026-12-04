import { Unzip, UnzipInflate } from "fflate";
import type { OfficePreviewFormat } from "../../../shared/documents";

export type OfficePart = { label: string; text: string } | { label: string; rows: string[][] };

const paths =
  /^(word\/document\.xml|xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[\w.-]+\.xml)|ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/[\w.-]+\.xml)|Contents\/section\d+\.xml)$/;
const sizeLimit = 24 * 1024 ** 2;
const partLimit = 6 * 1024 ** 2;
const maxRows = 1000;
const maxColumns = 64;

function extractParts(input: ArrayBuffer): Map<string, string> {
  const parts = new Map<string, string>();
  let total = 0;
  const unzip = new Unzip((file) => {
    if (!paths.test(file.name)) return;
    if (file.originalSize !== undefined && file.originalSize > partLimit)
      throw new Error("File is too big");
    const decoder = new TextDecoder();
    const text: string[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      total += chunk.length;
      size += chunk.length;
      if (size > partLimit || total > sizeLimit) throw new Error("Archive is too big");
      text.push(decoder.decode(chunk, { stream: !final }));
      if (final) parts.set(file.name, text.join(""));
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  const inputBytes = new Uint8Array(input);
  const chunkSize = 8192;
  for (let start = 0; start < inputBytes.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, inputBytes.length);
    unzip.push(inputBytes.subarray(start, end), end === inputBytes.length);
  }
  return parts;
}

function readXml(entries: Map<string, string>, path: string): XMLDocument {
  const entry = entries.get(path);
  if (!entry || entry.includes("<!DOCTYPE")) throw new Error("Missing or invalid XML");
  const doc = new DOMParser().parseFromString(entry, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Invalid XML");
  return doc;
}

function elements(parent: Document | Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS("*", name));
}

function collectText(root: XMLDocument): string {
  return elements(root, "p")
    .map((paragraph) =>
      elements(paragraph, "t")
        .filter((item) => item.closest("p") === paragraph || !item.closest("p"))
        .map((item) => item.textContent)
        .join("")
    )
    .join("\n");
}

function getRelations(entries: Map<string, string>, path: string): Map<string, string> {
  return new Map(
    elements(readXml(entries, path), "Relationship")
      .filter((item) => item.getAttribute("TargetMode") !== "External")
      .map((item) => [item.getAttribute("Id") ?? "", item.getAttribute("Target") ?? ""])
  );
}

function relationTarget(
  element: Element,
  relations: Map<string, string>,
  directory: string
): string {
  const id =
    element.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "id"
    ) ?? element.getAttributeNS("http://purl.oclc.org/ooxml/officeDocument/relationships", "id");
  const target = id ? relations.get(id) : undefined;
  if (!target) return "";
  return target.startsWith("/") ? target.slice(1) : directory + "/" + target;
}

function readSheets(entries: Map<string, string>): OfficePart[] {
  const shared = entries.has("xl/sharedStrings.xml")
    ? elements(readXml(entries, "xl/sharedStrings.xml"), "si").map((item) =>
        elements(item, "t")
          .map((part) => part.textContent)
          .join("")
      )
    : [];
  const relations = getRelations(entries, "xl/_rels/workbook.xml.rels");
  return elements(readXml(entries, "xl/workbook.xml"), "sheet").flatMap((sheet) => {
    const target = relationTarget(sheet, relations, "xl");
    if (!entries.has(target)) return [];
    const label = sheet.getAttribute("name") ?? "시트";
    const rows = elements(readXml(entries, target), "row")
      .slice(0, maxRows)
      .map((row) => {
        const values: string[] = [];
        for (const cell of elements(row, "c")) {
          const reference = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          const index = reference
            ? [...reference].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) -
              1
            : values.length;
          if (index < 0 || index >= maxColumns) continue;
          const value = elements(cell, "v")[0]?.textContent ?? "";
          const type = cell.getAttribute("t");
          while (values.length < index) values.push("");
          values[index] =
            type === "s"
              ? (shared[Number(value)] ?? "")
              : type === "inlineStr"
                ? elements(cell, "t")
                    .map((item) => item.textContent)
                    .join("")
                : type === "b"
                  ? value === "1"
                    ? "TRUE"
                    : "FALSE"
                  : value;
        }
        return values;
      });
    return [{ label, rows }];
  });
}

export function readOfficePreview(bytes: ArrayBuffer, format: OfficePreviewFormat): OfficePart[] {
  const entries = extractParts(bytes);
  if (format === "docx")
    return [{ label: "본문", text: collectText(readXml(entries, "word/document.xml")) }];
  if (format === "xlsx") return readSheets(entries);
  if (format === "pptx") {
    const relations = getRelations(entries, "ppt/_rels/presentation.xml.rels");
    return elements(readXml(entries, "ppt/presentation.xml"), "sldId").flatMap((slide, index) => {
      const target = relationTarget(slide, relations, "ppt");
      return entries.has(target)
        ? [{ label: index + 1 + "번 슬라이드", text: collectText(readXml(entries, target)) }]
        : [];
    });
  }
  return [...entries.keys()]
    .filter((path) => /^Contents\/section\d+\.xml$/.test(path))
    .sort((left, right) => left.localeCompare(right, "en", { numeric: true }))
    .map((path, index) => ({
      label: index + 1 + "번 구역",
      text: collectText(readXml(entries, path))
    }));
}
