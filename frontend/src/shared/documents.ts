export interface DocumentInfo {
  id: string;
  name: string;
  size: number;
  addedAt: string;
}

export type DocumentResult<T> =
  { status: "ok"; data: T } | { status: "cancelled" } | { status: "error"; message: string };

export type DocumentPreviewContent =
  | { kind: "image" | "audio" | "video"; mime: string; bytes: ArrayBuffer }
  | { kind: "pdf"; bytes: ArrayBuffer }
  | { kind: "office"; format: OfficePreviewFormat; bytes: ArrayBuffer }
  | { kind: "text"; text: string };

export type OfficePreviewFormat = "docx" | "xlsx" | "pptx" | "hwpx";
export type DocumentLocation = "library" | "trash";
export type DocumentAction = "trash" | "restore" | "purge";

export interface DocumentsApi {
  list: (
    location?: DocumentLocation
  ) => Promise<DocumentResult<{ documents: DocumentInfo[]; skipped: number }>>;
  add: () => Promise<DocumentResult<{ added: DocumentInfo[]; failed: number }>>;
  preview: (id: string) => Promise<DocumentResult<DocumentPreviewContent>>;
  export: (id: string) => Promise<DocumentResult<null>>;
  change: (id: string, action: DocumentAction) => Promise<DocumentResult<null>>;
}
