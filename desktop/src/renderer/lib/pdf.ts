import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * PDF 미리보기용 pdf.js. 처음 쓸 때만 불러온다.
 * 화면은 file://에서 열려 Worker를 띄우기 어렵고 CSP도 막으므로,
 * worker 모듈을 같은 스레드에 올려 pdf.js가 그것을 쓰게 한다(문서 몇 쪽을 보는 데는 충분하다).
 * pdf.js 6은 eval로 글꼴을 만들지 않아 CSP의 script-src 'self'를 그대로 둔다.
 */
export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs")]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  const base = new URL("./pdfjs/", document.baseURI).href;
  // pdf.js가 받은 배열을 worker로 넘기며 비우므로 복사본을 준다.
  return pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    enableXfa: false,
  }).promise;
}

/** 한 쪽을 canvas에 그린다. 폭에 맞추고 화면 배율만큼 선명하게. */
export async function renderPage(doc: PDFDocumentProxy, pageNumber: number, canvas: HTMLCanvasElement, width: number) {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const ratio = window.devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: (width / base.width) * ratio });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
  canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
  await page.render({ canvas, viewport }).promise;
}
