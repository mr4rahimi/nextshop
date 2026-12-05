/**
 * پیش‌نویس ثبت هوشمند — شکل داده، تبدیل به ورودی فاکتور و کنترل‌های اطمینان.
 * docs/plans/smart-entry.md بخش «کنترل‌های اطمینان».
 *
 * ⚠️ Prisma ایمپورت نمی‌شود؛ صفحه‌ی بازبینی در مرورگر همین کنترل‌ها را با هر ویرایش دوباره حساب می‌کند
 *    و سرور هنگام تأیید یک بار دیگر (با داده‌ی تازه‌ی پایگاه) — رنگ‌ها هرگز فقط از مرورگر پذیرفته نمی‌شوند.
 *
 * همه‌ی مبلغ‌ها **تومان** و رشته‌ی رقمی‌اند (قرارداد حسابداری). فاکتور ریالی هنگام خواندن ÷ ۱۰ می‌شود
 * و `currency` فقط می‌گوید روی کاغذ چه بود.
 */

import { calcInvoice, CalcError, type CalcLineInput } from "../invoices/calc";
import { faNum, formatAmount, toLatinDigits } from "../money";

export type SmartKind = "PURCHASE_INVOICE" | "ORG_PAYMENTS" | "RECEIPT" | "PAYMENT" | "EXPENSE" | "CHEQUE" | "BANK_STATEMENT" | "OTHER";

export const SMART_KIND_LABELS: Record<SmartKind, string> = {
  PURCHASE_INVOICE: "فاکتور خرید",
  ORG_PAYMENTS: "فایل پرداخت سازمان (اقساط)",
  RECEIPT: "رسید دریافت / واریز مشتری",
  PAYMENT: "رسید پرداخت به دیگران",
  EXPENSE: "قبض و هزینه",
  CHEQUE: "چک",
  BANK_STATEMENT: "صورت‌حساب بانک",
  OTHER: "نامشخص",
};

/** نوع‌هایی که ثبتشان ساخته شده — بقیه در فازهای بعد (سند بخش «فازها») */
export const READY_KINDS: SmartKind[] = ["PURCHASE_INVOICE", "ORG_PAYMENTS", "RECEIPT", "PAYMENT", "CHEQUE", "EXPENSE", "BANK_STATEMENT"];

export const isSmartKind = (v: unknown): v is SmartKind => typeof v === "string" && v in SMART_KIND_LABELS;

export type SmartStatus = "QUEUED" | "READING" | "READY" | "FAILED" | "AWAITING" | "POSTED" | "DISCARDED";

export const SMART_STATUS_LABELS: Record<SmartStatus, string> = {
  QUEUED: "در صف خواندن",
  READING: "در حال خواندن",
  READY: "آماده‌ی بازبینی",
  FAILED: "خوانده نشد",
  AWAITING: "منتظر تأیید مدیر",
  POSTED: "ثبت شد",
  DISCARDED: "کنار گذاشته شد",
};

/** اطلاعات طرف معامله آن‌طور که روی مدرک چاپ شده */
export interface PrintedParty {
  name: string | null;
  nationalId: string | null;
  economicCode: string | null;
  phone: string | null;
  address: string | null;
  postalCode: string | null;
}

export type LineMatch = "memory" | "code" | "fuzzy" | "manual" | "new" | null;

export interface Candidate {
  id: string;
  title: string;
  code: string | null;
  score: number;
}

export interface DraftLine {
  key: string;
  /** کد/بارکد کالا روی فاکتور تأمین‌کننده */
  code: string | null;
  /** شرح چاپ‌شده */
  title: string;
  /** واحد چاپ‌شده (عدد، کارتن…) */
  unit: string | null;
  /** تعداد به واحد چاپ‌شده — ممکن است اعشاری خوانده شود و کنترل قرمزش می‌کند */
  qty: number;
  /** فی هر واحد چاپ‌شده، تومان */
  unitPrice: string;
  discount: string;
  /** مبلغ ردیف چاپ‌شده (برای کنترل)، تومان */
  printedTotal: string | null;
  itemId: string | null;
  itemTitle: string | null;
  itemCode: string | null;
  /** بسته‌ی کارت کالا — برای تبدیل ردیف بسته‌ای */
  itemPackSize: number | null;
  itemUnit: string | null;
  /** هر واحد چاپ‌شده چند واحد پایه‌ی کالای ماست */
  factor: number;
  match: LineMatch;
  score?: number;
  candidates?: Candidate[];
  /** آخرین فی خرید همین کالا برای یک واحد پایه (تومان) */
  lastPrice?: string | null;
  /** ردیف خدمت (کرایه، نصب…) — حساب هزینه به‌جای کالا */
  accountId?: string | null;
  accountName?: string | null;
  /** این ردیف ثبت نشود (جمع جزء، توضیح…) */
  skip?: boolean;
}

export interface PurchaseDraft {
  kind: "PURCHASE_INVOICE";
  /** واحد مبلغ روی کاغذ — مبلغ‌های همین پیش‌نویس همیشه تومان‌اند */
  currency: "TOMAN" | "RIAL";
  printed: PrintedParty;
  partyId: string | null;
  partyName: string | null;
  partyMatch: "id" | "phone" | "name" | "manual" | "new" | null;
  partyCandidates?: { id: string; name: string; code: number; why: string }[];
  docRef: string | null;
  /** «YYYY-MM-DD» میلادی (روز) */
  date: string | null;
  /** تاریخ آن‌طور که چاپ شده */
  dateText: string | null;
  dueDate: string | null;
  warehouseId: string | null;
  lines: DraftLine[];
  invoiceDiscount: string;
  additions: string;
  additionsTitle: string | null;
  /** مالیات چاپ‌شده‌ی کل فاکتور */
  vatTotal: string;
  /** نرخ مالیات ردیف‌ها (صدم درصد) وقتی کسب‌وکار مشمول ارزش افزوده است */
  vatRateBp: number;
  /** جمع کل چاپ‌شده — مبنای کنترل */
  printedTotal: string | null;
  note: string | null;
}

/** پیش‌نویس فاکتور خرید؛ فایل سازمان و رسید در draft-money.ts */
export type SmartDraft = PurchaseDraft;

export type FlagLevel = "red" | "amber" | "green";
export interface Flag {
  level: FlagLevel;
  /** party | date | docRef | total | dup | line | file */
  field: string;
  line?: number;
  msg: string;
  /** پیوند «دیدن» کنار پیام (تکراری، تطبیق بانکی) */
  href?: string;
}

/** داده‌ای از پایگاه که کنترل‌ها لازم دارند (سرور می‌سازد و برای مرورگر هم می‌فرستد) */
export interface CheckContext {
  vatEnabled: boolean;
  priceAlertPct: number;
  /** کالاهای پیش‌نویس: بسته، غیرفعال، سریال‌دار */
  items: Record<string, { title: string; packSize: number | null; isActive: boolean; hasSerial: boolean }>;
  /** مدرک یا فاکتور دیگری با همین فایل/شماره/مبلغ */
  duplicates: { level: FlagLevel; msg: string; href?: string | null }[];
  /** امروز «YYYY-MM-DD» */
  today: string;
}

// ── اعداد ────────────────────────────────────────────────────────────────

export const big = (v: string | null | undefined): bigint => {
  const s = toLatinDigits(String(v ?? "")).replace(/[,٬\s]/g, "");
  return /^-?\d+$/.test(s) ? BigInt(s) : 0n;
};

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

// ── تبدیل به فاکتور ───────────────────────────────────────────────────────

export interface InvoiceLineOut extends CalcLineInput {
  productId: string | null;
  title: string;
  unit: string | null;
  packSize: number | null;
  qty: number;
  unitPrice: bigint;
  discount: bigint;
  vatRateBp: number;
  accountId: string | null;
}

/**
 * ردیف‌های پیش‌نویس ← ردیف‌های `saveInvoice`. ردیف با ضریب (کارتن ۱۲تایی) به واحد پایه برده می‌شود:
 * اگر بسته‌ی کارت کالا همان ضریب است ردیف بسته‌ای می‌شود (دقیق)؛ وگرنه فی پایه = ⌈فی ÷ ضریب⌉ و
 * زیادی گرد کردن تخفیف همان ردیف می‌شود تا مبلغ ردیف درست همان کاغذ بماند.
 */
export function draftLines(d: PurchaseDraft, vatEnabled: boolean): { lines: InvoiceLineOut[]; errors: Flag[] } {
  const lines: InvoiceLineOut[] = [];
  const errors: Flag[] = [];
  d.lines.forEach((l, i) => {
    if (l.skip) return;
    const at = `ردیف ${faNum(i + 1)}`;
    const price = big(l.unitPrice);
    let discount = big(l.discount);
    const rate = vatEnabled ? d.vatRateBp : 0;
    if (!(l.qty > 0)) {
      errors.push({ level: "red", field: "line", line: i, msg: `${at}: تعداد خوانده نشد` });
      return;
    }
    if (!l.itemId) {
      if (!l.accountId) {
        errors.push({ level: "red", field: "line", line: i, msg: `${at}: کالای «${l.title}» را انتخاب کنید (یا کالای تازه بسازید، حساب هزینه بدهید یا ردیف را کنار بگذارید)` });
        return;
      }
      if (!Number.isInteger(l.qty)) {
        errors.push({ level: "red", field: "line", line: i, msg: `${at}: تعداد ردیف خدمت باید عدد صحیح باشد` });
        return;
      }
      lines.push({ productId: null, title: l.title, unit: l.unit, packSize: null, qty: l.qty, unitPrice: price, discount, vatRateBp: rate, accountId: l.accountId });
      return;
    }
    const f = Math.max(1, Math.round(l.factor || 1));
    const qtyBase = l.qty * f;
    if (!Number.isInteger(qtyBase)) {
      errors.push({ level: "red", field: "line", line: i, msg: `${at}: تعداد ${faNum(l.qty)} به واحد پایه عدد صحیح نمی‌شود؛ ضریب واحد را درست کنید` });
      return;
    }
    if (f > 1 && l.itemPackSize === f) {
      lines.push({ productId: l.itemId, title: l.itemTitle || l.title, unit: null, packSize: f, qty: qtyBase, unitPrice: price, discount, vatRateBp: rate, accountId: null });
      return;
    }
    let unitPrice = price;
    if (f > 1) {
      unitPrice = ceilDiv(price, BigInt(f));
      // ⌈⌉ ناخالص را حداکثر (ضریب−۱) ریال در هر واحد بالا می‌برد؛ همان را تخفیف ردیف می‌کنیم
      const extra = unitPrice * BigInt(qtyBase) - price * BigInt(l.qty);
      discount += extra;
    }
    lines.push({ productId: l.itemId, title: l.itemTitle || l.title, unit: null, packSize: null, qty: qtyBase, unitPrice, discount, vatRateBp: rate, accountId: null });
  });
  return { lines, errors };
}

/** اضافات فاکتور: کرایه + مالیات چاپ‌شده وقتی کسب‌وکار مشمول ارزش افزوده نیست (مالیات جزء بهای کالا می‌شود) */
export function draftAdditions(d: PurchaseDraft, vatEnabled: boolean): { amount: bigint; title: string | null } {
  const add = big(d.additions);
  const vat = vatEnabled ? 0n : big(d.vatTotal);
  const parts = [add > 0n ? d.additionsTitle?.trim() || "کرایه‌ی حمل" : null, vat > 0n ? "ارزش افزوده‌ی فاکتور" : null].filter(Boolean);
  return { amount: add + vat, title: parts.length ? parts.join(" و ") : null };
}

export interface DraftTotals {
  subtotal: bigint;
  discount: bigint;
  additions: bigint;
  vat: bigint;
  total: bigint;
  error: string | null;
}

export function draftTotals(d: PurchaseDraft, vatEnabled: boolean): DraftTotals {
  const { lines } = draftLines(d, vatEnabled);
  const add = draftAdditions(d, vatEnabled);
  try {
    const c = calcInvoice({ lines, invoiceDiscount: big(d.invoiceDiscount), additions: add.amount, pricesIncludeVat: false });
    return { subtotal: c.subtotal, discount: c.lineDiscount + c.invoiceDiscount, additions: c.additions, vat: c.vatTotal, total: c.total, error: null };
  } catch (e) {
    return { subtotal: 0n, discount: 0n, additions: 0n, vat: 0n, total: 0n, error: e instanceof CalcError ? e.message : "محاسبه نشد" };
  }
}

// ── کنترل‌ها ─────────────────────────────────────────────────────────────

/**
 * همه‌ی هشدارهای پیش‌نویس. «قرمز» یعنی تأیید بسته است؛ «زرد» یعنی نگاه کن؛ «سبز» فقط برای گزارش.
 */
export function checkDraft(d: PurchaseDraft, ctx: CheckContext): Flag[] {
  const flags: Flag[] = [];
  // ── طرف حساب ──
  if (!d.partyId) flags.push({ level: "red", field: "party", msg: d.printed.name ? `فروشنده‌ی «${d.printed.name}» در اشخاص پیدا نشد؛ انتخاب کنید یا شخص تازه بسازید` : "فروشنده را انتخاب کنید" });
  else if (d.partyMatch === "name") flags.push({ level: "amber", field: "party", msg: `فروشنده فقط از روی نام پیدا شد («${d.partyName}»)؛ مطمئن شوید همین شخص است` });

  // ── تاریخ و شماره ──
  if (!d.date) flags.push({ level: "red", field: "date", msg: "تاریخ فاکتور را وارد کنید" });
  else if (d.date > ctx.today) flags.push({ level: "amber", field: "date", msg: "تاریخ فاکتور بعد از امروز است" });
  if (!d.docRef) flags.push({ level: "amber", field: "docRef", msg: "شماره‌ی فاکتور فروشنده خوانده نشد؛ برای جلوگیری از ثبت تکراری بهتر است وارد شود" });

  // ── تکراری ──
  for (const x of ctx.duplicates) flags.push({ level: x.level, field: "dup", msg: x.msg, ...(x.href ? { href: x.href } : {}) });

  // ── ردیف‌ها ──
  const active = d.lines.filter((l) => !l.skip);
  if (!active.length) flags.push({ level: "red", field: "line", msg: "هیچ ردیفی برای ثبت نمانده است" });
  const { errors } = draftLines(d, ctx.vatEnabled);
  flags.push(...errors);
  d.lines.forEach((l, i) => {
    if (l.skip) return;
    const at = `ردیف ${faNum(i + 1)}`;
    const it = l.itemId ? ctx.items[l.itemId] : null;
    if (l.itemId && !it) flags.push({ level: "red", field: "line", line: i, msg: `${at}: کالای انتخاب‌شده پیدا نشد` });
    if (it && !it.isActive) flags.push({ level: "red", field: "line", line: i, msg: `${at}: «${it.title}» غیرفعال است` });
    if (it?.hasSerial) flags.push({ level: "amber", field: "line", line: i, msg: `${at}: «${it.title}» سریال‌دار است؛ شماره سریال‌ها را بعد از ثبت در فاکتور وارد کنید` });
    if (l.itemId && l.match === "fuzzy") flags.push({ level: "amber", field: "line", line: i, msg: `${at}: «${l.title}» ← «${l.itemTitle}» فقط از شباهت نام پیشنهاد شد` });
    if (l.itemId && l.factor > 1 && l.match !== "memory") flags.push({ level: "amber", field: "line", line: i, msg: `${at}: هر ${l.unit || "واحد"} = ${faNum(l.factor)} ${l.itemUnit || "عدد"}؛ ضریب را چک کنید` });
    // مبلغ ردیف
    const net = big(l.unitPrice) * BigInt(Math.round(l.qty * 1000)) / 1000n - big(l.discount);
    const printed = l.printedTotal ? big(l.printedTotal) : null;
    if (printed !== null && printed > 0n) {
      const diff = net > printed ? net - printed : printed - net;
      // مبلغ ردیف گاهی با مالیات چاپ می‌شود — اختلافی به اندازه‌ی مالیات ردیف ایراد نیست
      const withVat = (net * BigInt(10000 + d.vatRateBp)) / 10000n;
      const diffVat = withVat > printed ? withVat - printed : printed - withVat;
      if (diff > 2n && diffVat > 2n) flags.push({ level: "amber", field: "line", line: i, msg: `${at}: تعداد × فی − تخفیف = ${formatAmount(net)} ولی مبلغ ردیف روی فاکتور ${formatAmount(printed)} است` });
    }
    // جهش قیمت
    if (l.itemId && l.lastPrice && big(l.lastPrice) > 0n) {
      const base = big(l.unitPrice) / BigInt(Math.max(1, Math.round(l.factor || 1)));
      const last = big(l.lastPrice);
      const pct = Number(((base - last) * 100n) / last);
      if (Math.abs(pct) >= ctx.priceAlertPct) {
        flags.push({ level: "amber", field: "line", line: i, msg: `${at}: فی «${l.itemTitle}» ${faNum(Math.abs(pct))}٪ ${pct > 0 ? "گران‌تر" : "ارزان‌تر"} از آخرین خرید (${formatAmount(last)})` });
      }
    }
  });

  // ── جمع کل ──
  const t = draftTotals(d, ctx.vatEnabled);
  if (t.error) flags.push({ level: "red", field: "total", msg: t.error });
  else if (d.printedTotal && big(d.printedTotal) > 0n) {
    const p = big(d.printedTotal);
    const diff = t.total > p ? t.total - p : p - t.total;
    const tol = BigInt(active.length + 2);
    if (diff > tol) flags.push({ level: "red", field: "total", msg: `جمع ردیف‌ها ${formatAmount(t.total)} است ولی جمع کل فاکتور ${formatAmount(p)}؛ اختلاف ${formatAmount(diff)} تومان` });
    else flags.push({ level: "green", field: "total", msg: "جمع ردیف‌ها با جمع کل فاکتور می‌خواند" });
  } else flags.push({ level: "amber", field: "total", msg: "جمع کل فاکتور خوانده نشد؛ جمع را خودتان با کاغذ مقایسه کنید" });
  return flags;
}

export const hasRed = (flags: Flag[]) => flags.some((f) => f.level === "red");

/** رنگ یک ردیف برای جدول بازبینی */
export function lineLevel(flags: Flag[], i: number, l: DraftLine): FlagLevel {
  const mine = flags.filter((f) => f.line === i);
  if (mine.some((f) => f.level === "red")) return "red";
  if (mine.some((f) => f.level === "amber")) return "amber";
  return l.match === "memory" || l.match === "code" || l.match === "manual" || l.match === "new" || l.accountId ? "green" : "amber";
}

export function emptyPurchaseDraft(): PurchaseDraft {
  return {
    kind: "PURCHASE_INVOICE",
    currency: "TOMAN",
    printed: { name: null, nationalId: null, economicCode: null, phone: null, address: null, postalCode: null },
    partyId: null,
    partyName: null,
    partyMatch: null,
    docRef: null,
    date: null,
    dateText: null,
    dueDate: null,
    warehouseId: null,
    lines: [],
    invoiceDiscount: "0",
    additions: "0",
    additionsTitle: null,
    vatTotal: "0",
    vatRateBp: 0,
    printedTotal: null,
    note: null,
  };
}

/** ورودی مرورگر ← پیش‌نویس سالم (هر فیلد ناشناخته کنار می‌رود) */
export function sanitizeDraft(raw: unknown): PurchaseDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const amt = (v: unknown) => {
    const b = big(typeof v === "string" || typeof v === "number" ? String(v) : "0");
    return (b < 0n ? 0n : b).toString();
  };
  const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const p = (r.printed && typeof r.printed === "object" ? r.printed : {}) as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.slice(0, 300) : [];
  const match = (v: unknown): LineMatch => (["memory", "code", "fuzzy", "manual", "new"].includes(v as string) ? (v as LineMatch) : null);
  return {
    kind: "PURCHASE_INVOICE",
    currency: r.currency === "RIAL" ? "RIAL" : "TOMAN",
    printed: { name: str(p.name), nationalId: str(p.nationalId, 20), economicCode: str(p.economicCode, 20), phone: str(p.phone, 40), address: str(p.address, 500), postalCode: str(p.postalCode, 20) },
    partyId: str(r.partyId, 40),
    partyName: str(r.partyName),
    partyMatch: (["id", "phone", "name", "manual", "new"].includes(r.partyMatch as string) ? r.partyMatch : null) as PurchaseDraft["partyMatch"],
    partyCandidates: Array.isArray(r.partyCandidates) ? (r.partyCandidates as PurchaseDraft["partyCandidates"])!.slice(0, 10) : undefined,
    docRef: str(r.docRef, 60),
    date: day(r.date),
    dateText: str(r.dateText, 40),
    dueDate: day(r.dueDate),
    warehouseId: str(r.warehouseId, 40),
    lines: lines.map((x, i) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      const qty = Number(toLatinDigits(String(l.qty ?? "0")).replace(/[,٬]/g, "").replace("٫", "."));
      const factor = Number(l.factor);
      return {
        key: str(l.key, 40) ?? `l${i}`,
        code: str(l.code, 80),
        title: str(l.title, 300) ?? "",
        unit: str(l.unit, 40),
        qty: Number.isFinite(qty) && qty > 0 ? Math.round(qty * 1000) / 1000 : 0,
        unitPrice: amt(l.unitPrice),
        discount: amt(l.discount),
        printedTotal: l.printedTotal === null || l.printedTotal === undefined || l.printedTotal === "" ? null : amt(l.printedTotal),
        itemId: str(l.itemId, 40),
        itemTitle: str(l.itemTitle, 300),
        itemCode: str(l.itemCode, 80),
        itemPackSize: Number.isInteger(l.itemPackSize) ? (l.itemPackSize as number) : null,
        itemUnit: str(l.itemUnit, 40),
        factor: Number.isInteger(factor) && factor >= 1 && factor <= 100000 ? factor : 1,
        match: match(l.match),
        score: typeof l.score === "number" ? l.score : undefined,
        candidates: Array.isArray(l.candidates) ? (l.candidates as Candidate[]).slice(0, 6) : undefined,
        lastPrice: l.lastPrice ? amt(l.lastPrice) : null,
        accountId: str(l.accountId, 40),
        accountName: str(l.accountName, 200),
        skip: !!l.skip,
      };
    }),
    invoiceDiscount: amt(r.invoiceDiscount),
    additions: amt(r.additions),
    additionsTitle: str(r.additionsTitle, 100),
    vatTotal: amt(r.vatTotal),
    vatRateBp: Number.isInteger(r.vatRateBp) && (r.vatRateBp as number) >= 0 && (r.vatRateBp as number) <= 10000 ? (r.vatRateBp as number) : 0,
    printedTotal: r.printedTotal === null || r.printedTotal === undefined || r.printedTotal === "" ? null : amt(r.printedTotal),
    note: str(r.note, 500),
  };
}
