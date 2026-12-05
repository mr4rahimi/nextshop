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
  /** فایل پرداخت سازمان: نام سازمان، ماه، هر نفر */
  orgName: string | null;
  period: string | null;
  people: ExtractedPerson[];
  /** رسید واریز/کارت‌به‌کارت/پوز (و رسید پرداخت به دیگران) */
  receipt: ExtractedReceipt | null;
  /** فاز ۳ */
  cheque: ExtractedCheque | null;
  expense: ExtractedExpense | null;
  statement: ExtractedStatement | null;
}

export interface ExtractedCheque {
  serialNo: string | null;
  sayadId: string | null;
  bankName: string | null;
  branch: string | null;
  ownerName: string | null;
  payTo: string | null;
  dueDate: string | null;
}

export interface ExtractedExpense {
  /** «قبض برق»، «اجاره‌ی مغازه»، «کرایه‌ی حمل» */
  title: string | null;
  billId: string | null;
  paymentId: string | null;
  /** روی مدرک «پرداخت شد» یا رسید پرداخت است */
  paid: boolean | null;
}

export interface ExtractedStatementRow {
  date: string | null;
  description: string | null;
  refNo: string | null;
  deposit: string | null;
  withdrawal: string | null;
  balance: string | null;
}

export interface ExtractedStatement {
  accountNo: string | null;
  cardNo: string | null;
  owner: string | null;
  openingBalance: string | null;
  closingBalance: string | null;
  rows: ExtractedStatementRow[];
}

export interface ExtractedPerson {
  name: string | null;
  employeeCode: string | null;
  nationalId: string | null;
  mobile: string | null;
  amount: string | null;
}

export interface ExtractedReceipt {
  payerName: string | null;
  payerCard: string | null;
  payerMobile: string | null;
  destCard: string | null;
  destAccount: string | null;
  bankName: string | null;
  time: string | null;
  method: "CARD_TRANSFER" | "BANK_TRANSFER" | "POS" | "CASH" | null;
  /** پرداخت به دیگران: گیرنده */
  payeeName: string | null;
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
  /** عکس کم‌وضوح است (`lowResPages`) — مدل به‌جای حدس زدن null بدهد */
  lowRes?: boolean;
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
 "warnings": [string],
 "orgName": string|null, "period": string|null,
 "people": [{"name": string|null, "employeeCode": string|null, "nationalId": string|null, "mobile": string|null, "amount": string|null}],
 "receipt": {"payerName": string|null, "payeeName": string|null, "payerCard": string|null, "payerMobile": string|null, "destCard": string|null, "destAccount": string|null, "bankName": string|null, "time": string|null, "method": "CARD_TRANSFER"|"BANK_TRANSFER"|"POS"|"CASH"|null} | null,
 "cheque": {"serialNo": string|null, "sayadId": string|null, "bankName": string|null, "branch": string|null, "ownerName": string|null, "payTo": string|null, "dueDate": string|null} | null,
 "expense": {"title": string|null, "billId": string|null, "paymentId": string|null, "paid": boolean|null} | null,
 "statement": {"accountNo": string|null, "cardNo": string|null, "owner": string|null, "openingBalance": string|null, "closingBalance": string|null, "rows": [{"date": string|null, "description": string|null, "refNo": string|null, "deposit": string|null, "withdrawal": string|null, "balance": string|null}]} | null}

Rules:
- An invoice issued TO our business by a supplier is "PURCHASE_INVOICE" (for us it is a purchase even if the paper says فاکتور فروش). "seller" is always the OTHER side (the supplier), never our business. If our business name is given, the block that matches it is the buyer.
- Official tax invoices have a seller block (مشخصات فروشنده) and a buyer block (مشخصات خریدار): nationalId = شناسه ملی / کد ملی, economicCode = کد اقتصادی / شماره اقتصادی, postalCode = کد پستی.
- Use Latin digits. Copy every digit exactly as printed; never guess or complete a number. Amounts as plain digit strings without separators ("1250000"). If a number is not fully readable, use null and add a warning naming the row.
- currency: the unit printed on the document (ریال or تومان). Iranian official invoices are usually in ریال; if nothing is printed and amounts are typical rial sizes, say "RIAL" and add a warning. Do NOT convert amounts — keep them exactly as printed.
- lines: one entry per goods/service row, top to bottom, in printed order, across all pages. Many invoices print the same description for several sizes/colours and only the barcode differs: copy "code" exactly for every row, it is the main key. Some glyphs (sizes) may be missing or shown as empty boxes — leave them out of the title, never invent them. Do not include subtotal / total rows. "code" is the supplier's product code or barcode if printed. "unit" is the unit column (عدد، کارتن، بسته، متر، کیلوگرم…). "unitPrice" is the price of ONE unit (مبلغ واحد / فی). "discount" is the row discount amount (not percent; if only a percent is printed compute nothing and add a warning). "total" is the row amount as printed (مبلغ کل or مبلغ پس از تخفیف — prefer the amount AFTER discount and BEFORE tax if both exist).
- qty: number (may be decimal for weights).
- discount (top level): invoice-level discount not already inside rows. additions: shipping/transport/packaging/other charges added at the bottom (کرایه، حمل، بسته‌بندی), with additionsTitle. vat: total tax (مالیات و عوارض ارزش افزوده). total: the final payable amount (جمع کل / مبلغ قابل پرداخت).
- date / dueDate: as printed, preferably "YYYY/MM/DD" Jalali (e.g. "1405/09/10"). Keep Jalali; do not convert.
- For receipts and other kinds, still fill what applies: total = the amount, docNumber = tracking/reference number, seller = the counter-party (payer or payee other than us), date, and put the essentials in "summary" in Persian. lines may be [].
- ORG_PAYMENTS (an organisation's list of payroll deductions / instalments it paid us for its employees, e.g. «لیست کسور اقساط», «گزارش کسر از حقوق»): orgName = the organisation (the payer, not us); period = the Jalali month the deductions are for, as "YYYY/MM" (e.g. "1405/08"; convert a month name like «آبان ۱۴۰۵» to "1405/08"); people = one entry per employee row in printed order with name (full name), employeeCode (کد پرسنلی / شماره مستخدم), nationalId (کد ملی), mobile, amount (the deducted amount for that person). total = the list total if printed. lines = []. currency as printed.
- RECEIPT (money WE received from a customer: card-to-card receipt «کارت به کارت», bank deposit slip «فیش واریز», internet/mobile bank transfer screenshot, POS slip): total = the amount transferred; docNumber = the tracking / reference number (شماره پیگیری، شماره مرجع، کد رهگیری); date = the transaction date; receipt.payerName = the sender (صاحب کارت مبدأ / واریزکننده); receipt.payerCard = source card number exactly as printed (often masked like 6037-99**-****-1234); receipt.payerMobile if printed; receipt.destCard / receipt.destAccount = destination card / account / sheba as printed; receipt.bankName = the bank of the receipt; receipt.time = "HH:MM"; receipt.method = CARD_TRANSFER for card-to-card, BANK_TRANSFER for پایا/ساتنا/حساب‌به‌حساب/deposit, POS for a card-reader slip. seller = {name: the payer}. A transfer FROM us to someone else is "PAYMENT", not RECEIPT.
- PAYMENT (money WE paid to someone else — a supplier, landlord…: card-to-card / transfer receipt from our account): same "receipt" fields; receipt.payeeName = the receiver (صاحب کارت/حساب مقصد); seller = {name: the receiver}; payerCard = our source card.
- CHEQUE (a photo of a paper cheque we received): total = cheque amount (رقمی; confirm with the amount in words); cheque.serialNo = سریال/شماره چک; cheque.sayadId = the 16-digit «شناسه صیادی» exactly; cheque.bankName / branch (شعبه); cheque.ownerName = account holder printed on the cheque (صاحب حساب); cheque.payTo = «در وجه» name; cheque.dueDate = the date written on the cheque (سررسید) as "YYYY/MM/DD". seller = {name: ownerName}.
- EXPENSE (a bill or an expense receipt: قبض برق/آب/گاز/تلفن/اینترنت، اجاره، کرایه حمل، تعمیرات، خرید خدمات): expense.title = short Persian label of what it is for («قبض برق مغازه», «کرایه حمل»); expense.billId = شناسه قبض; expense.paymentId = شناسه پرداخت; expense.paid = true if it is a payment receipt / stamped paid, false if it is a bill still to be paid, null if unclear; total = payable amount (مبلغ قابل پرداخت / مبلغ قبض); vat = tax line if printed separately; docNumber = bill/invoice number or tracking number of the payment; date = bill or payment date; seller = the company/person paid (اداره برق، موجر…). lines: only if the document lists several separate charges worth booking separately; otherwise [].
- BANK_STATEMENT (صورت‌حساب / گردش حساب): seller.name = bank name; statement.accountNo / cardNo / owner; statement.rows = EVERY transaction row in printed order with date as printed ("1405/09/01" or "14050901"), description (شرح), refNo (شماره پیگیری/سند/مرجع), deposit (واریز/بستانکار) or withdrawal (برداشت/بدهکار) as plain digits (one of them, the other null), balance (مانده) as printed (negative with "-"); openingBalance = مانده اول دوره / مانده قبل if printed, closingBalance = مانده پایان if printed. Do not skip rows; do not add summary rows. lines = [].
- For other kinds use "people": [], "receipt": null, "cheque": null, "expense": null, "statement": null.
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
    orgName: s(raw.orgName, 200),
    period: s(raw.period, 40) ? toLatinDigits(s(raw.period, 40)!) : null,
    people: (Array.isArray(raw.people) ? raw.people : []).slice(0, 3000).map((x) => {
      const p = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      const lat = (v: unknown, max = 40) => (s(v, max) ? toLatinDigits(s(v, max)!) : null);
      return { name: s(p.name, 200), employeeCode: lat(p.employeeCode), nationalId: digits(p.nationalId, 10), mobile: digits(p.mobile, 12), amount: cleanAmount(p.amount) };
    }).filter((p) => p.amount && (p.name || p.employeeCode || p.nationalId || p.mobile)),
    receipt: normalizeReceipt(raw.receipt),
    cheque: normalizeCheque(raw.cheque),
    expense: normalizeExpense(raw.expense),
    statement: normalizeStatement(raw.statement),
  };
}

const lat = (x: unknown, max = 60) => (s(x, max) ? toLatinDigits(s(x, max)!) : null);

function normalizeCheque(v: unknown): ExtractedCheque | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  return { serialNo: lat(r.serialNo, 40), sayadId: lat(r.sayadId, 30)?.replace(/\D/g, "") || null, bankName: s(r.bankName, 60), branch: s(r.branch, 100), ownerName: s(r.ownerName, 200), payTo: s(r.payTo, 200), dueDate: lat(r.dueDate, 40) };
}

function normalizeExpense(v: unknown): ExtractedExpense | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  return { title: s(r.title, 200), billId: lat(r.billId, 40), paymentId: lat(r.paymentId, 40), paid: typeof r.paid === "boolean" ? r.paid : null };
}

/** مبلغ صورت‌حساب: رقم با علامت منفی احتمالی */
const signedAmount = (v: unknown): string | null => {
  const t = toLatinDigits(typeof v === "number" ? String(v) : typeof v === "string" ? v : "").replace(/[,٬\s]/g, "").replace(/[−–]/g, "-");
  const neg = /^-|^\(.*\)$|-$/.test(t);
  const c = cleanAmount(t.replace(/[()-]/g, ""));
  return c === null ? null : neg && c !== "0" ? `-${c}` : c;
};

function normalizeStatement(v: unknown): ExtractedStatement | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const rows = Array.isArray(r.rows) ? r.rows : [];
  return {
    accountNo: lat(r.accountNo, 40),
    cardNo: lat(r.cardNo, 40),
    owner: s(r.owner, 200),
    openingBalance: signedAmount(r.openingBalance),
    closingBalance: signedAmount(r.closingBalance),
    rows: rows.slice(0, 2000).map((x) => {
      const w = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return { date: lat(w.date, 40), description: s(w.description, 300), refNo: lat(w.refNo, 60), deposit: signedAmount(w.deposit), withdrawal: signedAmount(w.withdrawal), balance: signedAmount(w.balance) };
    }),
  };
}

function normalizeReceipt(v: unknown): ExtractedReceipt | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const method = ["CARD_TRANSFER", "BANK_TRANSFER", "POS", "CASH"].includes(r.method as string) ? (r.method as ExtractedReceipt["method"]) : null;
  return { payerName: s(r.payerName, 200), payeeName: s(r.payeeName, 200), payerCard: lat(r.payerCard), payerMobile: lat(r.payerMobile, 20), destCard: lat(r.destCard), destAccount: lat(r.destAccount), bankName: s(r.bankName, 60), time: lat(r.time, 20), method };
}

export async function readDocument(input: ReadInput): Promise<{ extracted: Extracted; usage: ReadUsage }> {
  const client = new OpenAI({ apiKey: input.apiKey, baseURL: GAPGPT_BASE_URL, timeout: TIMEOUT_MS, maxRetries: 1 });
  const intro = [
    input.ourName ? `Our business (the buyer on purchase invoices): ${input.ourName}` : null,
    input.kindHint ? `The uploader says this document is: ${input.kindHint}` : "The uploader did not say what this document is; detect it.",
    input.note ? `Uploader's note: ${input.note}` : null,
    input.lowRes
      ? "The image is LOW RESOLUTION (a compressed phone photo): small digits may be only a few pixels. Read only what is clearly legible; for any digit, code or name you are not sure of, use null and add a warning — a wrong guess is worse than an empty field."
      : null,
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
      // هر ردیف فاکتور حدود ۱۰۰ توکن خروجی است (فاکتور ۶۱ ردیفی کرال ۵٬۷۵۰)؛ ۳۲ هزار ≈ ۳۰۰ ردیف
      max_tokens: 32_000,
      ...(input.model.startsWith("claude") ? {} : { response_format: { type: "json_object" as const } }),
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content },
      ],
    });
  } catch (e) {
    throw new Error(explainError(e));
  }
  if (res.choices[0]?.finish_reason === "length") throw new Error("مدرک بیش از حد بلند است و خواندنش نیمه‌کاره ماند؛ صفحه‌ها را در دو یا چند مدرک جدا بفرستید");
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
