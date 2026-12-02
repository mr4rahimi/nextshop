"use client";

/**
 * آماده‌کردن مدرک در مرورگر پیش از آپلود — docs/plans/smart-entry.md فاز ۱.
 *
 * PDF ← عکس JPEG هر صفحه (ضلع بلند حدود ۲۰۰۰ پیکسل؛ مدل‌های تصویری بیشتر از این را کوچک می‌کنند)
 * + متن لایه‌ی PDF (برای تأیید رقم‌ها؛ PDF اسکن‌شده متن ندارد). pdf.js از `public/pdfjs` خودمان می‌آید
 * (نسخه‌ی legacy، مثل برتر سی‌آر‌ام) — `scripts/copy-pdfjs-assets.mjs`.
 */

type PdfModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfModule: Promise<PdfModule> | null = null;
function loadPdfJs() {
  pdfModule ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
    m.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
    return m;
  });
  return pdfModule;
}

const MAX_SIDE = 2000;
export const MAX_PDF_PAGES = 12;

export interface Prepared {
  pages: Blob[];
  text: string;
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), "image/jpeg", 0.88));
}

export async function preparePdf(file: File): Promise<Prepared> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
  });
  const doc = await task.promise;
  try {
    const pages: Blob[] = [];
    const texts: string[] = [];
    const n = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(4, MAX_SIDE / Math.max(v1.width, v1.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      pages.push(await toJpeg(canvas));
      // متن صفحه: آیتم‌ها به ترتیب سطر (y) — ترتیب واژه‌های فارسی ممکن است برعکس باشد؛ فقط کمک به رقم‌هاست
      const tc = await page.getTextContent();
      const rows = new Map<number, string[]>();
      for (const it of tc.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        const y = Math.round(it.transform[5] / 3);
        rows.set(y, [...(rows.get(y) ?? []), it.str.trim()]);
      }
      const lines = [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, w]) => w.join("  "));
      if (lines.length) texts.push(`--- صفحه ${i} ---\n${lines.join("\n")}`);
      page.cleanup();
    }
    return { pages, text: texts.join("\n\n").slice(0, 60_000) };
  } finally {
    void task.destroy();
  }
}

/**
 * عکس ← JPEG سرپا با ضلع بلند حداکثر ۲۰۰۰. `createImageBitmap` جهت EXIF را خودش اعمال می‌کند. عکسی که مرورگر
 * باز نمی‌کند (HEIC در کروم) همان فایل اصلی می‌رود و سرور تصمیم می‌گیرد. سرور sharp را لازم ندارد (9dm ندارد).
 */
export async function prepareImage(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    try {
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      return await toJpeg(canvas);
    } finally {
      bmp.close();
    }
  } catch {
    return file;
  }
}

export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
export const isSheet = (f: File) => /\.(xlsx|csv)$/i.test(f.name);
export const isImage = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|gif|avif)$/i.test(f.name);
