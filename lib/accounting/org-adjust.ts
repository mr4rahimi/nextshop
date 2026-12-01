/**
 * اقساط سازمانی — اصلاح قرارداد: مرجوعی و انتقال مانده به خود مشتری. docs/plans/org-installments.md بخش ۸.
 *
 * هر دو یک کارند: بخشی از مانده‌ی باز قرارداد از طلبِ سازمان برداشته و به حساب مشتری برمی‌گردد.
 *   بدهکار AR مشتری (ناخالص G) / بستانکار AR سازمان (خالص N) / بستانکار «کارمزد فروش اقساطی سازمانی» (G − N).
 * - مرجوعی: فاکتور برگشت، حساب مشتری را بستانکار کرده؛ این سند همان را صفر می‌کند ← مشتری پولی نمی‌گیرد، قسط‌ها کم می‌شوند.
 *   کاهش از آخرین قسط به عقب (سازمان قسط‌های اول را مثل قبل کسر می‌کند و زودتر تمام می‌شود).
 * - انتقال: همه‌ی مانده؛ اگر بخواهند جدول «اقساط شخصی» تازه با همان سررسیدها ساخته می‌شود تا خود مشتری قسط بدهد.
 *
 * قسط‌ها: `amount` کم و `origAmount` (اولین بار) نگه داشته می‌شود؛ پس ناوردای «AR سازمان = Σ(amount − paid)» سر جایش است.
 * قرارداد «اقساط شخصی» (selfPay) طلبش از اول روی مشتری است ← سند ندارد، فقط جدول کم می‌شود.
 */

import type { AccOrgAdjustmentKind, Prisma } from "@prisma/client";
import { AccError } from "./errors";
import { GLOBAL_SEQ, nextNumber } from "./ledger/sequence";
import { postVoucher, voidVoucher, type Actor, type LineInput } from "./ledger/post";
import { ensureOrgFeeAccount, recalcOrgInstallments } from "./org-installments-hooks";
import { createParty } from "./parties";
import { faNum, formatAmount } from "./money";
import { todayKey } from "./dates";

type Tx = Prisma.TransactionClient;

const commissionOf = (amount: bigint, bp: number) => (amount * BigInt(bp) + 5_000n) / 10_000n;
/** خالص (سهم سازمان) ← ناخالص (طلب مشتری) با پورسانت قرارداد */
export const grossOfNet = (net: bigint, bp: number) => (bp > 0 ? (net * 10_000n + BigInt(10_000 - bp) / 2n) / BigInt(10_000 - bp) : net);
export const netOfGross = (gross: bigint, bp: number) => gross - commissionOf(gross, bp);

export const ADJ_LABEL: Record<AccOrgAdjustmentKind, string> = { RETURN: "مرجوعی", TRANSFER: "انتقال مانده" };

/** مانده‌ی باز قرارداد: خالص (طلب از سازمان) و ناخالص (معادلش برای مشتری) */
export async function contractOpen(tx: Tx, contractId: string) {
  const c = await tx.accOrgContract.findUnique({ where: { id: contractId }, include: { items: { orderBy: { seq: "asc" } }, org: true } });
  if (!c) throw new AccError("قرارداد پیدا نشد", 404);
  const openNet = c.items.reduce((s, i) => s + (i.amount > i.paid ? i.amount - i.paid : 0n), 0n);
  const openGross = c.org.selfPay ? openNet : grossOfNet(openNet, c.commissionBp);
  return { c, openNet, openGross };
}

export interface ReduceInput {
  contractId: string;
  kind: AccOrgAdjustmentKind;
  /** مرجوعی: مبلغ ناخالص برگشت (بیشتر از مانده ← همان مانده). انتقال: نادیده (همه‌ی مانده) */
  gross?: bigint;
  reason: string;
  date?: Date;
  /** صندوق: ردیف‌های سند را برمی‌گرداند تا در سند «پس دادن مرجوعی» بیاید */
  posTicketId?: string | null;
  /** انتقال: جدول اقساط شخصی تازه برای مشتری ساخته شود */
  personalSchedule?: boolean;
  /**
   * انتقال به سازمان دیگر (یا وصل کردن اقساط شخصی به سازمان) — org-installments.md بخش ۹.۴.
   * مانده با همان سررسیدها قرارداد تازه‌ی سازمان مقصد می‌شود، با پورسانت مقصد؛ همه در یک سند و با ابطال اصلاحیه برمی‌گردد.
   */
  targetOrgId?: string | null;
}

export async function reduceContract(tx: Tx, input: ReduceInput, actor: Actor) {
  await tx.$queryRaw`SELECT id FROM "AccOrgContract" WHERE id = ${input.contractId} FOR UPDATE`;
  const { c, openNet, openGross } = await contractOpen(tx, input.contractId);
  if (c.status === "VOID") throw new AccError("قرارداد باطل شده است", 409);
  if (openNet <= 0n) throw new AccError(`قرارداد ${faNum(c.number)} مانده‌ی بازی ندارد`, 409);
  const reason = input.reason.trim();
  if (!reason) throw new AccError("دلیل را بنویسید");
  const selfPay = c.org.selfPay;
  const target = input.kind === "TRANSFER" && input.targetOrgId ? await tx.accInstallmentOrg.findUnique({ where: { id: input.targetOrgId } }) : null;
  if (input.kind === "TRANSFER" && input.targetOrgId) {
    if (!target) throw new AccError("سازمان مقصد پیدا نشد", 404);
    if (target.id === c.orgId) throw new AccError("سازمان مقصد همان سازمان فعلی است");
    if (target.selfPay && selfPay) throw new AccError("این قرارداد همین الان اقساط شخصی است");
    if (target.partyId === c.partyId) throw new AccError("مشتری و سازمان مقصد یکی‌اند");
  }
  if (input.kind === "TRANSFER" && selfPay && !target) throw new AccError("این قرارداد از اول اقساط شخصی است؛ طلبش روی خود مشتری است", 409);

  let G: bigint;
  let N: bigint;
  if (input.kind === "TRANSFER") {
    G = openGross;
    N = openNet;
  } else {
    const want = input.gross ?? 0n;
    if (want <= 0n) throw new AccError("مبلغ مرجوعی را بنویسید");
    G = want < openGross ? want : openGross;
    N = selfPay ? G : G === openGross ? openNet : netOfGross(G, c.commissionBp);
    if (N > openNet) N = openNet;
  }

  // کاهش قسط‌ها از آخر به اول
  const cuts: { installmentId: string; amount: bigint; seq: number; dueDate: Date }[] = [];
  let left = N;
  for (const i of [...c.items].reverse()) {
    if (left <= 0n) break;
    const room = i.amount - i.paid;
    if (room <= 0n) continue;
    const cut = room < left ? room : left;
    cuts.push({ installmentId: i.id, amount: cut, seq: i.seq, dueDate: i.dueDate });
    await tx.accOrgInstallment.update({ where: { id: i.id }, data: { amount: i.amount - cut, origAmount: i.origAmount ?? i.amount } });
    left -= cut;
  }
  cuts.reverse();

  const number = await nextNumber(tx, GLOBAL_SEQ, "org:adjust", 1);
  const label = `${ADJ_LABEL[input.kind]} — قرارداد اقساط ${faNum(c.number)} ${c.customerName} (${c.org.name})`;
  const lines: LineInput[] = selfPay
    ? []
    : [
        { accountKey: "AR", partyId: c.partyId, debit: G, description: label },
        { accountKey: "AR", partyId: c.org.partyId, credit: N, description: label },
      ];
  if (!selfPay && G > N) {
    await ensureOrgFeeAccount(tx);
    lines.push({ accountKey: "ORG_INSTALLMENT_FEE", credit: G - N, description: `برگشت پورسانت ${c.org.name} — ${label}` });
  }

  // انتقال به سازمان دیگر: قرارداد تازه با همان سررسیدها، پورسانت مقصد؛ طلب مشتری (G) به سازمان مقصد می‌رود
  let newContractId: string | null = null;
  if (target && !target.selfPay) {
    const bp = target.commissionBp;
    const commission = commissionOf(G, bp);
    const net2 = G - commission;
    const rows = cuts.map((x) => ({ dueDate: x.dueDate, amount: netOfGross(selfPay ? x.amount : grossOfNet(x.amount, c.commissionBp), bp) }));
    const sum = rows.reduce((s, r) => s + r.amount, 0n);
    if (rows.length) rows[rows.length - 1].amount += net2 - sum;
    const cn = await nextNumber(tx, GLOBAL_SEQ, "org:contract", 1);
    const nc = await tx.accOrgContract.create({
      data: {
        number: cn,
        orgId: target.id,
        partyId: c.partyId,
        customerName: c.customerName,
        mobile: c.mobile,
        nationalId: c.nationalId,
        employeeCode: c.employeeCode,
        letterNo: c.letterNo,
        invoiceId: c.invoiceId,
        total: G,
        commissionBp: bp,
        commission,
        net: net2,
        months: rows.length,
        firstDue: rows[0].dueDate,
        editedAt: new Date(),
        editLog: `انتقال از قرارداد ${faNum(c.number)} «${c.org.name}» — ${actor.name}`,
        note: `مانده‌ی قرارداد ${faNum(c.number)} «${c.org.name}» — ${reason}`.slice(0, 500),
        createdByName: actor.name,
        items: { create: rows.map((r, i) => ({ seq: i + 1, dueDate: r.dueDate, amount: r.amount })) },
      },
    });
    newContractId = nc.id;
    const tl = `انتقال اقساط ${c.customerName} از «${c.org.name}» به «${target.name}» — قرارداد ${faNum(cn)}`;
    lines.push({ accountKey: "AR", partyId: target.partyId, debit: net2, description: tl });
    if (commission > 0n) {
      await ensureOrgFeeAccount(tx);
      lines.push({ accountKey: "ORG_INSTALLMENT_FEE", debit: commission, description: `پورسانت ${target.name} — ${tl}` });
    }
    lines.push({ accountKey: "AR", partyId: c.partyId, credit: G, description: tl });
  }

  // انتقال به خود مشتری: جدول اقساط شخصی تازه (طلب همین الان روی مشتری آمد)
  if (input.kind === "TRANSFER" && !newContractId && (input.personalSchedule || target?.selfPay)) {
    const org = target?.selfPay ? target : await ensureSelfPayOrg(tx, actor);
    const rows = cuts.map((x) => ({ dueDate: x.dueDate, amount: grossOfNet(x.amount, c.commissionBp) }));
    const sum = rows.reduce((s, r) => s + r.amount, 0n);
    if (rows.length) rows[rows.length - 1].amount += G - sum;
    const cn = await nextNumber(tx, GLOBAL_SEQ, "org:contract", 1);
    const nc = await tx.accOrgContract.create({
      data: {
        number: cn,
        orgId: org.id,
        partyId: c.partyId,
        customerName: c.customerName,
        mobile: c.mobile,
        nationalId: c.nationalId,
        employeeCode: c.employeeCode,
        invoiceId: c.invoiceId,
        total: G,
        commissionBp: 0,
        commission: 0n,
        net: G,
        months: rows.length,
        firstDue: rows[0].dueDate,
        note: `مانده‌ی قرارداد ${faNum(c.number)} «${c.org.name}» — ${reason}`.slice(0, 500),
        createdByName: actor.name,
        items: { create: rows.map((r, i) => ({ seq: i + 1, dueDate: r.dueDate, amount: r.amount })) },
      },
    });
    newContractId = nc.id;
  }

  const adj = await tx.accOrgAdjustment.create({
    data: {
      number,
      contractId: c.id,
      kind: input.kind,
      gross: G,
      net: N,
      cuts: cuts.map((x) => ({ installmentId: x.installmentId, amount: x.amount.toString(), seq: x.seq })),
      posTicketId: input.posTicketId ?? null,
      newContractId,
      reason: reason.slice(0, 500),
      createdByName: actor.name,
    },
  });
  let voucherId: string | null = null;
  if (!input.posTicketId && lines.length) {
    const v = await postVoucher(tx, { date: input.date ?? todayKey(), description: `${label}: ${reason}`.slice(0, 500), source: "ORG_INSTALLMENT", sourceId: adj.id, lines, actor });
    voucherId = v.id;
    await tx.accOrgAdjustment.update({ where: { id: adj.id }, data: { voucherId } });
  }
  await recalcOrgInstallments(tx, cuts.map((x) => x.installmentId));
  return { adjustment: { ...adj, voucherId }, gross: G, net: N, lines, contract: c };
}

/** ابطال اصلاحیه: قسط‌ها به مبلغ قبل، سند باطل، قرارداد شخصیِ ساخته‌شده باطل (اگر قسطی از آن دریافت نشده) */
export async function voidAdjustment(tx: Tx, id: string, reason: string, actor: Actor, opts: { fromTicket?: boolean } = {}) {
  const a = await tx.accOrgAdjustment.findUnique({ where: { id } });
  if (!a) throw new AccError("اصلاحیه پیدا نشد", 404);
  if (a.voidedAt) return a;
  if (a.posTicketId && !opts.fromTicket) throw new AccError("این مرجوعی از صندوق است؛ رسید مرجوعی را باطل کنید", 409);
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  await tx.$queryRaw`SELECT id FROM "AccOrgContract" WHERE id = ${a.contractId} FOR UPDATE`;
  if (a.newContractId) {
    const nc = await tx.accOrgContract.findUnique({ where: { id: a.newContractId }, include: { items: { include: { lines: { where: { settlement: { voidedAt: null } }, select: { id: true } } } } } });
    if (nc && nc.status !== "VOID") {
      if (nc.items.some((i) => i.lines.length)) throw new AccError(`از اقساط شخصی قرارداد ${faNum(nc.number)} دریافت ثبت شده؛ اول آن دریافت‌ها را باطل کنید`, 409);
      await tx.accOrgContract.update({ where: { id: nc.id }, data: { status: "VOID", voidReason: `ابطال انتقال: ${reason.trim()} — ${actor.name}` } });
    }
  }
  const cuts = (a.cuts as { installmentId: string; amount: string }[]) ?? [];
  for (const x of cuts) {
    const i = await tx.accOrgInstallment.findUnique({ where: { id: x.installmentId } });
    if (!i) continue;
    const amount = i.amount + BigInt(x.amount);
    await tx.accOrgInstallment.update({ where: { id: i.id }, data: { amount, origAmount: i.origAmount !== null && amount >= i.origAmount ? null : i.origAmount } });
  }
  if (a.voucherId) await voidVoucher(tx, a.voucherId, `ابطال ${ADJ_LABEL[a.kind]} ${faNum(a.number)}: ${reason.trim()}`, actor, { fromSource: true });
  const out = await tx.accOrgAdjustment.update({ where: { id: a.id }, data: { voidedAt: new Date(), voidReason: `${reason.trim()} — ${actor.name}` } });
  // قرارداد اگر DONE شده بود دوباره باز می‌شود
  const ids = cuts.map((x) => x.installmentId);
  await recalcOrgInstallments(tx, ids);
  return out;
}

/** ابطال رسید صندوق ← اصلاحیه‌های مرجوعیِ همان رسید (سندشان همان سند پس دادن است که جدا باطل می‌شود) */
export async function undoTicketAdjustments(tx: Tx, ticketId: string, reason: string, actor: Actor) {
  const list = await tx.accOrgAdjustment.findMany({ where: { posTicketId: ticketId, voidedAt: null }, orderBy: { createdAt: "desc" } });
  for (const a of list) await voidAdjustment(tx, a.id, reason, actor, { fromTicket: true });
}

/** گروه «اقساط شخصی» برای مانده‌ی منتقل‌شده به خود مشتری — همان گروه وب حساب اگر هست */
export async function ensureSelfPayOrg(tx: Tx, actor: Actor) {
  const hit = await tx.accInstallmentOrg.findFirst({ where: { selfPay: true }, orderBy: { createdAt: "asc" } });
  if (hit) return hit;
  const name = "اقساط شخصی";
  const party = await createParty(tx, { personType: "LEGAL", companyName: name, name, isCustomer: false, note: `گروه نمادین اقساط شخصی — ${actor.name}` });
  return tx.accInstallmentOrg.create({ data: { name, partyId: party.id, selfPay: true, requireRef: false, note: "خود مشتری قسط را می‌پردازد؛ طلب روی حساب مشتری است." } });
}

/** متن کوتاه برای پیام‌ها */
export const adjustSummary = (kind: AccOrgAdjustmentKind, gross: bigint, contract: number) => `${ADJ_LABEL[kind]} ${formatAmount(gross)} تومان — قرارداد ${faNum(contract)}`;
