/**
 * ثبت هوشمند رسید واریز مشتری (کارت‌به‌کارت، فیش، پوز) — docs/plans/smart-entry.md «فاز ۲»؛
 * فاز ۳: رسید پرداخت به دیگران (PAYMENT ← فاکتور خرید) و چک دریافتی (CHEQUE) با همین موتور.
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
  type BankEvidence,
  emptyCheque, emptyReceiptDraft, printedCounterparty, receiptAllocations, RECEIPT_METHOD_LABELS,
  type Duplicate, type MoneyKind, type ReceiptCheckContext, type ReceiptDraft,
} from "./draft-money";
import { cleanPartyName, parsePrintedDate, similarity, tokens } from "./match";
import { fileDuplicate, trackingDuplicate, treasuryOptions } from "./org";
import type { Extracted } from "./read";

type Db = Prisma.TransactionClient | typeof prisma;

const digits = (v: string | null | undefined) => toLatinDigits(v ?? "").replace(/\D/g, "");

/** خزانه‌ی مقصد از کارت/حساب چاپ‌شده — چهار رقم آخر کارت یا حساب (رسیدها بقیه را ستاره می‌زنند) */
export async function matchTreasury(db: Db, d: Pick<ReceiptDraft, "printed" | "method" | "kind">): Promise<Pick<ReceiptDraft, "treasuryId" | "treasuryMatch">> {
  if (d.kind === "CHEQUE") return { treasuryId: null, treasuryMatch: null };
  const kinds = d.method === "CASH" ? ["CASH" as const] : d.method === "POS" ? ["POS" as const, "BANK" as const] : ["BANK" as const];
  const rows = await db.accTreasury.findMany({ where: { isActive: true, kind: { in: kinds } }, select: { id: true, kind: true, cardNo: true, accountNo: true, sheba: true } });
  // دریافت: حساب مقصد مال ماست؛ پرداخت: کارت مبدأ
  const want = (d.kind === "PAYMENT" ? [d.printed.payerCard] : [d.printed.destCard, d.printed.destAccount]).map(digits).filter((s) => s.length >= 4);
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

/** اشخاصی که فاکتور (فروش یا خرید) یا قسط شخصیِ باز درست با همین مبلغ دارند */
async function byAmount(db: Db, amount: bigint, kind: MoneyKind): Promise<{ partyId: string; why: string }[]> {
  if (amount <= 0n) return [];
  const type = kind === "PAYMENT" ? "PURCHASE" : "SALES";
  const [invs, insts] = await Promise.all([
    db.$queryRaw<{ partyId: string; number: number | null }[]>`
      SELECT "partyId", number FROM "AccInvoice"
      WHERE type = ${type}::"AccInvoiceType" AND status = 'ISSUED' AND "partyId" IS NOT NULL AND total - "paidTotal" = ${amount}
      ORDER BY date DESC LIMIT 10`,
    kind === "PAYMENT" ? Promise.resolve([]) : db.accOrgInstallment.findMany({
      where: { contract: { status: "ACTIVE", org: { selfPay: true } } },
      select: { amount: true, paid: true, contract: { select: { partyId: true, number: true } } },
      take: 5000,
    }),
  ]);
  const out = invs.map((i) => ({ partyId: i.partyId, why: `فاکتور ${i.number ? faNum(i.number) : ""} با مانده‌ی همین مبلغ` }));
  for (const i of insts) if (i.amount - i.paid === amount) out.push({ partyId: i.contract.partyId, why: `قسط قرارداد ${faNum(i.contract.number)} با همین مبلغ` });
  return out;
}

export async function matchPayer(db: Db, d: Pick<ReceiptDraft, "printed" | "amount" | "kind" | "cheque">): Promise<Pick<ReceiptDraft, "partyId" | "partyName" | "partyMatch" | "partyCandidates">> {
  const base = { mergedIntoId: null, isActive: true } satisfies Prisma.AccPartyWhereInput;
  const mob = digits(d.printed.payerMobile);
  if (mob.length >= 10) {
    const hit = await db.accParty.findFirst({ where: { ...base, mobile: { endsWith: mob.slice(-10) } }, orderBy: d.kind === "PAYMENT" ? { isSupplier: "desc" } : { isCustomer: "desc" }, select: { id: true, name: true } });
    if (hit) return { partyId: hit.id, partyName: hit.name, partyMatch: "mobile" };
  }
  const amountHits = await byAmount(db, big(d.amount), d.kind);
  const amountIds = new Set(amountHits.map((h) => h.partyId));
  const name = cleanPartyName(printedCounterparty(d as ReceiptDraft));
  const plain = (v: string | null) => tokens(v).filter((t) => !["آقای", "خانم"].includes(t));
  const want = plain(name);
  type Cand = { id: string; name: string; code: number; score: number; why: string };
  let cands: Cand[] = [];
  if (want.length) {
    const rows = await db.accParty.findMany({
      where: { ...base, OR: want.slice(0, 4).map((t) => ({ name: { contains: t, mode: "insensitive" as const } })) },
      select: { id: true, name: true, code: true, isCustomer: true, isSupplier: true },
      take: 60,
    });
    cands = rows
      .map((r) => {
        const s = similarity(want, plain(r.name)) + ((d.kind === "PAYMENT" ? r.isSupplier : r.isCustomer) ? 0.05 : 0) + (amountIds.has(r.id) ? 0.3 : 0);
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
  // قسط شخصی فقط در دریافت عادی (ctx.installments برای بقیه خالی است)
  const inst = ctx.installments.find((i) => big(i.open) === amount);
  if (inv) Object.assign(d, { target: "INVOICES", invoiceIds: [inv.id], installmentId: null });
  else if (inst) Object.assign(d, { target: "INSTALLMENT", invoiceIds: [], installmentId: inst.id });
  else if (!ctx.open.length && ctx.installments.length) Object.assign(d, { target: "INSTALLMENT", invoiceIds: [], installmentId: ctx.installments[0].id });
  else Object.assign(d, { target: ctx.open.length ? "INVOICES" : "ACCOUNT", invoiceIds: [], installmentId: null });
}

export async function buildReceiptDraft(db: Db, doc: { id: string; fileHash: string | null }, x: Extracted | null, kind: MoneyKind = "RECEIPT"): Promise<ReceiptDraft> {
  const d = emptyReceiptDraft(kind);
  if (!x) {
    d.date = dayValue(todayKey());
    return d;
  }
  const rial = x.currency === "RIAL";
  const r = x.receipt;
  d.currency = rial ? "RIAL" : "TOMAN";
  d.printed = {
    payeeName: kind === "PAYMENT" ? cleanPartyName(r?.payeeName ?? x.seller.name) : null,
    payerName: cleanPartyName(r?.payerName ?? (kind === "PAYMENT" ? null : x.seller.name)),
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
  d.method = r?.method && r.method !== "CASH" && !(kind === "PAYMENT" && r.method === "POS") ? r.method : "CARD_TRANSFER";
  if (kind === "CHEQUE") {
    const c = x.cheque;
    d.cheque = {
      ...emptyCheque(),
      serialNo: c?.serialNo ? digits(c.serialNo) || c.serialNo : null,
      sayadId: c?.sayadId ? digits(c.sayadId) : null,
      bankName: c?.bankName ?? r?.bankName ?? null,
      branch: c?.branch ?? null,
      ownerName: cleanPartyName(c?.ownerName ?? x.seller.name),
      dueText: c?.dueDate ?? x.dueDate ?? null,
      dueDate: parsePrintedDate(c?.dueDate ?? x.dueDate ?? null),
    };
    // تاریخ سند = روز دریافت چک (امروز)، نه سررسید
    d.date = dayValue(todayKey());
    d.dateText = null;
    d.trackingCode = null;
  }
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

const DAY = 86_400_000;
const onlyDigits = (v: string | null | undefined) => toLatinDigits(v ?? "").replace(/\D/g, "");

/**
 * نشانه‌ی بانکی رسید: همین مبلغ (واریز +، برداشت −) در ±۳ روز در ردیف‌های صورت‌حسابِ واردشده‌ی همان حساب
 * (یا اگر بانک انتخاب نشده، همه‌ی حساب‌های بانک). شماره‌ی پیگیری که در شماره‌ی مرجع یا شرح ردیف بیاید ← «ref».
 * ⚠️ فقط نشانه است؛ تأیید نهایی همیشه با مدیر (تصمیم کاربر ۱۴۰۵/۰۹/۱۵).
 */
export async function bankEvidence(db: Db, d: ReceiptDraft): Promise<BankEvidence | null> {
  if (d.kind === "CHEQUE" || !d.date) return null;
  const amount = big(d.amount);
  if (amount <= 0n) return null;
  if (d.method === "CASH") return { status: "cash" };
  const t = d.treasuryId ? await db.accTreasury.findUnique({ where: { id: d.treasuryId }, select: { kind: true } }) : null;
  if (t?.kind === "CASH") return { status: "cash" };
  const day = new Date(`${d.date}T00:00:00.000Z`);
  const recon = d.treasuryId ? { treasuryId: d.treasuryId } : { treasury: { kind: { in: ["BANK", "POS"] as never } } };
  const rows = await db.accBankStatementRow.findMany({
    where: { amount: d.kind === "PAYMENT" ? -amount : amount, date: { gte: new Date(day.getTime() - 3 * DAY), lte: new Date(day.getTime() + 3 * DAY) }, recon },
    select: { id: true, date: true, refNo: true, description: true, reconId: true, _count: { select: { items: true } } },
    take: 20,
  });
  const track = onlyDigits(d.trackingCode);
  const refHit = track.length >= 5
    ? rows.find((r) => {
        const txt = onlyDigits(`${r.refNo ?? ""} ${r.description ?? ""}`);
        const ref = onlyDigits(r.refNo);
        return txt.includes(track.slice(-Math.min(track.length, 8))) || (ref.length >= 5 && track.endsWith(ref.slice(-8)));
      })
    : undefined;
  const pick = refHit ?? rows.sort((a, b) => Math.abs(a.date.getTime() - day.getTime()) - Math.abs(b.date.getTime() - day.getTime()))[0];
  if (pick) {
    return { status: refHit ? "ref" : "amount", date: dayValue(pick.date), refNo: pick.refNo, reconId: pick.reconId, ticked: pick._count.items > 0, count: rows.length };
  }
  // نبودِ ردیف فقط وقتی معنا دارد که صورت‌حساب این تاریخ را پوشش بدهد
  const last = await db.accBankStatementRow.findFirst({ where: { recon }, orderBy: { date: "desc" }, select: { date: true } });
  if (last && last.date.getTime() >= day.getTime() + DAY) return { status: "missing" };
  return { status: "nostatement", coveredTo: last ? dayValue(last.date) : null };
}

export async function receiptContext(db: Db, doc: { id: string; fileHash: string | null }, d: ReceiptDraft): Promise<ReceiptCheckContext> {
  const [treasuries, fileDup, trackDup] = await Promise.all([treasuryOptions(db, ["BANK", "CASH", "POS"]), fileDuplicate(db, doc), d.kind === "CHEQUE" ? Promise.resolve([]) : trackingDuplicate(db, d.trackingCode)]);
  const duplicates: Duplicate[] = [...fileDup, ...trackDup];
  let open: ReceiptCheckContext["open"] = [];
  let installments: ReceiptCheckContext["installments"] = [];
  if (d.partyId) {
    const [inv, items] = await Promise.all([
      openInvoicesOf(db, d.partyId, d.kind === "PAYMENT" ? "purchase" : "sales"),
      d.kind !== "RECEIPT" ? Promise.resolve([]) : db.accOrgInstallment.findMany({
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
        where: { kind: d.kind === "PAYMENT" ? "PAYMENT" : "RECEIPT", status: "POSTED", partyId: d.partyId, date: new Date(`${d.date}T00:00:00.000Z`), total: big(d.amount) },
        select: { id: true, number: true },
      });
      if (same && d.kind !== "CHEQUE") duplicates.push({ level: "amber", msg: `${d.kind === "PAYMENT" ? "پرداخت" : "دریافت"} ${faNum(same.number)} با همین شخص، تاریخ و مبلغ ${formatAmount(d.amount)} ثبت شده؛ تکراری نباشد`, href: `/admin/accounting/money/${same.id}` });
    }
  }
  // چک: همان شناسه‌ی صیادی یا همان سریال و بانک
  const c = d.kind === "CHEQUE" ? d.cheque : null;
  if (c && (c.sayadId || c.serialNo)) {
    const same = await db.accCheque.findFirst({
      where: { direction: "RECEIVED", OR: [...(c.sayadId ? [{ sayadId: c.sayadId }] : []), ...(c.serialNo ? [{ serialNo: c.serialNo, ...(c.bankName ? { bankName: c.bankName } : {}) }] : [])] },
      select: { id: true, serialNo: true },
    });
    if (same) duplicates.push({ level: "red", msg: `چک ${same.serialNo} با همین ${c.sayadId ? "شناسه‌ی صیادی" : "سریال"} قبلاً ثبت شده است`, href: `/admin/accounting/cheques/${same.id}` });
  }
  if (d.trackingCode && d.kind !== "CHEQUE") {
    const other = await db.accSmartDoc.findFirst({ where: { id: { not: doc.id }, kind: d.kind, docRef: d.trackingCode, status: { in: ["POSTED", "AWAITING"] } }, select: { id: true, number: true } });
    if (other) duplicates.push({ level: "red", msg: `رسیدی با همین شماره‌ی پیگیری در مدرک ${faNum(other.number)} ثبت شده است`, href: `/admin/accounting/smart/${other.id}` });
  }
  return { today: dayValue(todayKey()), treasuries, open, installments, duplicates, bank: await bankEvidence(db, d) };
}

// ── ثبت ──────────────────────────────────────────────────────────────────

export async function postReceipt(tx: Prisma.TransactionClient, doc: AccSmartDoc, d: ReceiptDraft, ctx: ReceiptCheckContext, actor: Actor) {
  const amount = big(d.amount);
  const date = new Date(`${d.date}T00:00:00.000Z`);
  const who = printedCounterparty(d);
  const how = d.kind === "CHEQUE" ? `چک ${d.cheque?.serialNo ?? ""}` : RECEIPT_METHOD_LABELS[d.method];
  const desc = [`ثبت هوشمند ${faNum(doc.number)} — ${how}${who ? ` ${d.kind === "PAYMENT" ? "به" : "از"} ${who}` : ""}`, d.note].filter(Boolean).join(" — ");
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
  const c = d.cheque;
  const item = d.kind === "CHEQUE"
    ? {
        method: "CHEQUE" as const,
        amount,
        cheque: {
          serialNo: c!.serialNo!,
          sayadId: c!.sayadId,
          bankName: c!.bankName,
          branch: c!.branch,
          ownerName: c!.ownerName,
          dueDate: new Date(`${c!.dueDate}T00:00:00.000Z`),
          note: `ثبت هوشمند ${faNum(doc.number)}`,
        },
      }
    : { method: d.method, treasuryId: d.treasuryId, amount, trackingCode: d.trackingCode };
  const m = await createMoneyDoc(
    tx,
    { kind: d.kind === "PAYMENT" ? "PAYMENT" : "RECEIPT", date, partyId: d.partyId, description: desc, items: [item], allocations, sourceKey: `smart:${doc.id}` },
    actor,
  );
  return { moneyDocId: m.id, label: `${d.kind === "PAYMENT" ? "پرداخت" : "دریافت"} ${faNum(m.number)}` };
}

