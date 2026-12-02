/**
 * خواندن مدرک با مدل تصویری — docs/plans/smart-entry.md تصمیم ۷.
 *
 * ورودی: عکس صفحه‌ها (JPEG، از مرورگر یا خود عکس آپلودی) + متن لایه‌ی PDF/جدول اکسل + نوعی که کاربر گفت.
 * خروجی: `Extracted` — فقط آنچه روی کاغذ هست، بی‌تطبیق با پایگاه (تطبیق کار `match.ts` است).
 * چیزی ذخیره نمی‌شود؛ `service.ts` تصمیم می‌گیرد.
 *
 * ⚠️ مدل‌های ضعیف‌تر رقم غلط با جمع درست می‌دهند (آزمون برتر)؛ پس کنترل جمع‌ها جای «بازبینی ردیف» را نمی‌گیرد.
 */

import OpenAI from "openai";
import { GAPGPT_BASE_URL } from "@/lib/ai/settings";
import { toLatinDigits } from "../money";
import { isSmartKind, type SmartKind } from "./draft";
import { smartCostUsd } from "./settings";

export interface ExtractedLine {
  code: string | null;
  title: string;
  unit: string | null;
  qty: number | null;
  unitPrice: string | null;
  discount: string | null;
  total: string | null;
}

export interface Extracted {
  kind: SmartKind;
  /** ۰ تا ۱ — اطمینان مدل به نوع مدرک */
  kindConfidence: number;
  currency: "RIAL" | "TOMAN" | null;
  seller: { name: string | null; nationalId: string | null; economicCode: string | null; phone: string | null; address: string | null; postalCode: string | null };
  buyerName: string | null;
  docNumber: string | null;
  date: string | null;
  dueDate: string | null;
  lines: ExtractedLine[];
  discount: string | null;
  additions: string | null;
  additionsTitle: string | null;
  vat: string | null;
  total: string | null;
  summary: string | null;
  warnings: string[];
}

export interface ReadInput {
  images: string[];
  text: string | null;
  kindHint: SmartKind | null;
  note: string | null;
  /** نام کسب‌وکار خودمان — تا خریدار و فروشنده جابه‌جا نشوند */
  ourName: string | null;
  apiKey: string;
  model: string;
}

export interface ReadUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  ms: number;
}

const TIMEOUT_MS = 180_000;

const SYSTEM_PROMPT = `You read Iranian business documents (photos, scans or PDF pages) for an accounting system and return ONLY JSON.
Documents can be: a supplier sales invoice (فاکتور فروش / صورتحساب فروش کالا و خدمات / پیش‌فاکتور), an organisation's payroll-deduction list for instalments, a bank transfer / card-to-card / POS receipt, a bill or expense receipt, a cheque, a bank statement, or something else.

Return this JSON:
{"kind": "PURCHASE_INVOICE"|"ORG_PAYMENTS"|"RECEIPT"|"PAYMENT"|"EXPENSE"|"CHEQUE"|"BANK_STATEMENT"|"OTHER",
 "kindConfidence": number 0..1,
 "currency": "RIAL"|"TOMAN"|null,
 "seller": {"name": string|null, "nationalId": string|null, "economicCode": string|null, "phone": string|null, "address": string|null, "postalCode": string|null},
 "buyerName": string|null,
 "docNumber": string|null,
 "date": string|null,
 "dueDate": string|null,
 "lines": [{"code": string|null, "title": string, "unit": string|null, "qty": number|null, "unitPrice": string|null, "discount": string|null, "total": string|null}],
 "discount": string|null, "additions": string|null, "additionsTitle": string|null, "vat": string|null, "total": string|null,
 "summary": string|null,
 "warnings": [string]}

Rules:
- An invoice issued TO our business by a supplier is "PURCHASE_INVOICE" (for us it is a purchase even if the paper says فاکتور فروش). "seller" is always the OTHER side (the supplier), never our business. If our business name is given, the block that matches it is the buyer.
- Official tax invoices have a seller block (مشخصات فروشنده) and a buyer block (مشخصات خریدار): nationalId = شناسه ملی / کد ملی, economicCode = کد اقتصادی / شماره اقتصادی, postalCode = کد پستی.
- Use Latin digits. Copy every digit exactly as printed; never guess or complete a number. Amounts as plain digit strings without separators ("1250000"). If a number is not fully readable, use null and add a warning naming the row.
- currency: the unit printed on the document (ریال or تومان). Iranian official invoices are usually in ریال; if nothing is printed and amounts are typical rial sizes, say "RIAL" and add a warning. Do NOT convert amounts — keep them exactly as printed.
- lines: one entry per goods/service row, top to bottom, in printed order, across all pages. Do not include subtotal / total rows. "code" is the supplier's product code or barcode if printed. "unit" is the unit column (عدد، کارتن، بسته، متر، کیلوگرم…). "unitPrice" is the price of ONE unit (مبلغ واحد / فی). "discount" is the row discount amount (not percent; if only a percent is printed compute nothing and add a warning). "total" is the row amount as printed (مبلغ کل or مبلغ پس از تخفیف — prefer the amount AFTER discount and BEFORE tax if both exist).
- qty: number (may be decimal for weights).
- discount (top level): invoice-level discount not already inside rows. additions: shipping/transport/packaging/other charges added at the bottom (کرایه، حمل، بسته‌بندی), with additionsTitle. vat: total tax (مالیات و عوارض ارزش افزوده). total: the final payable amount (جمع کل / مبلغ قابل پرداخت).
- date / dueDate: as printed, preferably "YYYY/MM/DD" Jalali (e.g. "1405/09/10"). Keep Jalali; do not convert.
- For receipts and other kinds, still fill what applies: total = the amount, docNumber = tracking/reference number, seller = the counter-party (payer or payee other than us), date, and put the essentials in "summary" in Persian. lines may be [].
- summary: one short Persian sentence describing the document.
- warnings: short Persian notes about anything unclear (blurry digits, cut-off rows, a page that looks missing, handwritten corrections).`;

function parseJsonLoose(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const s = (v: unknown, max = 300): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
};

/** رشته‌ی مبلغ → فقط رقم لاتین یا null («۱٬۲۵۰٬۰۰۰ ریال» → "1250000") */
export function cleanAmount(v: unknown): string | null {
  const raw = typeof v === "number" ? (Number.isFinite(v) ? String(Math.round(v)) : "") : typeof v === "string" ? v : "";
  const t = toLatinDigits(raw).replace(/[,٬\s]/g, "").replace(/(ریال|تومان|rial|toman)/gi, "");
  const m = t.match(/^-?\d+(?:[.٫]\d+)?$/);
  if (!m) return null;
  return String(Math.round(Number(t.replace("٫", "."))));
}

function cleanQty(v: unknown): number | null {
  const t = toLatinDigits(String(v ?? "")).replace(/[,٬\s]/g, "").replace("٫", ".").replace("/", ".");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
}

export function normalizeExtracted(raw: Record<string, unknown>): Extracted {
  const seller = (raw.seller && typeof raw.seller === "object" ? raw.seller : {}) as Record<string, unknown>;
  const digits = (v: unknown, max = 20) => {
    const t = s(v, 60);
    return t ? toLatinDigits(t).replace(/[^\d]/g, "").slice(0, max) || null : null;
  };
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  const conf = Number(raw.kindConfidence);
  return {
    kind: isSmartKind(raw.kind) ? raw.kind : "OTHER",
    kindConfidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.5,
    currency: raw.currency === "RIAL" || raw.currency === "TOMAN" ? raw.currency : null,
    seller: {
      name: s(seller.name, 200),
      nationalId: digits(seller.nationalId, 11),
      economicCode: digits(seller.economicCode, 14),
      phone: s(seller.phone, 60) ? toLatinDigits(s(seller.phone, 60)!) : null,
      address: s(seller.address, 500),
      postalCode: digits(seller.postalCode, 10),
    },
    buyerName: s(raw.buyerName, 200),
    docNumber: s(raw.docNumber, 60) ? toLatinDigits(s(raw.docNumber, 60)!) : null,
    date: s(raw.date, 40) ? toLatinDigits(s(raw.date, 40)!) : null,
    dueDate: s(raw.dueDate, 40) ? toLatinDigits(s(raw.dueDate, 40)!) : null,
    lines: lines.slice(0, 300).map((x) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        code: s(l.code, 80) ? toLatinDigits(s(l.code, 80)!) : null,
        title: s(l.title, 300) ?? "",
        unit: s(l.unit, 40),
        qty: cleanQty(l.qty),
        unitPrice: cleanAmount(l.unitPrice),
        discount: cleanAmount(l.discount),
        total: cleanAmount(l.total),
      };
    }).filter((l) => l.title || l.unitPrice || l.total),
    discount: cleanAmount(raw.discount),
    additions: cleanAmount(raw.additions),
    additionsTitle: s(raw.additionsTitle, 100),
    vat: cleanAmount(raw.vat),
    total: cleanAmount(raw.total),
    summary: s(raw.summary, 500),
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map((w) => s(w, 300)).filter((w): w is string => !!w).slice(0, 20) : [],
  };
}

export async function readDocument(input: ReadInput): Promise<{ extracted: Extracted; usage: ReadUsage }> {
  const client = new OpenAI({ apiKey: input.apiKey, baseURL: GAPGPT_BASE_URL, timeout: TIMEOUT_MS, maxRetries: 1 });
  const intro = [
    input.ourName ? `Our business (the buyer on purchase invoices): ${input.ourName}` : null,
    input.kindHint ? `The uploader says this document is: ${input.kindHint}` : "The uploader did not say what this document is; detect it.",
    input.note ? `Uploader's note: ${input.note}` : null,
    input.images.length > 1 ? `There are ${input.images.length} images: consecutive pages (or overlapping parts) of the same document.` : null,
    input.text
      ? `Text extracted from the file follows (from a PDF text layer or a spreadsheet; Persian word order may be scrambled — trust the images for layout, use this text to confirm digits):\n<<<\n${input.text.slice(0, 30_000)}\n>>>`
      : null,
  ].filter(Boolean).join("\n");
  const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [{ type: "text", text: intro }];
  for (const url of input.images) content.push({ type: "image_url", image_url: { url, detail: "high" } });

  const started = Date.now();
  let res: OpenAI.Chat.Completions.ChatCompletion;
  try {
    res = await client.chat.completions.create({
      model: input.model,
      temperature: 0,
      max_tokens: 12_000,
      ...(input.model.startsWith("claude") ? {} : { response_format: { type: "json_object" as const } }),
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content },
      ],
    });
  } catch (e) {
    throw new Error(explainError(e));
  }
  const raw = parseJsonLoose(res.choices[0]?.message?.content ?? "");
  if (!raw) throw new Error("پاسخ هوش مصنوعی قابل خواندن نبود؛ «دوباره بخوان» را بزنید");
  const inT = res.usage?.prompt_tokens ?? 0;
  const outT = res.usage?.completion_tokens ?? 0;
  return {
    extracted: normalizeExtracted(raw),
    usage: { model: input.model, inputTokens: inT, outputTokens: outT, costUsd: smartCostUsd(input.model, inT, outT), ms: Date.now() - started },
  };
}

function explainError(e: unknown): string {
  const err = e as { status?: number; message?: string; name?: string };
  const msg = err?.message ?? "";
  if (err?.name === "APIConnectionTimeoutError" || /timed? ?out/i.test(msg)) return "خواندن مدرک بیش از حد طول کشید؛ دوباره امتحان کنید";
  if (err?.status === 401) return "کلید GapGPT نامعتبر است؛ «تنظیمات هوش مصنوعی» را بررسی کنید";
  if (err?.status === 402 || /quota|balance|credit|insufficient/i.test(msg)) return "اعتبار حساب GapGPT کافی نیست";
  if (err?.status === 429) return "تعداد درخواست‌ها زیاد است؛ یک دقیقه بعد دوباره بخوانید";
  if (err?.status === 404 || (/model/i.test(msg) && /not|exist|support/i.test(msg))) return "مدل انتخاب‌شده در GapGPT در دسترس نیست؛ در تنظیمات ثبت هوشمند مدل دیگری انتخاب کنید";
  return `خطای سرویس هوش مصنوعی${err?.status ? ` (کد ${err.status})` : ""}: ${msg.slice(0, 200)}`;
}
