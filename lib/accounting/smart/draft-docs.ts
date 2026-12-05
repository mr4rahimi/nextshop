/**
 * پیش‌نویس‌های فاز ۳ ثبت هوشمند — docs/plans/smart-entry.md «فاز ۳».
 *
 * - `ExpenseDraft`: قبض و هزینه ← `createMoneyDoc(EXPENSE)` (پرداخت‌شده از بانک/صندوق یا نسیه به نام شخص)
 * - `StatementDraft`: صورت‌حساب بانک ← تطبیق بانکی (`createRecon` + `importStatement` + `autoMatchRecon`)
 *
 * ⚠️ بی Prisma؛ مرورگر همین کنترل‌ها را با هر ویرایش حساب می‌کند. مبلغ‌های هزینه تومان و رشته‌ی رقمی‌اند؛
 *    مبلغ‌های صورت‌حساب به **واحد روی کاغذ** (`currency`) می‌مانند تا زنجیره‌ی مانده دقیق بماند و هنگام ورود
 *    به تطبیق تبدیل می‌شوند (ردیف علامت‌دار: واریز مثبت، برداشت منفی).
 */

import { faNum, formatAmount, toLatinDigits } from "../money";
import { big, type Flag } from "./draft";
import type { Duplicate, TreasuryOption } from "./draft-money";

const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const amt = (v: unknown) => {
  const b = big(typeof v === "string" || typeof v === "number" ? String(v) : "0");
  return (b < 0n ? 0n : b).toString();
};
const signed = (v: unknown): string => big(typeof v === "string" || typeof v === "number" ? toLatinDigits(String(v)).replace(/−/g, "-") : "0").toString();
const optSigned = (v: unknown) => (v === null || v === undefined || v === "" ? null : signed(v));
const optAmt = (v: unknown) => (v === null || v === undefined || v === "" ? null : amt(v));
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);
const abs = (b: bigint) => (b < 0n ? -b : b);

// ── قبض و هزینه ──────────────────────────────────────────────────────────

export type ExpenseMethod = "CARD_TRANSFER" | "BANK_TRANSFER" | "CASH";
export const EXPENSE_METHODS: ExpenseMethod[] = ["CARD_TRANSFER", "BANK_TRANSFER", "CASH"];
export const EXPENSE_METHOD_LABELS: Record<ExpenseMethod, string> = { CARD_TRANSFER: "کارت به کارت / درگاه", BANK_TRANSFER: "حواله‌ی بانکی", CASH: "نقد از صندوق" };
export const EXPENSE_METHOD_KINDS: Record<ExpenseMethod, string[]> = { CARD_TRANSFER: ["BANK"], BANK_TRANSFER: ["BANK"], CASH: ["CASH"] };

export interface ExpenseLine {
  key: string;
  /** شرح روی مدرک */
  description: string;
  amount: string;
  accountId: string | null;
  accountName: string | null;
  /** حساب از کجا: سابقه‌ی همین شخص، شباهت نام، انتخاب کاربر */
  suggested: "history" | "name" | "manual" | null;
}

export interface ExpenseDraft {
  kind: "EXPENSE";
  currency: "TOMAN" | "RIAL";
  printed: { payeeName: string | null; title: string | null; billId: string | null; paymentId: string | null; phone: string | null; nationalId: string | null };
  partyId: string | null;
  partyName: string | null;
  partyMatch: "id" | "phone" | "name" | "manual" | "new" | null;
  partyCandidates?: { id: string; name: string; code: number; why: string }[];
  /** شماره‌ی قبض/فاکتور روی مدرک */
  docRef: string | null;
  date: string | null;
  dateText: string | null;
  lines: ExpenseLine[];
  /** ارزش افزوده‌ی قابل کسر (فقط کسب‌وکار مشمول) */
  vatAmount: string;
  printedTotal: string | null;
  /** همین حالا پرداخت شد (رسید پرداخت قبض) یا نسیه به نام شخص */
  paid: boolean;
  method: ExpenseMethod;
  treasuryId: string | null;
  trackingCode: string | null;
  note: string | null;
  accountCandidates?: { id: string; name: string; why: string }[];
}

export interface ExpenseCheckContext {
  today: string;
  vatEnabled: boolean;
  treasuries: TreasuryOption[];
  /** حساب‌های ردیف‌ها: سرفصل هزینه‌ی معتبر؟ تفصیلی شخص می‌خواهد؟ */
  accounts: Record<string, { name: string; ok: boolean; why: string | null; needsParty: boolean }>;
  duplicates: Duplicate[];
}

export function emptyExpenseDraft(): ExpenseDraft {
  return {
    kind: "EXPENSE",
    currency: "TOMAN",
    printed: { payeeName: null, title: null, billId: null, paymentId: null, phone: null, nationalId: null },
    partyId: null,
    partyName: null,
    partyMatch: null,
    docRef: null,
    date: null,
    dateText: null,
    lines: [],
    vatAmount: "0",
    printedTotal: null,
    paid: true,
    method: "CARD_TRANSFER",
    treasuryId: null,
    trackingCode: null,
    note: null,
  };
}

export function sanitizeExpenseDraft(raw: unknown): ExpenseDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.printed && typeof r.printed === "object" ? r.printed : {}) as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.slice(0, 100) : [];
  return {
    kind: "EXPENSE",
    currency: r.currency === "RIAL" ? "RIAL" : "TOMAN",
    printed: { payeeName: str(p.payeeName, 200), title: str(p.title, 200), billId: str(p.billId, 40), paymentId: str(p.paymentId, 40), phone: str(p.phone, 40), nationalId: str(p.nationalId, 20) },
    partyId: str(r.partyId, 40),
    partyName: str(r.partyName, 200),
    partyMatch: oneOf(r.partyMatch, ["id", "phone", "name", "manual", "new"] as const),
    partyCandidates: Array.isArray(r.partyCandidates) ? (r.partyCandidates as ExpenseDraft["partyCandidates"])!.slice(0, 10) : undefined,
    docRef: str(r.docRef, 60),
    date: day(r.date),
    dateText: str(r.dateText, 40),
    lines: lines.map((x, i) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        key: str(l.key, 40) ?? `e${i + 1}`,
        description: str(l.description, 300) ?? "",
        amount: amt(l.amount),
        accountId: str(l.accountId, 40),
        accountName: str(l.accountName, 200),
        suggested: oneOf(l.suggested, ["history", "name", "manual"] as const),
      };
    }),
    vatAmount: amt(r.vatAmount),
    printedTotal: optAmt(r.printedTotal),
    paid: r.paid !== false,
    method: oneOf(r.method, EXPENSE_METHODS) ?? "CARD_TRANSFER",
    treasuryId: str(r.treasuryId, 40),
    trackingCode: str(r.trackingCode, 60),
    note: str(r.note, 500),
    accountCandidates: Array.isArray(r.accountCandidates) ? (r.accountCandidates as ExpenseDraft["accountCandidates"])!.slice(0, 8) : undefined,
  };
}

export const expenseTotal = (d: ExpenseDraft, vatEnabled: boolean) => d.lines.reduce((s, l) => s + big(l.amount), 0n) + (vatEnabled ? big(d.vatAmount) : 0n);

export function checkExpenseDraft(d: ExpenseDraft, ctx: ExpenseCheckContext): Flag[] {
  const flags: Flag[] = [];
  if (!d.date) flags.push({ level: "red", field: "date", msg: "تاریخ را وارد کنید" });
  else if (d.date > ctx.today) flags.push({ level: "amber", field: "date", msg: "تاریخ بعد از امروز است" });
  for (const x of ctx.duplicates) flags.push({ level: x.level, field: "dup", msg: x.msg, ...(x.href ? { href: x.href } : {}) });
  if (!d.lines.length) flags.push({ level: "red", field: "line", msg: "دست‌کم یک ردیف هزینه لازم است" });
  d.lines.forEach((l, i) => {
    const at = `ردیف ${faNum(i + 1)}`;
    if (big(l.amount) <= 0n) flags.push({ level: "red", field: "line", line: i, msg: `${at}: مبلغ را وارد کنید` });
    if (!l.accountId) flags.push({ level: "red", field: "line", line: i, msg: `${at}: بابت چه؟ سرفصل هزینه‌ی «${l.description || "این ردیف"}» را انتخاب کنید` });
    else {
      const a = ctx.accounts[l.accountId];
      if (!a) flags.push({ level: "red", field: "line", line: i, msg: `${at}: حساب انتخاب‌شده پیدا نشد` });
      else if (!a.ok) flags.push({ level: "red", field: "line", line: i, msg: `${at}: ${a.why ?? `«${a.name}» سرفصل هزینه نیست`}` });
      else if (a.needsParty && !d.partyId) flags.push({ level: "red", field: "line", line: i, msg: `${at}: «${a.name}» به نام یک شخص ثبت می‌شود؛ طرف حساب را انتخاب کنید` });
      else if (l.suggested === "name") flags.push({ level: "amber", field: "line", line: i, msg: `${at}: «${a.name}» از روی شرح پیشنهاد شد؛ مطمئن شوید` });
    }
  });
  if (d.paid) {
    const t = d.treasuryId ? ctx.treasuries.find((x) => x.id === d.treasuryId) : null;
    if (!d.treasuryId) flags.push({ level: "red", field: "treasury", msg: "از کدام بانک یا صندوق پرداخت شد؟" });
    else if (!t) flags.push({ level: "red", field: "treasury", msg: "بانک انتخاب‌شده فعال نیست" });
    else if (!EXPENSE_METHOD_KINDS[d.method].includes(t.kind)) flags.push({ level: "red", field: "treasury", msg: `«${EXPENSE_METHOD_LABELS[d.method]}» از «${t.name}» نمی‌شود` });
  } else if (!d.partyId) flags.push({ level: "red", field: "party", msg: "هزینه‌ی پرداخت‌نشده به نام یک شخص بدهی می‌شود؛ طرف حساب را انتخاب کنید" });
  if (d.partyMatch === "name") flags.push({ level: "amber", field: "party", msg: `طرف حساب فقط از روی نام پیدا شد («${d.partyName}»)` });
  if (!ctx.vatEnabled && big(d.vatAmount) > 0n) flags.push({ level: "amber", field: "total", msg: "کسب‌وکار مشمول ارزش افزوده نیست؛ مالیات روی مدرک را جزو مبلغ ردیف بنویسید" });
  const total = expenseTotal(d, ctx.vatEnabled);
  if (d.printedTotal && big(d.printedTotal) > 0n) {
    const p = big(d.printedTotal);
    if (p !== total) flags.push({ level: "red", field: "total", msg: `جمع ردیف‌ها${ctx.vatEnabled && big(d.vatAmount) > 0n ? " و مالیات" : ""} ${formatAmount(total)} است ولی مبلغ روی مدرک ${formatAmount(p)}` });
    else flags.push({ level: "green", field: "total", msg: "جمع با مبلغ روی مدرک می‌خواند" });
  }
  return flags;
}

// ── صورت‌حساب بانک ───────────────────────────────────────────────────────

export interface StatementRow {
  key: string;
  date: string | null;
  dateText: string | null;
  description: string | null;
  refNo: string | null;
  /** واریز مثبت، برداشت منفی (به واحد `currency` پیش‌نویس) */
  amount: string;
  balance: string | null;
  skip?: boolean;
}

export interface StatementDraft {
  kind: "BANK_STATEMENT";
  currency: "TOMAN" | "RIAL";
  printed: { bankName: string | null; accountNo: string | null; cardNo: string | null; owner: string | null };
  treasuryId: string | null;
  treasuryMatch: "card" | "only" | "manual" | null;
  openingBalance: string | null;
  closingBalance: string | null;
  rows: StatementRow[];
  note: string | null;
}

export interface StatementCheckContext {
  today: string;
  treasuries: TreasuryOption[];
  /** تطبیق باز همین حساب (ثبت در همان می‌رود؛ اگر ردیف صورت‌حساب دارد جایگزین نمی‌شود) */
  openRecon: { id: string; rows: number; fromDate: string; statementDate: string } | null;
  lastClosed: { statementDate: string; closingBalance: string } | null;
  duplicates: Duplicate[];
}

export function emptyStatementDraft(): StatementDraft {
  return { kind: "BANK_STATEMENT", currency: "TOMAN", printed: { bankName: null, accountNo: null, cardNo: null, owner: null }, treasuryId: null, treasuryMatch: null, openingBalance: null, closingBalance: null, rows: [], note: null };
}

export function sanitizeStatementDraft(raw: unknown): StatementDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.printed && typeof r.printed === "object" ? r.printed : {}) as Record<string, unknown>;
  const rows = Array.isArray(r.rows) ? r.rows.slice(0, 2000) : [];
  return {
    kind: "BANK_STATEMENT",
    currency: r.currency === "RIAL" ? "RIAL" : "TOMAN",
    printed: { bankName: str(p.bankName, 60), accountNo: str(p.accountNo, 40), cardNo: str(p.cardNo, 40), owner: str(p.owner, 200) },
    treasuryId: str(r.treasuryId, 40),
    treasuryMatch: oneOf(r.treasuryMatch, ["card", "only", "manual"] as const),
    openingBalance: optSigned(r.openingBalance),
    closingBalance: optSigned(r.closingBalance),
    rows: rows.map((x, i) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        key: str(l.key, 40) ?? `s${i + 1}`,
        date: day(l.date),
        dateText: str(l.dateText, 40),
        description: str(l.description, 300),
        refNo: str(l.refNo, 60),
        amount: signed(l.amount),
        balance: optSigned(l.balance),
        skip: !!l.skip,
      };
    }),
    note: str(r.note, 500),
  };
}

export const statementRows = (d: StatementDraft) => d.rows.filter((r) => !r.skip && big(r.amount) !== 0n);

/** ردیف‌هایی که «مانده‌ی قبل + مبلغ ≠ مانده» — یعنی رقمی اشتباه خوانده شده یا ردیفی جا افتاده */
export function balanceBreaks(d: StatementDraft): number[] {
  const out: number[] = [];
  let prev: bigint | null = d.openingBalance !== null ? big(d.openingBalance) : null;
  d.rows.forEach((r, i) => {
    if (r.skip || big(r.amount) === 0n) return;
    if (r.balance === null) {
      prev = null;
      return;
    }
    const bal = big(r.balance);
    if (prev !== null && prev + big(r.amount) !== bal) out.push(i);
    prev = bal;
  });
  return out;
}

export function checkStatementDraft(d: StatementDraft, ctx: StatementCheckContext): Flag[] {
  const flags: Flag[] = [];
  const rows = statementRows(d);
  if (!d.treasuryId) flags.push({ level: "red", field: "treasury", msg: d.printed.accountNo || d.printed.cardNo ? `حساب ${d.printed.accountNo ?? d.printed.cardNo} در بانک‌ها پیدا نشد؛ حساب بانکی را انتخاب کنید` : "این صورت‌حساب کدام حساب بانکی است؟" });
  for (const x of ctx.duplicates) flags.push({ level: x.level, field: "dup", msg: x.msg, ...(x.href ? { href: x.href } : {}) });
  if (!rows.length) flags.push({ level: "red", field: "line", msg: "هیچ ردیف مبلغ‌داری نیست" });
  d.rows.forEach((r, i) => {
    if (r.skip || big(r.amount) === 0n) return;
    if (!r.date) flags.push({ level: "red", field: "line", line: i, msg: `ردیف ${faNum(i + 1)}: تاریخ «${r.dateText ?? ""}» خوانده نشد` });
    else if (r.date > ctx.today) flags.push({ level: "amber", field: "line", line: i, msg: `ردیف ${faNum(i + 1)}: تاریخ بعد از امروز است` });
  });
  for (const i of balanceBreaks(d)) {
    flags.push({ level: "amber", field: "line", line: i, msg: `ردیف ${faNum(i + 1)}: مانده‌ی ردیف قبل + مبلغ این ردیف با مانده‌ی چاپ‌شده نمی‌خواند؛ رقم‌ها را با کاغذ چک کنید` });
  }
  const sum = rows.reduce((s, r) => s + big(r.amount), 0n);
  if (d.openingBalance !== null && d.closingBalance !== null) {
    const want = big(d.closingBalance) - big(d.openingBalance);
    if (want !== sum) flags.push({ level: "red", field: "total", msg: `مانده‌ی اول + جمع ردیف‌ها (${formatAmount(abs(big(d.openingBalance) + sum))}) با مانده‌ی آخر (${formatAmount(abs(big(d.closingBalance)))}) نمی‌خواند؛ اختلاف ${formatAmount(abs(want - sum))}` });
    else flags.push({ level: "green", field: "total", msg: "مانده‌ی اول + ردیف‌ها = مانده‌ی آخر" });
  }
  if (ctx.openRecon?.rows) {
    flags.push({ level: "red", field: "recon", msg: `برای این حساب یک تطبیق باز با ${faNum(ctx.openRecon.rows)} ردیف صورت‌حساب هست؛ اول آن را ببندید یا ردیف‌هایش را پاک کنید تا جایگزین نشود` });
  }
  const dates = rows.map((r) => r.date).filter((x): x is string => !!x).sort();
  if (ctx.lastClosed && dates.length && dates[dates.length - 1] < ctx.lastClosed.statementDate) {
    flags.push({ level: "red", field: "recon", msg: "این صورت‌حساب پیش از آخرین تطبیق بسته‌شده‌ی همین حساب است" });
  } else if (ctx.lastClosed && dates.length && dates[0] <= ctx.lastClosed.statementDate) {
    flags.push({ level: "amber", field: "recon", msg: "بخشی از ردیف‌ها پیش از آخرین تطبیق بسته‌شده است؛ ردیف‌های تکراری را کنار بگذارید" });
  }
  return flags;
}
