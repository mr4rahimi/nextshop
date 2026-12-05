/**
 * ثبت هوشمند رسید واریز مشتری (کارت‌به‌کارت، فیش، پوز) — docs/plans/smart-entry.md «فاز ۲».
 *
 * تطبیق: بانک مقصد (کارت/حساب روی رسید ← کارت/حساب/شبای خزانه)، مشتری (موبایل ← نام ← مبلغ: فاکتور فروش
 * یا قسط شخصیِ باز با همین مبلغ)، مقصد پول (فاکتورهای باز، قسط شخصی یا علی‌الحساب).
 * ثبت از همان مسیرهای دستی: `createMoneyDoc` (دریافت با تخصیص) یا `createSettlement` (قسط شخصی).
 */

import type { AccSmartDoc, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { openInvoicesOf } from "../cash/allocation";
import { createMoneyDoc } from "../cash/docs";
import { divRound } from "../invoices/calc";
import { dayValue, todayKey } from "../dates";
import { faNum, formatAmount, toLatinDigits } from "../money";
import { createSettlement, periodOf } from "../org-installments";
import { AccError } from "../errors";
import type { Actor } from "../ledger/post";
import { big } from "./draft";
import {
  emptyReceiptDraft, receiptAllocations, RECEIPT_METHOD_LABELS, type Duplicate, type ReceiptCheckContext, type ReceiptDraft,
} from "./draft-money";
import { cleanPartyName, parsePrintedDate, similarity, tokens } from "./match";
import { fileDuplicate, trackingDuplicate, treasuryOptions } from "./org";
import type { Extracted } from "./read";

type Db = Prisma.TransactionClient | typeof prisma;

const digits = (v: string | null | undefined) => toLatinDigits(v ?? "").replace(/\D/g, "");

/** خزانه‌ی مقصد از کارت/حساب چاپ‌شده — چهار رقم آخر کارت یا حساب (رسیدها بقیه را ستاره می‌زنند) */
export async function matchTreasury(db: Db, d: Pick<ReceiptDraft, "printed" | "method">): Promise<Pick<ReceiptDraft, "treasuryId" | "treasuryMatch">> {
  const kinds = d.method === "CASH" ? ["CASH" as const] : d.method === "POS" ? ["POS" as const, "BANK" as const] : ["BANK" as const];
  const rows = await db.accTreasury.findMany({ where: { isActive: true, kind: { in: kinds } }, select: { id: true, kind: true, cardNo: true, accountNo: true, sheba: true } });
  const want = [d.printed.destCard, d.printed.destAccount].map(digits).filter((s) => s.length >= 4);
  if (want.length) {
    const hit = rows.filter((t) =>
      want.some((w) => [t.cardNo, t.accountNo, t.sheba].map(digits).some((s) => s.length >= 4 && (s === w || (w.length >= 4 && s.endsWith(w.slice(-4)) && (w.length < 8 || s.endsWith(w.slice(-8))))))),
    );
    if (hit.length === 1) return { treasuryId: hit[0].id, treasuryMatch: "card" };
  }
  const main = rows.filter((t) => t.kind === kinds[0]);
  if (main.length === 1) return { treasuryId: main[0].id, treasuryMatch: "only" };
  return { treasuryId: null, treasuryMatch: null };
}

/** مشتری‌هایی که فاکتور فروش یا قسط شخصیِ باز درست با همین مبلغ دارند */
async function byAmount(db: Db, amount: bigint): Promise<{ partyId: string; why: string }[]> {
  if (amount <= 0n) return [];
  const [invs, insts] = await Promise.all([
    db.$queryRaw<{ partyId: string; number: number | null }[]>`
      SELECT "partyId", number FROM "AccInvoice"
      WHERE type = 'SALES' AND status = 'ISSUED' AND "partyId" IS NOT NULL AND total - "paidTotal" = ${amount}
      ORDER BY date DESC LIMIT 10`,
    db.accOrgInstallment.findMany({
      where: { contract: { status: "ACTIVE", org: { selfPay: true } } },
      select: { amount: true, paid: true, contract: { select: { partyId: true, number: true } } },
      take: 5000,
    }),
  ]);
  const out = invs.map((i) => ({ partyId: i.partyId, why: `فاکتور ${i.number ? faNum(i.number) : ""} با مانده‌ی همین مبلغ` }));
  for (const i of insts) if (i.amount - i.paid === amount) out.push({ partyId: i.contract.partyId, why: `قسط قرارداد ${faNum(i.contract.number)} با همین مبلغ` });
  return out;
}

export async function matchPayer(db: Db, d: Pick<ReceiptDraft, "printed" | "amount">): Promise<Pick<ReceiptDraft, "partyId" | "partyName" | "partyMatch" | "partyCandidates">> {
  const base = { mergedIntoId: null, isActive: true } satisfies Prisma.AccPartyWhereInput;
  const mob = digits(d.printed.payerMobile);
  if (mob.length >= 10) {
    const hit = await db.accParty.findFirst({ where: { ...base, mobile: { endsWith: mob.slice(-10) } }, orderBy: { isCustomer: "desc" }, select: { id: true, name: true } });
    if (hit) return { partyId: hit.id, partyName: hit.name, partyMatch: "mobile" };
  }
  const amountHits = await byAmount(db, big(d.amount));
  const amountIds = new Set(amountHits.map((h) => h.partyId));
  const name = cleanPartyName(d.printed.payerName);
  const want = tokens(name).filter((t) => !/^\d+$/.test(t) && !["آقای", "خانم"].includes(t));
  type Cand = { id: string; name: string; code: number; score: number; why: string };
  let cands: Cand[] = [];
  if (want.length) {
    const rows = await db.accParty.findMany({
      where: { ...base, OR: want.slice(0, 4).map((t) => ({ name: { contains: t, mode: "insensitive" as const } })) },
      select: { id: true, name: true, code: true, isCustomer: true },
      take: 60,
    });
    cands = rows
      .map((r) => {
        const s = similarity(want, tokens(r.name)) + (r.isCustomer ? 0.05 : 0) + (amountIds.has(r.id) ? 0.3 : 0);
        return { id: r.id, name: r.name, code: r.code, score: s, why: amountIds.has(r.id) ? `شباهت نام و ${amountHits.find((h) => h.partyId === r.id)!.why}` : `شباهت نام ${faNum(Math.round(Math.min(1, s) * 100))}٪` };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }
  const top = cands[0];
  const candidates = cands.map((c) => ({ id: c.id, name: c.name, code: c.code, why: c.why }));
  if (top && top.score >= 0.6 && (!cands[1] || top.score - cands[1].score >= 0.1)) return { partyId: top.id, partyName: top.name, partyMatch: "name", partyCandidates: candidates };
  // نام نخورد: اگر فقط یک نفر با همین مبلغ بدهکار است
  const ids = [...amountIds];
  const parties = ids.length ? await db.accParty.findMany({ where: { id: { in: ids.slice(0, 10) }, ...base }, select: { id: true, name: true, code: true } }) : [];
  for (const p of parties) if (!candidates.some((c) => c.id === p.id)) candidates.push({ id: p.id, name: p.name, code: p.code, why: amountHits.find((h) => h.partyId === p.id)!.why });
  if (parties.length === 1 && !want.length) return { partyId: parties[0].id, partyName: parties[0].name, partyMatch: "amount", partyCandidates: candidates };
  return { partyId: null, partyName: null, partyMatch: null, partyCandidates: candidates };
}

/** مقصد پیش‌فرض: قسط شخصی با همین مبلغ، فاکتور با همین مبلغ، وگرنه فاکتورهای باز (قدیمی‌ترین اول) */
function defaultTarget(d: ReceiptDraft, ctx: ReceiptCheckContext) {
  const amount = big(d.amount);
  const inv = ctx.open.find((o) => big(o.open) === amount);
  const inst = ctx.installments.find((i) => big(i.open) === amount);
  if (inv) Object.assign(d, { target: "INVOICES", invoiceIds: [inv.id], installmentId: null });
  else if (inst) Object.assign(d, { target: "INSTALLMENT", invoiceIds: [], installmentId: inst.id });
  else if (!ctx.open.length && ctx.installments.length) Object.assign(d, { target: "INSTALLMENT", invoiceIds: [], installmentId: ctx.installments[0].id });
  else Object.assign(d, { target: ctx.open.length ? "INVOICES" : "ACCOUNT", invoiceIds: [], installmentId: null });
}

export async function buildReceiptDraft(db: Db, doc: { id: string; fileHash: string | null }, x: Extracted | null): Promise<ReceiptDraft> {
  const d = emptyReceiptDraft();
  if (!x) {
    d.date = dayValue(todayKey());
    return d;
  }
  const rial = x.currency === "RIAL";
  const r = x.receipt;
  d.currency = rial ? "RIAL" : "TOMAN";
  d.printed = {
    payerName: cleanPartyName(r?.payerName ?? x.seller.name),
    payerCard: r?.payerCard ?? null,
    payerMobile: r?.payerMobile ?? (digits(x.seller.phone).length >= 10 ? digits(x.seller.phone) : null),
    destCard: r?.destCard ?? null,
    destAccount: r?.destAccount ?? null,
    bankName: r?.bankName ?? null,
    time: r?.time ?? null,
  };
  d.amount = (rial ? divRound(big(x.total), 10n) : big(x.total)).toString();
  d.trackingCode = x.docNumber;
  d.dateText = x.date;
  d.date = parsePrintedDate(x.date) ?? null;
  d.method = r?.method && r.method !== "CASH" ? r.method : "CARD_TRANSFER";
  Object.assign(d, await matchTreasury(db, d));
  Object.assign(d, await matchPayer(db, d));
  if (d.partyId) defaultTarget(d, await receiptContext(db, doc, d));
  return d;
}

/** تطبیق دوباره: مشتری/بانکی که دستی انتخاب نشده و مقصد پیش‌فرض برای مشتری تازه */
export async function rematchReceipt(db: Db, doc: { id: string; fileHash: string | null }, d: ReceiptDraft): Promise<ReceiptDraft> {
  const out = { ...d };
  if (!out.partyId || out.partyMatch !== "manual") Object.assign(out, await matchPayer(db, out));
  if (!out.treasuryId || out.treasuryMatch !== "manual") Object.assign(out, await matchTreasury(db, out));
  if (out.partyId && out.partyId !== d.partyId) defaultTarget(out, await receiptContext(db, doc, out));
  return out;
}

// ── زمینه‌ی کنترل ──────────────────────────────────────────────────────────

export async function receiptContext(db: Db, doc: { id: string; fileHash: string | null }, d: ReceiptDraft): Promise<ReceiptCheckContext> {
  const [treasuries, fileDup, trackDup] = await Promise.all([treasuryOptions(db, ["BANK", "CASH", "POS"]), fileDuplicate(db, doc), trackingDuplicate(db, d.trackingCode)]);
  const duplicates: Duplicate[] = [...fileDup, ...trackDup];
  let open: ReceiptCheckContext["open"] = [];
  let installments: ReceiptCheckContext["installments"] = [];
  if (d.partyId) {
    const [inv, items] = await Promise.all([
      openInvoicesOf(db, d.partyId, "sales"),
      db.accOrgInstallment.findMany({
        where: { contract: { partyId: d.partyId, status: "ACTIVE", org: { selfPay: true } } },
        orderBy: [{ dueDate: "asc" }, { seq: "asc" }],
        select: { id: true, seq: true, dueDate: true, amount: true, paid: true, contract: { select: { number: true, org: { select: { name: true } }, _count: { select: { items: true } } } } },
      }),
    ]);
    open = inv.map((i) => ({ id: i.id, number: i.number, date: dayValue(i.date), total: i.total.toString(), open: i.open.toString() }));
    installments = items
      .filter((i) => i.paid < i.amount)
      .map((i) => ({ id: i.id, orgName: i.contract.org.name, contract: i.contract.number, seq: i.seq, months: i.contract._count.items, dueDate: dayValue(i.dueDate), open: (i.amount - i.paid).toString() }));
    if (d.date && big(d.amount) > 0n) {
      const same = await db.accMoneyDoc.findFirst({
        where: { kind: "RECEIPT", status: "POSTED", partyId: d.partyId, date: new Date(`${d.date}T00:00:00.000Z`), total: big(d.amount) },
        select: { id: true, number: true },
      });
      if (same) duplicates.push({ level: "amber", msg: `دریافت ${faNum(same.number)} از همین مشتری با همین تاریخ و مبلغ ${formatAmount(d.amount)} ثبت شده؛ تکراری نباشد`, href: `/admin/accounting/money/${same.id}` });
    }
  }
  if (d.trackingCode) {
    const other = await db.accSmartDoc.findFirst({ where: { id: { not: doc.id }, kind: "RECEIPT", docRef: d.trackingCode, status: { in: ["POSTED", "AWAITING"] } }, select: { id: true, number: true } });
    if (other) duplicates.push({ level: "red", msg: `رسیدی با همین شماره‌ی پیگیری در مدرک ${faNum(other.number)} ثبت شده است`, href: `/admin/accounting/smart/${other.id}` });
  }
  return { today: dayValue(todayKey()), treasuries, open, installments, duplicates };
}

// ── ثبت ──────────────────────────────────────────────────────────────────

export async function postReceipt(tx: Prisma.TransactionClient, doc: AccSmartDoc, d: ReceiptDraft, ctx: ReceiptCheckContext, actor: Actor) {
  const amount = big(d.amount);
  const date = new Date(`${d.date}T00:00:00.000Z`);
  const desc = [`ثبت هوشمند ${faNum(doc.number)} — ${RECEIPT_METHOD_LABELS[d.method]}${d.printed.payerName ? ` از ${d.printed.payerName}` : ""}`, d.note].filter(Boolean).join(" — ");
  if (d.target === "INSTALLMENT") {
    const inst = await tx.accOrgInstallment.findUnique({ where: { id: d.installmentId! }, select: { dueDate: true, contract: { select: { orgId: true } } } });
    if (!inst) throw new AccError("قسط پیدا نشد", 404);
    const st = await createSettlement(
      tx,
      { orgId: inst.contract.orgId, period: periodOf(inst.dueDate), treasuryId: d.treasuryId!, date, trackingCode: d.trackingCode, note: desc, fileName: doc.title.slice(0, 200), rows: [{ partyId: d.partyId!, amount, installmentId: d.installmentId }] },
      actor,
    );
    return { moneyDocId: st.moneyDocId, label: `دریافت قسط ${faNum(st.number)}` };
  }
  const allocations = d.target === "ACCOUNT" ? [] : receiptAllocations(d, ctx.open).map((a) => ({ invoiceId: a.invoiceId, amount: a.amount }));
  const m = await createMoneyDoc(
    tx,
    {
      kind: "RECEIPT",
      date,
      partyId: d.partyId,
      description: desc,
      items: [{ method: d.method, treasuryId: d.treasuryId, amount, trackingCode: d.trackingCode }],
      allocations,
      sourceKey: `smart:${doc.id}`,
    },
    actor,
  );
  return { moneyDocId: m.id, label: `دریافت ${faNum(m.number)}` };
}

