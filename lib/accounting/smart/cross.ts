/**
 * خواندن دوگانه — docs/plans/smart-entry.md «خواندن دوگانه».
 *
 * هر مدرک با دو مدل خوانده می‌شود (اصلی + `crossModel`). هر جا دو خواندن در رقم، کد، فروشنده، شماره یا تاریخ
 * فرق داشتند، هشدار **زرد** با هر دو مقدار کنار همان خانه/ردیف می‌آید؛ جایی که هر دو یکی خوانده‌اند تقریباً
 * مطمئن است. هشدار وقتی برداشته می‌شود که بازبین آن خانه را عوض کند (`snap` = مقدار پیش‌نویس هنگام ساخت).
 * هرگز قرمز نمی‌کند و هرگز مقداری را خودکار عوض نمی‌کند.
 *
 * عکس کم‌وضوح (`lowResPages`) هم همین‌جاست: عکس فشرده‌ی پیام‌رسان رقم‌های ریز جدول را چند پیکسل می‌کند.
 *
 * ⚠️ Prisma ایمپورت نمی‌شود؛ صفحه‌ی بازبینی در مرورگر با هر ویرایش `crossFlags` را دوباره حساب می‌کند.
 */

import { faNum, formatAmount, toLatinDigits } from "../money";
import type { Flag, PurchaseDraft, SmartKind } from "./draft";
import type { OrgDraft, ReceiptDraft } from "./draft-money";
import type { ExpenseDraft, StatementDraft } from "./draft-docs";
import type { Extracted } from "./read";

type AnyDraft = PurchaseDraft | OrgDraft | ReceiptDraft | ExpenseDraft | StatementDraft;

export type CrossField = "kind" | "party" | "docRef" | "date" | "total" | "vat" | "count" | "line";
export type CrossSub = "code" | "qty" | "unitPrice" | "total";

export interface CrossDiff {
  field: CrossField;
  /** ردیف: کلید پیش‌نویس (l3) و شماره‌ی چاپی */
  key?: string;
  row?: number;
  sub?: CrossSub;
  /** خواندن مدل اصلی / مدل دوم — به واحد روی کاغذ */
  a: string;
  b: string;
  /** مقدار پیش‌نویس هنگام ساخت؛ اگر بازبین عوضش کرد هشدار برداشته می‌شود. نبود = همیشه نشان بده */
  snap?: string | null;
}

export interface CrossCheck {
  /** نوع مدرکی که مقایسه برایش انجام شد — اگر بازبین نوع را عوض کرد، اختلاف‌ها دیگر معنا ندارند */
  kind: SmartKind;
  mainModel: string;
  model: string;
  /** نام کوتاه برای پیام‌ها */
  mainName: string;
  name: string;
  currency: "RIAL" | "TOMAN" | null;
  diffs: CrossDiff[];
  /** چند مقدار مقایسه شد (برای پیام سبز) */
  compared: number;
  /** مدل دوم خوانده نشد (فقط برای سابقه) */
  error?: string | null;
}

// ── مقایسه ───────────────────────────────────────────────────────────────

const digits = (v: string | null | undefined) => toLatinDigits(v ?? "").replace(/\D/g, "");
const amt = (v: string | null | undefined) => {
  const t = digits(v).replace(/^0+(?=\d)/, "");
  return t;
};

const STOP = new Set(["فروشگاه", "شرکت", "تولیدی", "پوشاک", "بازرگانی", "گروه", "صنایع", "آقای", "خانم", "آقا", "جناب", "سرکار", "و", "مغازه", "پخش", "توزیع", "تجاری"]);
function nameTokens(v: string): string[] {
  return toLatinDigits(v)
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ـ‌ً-ْ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((t) => t && !STOP.has(t));
}

/** دو نام یک طرف‌اند؟ (برابر، یکی درون دیگری، یا نیمی از کلمه‌ها مشترک) */
export function sameName(x: string | null, y: string | null): boolean {
  if (!x?.trim() || !y?.trim()) return !x?.trim() === !y?.trim();
  const a = nameTokens(x);
  const b = nameTokens(y);
  if (!a.length || !b.length) return true;
  const ja = a.join("");
  const jb = b.join("");
  if (ja === jb || ja.includes(jb) || jb.includes(ja)) return true;
  const sb = new Set(b);
  const common = a.filter((t) => sb.has(t)).length;
  return common * 2 >= Math.max(a.length, b.length);
}

const sameNum = (x: string | null | undefined, y: string | null | undefined) => amt(x) === amt(y);
const sameRef = (x: string | null | undefined, y: string | null | undefined) => {
  const dx = digits(x);
  const dy = digits(y);
  if (dx || dy) return dx === dy;
  return (x ?? "").trim() === (y ?? "").trim();
};
const sameQty = (x: number | null, y: number | null) => (x ?? null) === (y ?? null);

/** شماره‌ی مدرک / پیگیری بسته به نوع */
function refOf(x: Extracted, kind: SmartKind): string | null {
  if (kind === "CHEQUE") return x.cheque?.serialNo ?? x.docNumber;
  if (kind === "EXPENSE") return x.docNumber ?? x.expense?.billId ?? null;
  return x.docNumber;
}

/** نام طرف حساب بسته به نوع */
function partyOf(x: Extracted, kind: SmartKind): string | null {
  if (kind === "ORG_PAYMENTS") return x.orgName;
  if (kind === "RECEIPT") return x.receipt?.payerName ?? x.seller.name;
  if (kind === "PAYMENT") return x.receipt?.payeeName ?? x.seller.name;
  if (kind === "CHEQUE") return x.cheque?.ownerName ?? x.seller.name;
  return x.seller.name;
}

/**
 * اختلاف دو خواندن. `withKind` = آپلودکننده نوع را نگفته بود و تشخیص نوع هم مقایسه شود.
 * `kind` نوعی است که پیش‌نویس با آن ساخته می‌شود.
 */
export function compareExtracted(a: Extracted, b: Extracted, kind: SmartKind, withKind: boolean): { diffs: CrossDiff[]; compared: number } {
  const diffs: CrossDiff[] = [];
  let compared = 0;
  const cmp = (same: boolean, d: CrossDiff) => {
    compared++;
    if (!same) diffs.push(d);
  };
  if (withKind && a.kind !== b.kind) {
    diffs.push({ field: "kind", a: a.kind, b: b.kind });
    // نوع دیگری خوانده — مقایسه‌ی رقم‌ها معنا ندارد
    return { diffs, compared: compared + 1 };
  }
  if (kind !== "BANK_STATEMENT") {
    const pa = partyOf(a, kind);
    const pb = partyOf(b, kind);
    if (pa || pb) cmp(sameName(pa, pb), { field: "party", a: pa ?? "—", b: pb ?? "—" });
    const ra = refOf(a, kind);
    const rb = refOf(b, kind);
    if (ra || rb) cmp(sameRef(ra, rb), { field: "docRef", a: ra ?? "—", b: rb ?? "—" });
    const da = kind === "CHEQUE" ? (a.cheque?.dueDate ?? a.date) : a.date;
    const db = kind === "CHEQUE" ? (b.cheque?.dueDate ?? b.date) : b.date;
    if (da || db) cmp(digits(da) === digits(db), { field: "date", a: da ?? "—", b: db ?? "—" });
    if (a.total || b.total) cmp(sameNum(a.total, b.total), { field: "total", a: amt(a.total) || "—", b: amt(b.total) || "—" });
  }
  if (kind === "PURCHASE_INVOICE" || kind === "EXPENSE") {
    if (a.vat || b.vat) cmp(sameNum(a.vat, b.vat), { field: "vat", a: amt(a.vat) || "—", b: amt(b.vat) || "—" });
  }
  if (kind === "PURCHASE_INVOICE") {
    const la = a.lines;
    const lb = b.lines;
    cmp(la.length === lb.length, { field: "count", a: String(la.length), b: String(lb.length) });
    // ردیف‌ها: هم‌تعداد ← به ترتیب؛ وگرنه با کد یکسان، بعد تعداد و فی یکسان
    const pair: (number | null)[] = la.map(() => null);
    if (la.length === lb.length) la.forEach((_, i) => (pair[i] = i));
    else {
      const used = new Set<number>();
      la.forEach((l, i) => {
        const c = digits(l.code);
        const j = lb.findIndex((m, k) => !used.has(k) && ((c && digits(m.code) === c) || (!c && sameQty(l.qty, m.qty) && sameNum(l.unitPrice, m.unitPrice))));
        if (j >= 0) {
          used.add(j);
          pair[i] = j;
        }
      });
    }
    la.forEach((l, i) => {
      const j = pair[i];
      if (j === null) return;
      const m = lb[j];
      const base = { field: "line" as const, key: `l${i + 1}`, row: i + 1 };
      if (l.code || m.code) cmp(sameRef(l.code, m.code), { ...base, sub: "code", a: l.code ?? "—", b: m.code ?? "—" });
      cmp(sameQty(l.qty, m.qty), { ...base, sub: "qty", a: l.qty === null ? "—" : String(l.qty), b: m.qty === null ? "—" : String(m.qty) });
      cmp(sameNum(l.unitPrice, m.unitPrice), { ...base, sub: "unitPrice", a: amt(l.unitPrice) || "—", b: amt(m.unitPrice) || "—" });
      if (l.total || m.total) cmp(sameNum(l.total, m.total), { ...base, sub: "total", a: amt(l.total) || "—", b: amt(m.total) || "—" });
    });
  }
  if (kind === "ORG_PAYMENTS") {
    cmp(a.people.length === b.people.length, { field: "count", a: String(a.people.length), b: String(b.people.length) });
  }
  if (kind === "BANK_STATEMENT") {
    const ra = a.statement?.rows.length ?? 0;
    const rb = b.statement?.rows.length ?? 0;
    cmp(ra === rb, { field: "count", a: String(ra), b: String(rb) });
    const ca = a.statement?.closingBalance;
    const cb = b.statement?.closingBalance;
    if (ca || cb) cmp(sameNum(ca, cb), { field: "total", a: amt(ca) || "—", b: amt(cb) || "—" });
  }
  return { diffs, compared };
}

// ── پیوند با پیش‌نویس ─────────────────────────────────────────────────────

/** مقدار فعلی پیش‌نویس برای یک اختلاف (برای فهمیدن اینکه بازبین دستش زده یا نه) */
export function draftValue(d: AnyDraft, diff: CrossDiff): string | null | undefined {
  switch (diff.field) {
    case "kind":
      return d.kind;
    case "party":
      if (d.kind === "ORG_PAYMENTS") return d.orgId ?? "";
      if (d.kind === "BANK_STATEMENT") return undefined;
      return d.partyId ?? `?${d.partyName ?? ""}`;
    case "docRef":
      if (d.kind === "PURCHASE_INVOICE" || d.kind === "EXPENSE") return d.docRef ?? "";
      if (d.kind === "ORG_PAYMENTS") return d.trackingCode ?? "";
      if (d.kind === "BANK_STATEMENT") return undefined;
      return d.kind === "CHEQUE" ? (d.cheque?.serialNo ?? "") : (d.trackingCode ?? "");
    case "date":
      if (d.kind === "BANK_STATEMENT") return undefined;
      if (d.kind === "CHEQUE") return d.cheque?.dueDate ?? d.date ?? "";
      return d.date ?? "";
    case "total":
      if (d.kind === "PURCHASE_INVOICE" || d.kind === "EXPENSE" || d.kind === "ORG_PAYMENTS") return d.printedTotal ?? "";
      if (d.kind === "BANK_STATEMENT") return d.closingBalance ?? "";
      return d.amount;
    case "vat":
      if (d.kind === "PURCHASE_INVOICE") return d.vatTotal;
      if (d.kind === "EXPENSE") return d.vatAmount;
      return undefined;
    case "count":
      return undefined;
    case "line": {
      if (d.kind !== "PURCHASE_INVOICE") return undefined;
      const l = d.lines.find((x) => x.key === diff.key);
      if (!l) return null;
      if (diff.sub === "code") return l.code ?? "";
      if (diff.sub === "qty") return String(l.qty);
      if (diff.sub === "unitPrice") return l.unitPrice;
      return l.printedTotal ?? "";
    }
  }
}

/** هنگام ساخت پیش‌نویس: مقدار هر خانه را نگه می‌دارد تا ویرایش بازبین هشدار را بردارد */
export function withSnapshots(cross: CrossCheck, d: AnyDraft | null): CrossCheck {
  if (!d) return cross;
  return { ...cross, diffs: cross.diffs.map((x) => ({ ...x, snap: draftValue(d, x) })) };
}

const FIELD_LABEL: Record<Exclude<CrossField, "line">, string> = {
  kind: "نوع مدرک",
  party: "طرف حساب",
  docRef: "شماره‌ی مدرک",
  date: "تاریخ",
  total: "جمع کل",
  vat: "مالیات",
  count: "تعداد ردیف‌ها",
};
const SUB_LABEL: Record<CrossSub, string> = { code: "کد", qty: "تعداد", unitPrice: "فی", total: "مبلغ ردیف" };
const KIND_FA: Partial<Record<string, string>> = {
  PURCHASE_INVOICE: "فاکتور خرید",
  ORG_PAYMENTS: "فایل سازمان",
  RECEIPT: "رسید دریافت",
  PAYMENT: "رسید پرداخت",
  EXPENSE: "قبض و هزینه",
  CHEQUE: "چک",
  BANK_STATEMENT: "صورت‌حساب بانک",
  OTHER: "نامشخص",
};

function show(diff: CrossDiff, v: string, currency: CrossCheck["currency"]): string {
  if (v === "—") return "خوانده نشد";
  const isAmount = diff.field === "total" || diff.field === "vat" || (diff.field === "line" && (diff.sub === "unitPrice" || diff.sub === "total"));
  if (isAmount) return `${formatAmount(v)}${currency === "RIAL" ? " ریال" : currency === "TOMAN" ? " تومان" : ""}`;
  if (diff.field === "kind") return KIND_FA[v] ?? v;
  return faNum(v);
}

/**
 * هشدارهای خواندن دوگانه برای پیش‌نویس فعلی. اختلافی که بازبین خانه‌اش را عوض کرده نشان داده نمی‌شود.
 * اگر هیچ اختلافی نماند (و چیزی مقایسه شده بود) یک پیام سبز.
 */
export function crossFlags(d: AnyDraft | null, cross: CrossCheck | null | undefined): Flag[] {
  if (!d || !cross || cross.error) return [];
  const flags: Flag[] = [];
  const kindDiff = cross.diffs.find((x) => x.field === "kind");
  if (cross.kind !== d.kind && !kindDiff) return [];
  const lineIndex = d.kind === "PURCHASE_INVOICE" ? new Map(d.lines.map((l, i) => [l.key, i])) : null;
  let open = 0;
  for (const diff of cross.diffs) {
    if (diff.field === "kind" && d.kind !== diff.snap && diff.snap !== undefined) continue;
    if (diff.field !== "kind" && cross.kind !== d.kind) continue;
    const cur = draftValue(d, diff);
    if (diff.snap !== undefined && cur !== undefined && cur !== diff.snap) continue;
    const pair = `«${show(diff, diff.a, cross.currency)}» (${cross.mainName}) / «${show(diff, diff.b, cross.currency)}» (${cross.name})`;
    if (diff.field === "line") {
      const i = lineIndex?.get(diff.key ?? "");
      if (i === undefined) continue;
      flags.push({ level: "amber", field: "line", line: i, msg: `دو خواندن فرق دارد — ${SUB_LABEL[diff.sub ?? "total"]}: ${pair}؛ با عکس چک کنید` });
    } else {
      const field = diff.field === "kind" ? "kind" : diff.field === "count" ? "total" : diff.field === "vat" ? "total" : diff.field;
      flags.push({ level: "amber", field, msg: `دو خواندن فرق دارد — ${FIELD_LABEL[diff.field]}: ${pair}؛ با عکس چک کنید` });
    }
    open++;
  }
  if (!open && cross.compared > 0) {
    const fixed = cross.diffs.length;
    flags.push({
      level: "green",
      field: "cross",
      msg: fixed
        ? `${faNum(fixed)} اختلاف دو خواندن را بازبینی کردید؛ بقیه‌ی ${faNum(Math.max(cross.compared - fixed, 0))} مقدار را هر دو مدل یکسان خواندند`
        : `هر دو مدل (${cross.mainName} و ${cross.name}) ${faNum(cross.compared)} مقدار را یکسان خواندند`,
    });
  }
  return flags;
}

export function crossOf(extracted: unknown): CrossCheck | null {
  const c = extracted && typeof extracted === "object" ? (extracted as { cross?: unknown }).cross : null;
  return c && typeof c === "object" && Array.isArray((c as CrossCheck).diffs) ? (c as CrossCheck) : null;
}

// ── کیفیت عکس ────────────────────────────────────────────────────────────

/** ضلع بلند کمتر از این یا ضلع کوتاه کمتر از آن ← کم‌وضوح (عکس فشرده‌ی تلگرام/بله ۱۲۸۰ پیکسل است) */
export const LOW_RES_LONG = 1400;
export const LOW_RES_SHORT = 900;

/** شماره‌ی صفحه‌های کم‌وضوح (۱-مبنا) — صفحه‌ی بی ابعاد (۰) نادیده */
export function lowResPages(pages: { w: number; h: number }[]): number[] {
  return pages.flatMap((p, i) => (p.w > 0 && p.h > 0 && (Math.max(p.w, p.h) < LOW_RES_LONG || Math.min(p.w, p.h) < LOW_RES_SHORT) ? [i + 1] : []));
}

export const LOW_RES_TIP = "دفعه‌ی بعد از نزدیک‌تر و فقط از جدول عکس بگیرید، یا عکس را «به‌صورت فایل» بفرستید تا فشرده نشود";

export function qualityFlags(pages: { w: number; h: number }[]): Flag[] {
  const low = lowResPages(pages);
  if (!low.length) return [];
  const p = pages[low[0] - 1];
  const which = pages.length > 1 ? `صفحه‌ی ${low.map((n) => faNum(n)).join("، ")}` : "عکس مدرک";
  return [{ level: "amber", field: "file", msg: `${which} کم‌وضوح است (${faNum(p.w)}×${faNum(p.h)})؛ رقم‌ها و کدها را با دقت با عکس مقایسه کنید. ${LOW_RES_TIP}` }];
}
