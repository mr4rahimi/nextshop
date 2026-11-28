/**
 * چک‌لیست تعدیل‌های پایان سال — docs/plans/webhesab-parity.md بخش ۳۴.۷.
 *
 * پیش از بستن سال (ویزارد `YearClosingClient`) هر ردیف یکی از این‌هاست:
 *   done  انجام شده (از روی دفتر تشخیص داده شد یا کاربر علامت زد)
 *   todo  مانده — «ثبت خودکار» (`auto`) یا «رسیدگی» (`href`) یا «علامت بزن» (`markable`)
 *   wait  سال هنوز تمام نشده؛ بعد از پایان سال
 *   na    به این کسب‌وکار مربوط نیست (دارایی، وام، اقساط … ندارد)
 * هیچ‌کدام مانع بستن نیست (هشدار)؛ ترتیب ردیف‌ها همان ترتیب پیشنهادی انجام است — مالیات عملکرد آخر،
 * چون به سود بعد از بقیه‌ی تعدیل‌ها تکیه دارد.
 *
 * سندهای همین فایل (`source = YEAR_END`):
 *   `yearend:<yearId>:loan`      سود معوق وام تا آخر سال — بد سود تسهیلات / بس سود تسهیلات پرداختنی (تاریخ آخر سال)
 *   `yearend:<yearId>:loan:rev`  برگشت همان در روز اول سال بعد، تا پرداخت قسط (که کل سود را هزینه می‌کند) دوباره نشمرد
 *   `yearend:<yearId>:tax`       ذخیره‌ی مالیات عملکرد — بد هزینه‌ی مالیات عملکرد / بس ذخیره‌ی مالیات عملکرد
 * ثبت دوباره، سند قبلی را باطل و تازه می‌سازد.
 */

import type { AccFiscalYear, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError, toAmount } from "../errors";
import { faNum, formatAmount } from "../money";
import { jalaliYearOf, todayKey } from "../dates";
import { postVoucher, voidVoucher, type Actor, type LineInput } from "./post";
import { ensureChartRows } from "./accounts";
import { ensureFiscalYear } from "./fiscal-year";
import { YEAR_END_CHART_CODES } from "../chart";
import { accruedInterestAt } from "../loans-calc";
import { runMonthly } from "../assets/fixed";
import { accrueInstallments } from "../installment-income";
import { releaseSold } from "../inventory/valuation";
import { winterSettled } from "../vat-settlement";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const DAY = 86_400_000;

export type YearEndKey = "assets" | "installments" | "writedown" | "loanInterest" | "stocktake" | "bank" | "vat" | "incomeTax";
export const YEAR_END_KEYS: YearEndKey[] = ["assets", "installments", "writedown", "loanInterest", "stocktake", "bank", "vat", "incomeTax"];
/** ردیف‌هایی که کاربر می‌تواند «انجام شد / لازم نیست» بزند (بقیه از روی دفتر تشخیص داده می‌شوند) */
const MARKABLE: YearEndKey[] = ["writedown", "stocktake", "bank", "vat", "incomeTax"];

export interface YearEndMark {
  done: boolean;
  note?: string | null;
  by: string;
  at: string;
}
type Marks = Partial<Record<YearEndKey, YearEndMark>> & { taxRatePct?: number };

export interface YearEndItem {
  key: YearEndKey;
  title: string;
  status: "done" | "todo" | "wait" | "na";
  detail: string;
  /** دکمه‌ی «ثبت خودکار» */
  auto?: string;
  href?: string;
  hrefLabel?: string;
  markable: boolean;
  mark?: YearEndMark | null;
  amount?: bigint;
  voucherIds?: string[];
  /** ردیف مالیات عملکرد: سود پیش از مالیات و نرخ پیشنهادی */
  tax?: { profitBeforeTax: bigint; ratePct: number; suggested: bigint; booked: bigint };
  /** سند ثبت‌شده‌ی این ردیف را می‌شود برگرداند */
  undo?: boolean;
}

export const yearEndKeys = (yearId: string) => ({
  loan: `yearend:${yearId}:loan`,
  loanRev: `yearend:${yearId}:loan:rev`,
  tax: `yearend:${yearId}:tax`,
});

const marksOf = (y: AccFiscalYear): Marks => (y.yearEndMarks && typeof y.yearEndMarks === "object" ? (y.yearEndMarks as Marks) : {});

async function posted(db: Db, sourceId: string) {
  return db.accVoucher.findFirst({ where: { sourceId, status: "POSTED" }, select: { id: true, totalDebit: true } });
}

/** سود معوق هر وام تا آخر سال */
async function loanAccruals(db: Db, E: Date) {
  const loans = await db.accLoan.findMany({
    where: { status: { not: "VOID" }, date: { lte: E } },
    include: { items: { select: { seq: true, dueDate: true, interest: true, paidAt: true } } },
    orderBy: { number: "asc" },
  });
  return loans
    .map((l) => ({ id: l.id, number: l.number, title: l.title, lender: l.lender, amount: accruedInterestAt(l.date, l.items, E) }))
    .filter((l) => l.amount > 0n);
}

/** سود (زیان) سال پیش از مالیات عملکرد — بی سندهای بستن */
async function profitBeforeTax(db: Db, year: AccFiscalYear) {
  const rows = await db.accVoucherLine.groupBy({
    by: ["accountId"],
    where: {
      yearId: year.id,
      isVoid: false,
      account: { class: { in: ["REVENUE", "EXPENSE"] }, OR: [{ systemKey: null }, { systemKey: { not: "INCOME_TAX_EXPENSE" } }] },
      voucher: { source: { not: "CLOSING" } },
    },
    _sum: { debit: true, credit: true },
  });
  return rows.reduce((s, r) => s + (r._sum.credit ?? 0n) - (r._sum.debit ?? 0n), 0n);
}

export async function yearEndChecklist(db: Db, year: AccFiscalYear): Promise<YearEndItem[]> {
  const E = year.endDate;
  const ended = E.getTime() < todayKey().getTime();
  const jy = jalaliYearOf(year.startDate);
  const marks = marksOf(year);
  const keys = yearEndKeys(year.id);
  const inYear = { gte: year.startDate, lte: E };

  const [
    assetsTotal,
    assetsPending,
    prepaidTotal,
    prepaidPending,
    plans,
    settings,
    stock,
    valuationInYear,
    activeRun,
    counts,
    banks,
    recons,
    accruals,
    loanV,
    taxV,
    vatLines,
    winter,
    pbt,
  ] = await Promise.all([
    db.accFixedAsset.count({ where: { status: { not: "VOID" }, inServiceOn: { lte: E } } }),
    db.accFixedAsset.findMany({
      where: { status: "ACTIVE", inServiceOn: { lte: E }, OR: [{ depreciatedThrough: null }, { depreciatedThrough: { lt: E } }] },
      select: { cost: true, salvage: true, openingAccum: true, depreciated: true },
    }),
    db.accPrepaid.count({ where: { status: { not: "VOID" }, startOn: { lte: E } } }),
    db.accPrepaid.findMany({ where: { status: "ACTIVE", startOn: { lte: E }, OR: [{ recognizedThrough: null }, { recognizedThrough: { lt: E } }] }, select: { amount: true, recognized: true } }),
    db.accInstallmentPlan.count({ where: { deferred: true, feeAmount: { gt: 0n }, OR: [{ feeDate: { lte: E } }, { feeDate: null, invoice: { date: { lte: E } } }] } }),
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { installmentAccruedThrough: true, vatEnabled: true } }),
    db.accProductCost.count({ where: { qtyOnHand: { gt: 0 } } }),
    db.accInvValuation.findFirst({ where: { date: inYear, status: { not: "VOID" } }, orderBy: { date: "desc" }, select: { id: true, number: true, date: true } }),
    db.accInvValuation.findFirst({ where: { status: "ACTIVE" }, select: { date: true, releasedThrough: true, booked: true } }),
    db.accStockCount.findMany({ where: { status: "POSTED", date: { gte: new Date(E.getTime() - 92 * DAY), lte: new Date(E.getTime() + 20 * DAY) } }, select: { id: true, date: true } }),
    db.accTreasury.findMany({ where: { kind: "BANK", isActive: true }, select: { id: true, name: true } }),
    db.accBankRecon.findMany({ where: { status: "CLOSED", statementDate: { gte: E } }, select: { treasuryId: true } }),
    loanAccruals(db, E),
    posted(db, keys.loan),
    posted(db, keys.tax),
    db.accVoucherLine.count({ where: { yearId: year.id, isVoid: false, account: { systemKey: { in: ["VAT_SALES", "VAT_PURCHASE"] } } } }),
    winterSettled(db, jy),
    profitBeforeTax(db, year),
  ]);

  const items: YearEndItem[] = [];
  const mk = (key: YearEndKey) => (MARKABLE.includes(key) ? (marks[key] ?? null) : null);
  const later = "بعد از پایان سال انجام می‌شود.";

  // ۱. استهلاک و سهم پیش‌پرداخت‌ها
  {
    const aLeft = assetsPending.filter((a) => a.depreciated + a.openingAccum < a.cost - a.salvage).length;
    const pLeft = prepaidPending.filter((p) => p.recognized < p.amount).length;
    const none = assetsTotal + prepaidTotal === 0;
    items.push({
      key: "assets",
      title: "استهلاک دارایی‌ها و سهم پیش‌پرداخت‌ها تا اسفند",
      status: none ? "na" : aLeft + pLeft === 0 ? "done" : ended ? "todo" : "wait",
      detail: none
        ? "دارایی ثابت یا پیش‌پرداخت ثبت‌شده‌ای ندارید."
        : aLeft + pLeft === 0
          ? "سند همه‌ی ماه‌های سال زده شده است."
          : `${[aLeft && `${faNum(aLeft)} دارایی`, pLeft && `${faNum(pLeft)} پیش‌پرداخت`].filter(Boolean).join(" و ")} هنوز سند ماه‌های آخر سال را ندارد.${ended ? "" : ` ${later}`}`,
      auto: aLeft + pLeft && ended ? "ثبت ماه‌های تمام‌شده" : undefined,
      href: none ? undefined : "/admin/accounting/assets",
      hrefLabel: "دارایی‌ها",
      markable: false,
    });
  }

  // ۲. کارمزد اقساط
  {
    const through = settings?.installmentAccruedThrough;
    const done = !!through && through.getTime() >= E.getTime();
    items.push({
      key: "installments",
      title: "سهم کارمزد اقساط تا اسفند",
      status: !plans ? "na" : done ? "done" : ended ? "todo" : "wait",
      detail: !plans ? "فروش یا خرید اقساطی کارمزددار ندارید." : done ? "سهم کارمزد همه‌ی ماه‌های سال شناسایی شده است." : `سند شناسایی کارمزد ماه‌های آخر سال هنوز زده نشده.${ended ? "" : ` ${later}`}`,
      auto: plans && !done && ended ? "ثبت ماه‌های تمام‌شده" : undefined,
      href: plans ? "/admin/accounting/reports/installment-income" : undefined,
      hrefLabel: "کارمزد اقساط",
      markable: false,
    });
  }

  // ۳. کاهش ارزش موجودی
  {
    const m = mk("writedown");
    const releaseDue = !!activeRun && activeRun.date.getTime() < E.getTime() && (!activeRun.releasedThrough || activeRun.releasedThrough.getTime() < E.getTime()) && activeRun.booked !== 0n;
    const none = !stock && !valuationInYear;
    const status: YearEndItem["status"] = none ? "na" : releaseDue ? (ended ? "todo" : "wait") : valuationInYear || m?.done ? "done" : "todo";
    items.push({
      key: "writedown",
      title: "ارزیابی موجودی (کاهش ارزش کالای راکد یا آسیب‌دیده)",
      status,
      detail: none
        ? "موجودی کالا ندارید."
        : releaseDue
          ? `ذخیره‌ی کالاهایی که فروش رفته‌اند هنوز تا آخر سال برنگشته.${ended ? "" : ` ${later}`}`
          : valuationInYear
            ? `ارزیابی ${faNum(valuationInYear.number)} در همین سال انجام شده است.`
            : m?.done
              ? `علامت «لازم نیست» خورده${m.note ? ` — ${m.note}` : ""}.`
              : "امسال ارزیابی نشده. کالایی که زیر قیمت خرید فروش می‌رود باید با ارزش کمتر در ترازنامه بیاید.",
      auto: releaseDue && ended ? "برگشت سهم فروش‌رفته" : undefined,
      href: none ? undefined : "/admin/accounting/inventory/valuation",
      hrefLabel: "ارزیابی موجودی",
      markable: !none && !valuationInYear && !releaseDue,
      mark: m,
    });
  }

  // ۴. سود معوق وام
  {
    const amount = accruals.reduce((s, a) => s + a.amount, 0n);
    const booked = loanV?.totalDebit ?? 0n;
    const done = !!loanV && booked === amount;
    items.push({
      key: "loanInterest",
      title: "سود وام تا آخر سال (پرداخت‌نشده)",
      status: !amount && !loanV ? "na" : done ? "done" : ended ? "todo" : "wait",
      detail:
        !amount && !loanV
          ? "سود وامی که مال امسال باشد و هنوز پرداخت نشده باشد ندارید."
          : done
            ? `${formatAmount(amount)} تومان سود ${faNum(accruals.length)} وام به هزینه‌ی امسال آمد و روز اول سال بعد برگشت خورد تا با پرداخت قسط دوباره شمرده نشود.`
            : loanV
              ? `قبلاً ${formatAmount(booked)} ثبت شد؛ حالا ${formatAmount(amount)} است (قسطی پرداخت یا اصلاح شده). دوباره ثبت کنید.`
              : `سود ${faNum(accruals.length)} وام برای روزهای امسال که قسطش هنوز نرسیده یا پرداخت نشده: ${accruals.map((a) => `${a.title} ${formatAmount(a.amount)}`).join("، ")}.${ended ? "" : ` ${later}`}`,
      auto: ended && !done && amount > 0n ? (loanV ? "ثبت دوباره" : "ثبت خودکار") : undefined,
      undo: !!loanV,
      amount,
      voucherIds: loanV ? [loanV.id] : undefined,
      href: "/admin/accounting/loans",
      hrefLabel: "وام‌ها",
      markable: false,
    });
  }

  // ۵. انبارگردانی
  {
    const m = mk("stocktake");
    items.push({
      key: "stocktake",
      title: "انبارگردانی پایان سال",
      status: !stock && !counts.length ? "na" : counts.length || m?.done ? "done" : "todo",
      detail: !stock && !counts.length
        ? "موجودی کالا ندارید."
        : counts.length
          ? `${faNum(counts.length)} انبارگردانی در سه ماه آخر سال (یا روزهای اول سال بعد) ثبت شده است.`
          : m?.done
            ? `علامت «انجام شد» خورده${m.note ? ` — ${m.note}` : ""}.`
            : "شمارش واقعی کالا در پایان سال، کسری و اضافه را به همین سال می‌آورد.",
      href: "/admin/accounting/inventory/counts",
      hrefLabel: "انبارگردانی",
      markable: !counts.length && (!!stock || !!m),
      mark: m,
    });
  }

  // ۶. تطبیق بانک
  {
    const m = mk("bank");
    const ok = new Set(recons.map((r) => r.treasuryId));
    const left = banks.filter((b) => !ok.has(b.id));
    items.push({
      key: "bank",
      title: "تطبیق حساب‌های بانکی با صورت‌حساب اسفند",
      status: !banks.length ? "na" : !left.length || m?.done ? "done" : ended ? "todo" : "wait",
      detail: !banks.length
        ? "حساب بانکی تعریف نشده."
        : !left.length
          ? "همه‌ی بانک‌ها تا آخر سال تطبیق و بسته شده‌اند."
          : m?.done
            ? `علامت «انجام شد» خورده${m.note ? ` — ${m.note}` : ""}.`
            : `تطبیق بسته‌شده تا آخر سال ندارند: ${left.map((b) => b.name).join("، ")}.${ended ? "" : ` ${later}`}`,
      href: "/admin/accounting/treasury/reconcile",
      hrefLabel: "تطبیق بانک",
      markable: !!left.length,
      mark: m,
    });
  }

  // ۷. ارزش افزوده‌ی زمستان
  {
    const m = mk("vat");
    const relevant = !!settings?.vatEnabled || vatLines > 0;
    items.push({
      key: "vat",
      title: "تسویه‌ی ارزش افزوده‌ی زمستان",
      status: !relevant ? "na" : winter || m?.done ? "done" : ended ? "todo" : "wait",
      detail: !relevant
        ? "مشمول ارزش افزوده نیستید."
        : winter
          ? "مالیات فروش و خرید تا آخر اسفند به «قابل پرداخت به سازمان» رفته است."
          : m?.done
            ? `علامت «لازم نیست» خورده${m.note ? ` — ${m.note}` : ""}.`
            : `مانده‌ی مالیات فروش و خرید فصل آخر هنوز بسته نشده.${ended ? "" : ` ${later}`}`,
      href: relevant ? `/admin/accounting/reports/vat?season=${jy}-3` : undefined,
      hrefLabel: "ارزش افزوده",
      markable: relevant && !winter,
      mark: m,
    });
  }

  // ۸. مالیات عملکرد — آخر از همه
  {
    const m = mk("incomeTax");
    const ratePct = typeof marks.taxRatePct === "number" ? marks.taxRatePct : 25;
    const suggested = pbt > 0n ? (pbt * BigInt(Math.round(ratePct * 100))) / 10000n : 0n;
    const booked = taxV?.totalDebit ?? 0n;
    items.push({
      key: "incomeTax",
      title: "ذخیره‌ی مالیات عملکرد سال",
      status: taxV || m?.done ? "done" : pbt <= 0n ? "na" : ended ? "todo" : "wait",
      detail: taxV
        ? `${formatAmount(booked)} تومان مالیات برآوردی امسال به هزینه آمد و تا پرداخت در «ذخیره‌ی مالیات عملکرد» می‌ماند.`
        : m?.done
          ? `علامت «لازم نیست» خورده${m.note ? ` — ${m.note}` : ""}.`
          : pbt <= 0n
            ? "سال زیان دارد؛ مالیات عملکردی ذخیره نمی‌شود."
            : `سود پیش از مالیات ${formatAmount(pbt)} تومان است؛ با نرخ ${faNum(ratePct)}٪ حدود ${formatAmount(suggested)} تومان. این را بعد از بقیه‌ی ردیف‌ها بزنید.${ended ? "" : ` ${later}`}`,
      tax: { profitBeforeTax: pbt, ratePct, suggested, booked },
      undo: !!taxV,
      voucherIds: taxV ? [taxV.id] : undefined,
      markable: !taxV,
      mark: m,
    });
  }
  return items;
}

async function lockOpenYear(tx: Tx, yearId: string) {
  await tx.$queryRaw`SELECT id FROM "AccFiscalYear" WHERE id = ${yearId} FOR UPDATE`;
  const year = await tx.accFiscalYear.findUnique({ where: { id: yearId } });
  if (!year) throw new AccError("سال مالی پیدا نشد", 404);
  if (year.status !== "OPEN") throw new AccError("این سال بسته است", 409);
  return year;
}

const requireEnded = (year: AccFiscalYear) => {
  if (year.endDate.getTime() >= todayKey().getTime()) throw new AccError(`سال ${faNum(year.title)} هنوز تمام نشده است`);
};

async function voidPosted(tx: Tx, sourceIds: string[], reason: string, actor: Actor) {
  const vs = await tx.accVoucher.findMany({ where: { sourceId: { in: sourceIds }, status: "POSTED" }, select: { id: true } });
  for (const v of vs) await voidVoucher(tx, v.id, reason, actor, { fromSource: true });
  return vs.length;
}

/** «ثبت خودکار» یک ردیف چک‌لیست؛ متن نتیجه برای پیام */
export async function runYearEnd(tx: Tx, yearId: string, key: string, body: { amount?: unknown; ratePct?: unknown; undo?: boolean }, actor: Actor): Promise<string> {
  const year = await lockOpenYear(tx, yearId);
  const keys = yearEndKeys(year.id);
  const E = year.endDate;

  if (body.undo) {
    if (key === "loanInterest") {
      const n = await voidPosted(tx, [keys.loan, keys.loanRev], "برگرداندن سود معوق وام پایان سال", actor);
      return n ? "سند سود معوق وام و برگشتش باطل شد" : "سندی نبود";
    }
    if (key === "incomeTax") {
      const n = await voidPosted(tx, [keys.tax], "برگرداندن ذخیره‌ی مالیات عملکرد", actor);
      return n ? "سند ذخیره‌ی مالیات باطل شد" : "سندی نبود";
    }
    throw new AccError("این ردیف برگرداندنی ندارد");
  }

  requireEnded(year);
  switch (key) {
    case "assets": {
      const r = await runMonthly(tx, actor);
      const n = r.depreciation.vouchers.length + r.prepaid.vouchers.length;
      return n ? `${faNum(n)} سند استهلاک و پیش‌پرداخت ثبت شد (${formatAmount(r.depreciation.amount + r.prepaid.amount)})` : "ماه تمام‌شده‌ای بی‌سند نمانده بود";
    }
    case "installments": {
      const r = await accrueInstallments(tx, actor);
      return r.vouchers.length ? `${faNum(r.vouchers.length)} سند کارمزد اقساط ثبت شد (${formatAmount(r.amount)})` : "ماه تمام‌شده‌ای بی‌سند نمانده بود";
    }
    case "writedown": {
      const r = await releaseSold(tx, actor);
      return r?.voucherId ? `ذخیره‌ی ${faNum(r.soldUnits)} واحد فروش‌رفته برگشت (${formatAmount(r.delta < 0n ? -r.delta : r.delta)})` : "چیزی برای برگشت نبود";
    }
    case "loanInterest": {
      const rows = await loanAccruals(tx, E);
      await voidPosted(tx, [keys.loan, keys.loanRev], "ثبت دوباره‌ی سود معوق وام", actor);
      const amount = rows.reduce((s, r) => s + r.amount, 0n);
      if (!amount) return "سود معوقی نبود";
      await ensureChartRows(tx, YEAR_END_CHART_CODES);
      const next = await ensureFiscalYear(tx, jalaliYearOf(year.startDate) + 1);
      if (next.status === "CLOSED") throw new AccError(`سال ${faNum(next.title)} بسته است`);
      const credits: LineInput[] = rows.map((r) => ({ accountKey: "LOAN_INTEREST_PAYABLE", credit: r.amount, description: `وام ${faNum(r.number)} — ${r.title} (${r.lender})` }));
      await postVoucher(tx, {
        date: E,
        description: `سود معوق وام تا پایان سال ${faNum(year.title)} (${faNum(rows.length)} وام)`,
        source: "YEAR_END",
        sourceId: keys.loan,
        lines: [{ accountKey: "LOAN_INTEREST", debit: amount, description: "سود تسهیلات مال امسال، پرداخت‌نشده" }, ...credits],
        actor,
      });
      await postVoucher(tx, {
        date: next.startDate,
        description: `برگشت سود معوق وام سال ${faNum(year.title)} — با پرداخت قسط کامل هزینه می‌شود`,
        source: "YEAR_END",
        sourceId: keys.loanRev,
        lines: [...credits.map((c) => ({ ...c, debit: c.credit, credit: 0n })), { accountKey: "LOAN_INTEREST", credit: amount, description: "برگشت سود معوق" }],
        actor,
      });
      return `سود معوق ${faNum(rows.length)} وام ثبت شد (${formatAmount(amount)})`;
    }
    case "incomeTax": {
      const amount = toAmount(body.amount, "مبلغ مالیات");
      if (amount <= 0n) throw new AccError("مبلغ مالیات را وارد کنید");
      const rate = Number(body.ratePct);
      await voidPosted(tx, [keys.tax], "ثبت دوباره‌ی ذخیره‌ی مالیات عملکرد", actor);
      await ensureChartRows(tx, YEAR_END_CHART_CODES);
      await postVoucher(tx, {
        date: E,
        description: `ذخیره‌ی مالیات عملکرد سال ${faNum(year.title)}${Number.isFinite(rate) && rate > 0 ? ` — ${faNum(rate)}٪ سود` : ""}`,
        source: "YEAR_END",
        sourceId: keys.tax,
        lines: [
          { accountKey: "INCOME_TAX_EXPENSE", debit: amount, description: "مالیات برآوردی سال" },
          { accountKey: "INCOME_TAX_PROVISION", credit: amount, description: "تا پرداخت به سازمان" },
        ],
        actor,
      });
      if (Number.isFinite(rate) && rate > 0 && rate <= 100) {
        await tx.accFiscalYear.update({ where: { id: year.id }, data: { yearEndMarks: { ...marksOf(year), taxRatePct: rate } as unknown as Prisma.InputJsonValue } });
      }
      return `ذخیره‌ی مالیات عملکرد ثبت شد (${formatAmount(amount)})`;
    }
  }
  throw new AccError("این ردیف ثبت خودکار ندارد");
}

/** علامت دستی «انجام شد / لازم نیست» — یا برداشتنش */
export async function markYearEnd(tx: Tx, yearId: string, key: string, b: { done?: boolean; note?: unknown }, actor: Actor) {
  const year = await lockOpenYear(tx, yearId);
  if (!MARKABLE.includes(key as YearEndKey)) throw new AccError("این ردیف از روی دفتر تشخیص داده می‌شود و علامت دستی ندارد");
  const marks = { ...marksOf(year) };
  if (b.done) {
    marks[key as YearEndKey] = { done: true, note: typeof b.note === "string" ? b.note.trim().slice(0, 200) || null : null, by: actor.name, at: new Date().toISOString() };
  } else {
    delete marks[key as YearEndKey];
  }
  await tx.accFiscalYear.update({ where: { id: year.id }, data: { yearEndMarks: marks as unknown as Prisma.InputJsonValue } });
}
