/**
 * تأیید نفر دوم — docs/plans/webhesab-parity.md بخش ۳۴.۸.
 *
 * با روشن بودن قاعده در تنظیمات (`approveManualVouchers`، `approveVoids`)، کسی که مجوز `ACC_APPROVE` ندارد
 * به‌جای ثبت مستقیم «درخواست» می‌دهد؛ نفر دیگری با `ACC_APPROVE` تأیید (اجرا) یا رد می‌کند.
 * کسی که `ACC_APPROVE` دارد مستقیم انجام می‌دهد (همان الگوی «ابطال رسید با تأیید مدیر» ۲.۱۵۱.۰).
 *
 * درخواست ثبت (سند دستی و ورودی سریع) پیش از ذخیره یک بار در savepoint اجرا و برگردانده می‌شود تا ایرادش
 * (تراز نبودن، تاریخ قفل، حساب غیرفعال) همان لحظه به درخواست‌دهنده گفته شود، نه به تأییدکننده.
 * اجرا با نام درخواست‌دهنده است (`createdByName`) و `approvedByName` سند نام تأییدکننده را می‌گیرد.
 */

import type { AccApproval, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, type StaffAccess } from "@/lib/permissions";
import { AccError, toAmount } from "./errors";
import { faNum } from "./money";
import { postVoucher, reverseVoucher, voidVoucher, type Actor, type LineInput } from "./ledger/post";
import { runTemplate, type TemplateRunInput } from "./ledger/templates";
import { voidInvoice } from "./invoices/service";
import { MONEY_KIND_LABELS, voidMoneyDoc } from "./cash/docs";
import { INVOICE_TYPE_LABELS } from "./invoices/calc";
import { parseDay } from "./dates";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export type ApprovalKind = "VOUCHER" | "TEMPLATE" | "VOID_VOUCHER" | "REVERSE_VOUCHER" | "VOID_INVOICE" | "VOID_MONEY";

export const APPROVAL_KIND_LABELS: Record<ApprovalKind, string> = {
  VOUCHER: "سند دستی",
  TEMPLATE: "ورودی سریع",
  VOID_VOUCHER: "ابطال سند",
  REVERSE_VOUCHER: "سند معکوس",
  VOID_INVOICE: "ابطال فاکتور",
  VOID_MONEY: "ابطال دریافت / پرداخت",
};

const isCreate = (k: ApprovalKind) => k === "VOUCHER" || k === "TEMPLATE" || k === "REVERSE_VOUCHER";

/** آیا این کاربر برای این کار باید درخواست تأیید بدهد؟ */
export async function needsApproval(db: Db, access: StaffAccess, kind: ApprovalKind): Promise<boolean> {
  if (can(access, "ACC_APPROVE")) return false;
  const s = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { approveManualVouchers: true, approveVoids: true } });
  return kind === "VOUCHER" || kind === "TEMPLATE" ? !!s?.approveManualVouchers : !!s?.approveVoids;
}

/** یک بار اجرا و برگرداندن — ایراد ورودی همین حالا پیدا شود */
async function dryRun<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.$executeRawUnsafe("SAVEPOINT acc_approval_dry");
  try {
    return await fn();
  } finally {
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT acc_approval_dry");
  }
}

// ── ورودی‌های ذخیره‌شده (bigint ← رشته) ──

interface VoucherPayload {
  date: string;
  description: string;
  lines: { accountId?: string; partyId?: string | null; treasuryId?: string | null; debit: string; credit: string; description?: string | null }[];
}
interface TemplatePayload {
  templateId: string;
  date: string;
  base: string;
  description?: string | null;
  version?: string | null;
  lines: TemplateRunInput["lines"];
}

const day = (v: string) => {
  const d = parseDay(v);
  if (!d) throw new AccError("تاریخ نامعتبر است");
  return d;
};
const voucherLines = (p: VoucherPayload): LineInput[] =>
  p.lines.map((l) => ({ accountId: l.accountId, partyId: l.partyId ?? null, treasuryId: l.treasuryId ?? null, debit: BigInt(l.debit), credit: BigInt(l.credit), description: l.description ?? null }));
const templateInput = (p: TemplatePayload): TemplateRunInput => ({ date: day(p.date), base: BigInt(p.base), description: p.description ?? null, version: p.version ?? null, lines: p.lines });

async function assertNoPending(db: Db, kind: ApprovalKind, targetId: string) {
  const p = await db.accApproval.findFirst({ where: { kind, targetId, status: "PENDING" }, select: { number: true } });
  if (p) throw new AccError(`درخواست ${faNum(p.number)} برای همین کار منتظر تأیید است`, 409);
}

async function create(tx: Tx, data: { kind: ApprovalKind; targetId?: string | null; title: string; amount?: bigint; payload?: unknown; reason?: string | null }, actor: Actor) {
  return tx.accApproval.create({
    data: {
      kind: data.kind,
      targetId: data.targetId ?? null,
      title: data.title.slice(0, 200),
      amount: data.amount ?? 0n,
      payload: (data.payload ?? undefined) as Prisma.InputJsonValue | undefined,
      reason: data.reason?.trim().slice(0, 300) || null,
      requestedById: actor.id ?? null,
      requestedByName: actor.name,
    },
  });
}

// ── درخواست‌ها ──

export async function requestVoucher(tx: Tx, input: { date: Date; description: string; lines: LineInput[] }, actor: Actor) {
  const v = await dryRun(tx, () => postVoucher(tx, { ...input, source: "MANUAL", actor }));
  const payload: VoucherPayload = {
    date: input.date.toISOString().slice(0, 10),
    description: input.description,
    lines: input.lines.map((l) => ({ accountId: l.accountId, partyId: l.partyId ?? null, treasuryId: l.treasuryId ?? null, debit: String(l.debit ?? 0n), credit: String(l.credit ?? 0n), description: l.description ?? null })),
  };
  return create(tx, { kind: "VOUCHER", title: `سند دستی: ${input.description.trim()}`, amount: v.totalDebit, payload }, actor);
}

export async function requestTemplate(tx: Tx, templateId: string, input: TemplateRunInput, actor: Actor) {
  const v = await dryRun(tx, () => runTemplate(tx, templateId, input, actor));
  const payload: TemplatePayload = {
    templateId,
    date: input.date.toISOString().slice(0, 10),
    base: String(input.base),
    description: input.description ?? null,
    version: input.version ?? null,
    lines: input.lines.map((l) => ({ ...l, amount: l.amount === undefined || l.amount === null ? l.amount : String(toAmount(l.amount)) })),
  };
  return create(tx, { kind: "TEMPLATE", targetId: templateId, title: `ورودی سریع: ${v.description}`, amount: v.totalDebit, payload }, actor);
}

export async function requestVoidVoucher(tx: Tx, id: string, reason: string, actor: Actor) {
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  const v = await tx.accVoucher.findUnique({ where: { id } });
  if (!v) throw new AccError("سند پیدا نشد", 404);
  if (v.status === "VOID") throw new AccError("این سند باطل شده است", 409);
  if (v.source !== "MANUAL") throw new AccError("این سند خودکار است؛ از همان فاکتور، دریافت یا عملیاتی که ساختش اصلاح یا باطلش کنید", 409);
  await assertNoPending(tx, "VOID_VOUCHER", id);
  return create(tx, { kind: "VOID_VOUCHER", targetId: id, title: `ابطال سند ${faNum(v.number)} — ${v.description}`, amount: v.totalDebit, reason }, actor);
}

export async function requestReverseVoucher(tx: Tx, id: string, date: Date, actor: Actor) {
  const v = await tx.accVoucher.findUnique({ where: { id } });
  if (!v) throw new AccError("سند پیدا نشد", 404);
  await dryRun(tx, () => reverseVoucher(tx, id, date, actor));
  await assertNoPending(tx, "REVERSE_VOUCHER", id);
  return create(tx, { kind: "REVERSE_VOUCHER", targetId: id, title: `سند معکوس ${faNum(v.number)} — ${v.description}`, amount: v.totalDebit, payload: { date: date.toISOString().slice(0, 10) } }, actor);
}

export async function requestVoidInvoice(tx: Tx, id: string, reason: string, actor: Actor) {
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  const inv = await tx.accInvoice.findUnique({ where: { id } });
  if (!inv) throw new AccError("فاکتور پیدا نشد", 404);
  if (inv.status === "VOID") throw new AccError("این فاکتور باطل شده است", 409);
  await dryRun(tx, () => voidInvoice(tx, id, reason, actor));
  await assertNoPending(tx, "VOID_INVOICE", id);
  return create(tx, { kind: "VOID_INVOICE", targetId: id, title: `ابطال ${INVOICE_TYPE_LABELS[inv.type]} ${faNum(inv.number ?? 0)} — ${inv.partyName}`, amount: inv.total, reason }, actor);
}

export async function requestVoidMoney(tx: Tx, id: string, reason: string, actor: Actor) {
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  const d = await tx.accMoneyDoc.findUnique({ where: { id }, include: { party: { select: { name: true } } } });
  if (!d) throw new AccError("پیدا نشد", 404);
  if (d.status === "VOID") throw new AccError("این سند باطل شده است", 409);
  await dryRun(tx, () => voidMoneyDoc(tx, id, reason, actor));
  await assertNoPending(tx, "VOID_MONEY", id);
  return create(tx, { kind: "VOID_MONEY", targetId: id, title: `ابطال ${MONEY_KIND_LABELS[d.kind]} ${faNum(d.number)}${d.party ? ` — ${d.party.name}` : ""}`, amount: d.total, reason }, actor);
}

// ── تصمیم ──

async function execute(tx: Tx, a: AccApproval, approver: Actor): Promise<string | null> {
  const requester: Actor = { id: a.requestedById, name: a.requestedByName };
  const why = `${a.reason ?? ""} (تأیید: ${approver.name})`.trim();
  switch (a.kind as ApprovalKind) {
    case "VOUCHER": {
      const p = a.payload as unknown as VoucherPayload;
      const v = await postVoucher(tx, { date: day(p.date), description: p.description, source: "MANUAL", lines: voucherLines(p), actor: requester });
      await tx.accVoucher.update({ where: { id: v.id }, data: { approvedByName: approver.name } });
      return v.id;
    }
    case "TEMPLATE": {
      const p = a.payload as unknown as TemplatePayload;
      const v = await runTemplate(tx, p.templateId, templateInput(p), requester);
      await tx.accVoucher.update({ where: { id: v.id }, data: { approvedByName: approver.name } });
      return v.id;
    }
    case "REVERSE_VOUCHER": {
      const p = a.payload as unknown as { date: string };
      const v = await reverseVoucher(tx, a.targetId!, day(p.date), requester);
      await tx.accVoucher.update({ where: { id: v.id }, data: { approvedByName: approver.name } });
      return v.id;
    }
    case "VOID_VOUCHER":
      await voidVoucher(tx, a.targetId!, why, approver);
      return a.targetId;
    case "VOID_INVOICE":
      await voidInvoice(tx, a.targetId!, why, approver);
      return a.targetId;
    case "VOID_MONEY":
      await voidMoneyDoc(tx, a.targetId!, why, approver);
      return a.targetId;
  }
  throw new AccError("نوع درخواست نامعتبر است");
}

export async function decideApproval(tx: Tx, id: string, decision: "approve" | "reject" | "cancel", note: string, actor: Actor, access: StaffAccess) {
  await tx.$queryRaw`SELECT id FROM "AccApproval" WHERE id = ${id} FOR UPDATE`;
  const a = await tx.accApproval.findUnique({ where: { id } });
  if (!a) throw new AccError("درخواست پیدا نشد", 404);
  if (a.status !== "PENDING") throw new AccError("این درخواست قبلاً بررسی شده است", 409);
  const mine = !!actor.id && a.requestedById === actor.id;
  if (decision === "cancel") {
    if (!mine) throw new AccError("فقط درخواست‌دهنده درخواستش را پس می‌گیرد", 403);
    return tx.accApproval.update({ where: { id }, data: { status: "CANCELED", decidedByName: actor.name, decidedAt: new Date() } });
  }
  if (!can(access, "ACC_APPROVE")) throw new AccError("تأیید نفر دوم مجوز «تأیید نفر دوم» می‌خواهد", 403);
  if (mine) throw new AccError("درخواست خودتان را نفر دیگری باید تأیید کند", 403);
  if (decision === "reject") {
    if (!note.trim()) throw new AccError("دلیل رد را بنویسید تا درخواست‌دهنده بداند");
    return tx.accApproval.update({ where: { id }, data: { status: "REJECTED", decidedByName: actor.name, decidedAt: new Date(), decisionNote: note.trim().slice(0, 300) } });
  }
  const resultId = await execute(tx, a, actor);
  return tx.accApproval.update({ where: { id }, data: { status: "APPROVED", decidedByName: actor.name, decidedAt: new Date(), decisionNote: note.trim().slice(0, 300) || null, resultId } });
}

export async function listApprovals(db: Db, access: StaffAccess, opts: { status?: string; take?: number } = {}) {
  const approver = can(access, "ACC_APPROVE");
  const where: Prisma.AccApprovalWhereInput = {
    ...(opts.status === "PENDING" ? { status: "PENDING" } : opts.status === "DONE" ? { status: { not: "PENDING" } } : {}),
    ...(approver ? {} : { requestedById: access.userId }),
  };
  const [items, pending] = await Promise.all([
    db.accApproval.findMany({ where, orderBy: { requestedAt: "desc" }, take: Math.min(opts.take ?? 100, 300) }),
    db.accApproval.count({ where: { status: "PENDING", ...(approver ? {} : { requestedById: access.userId }) } }),
  ]);
  return { items, pending, approver, isCreate: Object.fromEntries((Object.keys(APPROVAL_KIND_LABELS) as ApprovalKind[]).map((k) => [k, isCreate(k)])) };
}

/** درخواست باز برای یک سند/فاکتور — صفحه‌ی همان سند نشانش می‌دهد */
export async function pendingFor(db: Db, targetId: string) {
  return db.accApproval.findFirst({ where: { targetId, status: "PENDING" }, select: { id: true, number: true, kind: true, requestedByName: true, requestedAt: true, reason: true } });
}

/** جزئیات برای تأییدکننده: ردیف‌های سند پیشنهادی با نام حساب و شخص */
export async function approvalDetail(db: Db, id: string) {
  const a = await db.accApproval.findUnique({ where: { id } });
  if (!a) throw new AccError("درخواست پیدا نشد", 404);
  let lines: { account: string; party: string | null; treasury: string | null; debit: string; credit: string; description: string | null }[] = [];
  if (a.kind === "VOUCHER" && a.payload) {
    const p = a.payload as unknown as VoucherPayload;
    const [accs, parties, ts] = await Promise.all([
      db.accAccount.findMany({ where: { id: { in: p.lines.map((l) => l.accountId).filter((x): x is string => !!x) } }, select: { id: true, code: true, name: true } }),
      db.accParty.findMany({ where: { id: { in: p.lines.map((l) => l.partyId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      db.accTreasury.findMany({ where: { id: { in: p.lines.map((l) => l.treasuryId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const am = new Map(accs.map((x) => [x.id, `${x.code} ${x.name}`]));
    const pm = new Map(parties.map((x) => [x.id, x.name]));
    const tm = new Map(ts.map((x) => [x.id, x.name]));
    lines = p.lines.map((l) => ({ account: am.get(l.accountId ?? "") ?? "—", party: l.partyId ? (pm.get(l.partyId) ?? null) : null, treasury: l.treasuryId ? (tm.get(l.treasuryId) ?? null) : null, debit: l.debit, credit: l.credit, description: l.description ?? null }));
  }
  const p = a.payload as { date?: string; description?: string } | null;
  return { approval: a, lines, date: p?.date ?? null, description: p?.description ?? null };
}
