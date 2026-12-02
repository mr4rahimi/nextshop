/**
 * فایل‌های ثبت هوشمند — docs/plans/smart-entry.md تصمیم ۴ و «تله‌ها».
 *
 * - فایل اصلی (عکس، PDF، اکسل) پیوست عادی است با `docType = "AccSmartDoc"`؛ با ثبت نهایی همان ردیف به سند
 *   نهایی (`AccInvoice` …) منتقل می‌شود، پس یک نسخه و یک مسیر دسترسی.
 * - عکس صفحه‌ها (برای مدل و نمایش کنار فرم بازبینی) در `<ریشه‌ی فایل‌ها>/smart/<id>/pN.jpg`. PDF را مرورگر
 *   با pdfjs به عکس می‌کند؛ عکس آپلودی را اینجا sharp به JPEG حداکثر ۲۰۰۰ پیکسل می‌برد.
 */

import { createHash } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { AccError } from "../errors";
import { filesRoot } from "../attachments";
import { readSheetFile } from "../import/sheet";

export interface PageRef {
  path: string;
  w: number;
  h: number;
}

const MAX_SIDE = 2000;
export const MAX_PAGES = 12;

function smartDir(docId: string) {
  if (!/^[a-z0-9]+$/i.test(docId)) throw new AccError("شناسه‌ی مدرک نامعتبر است", 400);
  return path.join(path.resolve(filesRoot()), "smart", docId);
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export const isImageName = (name: string) => /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(name);
export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isSheetName = (name: string) => /\.(xlsx|csv)$/i.test(name);

/** هر عکس ← JPEG سرپا (EXIF) با ضلع بلند حداکثر ۲۰۰۰؛ ذخیره به‌عنوان صفحه‌ی بعدی */
export async function savePage(docId: string, index: number, bytes: Buffer): Promise<PageRef> {
  const sharp = (await import("sharp")).default;
  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    out = await sharp(bytes, { failOn: "none" })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new AccError("این عکس باز نشد؛ JPG یا PNG بفرستید");
  }
  const dir = smartDir(docId);
  await mkdir(dir, { recursive: true });
  const name = `p${index + 1}.jpg`;
  await writeFile(path.join(dir, name), out.data);
  return { path: `smart/${docId}/${name}`, w: out.info.width, h: out.info.height };
}

export async function readPage(rel: string): Promise<Buffer> {
  const root = path.resolve(filesRoot());
  const p = path.resolve(root, rel);
  if (!p.startsWith(root + path.sep + "smart" + path.sep)) throw new AccError("مسیر نامعتبر است", 400);
  try {
    return await readFile(p);
  } catch {
    throw new AccError("عکس این صفحه روی سرور نیست", 404);
  }
}

export async function pageDataUrls(pages: PageRef[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of pages.slice(0, MAX_PAGES)) out.push(`data:image/jpeg;base64,${(await readPage(p.path)).toString("base64")}`);
  return out;
}

/** اکسل/CSV ← متن جدولی برای مدل (هر برگه، هر ردیف با «|») */
export function sheetText(name: string, bytes: Buffer): string {
  const sheets = readSheetFile(name, bytes);
  const parts: string[] = [];
  for (const s of sheets) {
    const rows = s.rows.filter((r) => r.some((c) => String(c ?? "").trim())).slice(0, 400);
    if (!rows.length) continue;
    parts.push(`# ${s.name}\n${rows.map((r) => r.map((c) => String(c ?? "").replace(/\s+/g, " ").trim()).join(" | ")).join("\n")}`);
  }
  if (!parts.length) throw new AccError("فایل اکسل خالی است");
  return parts.join("\n\n").slice(0, 60_000);
}
