/**
 * اقساط سازمانی — کار حسابدار روی جدول اقساط اشخاص. docs/plans/org-installments.md بخش ۹.
 *
 * - قسط‌بندی دوباره: مانده‌ی باز قرارداد (قسط‌های دریافت‌نشده + باقی قسط نیمه‌دریافت) به N قسط تازه از سررسید دلخواه.
 *   Σ(مبلغ − دریافت) ثابت می‌ماند ← ناوردای «AR سازمان = اقساط باز» دست نمی‌خورد و سندی لازم نیست.
 * - «منتظر قسط‌بندی» (`planPending`): فروش اول ماه که تعدادش با رسیدن فهرست سازمان قطعی می‌شود.
 * - قسط‌بندی تازه برای یک شخص (بی صندوق و فاکتور): سازمانی ← همان دریافت `ORG_INSTALLMENT` فروش؛ شخصی ← فقط جدول.
 * - گزارش اقساط اشخاص و پرونده‌ی اقساط یک شخص (همه‌ی خریدها، قسط به قسط، با منبع هر دریافت).
 *
 * ⚠️ هر ویرایش دستی جدول `editedAt` می‌زند ← ورود دوباره‌ی وب حساب آن قرارداد را قفل می‌داند (org-legacy.ts).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "./errors";
import { addJalaliMonths } from "./installments-calc";
import { createMoneyDoc } from "./cash/docs";
import { invoiceOpenAmounts } from "./cash/allocation";
import { balanceOf, PARTY_BALANCE } from "./ledger/balances";
import { GLOBAL_SEQ, nextNumber } from "./ledger/sequence";
import { recalcOrgInstallments } from "./org-installments-hooks";
import { monthsRange, orgQuote, orgSchedule, periodOf } from "./org-installments";
import { grossOfNet } from "./org-adjust";
import { faNum, formatAmount } from "./money";
import { todayKey } from "./dates";
import { formatJalali } from "@/lib/club/jalali";
import type { Actor } from "./ledger/post";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const appendLog = (log: string | null, line: string) => [log, line].filter(Boolean).join("\n").slice(-4000);

/** تقسیم مبلغ به n قسط: گرد به `roundTo`، اختلاف در قسط آخر */
export function splitAmount(total: bigint, n: number, roundTo: number) {
  const N = BigInt(n);
  const round = BigInt(Math.max(1, roundTo));
  let each = ((total / N) / round) * round;
  if (each <= 0n) each = total / N;
  const rows = Array.from({ length: n }, () => each);
  rows[n - 1] = total - each * (N - 1n);
  return rows;
}

// ───────────────────────── قسط‌بندی دوباره ─────────────────────────

export interface ReplanInput {
  months: number;
  /** سررسید اولین قسط تازه؛ خالی = سررسید اولین قسط باز فعلی */
  firstDue?: Date | null;
  reason?: string | null;
}

/** پیش‌نمایش/اجرای قسط‌بندی دوباره — `dry` چیزی نمی‌نویسد */
export async function replanContract(tx: Tx, contractId: string, input: ReplanInput, actor: Actor, dry = false) {
  await tx.$queryRaw`SELECT id FROM "AccOrgContract" WHERE id = ${contractId} FOR UPDATE`;
  const c = await tx.accOrgContract.findUnique({
    where: { id: contractId },
    include: { org: true, items: { orderBy: [{ dueDate: "asc" }, { seq: "asc" }], include: { _count: { select: { lines: true } } } } },
  });
  if (!c) throw new AccError("قرارداد پیدا نشد", 404);
  if (c.status !== "ACTIVE") throw new AccError("فقط قرارداد در جریان (با قسط باز) قسط‌بندی می‌شود", 409);
  if (await tx.accOrgAdjustment.count({ where: { contractId: c.id, voidedAt: null } })) {
    throw new AccError("این قرارداد مرجوعی یا انتقال مانده دارد؛ قسط‌بندی دوباره‌اش جدول آن اصلاحیه را به هم می‌زند. اول آن را باطل کنید", 409);
  }
  const n = Number(input.months);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new AccError("تعداد قسط عددی از ۱ تا ۶۰ است");

  const paidFull = c.items.filter((i) => i.paid > 0n && i.paid >= i.amount);
  const partial = c.items.filter((i) => i.paid > 0n && i.paid < i.amount);
  const free = c.items.filter((i) => i.paid === 0n);
  const pool = free.reduce((s, i) => s + i.amount, 0n) + partial.reduce((s, i) => s + i.amount - i.paid, 0n);
  if (pool <= 0n) throw new AccError("مانده‌ای برای قسط‌بندی نیست", 409);
  // قسطی که دریافت باطل‌شده دارد پاک نمی‌شود (ردیف دریافتش به آن اشاره می‌کند) ← دوباره استفاده می‌شود
  const sticky = free.filter((i) => i._count.lines > 0);
  if (sticky.length > n) throw new AccError(`${faNum(sticky.length)} قسط این قرارداد سابقه‌ی دریافت باطل‌شده دارد؛ تعداد قسط کمتر از ${faNum(sticky.length)} نمی‌شود`, 409);

  const firstOpen = [...free, ...partial].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
  const first = input.firstDue ?? firstOpen?.dueDate ?? todayKey();
  const amounts = splitAmount(pool, n, c.org.roundTo || 1000);
  const rows = amounts.map((amount, i) => ({ dueDate: i === 0 ? first : addJalaliMonths(first, i), amount }));
  const preview = {
    pool,
    keep: paidFull.length + partial.length,
    rows,
    before: c.items.length,
    after: paidFull.length + partial.length + n,
    last: rows[rows.length - 1].dueDate,
  };
  if (dry) return { contract: c, ...preview };

  // ۱. قسط نیمه‌دریافت ← همان دریافتی (تمام‌شده)؛ باقی‌اش در مانده‌ی تازه آمد
  for (const i of partial) await tx.accOrgInstallment.update({ where: { id: i.id }, data: { amount: i.paid } });
  // ۲. قسط‌های باز: اول آن‌ها که ردیف دریافت (باطل) دارند دوباره استفاده می‌شوند، بقیه پاک
  await tx.accOrgInstallment.updateMany({ where: { contractId: c.id }, data: { seq: { increment: 10_000 } } });
  const reuse = [...sticky, ...free.filter((i) => i._count.lines === 0)];
  const used: string[] = [];
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    const old = reuse[k];
    if (old) {
      await tx.accOrgInstallment.update({ where: { id: old.id }, data: { dueDate: r.dueDate, amount: r.amount, origAmount: null } });
      used.push(old.id);
    } else {
      const row = await tx.accOrgInstallment.create({ data: { contractId: c.id, seq: 20_000 + k, dueDate: r.dueDate, amount: r.amount } });
      used.push(row.id);
    }
  }
  const drop = reuse.slice(rows.length).map((i) => i.id);
  if (drop.length) await tx.accOrgInstallment.deleteMany({ where: { id: { in: drop } } });
  // ۳. شماره‌ی قسط‌ها به ترتیب سررسید
  const all = await tx.accOrgInstallment.findMany({ where: { contractId: c.id }, orderBy: [{ dueDate: "asc" }, { seq: "asc" }] });
  for (let k = 0; k < all.length; k++) await tx.accOrgInstallment.update({ where: { id: all[k].id }, data: { seq: k + 1 } });
  const line = `${formatJalali(new Date())} ${actor.name}: قسط‌بندی دوباره — ${formatAmount(pool)} تومان در ${faNum(n)} قسط از ${formatJalali(first)}${input.reason?.trim() ? ` (${input.reason.trim()})` : ""}`;
  await tx.accOrgContract.update({
    where: { id: c.id },
    data: { months: all.length, firstDue: all[0].dueDate, planPending: false, editedAt: new Date(), editLog: appendLog(c.editLog, line) },
  });
  await recalcOrgInstallments(tx, all.map((i) => i.id));
  return { contract: c, ...preview };
}

/** «همین جدول درست است» — برچسب «منتظر قسط‌بندی» برداشته می‌شود */
export async function confirmPlan(tx: Tx, contractId: string, actor: Actor) {
  const c = await tx.accOrgContract.findUnique({ where: { id: contractId } });
  if (!c) throw new AccError("قرارداد پیدا نشد", 404);
  if (!c.planPending) return c;
  return tx.accOrgContract.update({
    where: { id: c.id },
    data: { planPending: false, editLog: appendLog(c.editLog, `${formatJalali(new Date())} ${actor.name}: جدول ${faNum(c.months)} قسطی تأیید شد`) },
  });
}

// ───────────────────────── قسط‌بندی تازه برای یک شخص ─────────────────────────

export interface ManualContractInput {
  partyId: string;
  orgId: string;
  amount: bigint;
  months: number;
  /** تاریخ خرید (پیش‌فرض امروز) — مبنای سررسید اگر `firstDue` نیامده */
  date?: Date | null;
  firstDue?: Date | null;
  invoiceId?: string | null;
  employeeCode?: string | null;
  letterNo?: string | null;
  note?: string | null;
  /** تعداد هنوز قطعی نیست — «منتظر قسط‌بندی» */
  pending?: boolean;
  /** مبلغ از بدهی فعلی شخص بیشتر است و با این حال ثبت شود (مشتری بستانکار می‌شود) */
  allowCredit?: boolean;
}

/**
 * سازمانی: دریافت `ORG_INSTALLMENT` از شخص به نام سازمان (همان سند فروش اقساطی): بد AR سازمان (خالص)، بد کارمزد، بس AR شخص.
 * با فاکتور ← به همان فاکتور تخصیص؛ بی فاکتور ← علی‌الحساب. شخصی (`selfPay`): بدهی از قبل روی شخص است ← فقط جدول.
 */
export async function createManualContract(tx: Tx, input: ManualContractInput, actor: Actor) {
  const org = await tx.accInstallmentOrg.findUnique({ where: { id: input.orgId } });
  if (!org) throw new AccError("سازمان یا گروه اقساط را انتخاب کنید", 404);
  const party = await tx.accParty.findUnique({ where: { id: input.partyId } });
  if (!party || party.mergedIntoId) throw new AccError("شخص پیدا نشد", 404);
  if (party.id === org.partyId) throw new AccError("شخص و سازمان یکی‌اند");
  if (input.amount <= 0n) throw new AccError("مبلغ اقساطی را بنویسید");
  const n = Number(input.months);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new AccError("تعداد قسط عددی از ۱ تا ۶۰ است");
  const day = input.date ?? todayKey();

  // فاکتور: مال همین شخص و مانده‌ی باز کافی
  let open: bigint | null = null;
  if (input.invoiceId) {
    const inv = await tx.accInvoice.findUnique({ where: { id: input.invoiceId } });
    if (!inv || inv.type !== "SALES" || inv.status !== "ISSUED") throw new AccError("فاکتور فروش صادرشده پیدا نشد", 404);
    if (inv.partyId !== party.id) throw new AccError("این فاکتور مال شخص دیگری است");
    open = (await invoiceOpenAmounts(tx, [inv.id])).get(inv.id)?.open ?? 0n;
    if (!org.selfPay && input.amount > open) throw new AccError(`مبلغ اقساطی از مانده‌ی فاکتور (${formatAmount(open)} تومان) بیشتر است`);
  }
  // بدهی فعلی شخص — اقساط سازمانی طلب را از شخص به سازمان می‌برد؛ اقساط شخصی همان بدهی را قسط می‌کند
  if (!input.allowCredit && open === null) {
    const bal = (await balanceOf(tx, { partyId: party.id, ...PARTY_BALANCE })).balance;
    const selfOpen = org.selfPay
      ? BigInt(
          (
            await tx.$queryRaw<{ s: bigint | null }[]>`
          SELECT SUM(i."amount" - i."paid") s FROM "AccOrgInstallment" i JOIN "AccOrgContract" c ON c.id = i."contractId"
          JOIN "AccInstallmentOrg" o ON o.id = c."orgId" WHERE c."partyId" = ${party.id} AND c."status" = 'ACTIVE' AND o."selfPay" = true`
          )[0]?.s ?? 0,
        )
      : 0n;
    const room = bal - selfOpen;
    if (input.amount > room) {
      throw new AccError(
        org.selfPay
          ? `بدهی «${party.name}» در حساب ${formatAmount(bal > 0n ? bal : 0n)} تومان است${selfOpen ? ` و ${formatAmount(selfOpen)} تومانش قبلاً قسط شده` : ""}؛ مبلغ اقساط بیشتر از بدهی قسط‌نشده است. اول فاکتور فروشش را ثبت کنید یا «با این حال ثبت شود» را بزنید`
          : `بدهی «${party.name}» در حساب ${formatAmount(bal > 0n ? bal : 0n)} تومان است؛ با ${formatAmount(input.amount)} تومان اقساط، مشتری بستانکار می‌شود. اول فاکتور فروشش را ثبت کنید (یا از صفحه‌ی همان فاکتور قسط بزنید) یا «با این حال ثبت شود» را بزنید`,
        409,
      );
    }
  }

  const number = await nextNumber(tx, GLOBAL_SEQ, "org:contract", 1);
  const clean = (v: string | null | undefined) => (v ? v.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim().slice(0, 60) || null : null);
  const scheduleOf = (net: bigint) =>
    input.firstDue
      ? splitAmount(net, n, org.roundTo || 1000).map((amount, i) => ({ seq: i + 1, dueDate: i === 0 ? input.firstDue! : addJalaliMonths(input.firstDue!, i), amount }))
      : orgSchedule(org, net, day, n);
  const base = {
    number,
    orgId: org.id,
    partyId: party.id,
    customerName: party.name,
    mobile: party.mobile,
    nationalId: party.nationalId,
    employeeCode: clean(input.employeeCode),
    letterNo: clean(input.letterNo),
    invoiceId: input.invoiceId ?? null,
    months: n,
    planPending: !!input.pending,
    editedAt: new Date(),
    editLog: `${formatJalali(new Date())} ${actor.name}: قسط‌بندی دستی ${formatAmount(input.amount)} تومان در ${faNum(n)} قسط${input.pending ? " (منتظر قسط‌بندی)" : ""}`,
    note: input.note?.trim().slice(0, 500) || null,
    createdByName: actor.name,
    createdAt: day.getTime() === todayKey().getTime() ? new Date() : day,
  };

  if (org.selfPay) {
    const rows = scheduleOf(input.amount);
    return tx.accOrgContract.create({
      data: { ...base, total: input.amount, commissionBp: 0, commission: 0n, net: input.amount, firstDue: rows[0].dueDate, items: { create: rows } },
    });
  }

  // سازمانی: همان شرط‌های برآورد (سقف‌ها، حداقل خرید، فعال بودن)، جز بازه‌ی تعداد قسط — حسابدار طبق قرارداد
  // سازمان تعیین می‌کند — و کد پرسنلی. برآورد با تعداد مجاز سنجیده می‌شود، جدول با تعداد انتخابی.
  const range = monthsRange(org);
  const q = await orgQuote(tx, org.id, party.id, input.amount, day, Math.min(Math.max(n, range.min), range.max));
  if (q.problems.length) throw new AccError(q.problems[0]);
  const rows = scheduleOf(q.net);
  const doc = await createMoneyDoc(
    tx,
    {
      kind: "RECEIPT",
      date: day,
      partyId: party.id,
      description: `اقساط سازمانی ${org.name} — قسط‌بندی دستی قرارداد ${faNum(number)}`,
      items: [
        {
          method: "ORG_INSTALLMENT" as const,
          amount: input.amount,
          fee: q.commission,
          counterPartyId: org.partyId,
          trackingCode: [org.name, base.employeeCode && `پرسنلی ${base.employeeCode}`, base.letterNo && `معرفی‌نامه ${base.letterNo}`].filter(Boolean).join(" — ").slice(0, 190),
        },
      ],
      allocations: input.invoiceId ? [{ invoiceId: input.invoiceId, amount: input.amount }] : [],
    },
    actor,
  );
  return tx.accOrgContract.create({
    data: { ...base, moneyDocId: doc.id, total: input.amount, commissionBp: org.commissionBp, commission: q.commission, net: q.net, firstDue: rows[0].dueDate, items: { create: rows } },
  });
}

// ───────────────────────── پرونده‌ی اقساط یک شخص ─────────────────────────

const MONTHS_FA = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const periodFa = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return `${MONTHS_FA[m - 1]} ${faNum(y)}`;
};

/** همه‌ی خریدهای اقساطی یک شخص، قسط به قسط با منبع هر دریافت — مثل «گزارش اقساط مشتریان» وب حساب ولی برای هر خرید جدا */
export async function personInstallments(db: Db, partyId: string) {
  const party = await db.accParty.findUnique({ where: { id: partyId }, select: { id: true, name: true, mobile: true, nationalId: true, code: true } });
  if (!party) throw new AccError("شخص پیدا نشد", 404);
  const today = todayKey();
  const [cs, asOrg, plans] = await Promise.all([
    db.accOrgContract.findMany({
      where: { partyId },
      orderBy: { createdAt: "desc" },
      include: {
        org: { select: { id: true, name: true, color: true, selfPay: true, partyId: true } },
        items: { orderBy: { seq: "asc" }, include: { lines: { where: { settlement: { voidedAt: null } }, select: { amount: true, settlement: { select: { id: true, number: true, period: true, createdAt: true } } } } } },
        adjustments: { where: { voidedAt: null }, select: { id: true } },
      },
    }),
    db.accInstallmentOrg.findUnique({ where: { partyId }, select: { id: true, name: true, selfPay: true } }),
    db.accInstallmentPlan.findMany({ where: { partyId }, select: { id: true } }),
  ]);
  const contracts = cs.map((c) => {
    const items = c.items.map((i) => ({
      id: i.id,
      seq: i.seq,
      dueDate: i.dueDate,
      period: periodOf(i.dueDate),
      amount: i.amount,
      gross: c.org.selfPay ? i.amount : grossOfNet(i.amount, c.commissionBp),
      paid: i.paid,
      left: i.amount - i.paid,
      late: i.paid < i.amount && i.dueDate < today,
      sources: [
        ...(i.legacyPaid > 0n ? [{ kind: "legacy" as const, amount: i.legacyPaid, date: i.legacyPaidAt, label: `وب حساب${i.legacyPaidAt ? ` ${formatJalali(i.legacyPaidAt)}` : ""}` }] : []),
        ...i.lines.map((l) => ({ kind: "panel" as const, amount: l.amount, date: l.settlement.createdAt, settlementId: l.settlement.id, label: `دریافت ${faNum(l.settlement.number)} (${periodFa(l.settlement.period)})` })),
      ],
    }));
    const paidCount = items.filter((i) => i.paid >= i.amount && i.amount > 0n).length;
    const remaining = items.reduce((s, i) => s + (i.left > 0n ? i.left : 0n), 0n);
    return {
      id: c.id,
      number: c.number,
      org: c.org,
      status: c.status,
      createdAt: c.createdAt,
      total: c.total,
      net: c.net,
      commissionBp: c.commissionBp,
      months: items.length,
      paidCount,
      leftCount: items.filter((i) => i.left > 0n).length,
      paid: items.reduce((s, i) => s + i.paid, 0n),
      remaining,
      overdue: items.reduce((s, i) => s + (i.late ? i.left : 0n), 0n),
      nextDue: items.find((i) => i.left > 0n)?.dueDate ?? null,
      lastDue: items[items.length - 1]?.dueDate ?? null,
      legacyRef: c.legacyRef,
      invoiceId: c.invoiceId,
      posTicketId: c.posTicketId,
      employeeCode: c.employeeCode,
      planPending: c.planPending,
      editLog: c.editLog,
      note: c.note,
      voidReason: c.voidReason,
      hasAdjustments: c.adjustments.length > 0,
      items,
    };
  });
  const live = contracts.filter((c) => c.status !== "VOID");
  const { planRows } = await import("./installments");
  const planItems = plans.length ? await planRows(db, { partyId }) : [];
  const planMap = new Map<string, { id: string; invoice: (typeof planItems)[number]["invoice"]; items: typeof planItems }>();
  for (const r of planItems) {
    const p = planMap.get(r.planId) ?? { id: r.planId, invoice: r.invoice, items: [] };
    p.items.push(r);
    planMap.set(r.planId, p);
  }
  const invoicePlans = [...planMap.values()].map((p) => ({
    id: p.id,
    invoice: p.invoice,
    months: p.items.length,
    paidCount: p.items.filter((i) => i.left <= 0n).length,
    remaining: p.items.reduce((s, i) => s + i.left, 0n),
    overdue: p.items.reduce((s, i) => s + (i.state === "OVERDUE" ? i.left : 0n), 0n),
    items: p.items.map((i) => ({ seq: i.seq, dueDate: i.dueDate, amount: i.amount, paid: i.paid, left: i.left, state: i.state })),
  }));
  return {
    party,
    /** این شخص خودش سازمان اقساط است ← صفحه‌ی سازمان */
    asOrg,
    totals: {
      contracts: live.length,
      open: live.filter((c) => c.status === "ACTIVE").length,
      total: live.reduce((s, c) => s + c.total, 0n),
      installments: live.reduce((s, c) => s + c.months, 0),
      paidCount: live.reduce((s, c) => s + c.paidCount, 0),
      leftCount: live.reduce((s, c) => s + c.leftCount, 0) + invoicePlans.reduce((s, p) => s + p.items.filter((i) => i.left > 0n).length, 0),
      remaining: live.reduce((s, c) => s + c.remaining, 0n) + invoicePlans.reduce((s, p) => s + p.remaining, 0n),
      overdue: live.reduce((s, c) => s + c.overdue, 0n) + invoicePlans.reduce((s, p) => s + p.overdue, 0n),
      pending: live.filter((c) => c.planPending && c.status === "ACTIVE").length,
    },
    contracts,
    invoicePlans,
  };
}

// ───────────────────────── گزارش اقساط اشخاص ─────────────────────────

export interface PeopleFilter {
  q?: string | null;
  orgId?: string | null;
  /** open: قسط باز | late: معوق | pending: منتظر قسط‌بندی | done: تسویه | all */
  state?: string | null;
}

/** یک سطر برای هر شخص: سازمان‌ها، تعداد خرید، قسط دریافت‌شده/مانده، مبلغ مانده، معوق، قسط بعدی و آخرین سررسید */
export async function peopleReport(db: Db, f: PeopleFilter) {
  const today = todayKey();
  const cs = await db.accOrgContract.findMany({
    where: { status: { not: "VOID" }, ...(f.orgId ? { orgId: f.orgId } : {}) },
    select: {
      id: true,
      partyId: true,
      customerName: true,
      mobile: true,
      nationalId: true,
      employeeCode: true,
      status: true,
      total: true,
      planPending: true,
      createdAt: true,
      org: { select: { id: true, name: true, color: true, selfPay: true } },
      items: { select: { dueDate: true, amount: true, paid: true } },
    },
  });
  type Row = {
    partyId: string;
    name: string;
    mobile: string | null;
    nationalId: string | null;
    employeeCode: string | null;
    orgs: Map<string, { id: string; name: string; color: string | null; selfPay: boolean }>;
    contracts: number;
    open: number;
    pending: number;
    total: bigint;
    installments: number;
    paidCount: number;
    leftCount: number;
    remaining: bigint;
    overdue: bigint;
    overdueCount: number;
    nextDue: Date | null;
    lastDue: Date | null;
    lastBuy: Date;
  };
  const by = new Map<string, Row>();
  for (const c of cs) {
    const r: Row =
      by.get(c.partyId) ??
      { partyId: c.partyId, name: c.customerName, mobile: c.mobile, nationalId: c.nationalId, employeeCode: c.employeeCode, orgs: new Map(), contracts: 0, open: 0, pending: 0, total: 0n, installments: 0, paidCount: 0, leftCount: 0, remaining: 0n, overdue: 0n, overdueCount: 0, nextDue: null, lastDue: null, lastBuy: c.createdAt };
    r.orgs.set(c.org.id, c.org);
    r.contracts++;
    if (c.status === "ACTIVE") r.open++;
    if (c.planPending && c.status === "ACTIVE") r.pending++;
    r.total += c.total;
    if (!r.employeeCode && c.employeeCode) r.employeeCode = c.employeeCode;
    if (c.createdAt > r.lastBuy) r.lastBuy = c.createdAt;
    for (const i of c.items) {
      r.installments++;
      const left = i.amount - i.paid;
      if (left > 0n) {
        r.leftCount++;
        r.remaining += left;
        if (!r.nextDue || i.dueDate < r.nextDue) r.nextDue = i.dueDate;
        if (i.dueDate < today) {
          r.overdue += left;
          r.overdueCount++;
        }
        if (!r.lastDue || i.dueDate > r.lastDue) r.lastDue = i.dueDate;
      } else if (i.amount > 0n) r.paidCount++;
    }
    by.set(c.partyId, r);
  }
  const fa = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/ي/g, "ی").replace(/ك/g, "ک");
  const q = f.q ? fa(f.q.trim()) : "";
  let rows = [...by.values()];
  if (q) rows = rows.filter((r) => [r.name, r.mobile, r.nationalId, r.employeeCode].some((v) => v && fa(v).includes(q)));
  const all = rows;
  const st = f.state || "open";
  if (st === "open") rows = rows.filter((r) => r.remaining > 0n);
  else if (st === "late") rows = rows.filter((r) => r.overdue > 0n);
  else if (st === "pending") rows = rows.filter((r) => r.pending > 0);
  else if (st === "done") rows = rows.filter((r) => r.remaining <= 0n);
  rows.sort((a, b) => (b.overdue > a.overdue ? 1 : b.overdue < a.overdue ? -1 : b.remaining > a.remaining ? 1 : b.remaining < a.remaining ? -1 : a.name.localeCompare(b.name)));
  return {
    counts: {
      open: all.filter((r) => r.remaining > 0n).length,
      late: all.filter((r) => r.overdue > 0n).length,
      pending: all.filter((r) => r.pending > 0).length,
      done: all.filter((r) => r.remaining <= 0n).length,
      all: all.length,
    },
    totals: {
      remaining: rows.reduce((s, r) => s + r.remaining, 0n),
      overdue: rows.reduce((s, r) => s + r.overdue, 0n),
      leftCount: rows.reduce((s, r) => s + r.leftCount, 0),
    },
    rows: rows.slice(0, 3000).map((r) => ({ ...r, orgs: [...r.orgs.values()] })),
    truncated: rows.length > 3000,
  };
}
