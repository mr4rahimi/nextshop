/**
 * پیش‌نویس‌های فاز ۲ ثبت هوشمند — docs/plans/smart-entry.md «فاز ۲».
 *
 * - `OrgDraft`: فایل پرداخت سازمان (اقساط) ← `createSettlement` در org-installments.ts
 * - `ReceiptDraft`: رسید کارت‌به‌کارت/واریز/پوز مشتری ← دریافت عادی (`createMoneyDoc`) یا قسط شخصی (`createSettlement`)
 *
 * ⚠️ مثل draft.ts بی Prisma؛ مرورگر همین کنترل‌ها را با هر ویرایش حساب می‌کند و سرور هنگام تأیید دوباره.
 * همه‌ی مبلغ‌ها تومان و رشته‌ی رقمی‌اند.
 */

import { faNum, formatAmount, toLatinDigits } from "../money";
import { big, type Flag, type FlagLevel } from "./draft";

// ── مشترک ────────────────────────────────────────────────────────────────

export interface Duplicate {
  level: FlagLevel;
  msg: string;
  href?: string | null;
}

export interface TreasuryOption {
  id: string;
  name: string;
  kind: string;
  /** چهار رقم آخر کارت/حساب برای نمایش */
  tail: string | null;
}

const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const amt = (v: unknown) => {
  const b = big(typeof v === "string" || typeof v === "number" ? String(v) : "0");
  return (b < 0n ? 0n : b).toString();
};
const optAmt = (v: unknown) => (v === null || v === undefined || v === "" ? null : amt(v));
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);

// ── فایل پرداخت سازمان ───────────────────────────────────────────────────

export type OrgRowMatch = "code" | "nid" | "mobile" | "name" | "manual";
export const ORG_ROW_MATCH_LABELS: Record<OrgRowMatch, string> = {
  code: "کد پرسنلی",
  nid: "کد ملی",
  mobile: "موبایل",
  name: "نام",
  manual: "انتخاب شما",
};

export interface OrgRow {
  key: string;
  /** آنچه روی فایل آمده (نام · پرسنلی · ملی · موبایل) */
  text: string;
  /** تومان */
  amount: string;
  partyId: string | null;
  partyName: string | null;
  by: OrgRowMatch | null;
  skip?: boolean;
}

export interface OrgDraft {
  kind: "ORG_PAYMENTS";
  currency: "TOMAN" | "RIAL";
  /** نام سازمان روی فایل */
  printedOrg: string | null;
  orgId: string | null;
  orgName: string | null;
  /** سازمان از کجا پیدا شد: نام روی فایل، بیشترین ردیف جور، تنها سازمان، انتخاب کاربر */
  orgMatch: "name" | "rows" | "only" | "manual" | null;
  /** «1405-08» */
  period: string | null;
  periodText: string | null;
  /** تاریخ واریز «YYYY-MM-DD» */
  date: string | null;
  dateText: string | null;
  treasuryId: string | null;
  trackingCode: string | null;
  /** جمع چاپ‌شده روی فایل/فیش (کنترل) */
  printedTotal: string | null;
  rows: OrgRow[];
  /** کسانی که قسط این ماه دارند و در فایل نیستند «کسر نشد» بخورند (گزارش کسری سازمان) */
  gapMissing: boolean;
  note: string | null;
}

/** داده‌ی پایگاه برای کنترل فایل سازمان */
export interface OrgCheckContext {
  today: string;
  orgs: { id: string; name: string }[];
  treasuries: TreasuryOption[];
  /** همه‌ی مشتری‌های همین سازمان: قابل دریافت این ماه و مانده‌ی کل اقساط باز */
  people: Record<string, { name: string; toPay: string; open: string }>;
  periodLabel: string | null;
  duplicates: Duplicate[];
}

export function emptyOrgDraft(): OrgDraft {
  return {
    kind: "ORG_PAYMENTS",
    currency: "TOMAN",
    printedOrg: null,
    orgId: null,
    orgName: null,
    orgMatch: null,
    period: null,
    periodText: null,
    date: null,
    dateText: null,
    treasuryId: null,
    trackingCode: null,
    printedTotal: null,
    rows: [],
    gapMissing: true,
    note: null,
  };
}

export function sanitizeOrgDraft(raw: unknown): OrgDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rows = Array.isArray(r.rows) ? r.rows.slice(0, 5000) : [];
  const period = typeof r.period === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.period) ? r.period : null;
  return {
    kind: "ORG_PAYMENTS",
    currency: r.currency === "RIAL" ? "RIAL" : "TOMAN",
    printedOrg: str(r.printedOrg, 200),
    orgId: str(r.orgId, 40),
    orgName: str(r.orgName, 200),
    orgMatch: oneOf(r.orgMatch, ["name", "rows", "only", "manual"] as const),
    period,
    periodText: str(r.periodText, 60),
    date: day(r.date),
    dateText: str(r.dateText, 40),
    treasuryId: str(r.treasuryId, 40),
    trackingCode: str(r.trackingCode, 60),
    printedTotal: optAmt(r.printedTotal),
    rows: rows.map((x, i) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        key: str(l.key, 40) ?? `r${i + 1}`,
        text: str(l.text, 300) ?? "",
        amount: amt(l.amount),
        partyId: str(l.partyId, 40),
        partyName: str(l.partyName, 200),
        by: oneOf(l.by, ["code", "nid", "mobile", "name", "manual"] as const),
        skip: !!l.skip,
      };
    }),
    gapMissing: r.gapMissing !== false,
    note: str(r.note, 500),
  };
}

/** مبلغ هر مشتری (سازمان گاهی برای یک نفر دو سطر می‌فرستد) */
export function orgPerParty(d: OrgDraft): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const r of d.rows) if (!r.skip && r.partyId && big(r.amount) > 0n) m.set(r.partyId, (m.get(r.partyId) ?? 0n) + big(r.amount));
  return m;
}

export const orgTotal = (d: OrgDraft) => d.rows.reduce((s, r) => (r.skip ? s : s + big(r.amount)), 0n);

/** کسانی که این ماه قسط دارند و در فایل نیستند */
export function orgMissing(d: OrgDraft, ctx: OrgCheckContext): { partyId: string; name: string; toPay: bigint }[] {
  const per = orgPerParty(d);
  return Object.entries(ctx.people)
    .filter(([id, p]) => big(p.toPay) > 0n && !per.has(id))
    .map(([id, p]) => ({ partyId: id, name: p.name, toPay: big(p.toPay) }))
    .sort((a, b) => a.name.localeCompare(b.name, "fa"));
}

export function checkOrgDraft(d: OrgDraft, ctx: OrgCheckContext): Flag[] {
  const flags: Flag[] = [];
  if (!d.orgId) flags.push({ level: "red", field: "party", msg: d.printedOrg ? `سازمان «${d.printedOrg}» پیدا نشد؛ از فهرست انتخاب کنید` : "سازمان را انتخاب کنید" });
  else if (d.orgMatch === "rows") flags.push({ level: "amber", field: "party", msg: `سازمان از روی افراد فایل حدس زده شد («${d.orgName}»)؛ مطمئن شوید` });
  if (!d.period) flags.push({ level: "red", field: "date", msg: "ماه اقساط را انتخاب کنید" });
  if (!d.date) flags.push({ level: "red", field: "date", msg: "تاریخ واریز را وارد کنید" });
  else if (d.date > ctx.today) flags.push({ level: "amber", field: "date", msg: "تاریخ واریز بعد از امروز است" });
  if (!d.treasuryId) flags.push({ level: "red", field: "treasury", msg: "بانکی که پول به آن واریز شد را انتخاب کنید" });
  for (const x of ctx.duplicates) flags.push({ level: x.level, field: "dup", msg: x.msg, ...(x.href ? { href: x.href } : {}) });

  const active = d.rows.filter((r) => !r.skip && big(r.amount) > 0n);
  if (!active.length) flags.push({ level: "red", field: "line", msg: "هیچ ردیفی با مبلغ برای ثبت نمانده است" });
  d.rows.forEach((r, i) => {
    if (r.skip) return;
    const at = `ردیف ${faNum(i + 1)}`;
    if (big(r.amount) <= 0n) return;
    if (!r.partyId) flags.push({ level: "red", field: "line", line: i, msg: `${at}: «${r.text || "بی‌نام"}» در مشتریان این سازمان پیدا نشد؛ مشتری را انتخاب کنید یا ردیف را کنار بگذارید` });
    else if (d.orgId && !ctx.people[r.partyId]) flags.push({ level: "red", field: "line", line: i, msg: `${at}: «${r.partyName}» در «${d.orgName ?? "این سازمان"}» قسط ندارد` });
    else if (r.by === "name") flags.push({ level: "amber", field: "line", line: i, msg: `${at}: فقط از روی نام پیدا شد؛ مطمئن شوید «${r.partyName}» است` });
  });
  // هر مشتری: بیشتر از مانده‌ی اقساط نمی‌شود؛ با قابل دریافت این ماه مقایسه
  for (const [pid, sum] of orgPerParty(d)) {
    const p = ctx.people[pid];
    if (!p) continue;
    const i = d.rows.findIndex((r) => r.partyId === pid && !r.skip);
    const open = big(p.open);
    const toPay = big(p.toPay);
    if (sum > open) flags.push({ level: "red", field: "line", line: i, msg: `ردیف ${faNum(i + 1)}: مبلغ «${p.name}» (${formatAmount(sum)}) از مانده‌ی اقساطش (${formatAmount(open)}) بیشتر است` });
    else if (sum !== toPay) {
      flags.push({
        level: "amber",
        field: "line",
        line: i,
        msg: toPay > 0n
          ? `ردیف ${faNum(i + 1)}: «${p.name}» ${formatAmount(sum)} ${sum > toPay ? "بیشتر" : "کمتر"} از قابل دریافت این ماه (${formatAmount(toPay)})`
          : `ردیف ${faNum(i + 1)}: «${p.name}» این ماه قسطی ندارد؛ ${formatAmount(sum)} به قسط‌های بعدی می‌نشیند`,
      });
    }
  }
  if (d.orgId) {
    const miss = orgMissing(d, ctx);
    if (miss.length) {
      flags.push({
        level: "amber",
        field: "missing",
        msg: `${faNum(miss.length)} نفر قسط ${ctx.periodLabel ?? "این ماه"} دارند و در فایل نیستند (${formatAmount(miss.reduce((s, m) => s + m.toPay, 0n))} تومان)${d.gapMissing ? "؛ «کسر نشد» برایشان ثبت می‌شود" : ""}`,
      });
    }
  }
  const total = orgTotal(d);
  if (d.printedTotal && big(d.printedTotal) > 0n) {
    const p = big(d.printedTotal);
    if (p !== total) flags.push({ level: "red", field: "total", msg: `جمع ردیف‌ها ${formatAmount(total)} است ولی جمع روی فایل ${formatAmount(p)}؛ اختلاف ${formatAmount(p > total ? p - total : total - p)}` });
    else flags.push({ level: "green", field: "total", msg: "جمع ردیف‌ها با جمع روی فایل می‌خواند" });
  }
  return flags;
}

// ── رسید دریافت از مشتری / پرداخت به دیگران / چک دریافتی ─────────────────
//
// هر سه یک «سند دریافت/پرداخت» با یک طرف حساب و یک مبلغ‌اند؛ فقط جهت و روش فرق دارد:
// RECEIPT ← دریافت (فاکتور فروش، قسط شخصی، علی‌الحساب)، PAYMENT ← پرداخت (فاکتور خرید، علی‌الحساب)،
// CHEQUE ← دریافت با چک (بی خزانه؛ چک «نزد ما» ساخته می‌شود؛ فاکتور فروش یا علی‌الحساب).

export type MoneyKind = "RECEIPT" | "PAYMENT" | "CHEQUE";
export const isMoneyKind = (k: unknown): k is MoneyKind => k === "RECEIPT" || k === "PAYMENT" || k === "CHEQUE";

export type ReceiptMethod = "CARD_TRANSFER" | "BANK_TRANSFER" | "POS" | "CASH";
export const RECEIPT_METHODS: ReceiptMethod[] = ["CARD_TRANSFER", "BANK_TRANSFER", "POS", "CASH"];
export const RECEIPT_METHOD_LABELS: Record<ReceiptMethod, string> = {
  CARD_TRANSFER: "کارت به کارت",
  BANK_TRANSFER: "واریز / پایا / ساتنا",
  POS: "کارتخوان",
  CASH: "نقد",
};
/** هر روش روی کدام خزانه (همان METHOD_TREASURY در cash/docs.ts) */
const METHOD_KINDS: Record<ReceiptMethod, string[]> = { CARD_TRANSFER: ["BANK"], BANK_TRANSFER: ["BANK"], POS: ["POS", "BANK"], CASH: ["CASH"] };

export type ReceiptTarget = "INVOICES" | "INSTALLMENT" | "ACCOUNT";

export interface ChequeFields {
  serialNo: string | null;
  /** شناسه‌ی صیادی ۱۶ رقمی */
  sayadId: string | null;
  bankName: string | null;
  branch: string | null;
  /** صاحب حساب چک */
  ownerName: string | null;
  /** «YYYY-MM-DD» */
  dueDate: string | null;
  dueText: string | null;
}

export interface ReceiptDraft {
  kind: MoneyKind;
  currency: "TOMAN" | "RIAL";
  /** فقط CHEQUE */
  cheque: ChequeFields | null;
  printed: {
    /** پرداخت: گیرنده (طرف حساب)؛ دریافت: واریزکننده */
    payeeName?: string | null;
    payerName: string | null;
    payerCard: string | null;
    payerMobile: string | null;
    destCard: string | null;
    destAccount: string | null;
    bankName: string | null;
    time: string | null;
  };
  partyId: string | null;
  partyName: string | null;
  partyMatch: "mobile" | "name" | "amount" | "manual" | null;
  partyCandidates?: { id: string; name: string; code: number; why: string }[];
  date: string | null;
  dateText: string | null;
  amount: string;
  trackingCode: string | null;
  method: ReceiptMethod;
  treasuryId: string | null;
  treasuryMatch: "card" | "only" | "manual" | null;
  target: ReceiptTarget;
  /** فاکتورهای انتخاب‌شده به ترتیب تسویه؛ خالی = قدیمی‌ترین اول */
  invoiceIds: string[];
  installmentId: string | null;
  note: string | null;
}

export interface ReceiptCheckContext {
  today: string;
  treasuries: TreasuryOption[];
  /** فاکتورهای باز همین شخص — دریافت: فروش، پرداخت: خرید (قدیمی‌ترین اول) */
  open: { id: string; number: number | null; date: string; total: string; open: string }[];
  /** قسط‌های باز اقساط شخصی همین مشتری */
  installments: { id: string; orgName: string; contract: number; seq: number; months: number; dueDate: string; open: string }[];
  duplicates: Duplicate[];
  /** نشانه‌ی بانکی (`bankEvidence` در receipt.ts) — فقط نشانه، هرگز تأیید نهایی نیست */
  bank?: BankEvidence | null;
}

/**
 * آیا همین واریز/برداشت در صورت‌حساب واردشده‌ی همان حساب بانک دیده می‌شود؟
 *   ref        مبلغ، تاریخ (±۳ روز) و شماره‌ی پیگیری می‌خوانند — قوی‌ترین نشانه
 *   amount     فقط مبلغ و تاریخ — ممکن است واریز کس دیگری با همان مبلغ باشد
 *   missing    صورت‌حساب این بازه وارد شده ولی چنین ردیفی نیست
 *   nostatement صورت‌حساب این حساب هنوز تا این تاریخ وارد نشده (`coveredTo` آخرین تاریخ)
 *   cash       نقد/بی بانک — بانکی برای دیدن نیست
 * ⚠️ تصمیم کاربر (۱۴۰۵/۰۹/۱۵): هیچ رسیدی خودکار تأیید نهایی نمی‌شود؛ این فقط کمک تصمیم مدیر است.
 */
export interface BankEvidence {
  status: "ref" | "amount" | "missing" | "nostatement" | "cash";
  date?: string;
  refNo?: string | null;
  reconId?: string;
  /** همان ردیف بانک قبلاً به سند دیگری تیک خورده */
  ticked?: boolean;
  /** چند ردیف با همین مبلغ در بازه بود */
  count?: number;
  coveredTo?: string | null;
}

/** پیام نشانه‌ی بانکی — صفحه‌ی بازبینی و پیام مدیر در ربات */
export function bankEvidenceFlag(e: BankEvidence | null | undefined, kind: MoneyKind): Flag | null {
  if (!e || kind === "CHEQUE") return null;
  const what = kind === "PAYMENT" ? "برداشت" : "واریز";
  const href = e.reconId ? `/admin/accounting/treasury/reconcile/${e.reconId}` : undefined;
  const day = e.date ? ` (${e.date.replace(/-/g, "/")})` : "";
  switch (e.status) {
    case "ref":
      return e.ticked
        ? { level: "amber", field: "bank", msg: `این ${what} در صورت‌حساب بانک هست ولی قبلاً به سند دیگری تیک خورده؛ تکراری نباشد`, href }
        : { level: "green", field: "bank", msg: `${what} با همین مبلغ و شماره‌ی پیگیری در صورت‌حساب بانک دیده شد${day} — باز هم تأیید با مدیر است`, href };
    case "amount":
      return { level: "amber", field: "bank", msg: `${what}ی با همین مبلغ${day} در صورت‌حساب بانک هست ولی شماره‌ی پیگیری‌اش نخواند${(e.count ?? 1) > 1 ? ` (${faNum(e.count!)} ردیف هم‌مبلغ)` : ""}؛ ممکن است مال کس دیگری باشد${e.ticked ? "، و قبلاً به سند دیگری تیک خورده" : ""}`, href };
    case "missing":
      return { level: "amber", field: "bank", msg: `در صورت‌حساب بانکِ واردشده چنین ${what}ی نیست؛ پیش از تأیید با بانک چک کنید`, href };
    case "nostatement":
      return { level: "amber", field: "bank", msg: e.coveredTo ? `صورت‌حساب این حساب فقط تا ${e.coveredTo.replace(/-/g, "/")} وارد شده؛ برای دیدن این ${what} صورت‌حساب تازه را وارد کنید` : `صورت‌حسابی از این حساب وارد نشده؛ ${what} را در بانک ببینید` };
    default:
      return null;
  }
}

export const emptyCheque = (): ChequeFields => ({ serialNo: null, sayadId: null, bankName: null, branch: null, ownerName: null, dueDate: null, dueText: null });

export function emptyReceiptDraft(kind: MoneyKind = "RECEIPT"): ReceiptDraft {
  return {
    kind,
    currency: "TOMAN",
    cheque: kind === "CHEQUE" ? emptyCheque() : null,
    printed: { payerName: null, payerCard: null, payerMobile: null, destCard: null, destAccount: null, bankName: null, time: null },
    partyId: null,
    partyName: null,
    partyMatch: null,
    date: null,
    dateText: null,
    amount: "0",
    trackingCode: null,
    method: "CARD_TRANSFER",
    treasuryId: null,
    treasuryMatch: null,
    target: "INVOICES",
    invoiceIds: [],
    installmentId: null,
    note: null,
  };
}

export function sanitizeReceiptDraft(raw: unknown): ReceiptDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.printed && typeof r.printed === "object" ? r.printed : {}) as Record<string, unknown>;
  const kind: MoneyKind = isMoneyKind(r.kind) ? r.kind : "RECEIPT";
  const c = (r.cheque && typeof r.cheque === "object" ? r.cheque : {}) as Record<string, unknown>;
  const lat = (v: unknown, max: number) => (str(v, max) ? toLatinDigits(str(v, max)!).replace(/[\s-]/g, "") : null);
  return {
    kind,
    currency: r.currency === "RIAL" ? "RIAL" : "TOMAN",
    cheque: kind === "CHEQUE"
      ? { serialNo: lat(c.serialNo, 40), sayadId: lat(c.sayadId, 20), bankName: str(c.bankName, 60), branch: str(c.branch, 100), ownerName: str(c.ownerName, 200), dueDate: day(c.dueDate), dueText: str(c.dueText, 40) }
      : null,
    printed: {
      payeeName: str(p.payeeName, 200),
      payerName: str(p.payerName, 200),
      payerCard: str(p.payerCard, 40),
      payerMobile: str(p.payerMobile, 20),
      destCard: str(p.destCard, 40),
      destAccount: str(p.destAccount, 40),
      bankName: str(p.bankName, 60),
      time: str(p.time, 20),
    },
    partyId: str(r.partyId, 40),
    partyName: str(r.partyName, 200),
    partyMatch: oneOf(r.partyMatch, ["mobile", "name", "amount", "manual"] as const),
    partyCandidates: Array.isArray(r.partyCandidates) ? (r.partyCandidates as ReceiptDraft["partyCandidates"])!.slice(0, 10) : undefined,
    date: day(r.date),
    dateText: str(r.dateText, 40),
    amount: amt(r.amount),
    trackingCode: str(r.trackingCode, 60) ? toLatinDigits(str(r.trackingCode, 60)!) : null,
    method: oneOf(r.method, RECEIPT_METHODS) ?? "CARD_TRANSFER",
    treasuryId: str(r.treasuryId, 40),
    treasuryMatch: oneOf(r.treasuryMatch, ["card", "only", "manual"] as const),
    // پرداخت قسط شخصی ندارد
    // قسط شخصی فقط با واریز/کارتخوان/نقد (createSettlement به خزانه می‌نشیند) — نه پرداخت، نه چک
    target: (kind !== "RECEIPT" ? oneOf(r.target, ["INVOICES", "ACCOUNT"] as const) : oneOf(r.target, ["INVOICES", "INSTALLMENT", "ACCOUNT"] as const)) ?? "INVOICES",
    invoiceIds: Array.isArray(r.invoiceIds) ? [...new Set(r.invoiceIds.filter((x): x is string => typeof x === "string" && x.length <= 40))].slice(0, 50) : [],
    installmentId: str(r.installmentId, 40),
    note: str(r.note, 500),
  };
}

/** تخصیص رسید به فاکتورها: انتخاب‌شده‌ها به ترتیب، وگرنه قدیمی‌ترین اول */
export function receiptAllocations(d: ReceiptDraft, open: ReceiptCheckContext["open"]): { invoiceId: string; amount: bigint }[] {
  const list = d.invoiceIds.length ? d.invoiceIds.map((id) => open.find((o) => o.id === id)).filter((x): x is (typeof open)[number] => !!x) : open;
  let left = big(d.amount);
  const out: { invoiceId: string; amount: bigint }[] = [];
  for (const o of list) {
    if (left <= 0n) break;
    const a = big(o.open) < left ? big(o.open) : left;
    if (a > 0n) out.push({ invoiceId: o.id, amount: a });
    left -= a;
  }
  return out;
}

/** نام طرف حساب روی مدرک */
export const printedCounterparty = (d: ReceiptDraft) => (d.kind === "PAYMENT" ? d.printed.payeeName : d.kind === "CHEQUE" ? d.cheque?.ownerName ?? d.printed.payerName : d.printed.payerName) ?? null;

export function checkReceiptDraft(d: ReceiptDraft, ctx: ReceiptCheckContext): Flag[] {
  const flags: Flag[] = [];
  const amount = big(d.amount);
  const who = d.kind === "PAYMENT" ? "گیرنده" : d.kind === "CHEQUE" ? "صاحب چک" : "واریزکننده";
  const role = d.kind === "PAYMENT" ? "طرف حساب" : "مشتری";
  const printedName = printedCounterparty(d);
  if (!d.partyId) flags.push({ level: "red", field: "party", msg: printedName ? `${who}ی «${printedName}» در اشخاص پیدا نشد؛ ${role} را انتخاب کنید` : d.kind === "PAYMENT" ? "به چه کسی پرداخت شد؟ طرف حساب را انتخاب کنید" : "از چه کسی دریافت شد؟ مشتری را انتخاب کنید" });
  else if (d.partyMatch === "name") flags.push({ level: "amber", field: "party", msg: `${role} فقط از روی نام پیدا شد («${d.partyName}»)؛ مطمئن شوید` });
  else if (d.partyMatch === "amount") flags.push({ level: "amber", field: "party", msg: `${role} از روی مبلغ (فاکتور یا قسط باز با همین مبلغ) پیشنهاد شد («${d.partyName}»)؛ مطمئن شوید` });
  const bank = bankEvidenceFlag(ctx.bank, d.kind);
  if (bank) flags.push(bank);
  const when = d.kind === "PAYMENT" ? "پرداخت" : d.kind === "CHEQUE" ? "دریافت چک" : "واریز";
  if (!d.date) flags.push({ level: "red", field: "date", msg: `تاریخ ${when} را وارد کنید` });
  else if (d.date > ctx.today) flags.push({ level: "amber", field: "date", msg: `تاریخ ${when} بعد از امروز است` });
  if (amount <= 0n) flags.push({ level: "red", field: "total", msg: d.kind === "CHEQUE" ? "مبلغ چک را وارد کنید" : `مبلغ ${when} را وارد کنید` });
  for (const x of ctx.duplicates) flags.push({ level: x.level, field: "dup", msg: x.msg, ...(x.href ? { href: x.href } : {}) });
  if (d.kind === "CHEQUE") {
    const c = d.cheque ?? emptyCheque();
    if (!c.serialNo) flags.push({ level: "red", field: "cheque", msg: "شماره‌ی سریال چک را وارد کنید" });
    if (!c.dueDate) flags.push({ level: "red", field: "cheque", msg: "تاریخ سررسید چک را وارد کنید" });
    else if (c.dueDate < ctx.today) flags.push({ level: "amber", field: "cheque", msg: "سررسید چک گذشته است" });
    if (!c.sayadId) flags.push({ level: "amber", field: "cheque", msg: "شناسه‌ی صیادی (۱۶ رقم) خوانده نشد" });
    else if (!/^\d{16}$/.test(c.sayadId)) flags.push({ level: "red", field: "cheque", msg: "شناسه‌ی صیادی باید ۱۶ رقم باشد" });
    return [...flags, ...targetFlags(d, ctx, amount)];
  }
  if (!d.trackingCode && d.method !== "CASH") flags.push({ level: "amber", field: "docRef", msg: "شماره‌ی پیگیری خوانده نشد؛ برای جلوگیری از ثبت تکراری بهتر است وارد شود" });
  const t = d.treasuryId ? ctx.treasuries.find((x) => x.id === d.treasuryId) : null;
  if (!d.treasuryId) flags.push({ level: "red", field: "treasury", msg: d.printed.destCard || d.printed.destAccount ? `حساب مقصد (${d.printed.destCard ?? d.printed.destAccount}) در بانک‌ها پیدا نشد؛ بانک را انتخاب کنید` : "بانک یا صندوقی که پول به آن رسید را انتخاب کنید" });
  else if (!t) flags.push({ level: "red", field: "treasury", msg: "بانک انتخاب‌شده فعال نیست" });
  else if (!METHOD_KINDS[d.method].includes(t.kind)) flags.push({ level: "red", field: "treasury", msg: `«${RECEIPT_METHOD_LABELS[d.method]}» روی «${t.name}» نمی‌نشیند` });
  return [...flags, ...targetFlags(d, ctx, amount)];
}

/** «بابت»: فاکتورهای باز، قسط شخصی یا علی‌الحساب */
function targetFlags(d: ReceiptDraft, ctx: ReceiptCheckContext, amount: bigint): Flag[] {
  const flags: Flag[] = [];
  const side = d.kind === "PAYMENT" ? "خرید" : "فروش";
  if (d.partyId && amount > 0n) {
    if (d.target === "INSTALLMENT") {
      const inst = ctx.installments.find((i) => i.id === d.installmentId);
      if (!inst) flags.push({ level: "red", field: "target", msg: "قسطی که این واریز بابت آن است را انتخاب کنید" });
      else {
        const all = ctx.installments.reduce((s, i) => s + big(i.open), 0n);
        if (amount > all) flags.push({ level: "red", field: "target", msg: `مبلغ (${formatAmount(amount)}) از مانده‌ی همه‌ی اقساط این مشتری (${formatAmount(all)}) بیشتر است` });
        else if (amount === big(inst.open)) flags.push({ level: "green", field: "target", msg: "مبلغ درست همان قسط است" });
        else flags.push({ level: "amber", field: "target", msg: `مانده‌ی این قسط ${formatAmount(inst.open)} است؛ ${amount > big(inst.open) ? "بقیه به قسط‌های بعدی می‌نشیند" : "قسط نیمه‌پرداخت می‌ماند"}` });
      }
    } else if (d.target === "INVOICES") {
      const bad = d.invoiceIds.filter((id) => !ctx.open.some((o) => o.id === id));
      if (bad.length) flags.push({ level: "red", field: "target", msg: "فاکتور انتخاب‌شده دیگر باز نیست؛ دوباره انتخاب کنید" });
      const openSum = (d.invoiceIds.length ? ctx.open.filter((o) => d.invoiceIds.includes(o.id)) : ctx.open).reduce((s, o) => s + big(o.open), 0n);
      if (!ctx.open.length) flags.push({ level: "amber", field: "target", msg: `فاکتور ${side} بازی نیست؛ علی‌الحساب ثبت می‌شود` });
      else if (amount > openSum) flags.push({ level: "amber", field: "target", msg: `${formatAmount(amount - openSum)} بیشتر از مانده‌ی فاکتورهاست و علی‌الحساب می‌ماند` });
      else if (ctx.open.some((o) => big(o.open) === amount)) flags.push({ level: "green", field: "target", msg: "مبلغ درست مانده‌ی یک فاکتور باز است" });
    }
  }
  return flags;
}
