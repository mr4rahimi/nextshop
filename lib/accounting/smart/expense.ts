/**
 * ثبت هوشمند قبض و هزینه — docs/plans/smart-entry.md «فاز ۳».
 *
 * حساب هزینه‌ی پیشنهادی: ۱) سابقه‌ی همین شخص (آخرین هزینه‌ی ثبت‌شده به نام او) ۲) مدرک هوشمند ثبت‌شده‌ی قبلی با
 * همان شناسه‌ی قبض یا همان عنوان («قبض برق مغازه») ۳) شباهت عنوان با نام سرفصل‌های هزینه (با چند هم‌معنی).
 * ثبت از همان مسیر «هزینه» (`createMoneyDoc(EXPENSE)`): پرداخت‌شده ← از بانک/صندوق؛ نسیه ← بدهی به شخص.
 */

import type { AccSmartDoc, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createMoneyDoc } from "../cash/docs";
import { divRound } from "../invoices/calc";
import { dayValue, todayKey } from "../dates";
import { faNum, formatAmount } from "../money";
import type { Actor } from "../ledger/post";
import { big } from "./draft";
import { emptyExpenseDraft, expenseTotal, sanitizeExpenseDraft, type ExpenseCheckContext, type ExpenseDraft, type ExpenseLine } from "./draft-docs";
import type { Duplicate } from "./draft-money";
import { cleanPartyName, matchParty, normFa, parsePrintedDate, similarity, tokens } from "./match";
import { fileDuplicate, trackingDuplicate, treasuryOptions } from "./org";
import type { Extracted } from "./read";

type Db = Prisma.TransactionClient | typeof prisma;

/** همان قاعده‌ی createMoneyDoc: سرفصل هزینه = کلاس EXPENSE، معین/تفصیلی، نه بهای تمام‌شده و تعدیل انبار */
const NOT_EXPENSE_KEYS = ["COGS", "INVENTORY_ADJUSTMENT"];
const expenseWhere = { class: "EXPENSE", level: "SUBLEDGER", isActive: true, detailKind: { not: "TREASURY" } } as const;

/** چند هم‌معنی تا «قبض برق» به «آب و برق و گاز» و «کرایه» به «حمل و نقل» برسد */
const SYNONYMS: [RegExp, string[]][] = [
  [/برق|آب|گاز|انرژی/, ["آب", "برق", "گاز", "انرژی", "قبوض"]],
  [/تلفن|اینترنت|موبایل|مخابرات|شارژ/, ["تلفن", "ارتباطات", "مخابرات", "اینترنت", "قبوض"]],
  [/اجاره|کرایه مغازه|رهن/, ["اجاره"]],
  [/حمل|کرایه|باربری|پست|پیک|تیپاکس|ارسال/, ["حمل", "نقل", "کرایه", "ارسال", "پست"]],
  [/تعمیر|نگهداری|سرویس/, ["تعمیر", "نگهداری"]],
  [/تبلیغ|آگهی|بنر|چاپ/, ["تبلیغات", "بازاریابی", "چاپ"]],
  [/پذیرایی|غذا|ناهار|چای/, ["پذیرایی", "آبدارخانه"]],
  [/شارژ ساختمان|نظافت|پسماند|عوارض/, ["ساختمان", "عوارض", "نظافت"]],
  [/کارمزد|بانک/, ["کارمزد", "بانکی"]],
  [/لوازم|نوشت|اداری/, ["اداری", "ملزومات", "نوشت"]],
];

function expand(text: string): string[] {
  const t = tokens(text);
  const extra = SYNONYMS.filter(([re]) => re.test(normFa(text))).flatMap(([, w]) => w);
  return [...new Set([...t, ...extra.map((w) => normFa(w))])];
}

async function expenseAccounts(db: Db) {
  const rows = await db.accAccount.findMany({ where: expenseWhere, select: { id: true, name: true, systemKey: true } });
  return rows.filter((a) => !a.systemKey || !NOT_EXPENSE_KEYS.includes(a.systemKey));
}

/** پیشنهاد حساب برای یک ردیف — `candidates` برای دکمه‌های زیر انتخابگر */
export async function suggestAccount(
  db: Db,
  partyId: string | null,
  text: string,
  printed: { billId: string | null; title: string | null },
): Promise<{ pick: Pick<ExpenseLine, "accountId" | "accountName" | "suggested"> | null; candidates: { id: string; name: string; why: string }[] }> {
  const accounts = await expenseAccounts(db);
  const ok = new Map(accounts.map((a) => [a.id, a]));
  // ۱) سابقه‌ی همین شخص
  if (partyId) {
    const last = await db.accMoneyLine.findFirst({
      where: { moneyDoc: { kind: "EXPENSE", status: "POSTED", partyId } },
      orderBy: { moneyDoc: { date: "desc" } },
      select: { accountId: true },
    });
    const a = last ? ok.get(last.accountId) : null;
    if (a) return { pick: { accountId: a.id, accountName: a.name, suggested: "history" }, candidates: [{ id: a.id, name: a.name, why: "هزینه‌ی قبلی همین شخص" }] };
  }
  // ۲) مدرک هوشمند قبلی با همان شناسه‌ی قبض یا عنوان
  const want = normFa(printed.title);
  if (printed.billId || want) {
    const prev = await db.accSmartDoc.findMany({ where: { kind: "EXPENSE", status: "POSTED" }, orderBy: { createdAt: "desc" }, take: 200, select: { draft: true } });
    for (const p of prev) {
      const d = sanitizeExpenseDraft(p.draft);
      if ((printed.billId && d.printed.billId === printed.billId) || (want && normFa(d.printed.title) === want)) {
        const a = d.lines[0]?.accountId ? ok.get(d.lines[0].accountId) : null;
        if (a) return { pick: { accountId: a.id, accountName: a.name, suggested: "history" }, candidates: [{ id: a.id, name: a.name, why: printed.billId && d.printed.billId === printed.billId ? "همان شناسه‌ی قبض" : "همان عنوان قبلی" }] };
      }
    }
  }
  // ۳) شباهت نام
  const w = expand(text);
  const scored = accounts
    .map((a) => ({ a, score: similarity(w, tokens(a.name)) }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, 5);
  const candidates = scored.map((x) => ({ id: x.a.id, name: x.a.name, why: `شباهت ${faNum(Math.round(Math.min(1, x.score) * 100))}٪` }));
  const top = scored[0];
  if (top && top.score >= 0.3 && (!scored[1] || top.score - scored[1].score >= 0.05)) return { pick: { accountId: top.a.id, accountName: top.a.name, suggested: "name" }, candidates };
  return { pick: null, candidates };
}

const toToman = (v: string | null, rial: boolean) => {
  const b = big(v);
  return (rial ? divRound(b < 0n ? 0n : b, 10n) : b < 0n ? 0n : b).toString();
};

export async function buildExpenseDraft(db: Db, x: Extracted | null): Promise<ExpenseDraft> {
  const d = emptyExpenseDraft();
  const settings = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true } });
  const vatEnabled = !!settings?.vatEnabled;
  const banks = await treasuryOptions(db, ["BANK"]);
  if (banks.length === 1) d.treasuryId = banks[0].id;
  if (!x) {
    d.date = dayValue(todayKey());
    return d;
  }
  const rial = x.currency === "RIAL";
  d.currency = rial ? "RIAL" : "TOMAN";
  const e = x.expense;
  d.printed = { payeeName: cleanPartyName(x.seller.name), title: e?.title ?? null, billId: e?.billId ?? null, paymentId: e?.paymentId ?? null, phone: x.seller.phone, nationalId: x.seller.nationalId };
  d.docRef = x.docNumber;
  d.dateText = x.date;
  d.date = parsePrintedDate(x.date) ?? dayValue(todayKey());
  d.paid = e?.paid ?? true;
  d.trackingCode = d.paid ? x.docNumber : null;
  d.printedTotal = x.total ? toToman(x.total, rial) : null;
  const vat = toToman(x.vat, rial);
  d.vatAmount = vatEnabled ? vat : "0";
  if (x.seller.name || x.seller.nationalId || x.seller.phone) {
    Object.assign(d, await matchParty(db, { ...x.seller, name: cleanPartyName(x.seller.name) }));
  }
  // ردیف‌ها: چند بند جدا روی مدرک، وگرنه یک ردیف = کل مبلغ (بی ارزش افزوده اگر جدا ثبت می‌شود)
  const many = x.lines.filter((l) => l.total || l.unitPrice).length > 1;
  const base = (d.printedTotal ? big(d.printedTotal) : 0n) - big(d.vatAmount);
  const raw = many
    ? x.lines.map((l) => ({ description: l.title, amount: toToman(l.total ?? (l.unitPrice && l.qty ? String(BigInt(l.unitPrice) * BigInt(Math.round(l.qty))) : null), rial) }))
    : [{ description: e?.title ?? x.summary ?? "هزینه", amount: (base > 0n ? base : 0n).toString() }];
  const lines: ExpenseLine[] = [];
  let cands: ExpenseDraft["accountCandidates"] = [];
  for (const [i, l] of raw.entries()) {
    const s = await suggestAccount(db, d.partyId, [l.description, e?.title, d.printed.payeeName].filter(Boolean).join(" "), d.printed);
    if (i === 0) cands = s.candidates;
    lines.push({ key: `e${i + 1}`, description: l.description.slice(0, 300), amount: l.amount, accountId: s.pick?.accountId ?? null, accountName: s.pick?.accountName ?? null, suggested: s.pick?.suggested ?? null });
  }
  d.lines = lines;
  d.accountCandidates = cands;
  return d;
}

export async function rematchExpense(db: Db, d: ExpenseDraft): Promise<ExpenseDraft> {
  const out = { ...d };
  if (!out.partyId || out.partyMatch !== "manual") {
    if (d.printed.payeeName || d.printed.nationalId || d.printed.phone) {
      Object.assign(out, await matchParty(db, { name: d.printed.payeeName, nationalId: d.printed.nationalId, economicCode: null, phone: d.printed.phone, address: null, postalCode: null }));
    }
  }
  out.lines = [];
  for (const [i, l] of d.lines.entries()) {
    if (l.suggested === "manual" && l.accountId) {
      out.lines.push(l);
      continue;
    }
    const s = await suggestAccount(db, out.partyId, [l.description, d.printed.title, d.printed.payeeName].filter(Boolean).join(" "), d.printed);
    if (i === 0) out.accountCandidates = s.candidates;
    out.lines.push({ ...l, accountId: s.pick?.accountId ?? l.accountId, accountName: s.pick?.accountName ?? l.accountName, suggested: s.pick?.suggested ?? l.suggested });
  }
  return out;
}

export async function expenseContext(db: Db, doc: { id: string; fileHash: string | null }, d: ExpenseDraft): Promise<ExpenseCheckContext> {
  const ids = [...new Set(d.lines.map((l) => l.accountId).filter((x): x is string => !!x))];
  const [settings, treasuries, accs, fileDup, trackDup] = await Promise.all([
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true } }),
    treasuryOptions(db, ["BANK", "CASH"]),
    ids.length ? db.accAccount.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, class: true, level: true, isActive: true, systemKey: true, detailKind: true } }) : [],
    fileDuplicate(db, doc),
    d.paid ? trackingDuplicate(db, d.trackingCode) : Promise.resolve([]),
  ]);
  const accounts: ExpenseCheckContext["accounts"] = {};
  for (const a of accs) {
    const why = a.class !== "EXPENSE" || a.level !== "SUBLEDGER" || (a.systemKey && NOT_EXPENSE_KEYS.includes(a.systemKey))
      ? `«${a.name}» سرفصل هزینه نیست`
      : !a.isActive ? `«${a.name}» غیرفعال است` : a.detailKind === "TREASURY" ? `«${a.name}» تفصیلی صندوق می‌خواهد` : null;
    accounts[a.id] = { name: a.name, ok: !why, why, needsParty: a.detailKind === "PARTY" };
  }
  const duplicates: Duplicate[] = [...fileDup, ...trackDup];
  if (d.printed.billId && d.printed.paymentId) {
    const prev = await db.accSmartDoc.findMany({ where: { id: { not: doc.id }, kind: "EXPENSE", status: { in: ["POSTED", "AWAITING"] } }, orderBy: { createdAt: "desc" }, take: 300, select: { id: true, number: true, draft: true } });
    const same = prev.find((p) => {
      const x = sanitizeExpenseDraft(p.draft);
      return x.printed.billId === d.printed.billId && x.printed.paymentId === d.printed.paymentId;
    });
    if (same) duplicates.push({ level: "red", msg: `همین قبض (شناسه‌ی قبض و پرداخت یکسان) در مدرک ${faNum(same.number)} ثبت شده است`, href: `/admin/accounting/smart/${same.id}` });
  }
  if (d.partyId && d.date) {
    const total = expenseTotal(d, !!settings?.vatEnabled);
    const same = await db.accMoneyDoc.findFirst({ where: { kind: "EXPENSE", status: "POSTED", partyId: d.partyId, date: new Date(`${d.date}T00:00:00.000Z`), total }, select: { id: true, number: true } });
    if (same) duplicates.push({ level: "amber", msg: `هزینه‌ی ${faNum(same.number)} با همین شخص، تاریخ و مبلغ ${formatAmount(total)} ثبت شده؛ تکراری نباشد`, href: `/admin/accounting/money/${same.id}` });
  }
  return { today: dayValue(todayKey()), vatEnabled: !!settings?.vatEnabled, treasuries, accounts, duplicates };
}

export async function postExpense(tx: Prisma.TransactionClient, doc: AccSmartDoc, d: ExpenseDraft, ctx: ExpenseCheckContext, actor: Actor) {
  const total = expenseTotal(d, ctx.vatEnabled);
  const what = d.printed.title ?? d.lines[0]?.description ?? "هزینه";
  const m = await createMoneyDoc(
    tx,
    {
      kind: "EXPENSE",
      date: new Date(`${d.date}T00:00:00.000Z`),
      partyId: d.partyId,
      description: [`ثبت هوشمند ${faNum(doc.number)} — ${what}`, d.printed.billId && `شناسه‌ی قبض ${d.printed.billId}`, d.docRef && `شماره ${d.docRef}`, d.note].filter(Boolean).join(" — "),
      lines: d.lines.map((l) => ({ accountId: l.accountId!, amount: big(l.amount), description: l.description || null })),
      vatAmount: ctx.vatEnabled ? big(d.vatAmount) : 0n,
      items: d.paid ? [{ method: d.method, treasuryId: d.treasuryId, amount: total, trackingCode: d.trackingCode }] : [],
      sourceKey: `smart:${doc.id}`,
    },
    actor,
  );
  return { moneyDocId: m.id, label: `هزینه‌ی ${faNum(m.number)}${d.paid ? "" : " (نسیه)"}` };
}
