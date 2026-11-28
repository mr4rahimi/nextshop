/**
 * تطبیق روزانه‌ی «کارتخوان در راه» با واریز بانک — docs/plans/webhesab-parity.md بخش ۳۴.۸.
 *
 * هر کارتخوان (و درگاه) یک خزانه با مانده‌ی «در راه» است: فروش کارتی بدهکارش می‌کند، تسویه به بانک (انتقال وجه)
 * بستانکار. تسویه‌ها به ترتیب قدیمی‌ترین فروش را می‌بندند (FIFO)، پس «باز» = تازه‌ترین روزهایی که جمعشان مانده است.
 * روزی که بیش از `AccSettings.posClearingDays` باز مانده «دیرکرد» است — یا واریز ثبت نشده یا بانک نریخته.
 *
 * پیشنهاد واریز: ردیف واریزِ صورت‌حساب‌های واردشده‌ی بانک مقصد (`settleToId`) در همان روز تا ۷ روز بعد، با مبلغ
 * بین ۹۰٪ و ۱۰۰٪ مانده‌ی باز آن روز (کارمزد شاپرک)، که هنوز با سندی تطبیق نخورده. فقط پیشنهاد است.
 * ثبت تسویه = انتقال وجه همیشگی (`createMoneyDoc` TRANSFER): مقصد = واریزی، کارمزد = تفاوت.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError, toAmount } from "../errors";
import { faNum } from "../money";
import { parseDay, todayKey } from "../dates";
import { NOT_CARRY } from "../ledger/balances";
import { createMoneyDoc } from "./docs";
import type { Actor } from "../ledger/post";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const DAY = 86_400_000;

export interface ClearingDay {
  date: Date;
  /** فروش کارتی همان روز */
  cardIn: bigint;
  /** بخشی که هنوز تسویه نشده */
  open: bigint;
  age: number;
  late: boolean;
  suggestion: { rowId: string; date: Date; amount: bigint; fee: bigint; description: string | null } | null;
}

/** باز هر روز از روی مانده — تازه‌ترین روزها اول (FIFO تسویه) */
export function openByDay(days: { date: Date; debit: bigint }[], balance: bigint): Map<string, bigint> {
  const out = new Map<string, bigint>();
  let left = balance;
  for (const d of [...days].sort((a, b) => b.date.getTime() - a.date.getTime())) {
    if (left <= 0n) break;
    const o = d.debit < left ? d.debit : left;
    if (o > 0n) out.set(d.date.toISOString().slice(0, 10), o);
    left -= o;
  }
  return out;
}

export async function posClearingStatus(db: Db) {
  const today = todayKey();
  const s = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { posClearingDays: true } });
  const lateDays = s?.posClearingDays ?? 2;
  const all = await db.accTreasury.findMany({ where: { kind: { in: ["POS", "GATEWAY"] } }, orderBy: [{ kind: "asc" }, { code: "asc" }] });
  const ids = all.map((t) => t.id);
  if (!ids.length) return { lateDays, treasuries: [], banks: [] };
  const since = new Date(today.getTime() - 180 * DAY);
  const [totals, daily, recent, banks] = await Promise.all([
    db.accVoucherLine.groupBy({ by: ["treasuryId"], where: { isVoid: false, treasuryId: { in: ids }, AND: [NOT_CARRY] }, _sum: { debit: true, credit: true } }),
    db.accVoucherLine.groupBy({ by: ["treasuryId", "date"], where: { isVoid: false, treasuryId: { in: ids }, debit: { gt: 0n }, date: { gte: since }, AND: [NOT_CARRY] }, _sum: { debit: true } }),
    db.accVoucherLine.findMany({
      where: { isVoid: false, treasuryId: { in: ids }, credit: { gt: 0n }, date: { gte: new Date(today.getTime() - 60 * DAY) }, AND: [NOT_CARRY] },
      orderBy: [{ date: "desc" }],
      take: 300,
      select: { treasuryId: true, date: true, credit: true, voucher: { select: { id: true, number: true, description: true, source: true } } },
    }),
    db.accTreasury.findMany({ where: { kind: "BANK", isActive: true }, orderBy: { code: "asc" }, select: { id: true, name: true } }),
  ]);
  const bal = new Map(totals.map((t) => [t.treasuryId!, (t._sum.debit ?? 0n) - (t._sum.credit ?? 0n)]));

  // ردیف‌های واریز صورت‌حساب بانک‌های مقصد که هنوز تطبیق نخورده‌اند
  const settleIds = [...new Set(all.map((t) => t.settleToId).filter((x): x is string => !!x))];
  const rows = settleIds.length
    ? await db.accBankStatementRow.findMany({
        where: { amount: { gt: 0n }, date: { gte: since }, items: { none: {} }, recon: { treasuryId: { in: settleIds } } },
        select: { id: true, date: true, amount: true, description: true, recon: { select: { treasuryId: true } } },
        orderBy: { date: "asc" },
      })
    : [];
  const used = new Set<string>();

  const treasuries = all
    .map((t) => {
      const balance = bal.get(t.id) ?? 0n;
      const mine = daily.filter((d) => d.treasuryId === t.id).map((d) => ({ date: d.date, debit: d._sum.debit ?? 0n }));
      const open = openByDay(mine, balance);
      const days: ClearingDay[] = mine
        .filter((d) => open.has(d.date.toISOString().slice(0, 10)))
        .sort((a, b) => a.date.getTime() - b.date.getTime())
        .map((d) => {
          const o = open.get(d.date.toISOString().slice(0, 10))!;
          const age = Math.round((today.getTime() - d.date.getTime()) / DAY);
          const cand = rows.find(
            (r) =>
              !used.has(r.id) &&
              r.recon.treasuryId === t.settleToId &&
              r.date.getTime() >= d.date.getTime() &&
              r.date.getTime() <= d.date.getTime() + 7 * DAY &&
              r.amount <= o &&
              r.amount * 10n >= o * 9n,
          );
          if (cand) used.add(cand.id);
          return {
            date: d.date,
            cardIn: d.debit,
            open: o,
            age,
            late: age > lateDays,
            suggestion: cand ? { rowId: cand.id, date: cand.date, amount: cand.amount, fee: o - cand.amount, description: cand.description } : null,
          };
        });
      const openSum = days.reduce((x, d) => x + d.open, 0n);
      return {
        id: t.id,
        name: t.name,
        kind: t.kind,
        isActive: t.isActive,
        settleToId: t.settleToId,
        balance,
        /** مانده‌ای که پیش از ۱۸۰ روز اخیر باز مانده (یا اصلاح دستی) */
        older: balance - openSum,
        days,
        late: days.filter((d) => d.late).reduce((x, d) => x + d.open, 0n),
        settlements: recent
          .filter((r) => r.treasuryId === t.id)
          .slice(0, 15)
          .map((r) => ({ date: r.date, amount: r.credit, voucherId: r.voucher.id, number: r.voucher.number, description: r.voucher.description })),
      };
    })
    .filter((t) => t.isActive || t.balance !== 0n);
  return { lateDays, treasuries, banks };
}

/** ثبت تسویه: «پاک‌شده» از کارتخوان، «واریزی» به بانک، تفاوت کارمزد */
export async function settlePosClearing(tx: Tx, b: { treasuryId?: unknown; toTreasuryId?: unknown; date?: unknown; cleared?: unknown; received?: unknown; days?: unknown }, actor: Actor) {
  const from = typeof b.treasuryId === "string" ? await tx.accTreasury.findUnique({ where: { id: b.treasuryId } }) : null;
  if (!from || (from.kind !== "POS" && from.kind !== "GATEWAY")) throw new AccError("کارتخوان یا درگاه پیدا نشد", 404);
  const toId = typeof b.toTreasuryId === "string" && b.toTreasuryId ? b.toTreasuryId : from.settleToId;
  if (!toId) throw new AccError("بانک مقصد را انتخاب کنید");
  const date = parseDay(b.date);
  if (!date) throw new AccError("تاریخ واریز را انتخاب کنید");
  const cleared = toAmount(b.cleared, "مبلغ تسویه");
  const received = toAmount(b.received, "واریزی بانک");
  if (cleared <= 0n || received <= 0n) throw new AccError("مبلغ را وارد کنید");
  if (received > cleared) throw new AccError("واریزی بانک از مبلغ فروش‌های انتخاب‌شده بیشتر است؛ روزهای بیشتری انتخاب کنید");
  if ((cleared - received) * 10n > cleared) throw new AccError("کارمزد بیش از ۱۰٪ است؛ مبلغ‌ها را بررسی کنید");
  const days = Array.isArray(b.days) ? b.days.filter((x): x is string => typeof x === "string").slice(0, 60) : [];
  return createMoneyDoc(
    tx,
    {
      kind: "TRANSFER",
      date,
      description: `تسویه‌ی ${from.name}${days.length ? ` — فروش ${days.length === 1 ? "یک روز" : `${faNum(days.length)} روز`}` : ""}`,
      items: [{ method: "BANK_TRANSFER", treasuryId: from.id, toTreasuryId: toId, amount: received, fee: cleared - received }],
    },
    actor,
  );
}
