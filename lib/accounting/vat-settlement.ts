/**
 * تسویه‌ی فصلی ارزش افزوده و پرداخت به سازمان — docs/plans/webhesab-parity.md بخش ۳۴.۷.
 *
 * تسویه‌ی فصل (تاریخ = آخر فصل، `source = VAT`، `sourceId = vat:<periodId>`):
 *   بد «مالیات بر ارزش افزوده‌ی فروش» (کل مانده تا آخر فصل)
 *   بس «مالیات بر ارزش افزوده‌ی خرید» (کل مانده تا آخر فصل)
 *   خالص ← «ارزش افزوده‌ی قابل پرداخت به سازمان» (بس = بدهی؛ بد = بستانکار از سازمان، به فصل بعد می‌رود)
 * مانده «تا آخر فصل» است، نه گردش همان فصل: فاکتوری که بعد از تسویه با تاریخ فصل قبل ثبت شد، یا فصلی
 * که تسویه نشد، خودش در تسویه‌ی بعدی می‌آید. برای همین فصلی که فصل بعدش تسویه شده دیگر تسویه نمی‌شود.
 *
 * پرداخت (`sourceId = vat-pay:<id>`): بد «قابل پرداخت» / بس صندوق یا بانک. مبلغ پیش‌فرض = مانده‌ی بدهی.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fromJalali, toJalali } from "@/lib/club/jalali";
import { AccError, toAmount } from "./errors";
import { faNum, formatAmount } from "./money";
import { parseDay, todayKey } from "./dates";
import { postVoucher, voidVoucher, type Actor, type LineInput } from "./ledger/post";
import { balanceOf, NOT_CARRY } from "./ledger/balances";
import { ensureChartRows } from "./ledger/accounts";
import { YEAR_END_CHART_CODES } from "./chart";
import { TREASURY_ACCOUNT_KEY } from "./treasury";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const DAY = 86_400_000;
export const SEASONS = ["بهار", "تابستان", "پاییز", "زمستان"];

export const seasonLabel = (jy: number, s: number) => `${SEASONS[s]} ${faNum(jy)}`;

export function seasonBounds(jy: number, s: number): { from: Date; to: Date } {
  if (!Number.isInteger(jy) || jy < 1300 || jy > 1500 || !Number.isInteger(s) || s < 0 || s > 3) throw new AccError("فصل نامعتبر است");
  const from = fromJalali(jy, s * 3 + 1, 1)!;
  const next = s === 3 ? fromJalali(jy + 1, 1, 1)! : fromJalali(jy, s * 3 + 4, 1)!;
  return { from, to: new Date(next.getTime() - DAY) };
}

export function seasonOf(d: Date): { jy: number; season: number } {
  const j = toJalali(d);
  return { jy: j.year, season: Math.floor((j.month - 1) / 3) };
}

export async function ensureVatAccounts(tx: Tx) {
  await ensureChartRows(tx, YEAR_END_CHART_CODES);
}

/** مانده‌ی مالیات فروش (بستانکار، مثبت) و خرید (بدهکار، مثبت) تا یک روز — بی سندهای انتقال سال */
async function vatBalancesThrough(db: Db, day: Date) {
  const until = { date: { lte: day }, AND: [NOT_CARRY] };
  const [sales, purchase] = await Promise.all([
    balanceOf(db, { account: { systemKey: "VAT_SALES" }, ...until }),
    balanceOf(db, { account: { systemKey: "VAT_PURCHASE" }, ...until }),
  ]);
  return { vatSales: -sales.balance, vatPurchase: purchase.balance };
}

/** مانده‌ی «قابل پرداخت به سازمان»: مثبت = بدهی ما */
export async function vatPayableBalance(db: Db, day?: Date): Promise<bigint> {
  const b = await balanceOf(db, { account: { systemKey: "VAT_PAYABLE" }, AND: [NOT_CARRY], ...(day ? { date: { lte: day } } : {}) });
  return -b.balance;
}

const activePeriod = { status: "SETTLED" } as const;

/** وضعیت یک فصل برای کارت بالای گزارش ارزش افزوده */
export async function vatSeasonStatus(db: Db, jy: number, season: number) {
  const { from, to } = seasonBounds(jy, season);
  const today = todayKey();
  const [period, later, through, before, payable, payments, treasuries, s] = await Promise.all([
    db.accVatPeriod.findFirst({ where: { jy, season, ...activePeriod } }),
    db.accVatPeriod.findFirst({ where: { ...activePeriod, toDate: { gt: to } }, orderBy: { toDate: "asc" }, select: { jy: true, season: true } }),
    vatBalancesThrough(db, to),
    vatBalancesThrough(db, new Date(from.getTime() - DAY)),
    vatPayableBalance(db),
    db.accVatPayment.findMany({ where: { status: "POSTED" }, orderBy: [{ date: "desc" }, { number: "desc" }], take: 12 }),
    db.accTreasury.findMany({ where: { isActive: true, kind: { in: ["CASH", "BANK"] } }, orderBy: [{ kind: "desc" }, { code: "asc" }], select: { id: true, name: true, kind: true } }),
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true, mode: true } }),
  ]);
  const payableAcc = await db.accAccount.findUnique({ where: { systemKey: "VAT_PAYABLE" }, select: { id: true } });
  const periodIds = [...new Set(payments.map((p) => p.periodId).filter((x): x is string => !!x))];
  const tIds = [...new Set(payments.map((p) => p.treasuryId))];
  const [pPeriods, pTreas] = await Promise.all([
    periodIds.length ? db.accVatPeriod.findMany({ where: { id: { in: periodIds } }, select: { id: true, jy: true, season: true } }) : [],
    tIds.length ? db.accTreasury.findMany({ where: { id: { in: tIds } }, select: { id: true, name: true } }) : [],
  ]);
  const pp = new Map(pPeriods.map((p) => [p.id, seasonLabel(p.jy, p.season)]));
  const tt = new Map(pTreas.map((t) => [t.id, t.name]));
  const ended = to.getTime() < today.getTime();
  const net = through.vatSales - through.vatPurchase;
  const blocked = !period && later ? `فصل ${seasonLabel(later.jy, later.season)} تسویه شده؛ مانده‌ی این فصل داخل همان تسویه رفت یا در تسویه‌ی بعدی می‌آید.` : null;
  return {
    jy,
    season,
    label: seasonLabel(jy, season),
    from,
    to,
    ended,
    enabled: s?.vatEnabled ?? false,
    internal: s?.mode === "INTERNAL",
    period: period && { id: period.id, vatSales: period.vatSales, vatPurchase: period.vatPurchase, net: period.net, voucherId: period.voucherId, createdByName: period.createdByName, createdAt: period.createdAt, note: period.note },
    /** آنچه تسویه‌ی این فصل می‌بندد (اگر هنوز تسویه نشده) */
    preview: { ...through, net, carried: { vatSales: before.vatSales, vatPurchase: before.vatPurchase, net: before.vatSales - before.vatPurchase } },
    canSettle: !period && !later && ended && (through.vatSales !== 0n || through.vatPurchase !== 0n),
    blocked,
    canUndo: !!period && !later,
    payable,
    payableAccountId: payableAcc?.id ?? null,
    payments: payments.map((p) => ({ id: p.id, number: p.number, date: p.date, amount: p.amount, voucherId: p.voucherId, treasury: tt.get(p.treasuryId) ?? "—", season: p.periodId ? (pp.get(p.periodId) ?? null) : null, note: p.note, createdByName: p.createdByName })),
    treasuries,
  };
}

export async function settleVatSeason(tx: Tx, jy: number, season: number, actor: Actor, note?: string | null) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('acc-vat-settle'))`;
  const { from, to } = seasonBounds(jy, season);
  if (to.getTime() >= todayKey().getTime()) throw new AccError(`فصل ${seasonLabel(jy, season)} هنوز تمام نشده است`);
  if (await tx.accVatPeriod.findFirst({ where: { jy, season, ...activePeriod } })) throw new AccError(`فصل ${seasonLabel(jy, season)} قبلاً تسویه شده است`, 409);
  const later = await tx.accVatPeriod.findFirst({ where: { ...activePeriod, toDate: { gt: to } }, select: { jy: true, season: true } });
  if (later) throw new AccError(`فصل ${seasonLabel(later.jy, later.season)} تسویه شده است؛ فصل قبل از آن جدا تسویه نمی‌شود`, 409);
  const b = await vatBalancesThrough(tx, to);
  if (b.vatSales === 0n && b.vatPurchase === 0n) throw new AccError("مالیات فروش و خرید این فصل صفر است؛ چیزی برای تسویه نیست");
  await ensureVatAccounts(tx);
  const net = b.vatSales - b.vatPurchase;
  const label = seasonLabel(jy, season);
  const period = await tx.accVatPeriod.create({
    data: { jy, season, fromDate: from, toDate: to, vatSales: b.vatSales, vatPurchase: b.vatPurchase, net, note: note?.trim() || null, createdById: actor.id ?? null, createdByName: actor.name },
  });
  const lines: LineInput[] = [];
  const side = (accountKey: string, amount: bigint, debitWhenPositive: boolean, description: string) => {
    if (amount === 0n) return;
    const pos = amount > 0n ? amount : -amount;
    lines.push((amount > 0n) === debitWhenPositive ? { accountKey, debit: pos, description } : { accountKey, credit: pos, description });
  };
  side("VAT_SALES", b.vatSales, true, `بستن مالیات فروش ${label}`);
  side("VAT_PURCHASE", b.vatPurchase, false, `بستن مالیات خرید ${label}`);
  side("VAT_PAYABLE", net, false, net >= 0n ? `بدهی ارزش افزوده‌ی ${label} به سازمان` : `بستانکاری ارزش افزوده‌ی ${label} از سازمان`);
  const v = await postVoucher(tx, {
    date: to,
    description: `تسویه‌ی ارزش افزوده‌ی ${label} — ${net >= 0n ? "قابل پرداخت" : "بستانکار از سازمان"} ${formatAmount(net < 0n ? -net : net)}`,
    source: "VAT",
    sourceId: `vat:${period.id}`,
    lines,
    actor,
  });
  return tx.accVatPeriod.update({ where: { id: period.id }, data: { voucherId: v.id } });
}

export async function undoVatSeason(tx: Tx, jy: number, season: number, reason: string, actor: Actor) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('acc-vat-settle'))`;
  if (!reason.trim()) throw new AccError("دلیل برگرداندن را بنویسید");
  const p = await tx.accVatPeriod.findFirst({ where: { jy, season, ...activePeriod } });
  if (!p) throw new AccError("این فصل تسویه نشده است", 404);
  const later = await tx.accVatPeriod.findFirst({ where: { ...activePeriod, toDate: { gt: p.toDate } }, select: { jy: true, season: true } });
  if (later) throw new AccError(`اول تسویه‌ی ${seasonLabel(later.jy, later.season)} را برگردانید`, 409);
  if (p.voucherId) await voidVoucher(tx, p.voucherId, `برگرداندن تسویه‌ی ارزش افزوده‌ی ${seasonLabel(jy, season)}: ${reason.trim()}`, actor, { fromSource: true });
  return tx.accVatPeriod.update({ where: { id: p.id }, data: { status: "VOID", voidReason: `${reason.trim()} — ${actor.name}` } });
}

export async function payVat(tx: Tx, b: { date?: unknown; amount?: unknown; treasuryId?: unknown; periodId?: unknown; note?: unknown }, actor: Actor) {
  const date = parseDay(b.date);
  if (!date) throw new AccError("تاریخ پرداخت را انتخاب کنید");
  const amount = toAmount(b.amount, "مبلغ");
  if (amount <= 0n) throw new AccError("مبلغ پرداخت را وارد کنید");
  const t = typeof b.treasuryId === "string" && b.treasuryId ? await tx.accTreasury.findUnique({ where: { id: b.treasuryId } }) : null;
  if (!t) throw new AccError("صندوق یا بانک پرداخت را انتخاب کنید");
  if (!t.isActive) throw new AccError(`«${t.name}» غیرفعال است`);
  const period = typeof b.periodId === "string" && b.periodId ? await tx.accVatPeriod.findFirst({ where: { id: b.periodId, ...activePeriod } }) : null;
  await ensureVatAccounts(tx);
  const pay = await tx.accVatPayment.create({
    data: { date, amount, treasuryId: t.id, periodId: period?.id ?? null, note: typeof b.note === "string" ? b.note.trim().slice(0, 200) || null : null, createdById: actor.id ?? null, createdByName: actor.name },
  });
  const v = await postVoucher(tx, {
    date,
    description: `پرداخت ارزش افزوده به سازمان امور مالیاتی${period ? ` — ${seasonLabel(period.jy, period.season)}` : ""}`,
    source: "VAT",
    sourceId: `vat-pay:${pay.id}`,
    lines: [
      { accountKey: "VAT_PAYABLE", debit: amount, description: "پرداخت ارزش افزوده" },
      { accountKey: TREASURY_ACCOUNT_KEY[t.kind], treasuryId: t.id, credit: amount },
    ],
    actor,
  });
  return tx.accVatPayment.update({ where: { id: pay.id }, data: { voucherId: v.id } });
}

export async function voidVatPayment(tx: Tx, id: string, reason: string, actor: Actor) {
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  const p = await tx.accVatPayment.findUnique({ where: { id } });
  if (!p) throw new AccError("پرداخت پیدا نشد", 404);
  if (p.status !== "POSTED") return p;
  if (p.voucherId) await voidVoucher(tx, p.voucherId, `ابطال پرداخت ارزش افزوده ${faNum(p.number)}: ${reason.trim()}`, actor, { fromSource: true });
  return tx.accVatPayment.update({ where: { id }, data: { status: "VOID" } });
}

/** برای چک‌لیست پایان سال: زمستان این سال تسویه شده؟ */
export async function winterSettled(db: Db, jy: number): Promise<boolean> {
  return !!(await db.accVatPeriod.findFirst({ where: { ...activePeriod, toDate: { gte: seasonBounds(jy, 3).to } }, select: { id: true } }));
}
