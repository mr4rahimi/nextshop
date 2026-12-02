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
  /** نبود = image/jpeg (صفحه‌های قدیمی) */
  mime?: string;
}

const MAX_SIDE = 2000;
export const MAX_PAGES = 12;
/** عکسی که بی sharp همان‌طور ذخیره می‌شود — مدل‌ها بیشتر از این را نمی‌پذیرند */
const MAX_RAW = 8 * 1024 * 1024;

function smartDir(docId: string) {
  if (!/^[a-z0-9]+$/i.test(docId)) throw new AccError("شناسه‌ی مدرک نامعتبر است", 400);
  return path.join(path.resolve(filesRoot()), "smart", docId);
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export const isImageName = (name: string) => /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(name);
export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isSheetName = (name: string) => /\.(xlsx|csv)$/i.test(name);

/** نوع عکس از امضای فایل — فقط آنچه مدل‌های تصویری می‌پذیرند */
function sniff(b: Buffer): { mime: string; ext: string } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return { mime: "image/png", ext: "png" };
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

/** اندازه‌ی JPEG/PNG از سرآیند (بی sharp) — فقط برای نمایش */
function dims(b: Buffer, mime: string): { w: number; h: number } {
  try {
    if (mime === "image/png") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (mime === "image/jpeg") {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) break;
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch {}
  return { w: 0, h: 0 };
}

/**
 * هر عکس ← صفحه‌ی بعدی. مرورگر عکس‌ها را خودش کوچک و JPEG می‌کند (`prepare.ts`)؛ اینجا اگر sharp در دسترس
 * بود باز هم سرپا (EXIF) و حداکثر ۲۰۰۰ پیکسل می‌شود. ⚠️ sharp روی سرورِ بی x86-64-v2 (9dm) بار نمی‌شود؛
 * آن‌وقت JPEG/PNG/WebP همان‌طور ذخیره می‌شود.
 */
export async function savePage(docId: string, index: number, bytes: Buffer): Promise<PageRef> {
  let data: Buffer | null = null;
  let mime = "image/jpeg";
  let ext = "jpg";
  let w = 0;
  let h = 0;
  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(bytes, { failOn: "none" })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    data = out.data;
    w = out.info.width;
    h = out.info.height;
  } catch (e) {
    const kind = sniff(bytes);
    if (!kind) {
      console.warn("[smart-page] sharp:", (e as Error).message?.split("\n")[0]);
      throw new AccError("این عکس باز نشد؛ JPG یا PNG بفرستید (عکس HEIC آیفون را با «انتخاب فایل» از گالری بفرستید تا مرورگر تبدیلش کند)");
    }
    if (bytes.length > MAX_RAW) throw new AccError("عکس بیش از ۸ مگابایت است؛ کوچک‌ترش را بفرستید");
    data = bytes;
    ({ mime, ext } = kind);
    ({ w, h } = dims(bytes, mime));
  }
  const dir = smartDir(docId);
  await mkdir(dir, { recursive: true });
  const name = `p${index + 1}.${ext}`;
  await writeFile(path.join(dir, name), data);
  return { path: `smart/${docId}/${name}`, w, h, ...(mime !== "image/jpeg" ? { mime } : {}) };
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
  for (const p of pages.slice(0, MAX_PAGES)) out.push(`data:${p.mime ?? "image/jpeg"};base64,${(await readPage(p.path)).toString("base64")}`);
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
