/**
 * ثبت هوشمند صورت‌حساب بانک — docs/plans/smart-entry.md «فاز ۳».
 *
 * ردیف‌های صورت‌حساب (عکس/PDF با مدل، اکسل هم با مدل چون ستون‌بندی بانک‌ها فرق دارد) ← تطبیق بانکی همان حساب:
 * تطبیق باز بی ردیف ← همان؛ نبود ← `createRecon` تازه؛ بعد `importStatement` و `autoMatchRecon` (۳ روز).
 *
 * ⚠️ مبلغ‌های این پیش‌نویس به **واحد روی کاغذ** (معمولاً ریال) می‌مانند تا کنترل «مانده‌ی قبل + مبلغ = مانده» دقیق
 *    باشد (گرد کردن ردیف‌به‌ردیف به تومان زنجیره را می‌شکند)؛ تبدیل در `importStatement` (`unit`) انجام می‌شود.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { autoMatchRecon, createRecon, importStatement, updateRecon } from "../cash/recon";
import { rialToToman } from "../cash/recon-calc";
import { dayValue, todayKey } from "../dates";
import { faNum, toLatinDigits } from "../money";
import type { Actor } from "../ledger/post";
import { big } from "./draft";
import { emptyStatementDraft, statementRows, type StatementCheckContext, type StatementDraft } from "./draft-docs";
import type { Duplicate } from "./draft-money";
import { parsePrintedDate } from "./match";
import { fileDuplicate, treasuryOptions } from "./org";
import type { Extracted } from "./read";

type Db = Prisma.TransactionClient | typeof prisma;

const digits = (v: string | null | undefined) => toLatinDigits(v ?? "").replace(/\D/g, "");

/** «14050901»، «05/09/01»، «1405/09/01 10:12» ← «YYYY-MM-DD» */
export function statementDate(v: string | null): string | null {
  if (!v) return null;
  let t = toLatinDigits(v).trim().split(/\s+/)[0];
  if (/^\d{8}$/.test(t)) t = `${t.slice(0, 4)}/${t.slice(4, 6)}/${t.slice(6)}`;
  if (/^\d{6}$/.test(t)) t = `14${t.slice(0, 2)}/${t.slice(2, 4)}/${t.slice(4)}`;
  return parsePrintedDate(t);
}

async function matchStatementTreasury(db: Db, d: StatementDraft): Promise<Pick<StatementDraft, "treasuryId" | "treasuryMatch">> {
  const rows = await db.accTreasury.findMany({ where: { isActive: true, kind: { in: ["BANK", "POS"] } }, select: { id: true, kind: true, cardNo: true, accountNo: true, sheba: true } });
  const want = [d.printed.accountNo, d.printed.cardNo].map(digits).filter((s) => s.length >= 4);
  if (want.length) {
    const hit = rows.filter((t) => want.some((w) => [t.cardNo, t.accountNo, t.sheba].map(digits).some((s) => s.length >= 4 && (s === w || s.endsWith(w.slice(-Math.min(w.length, 8)))))));
    if (hit.length === 1) return { treasuryId: hit[0].id, treasuryMatch: "card" };
  }
  const banks = rows.filter((t) => t.kind === "BANK");
  if (banks.length === 1) return { treasuryId: banks[0].id, treasuryMatch: "only" };
  return { treasuryId: null, treasuryMatch: null };
}

export async function buildStatementDraft(db: Db, x: Extracted | null): Promise<StatementDraft> {
  const d = emptyStatementDraft();
  const s = x?.statement;
  if (!x || !s) {
    Object.assign(d, await matchStatementTreasury(db, d));
    return d;
  }
  // صورت‌حساب بانک‌های ایران ریالی است مگر خلافش چاپ شده باشد
  d.currency = x.currency === "TOMAN" ? "TOMAN" : "RIAL";
  d.printed = { bankName: x.seller.name, accountNo: s.accountNo, cardNo: s.cardNo, owner: s.owner };
  d.openingBalance = s.openingBalance;
  d.closingBalance = s.closingBalance;
  let rows = s.rows.map((r, i) => {
    const dep = big(r.deposit);
    const wd = big(r.withdrawal);
    const amount = (dep < 0n ? -dep : dep) - (wd < 0n ? -wd : wd);
    return { key: `s${i + 1}`, date: statementDate(r.date), dateText: r.date, description: r.description, refNo: r.refNo, amount: amount.toString(), balance: r.balance };
  });
  // بعضی بانک‌ها تازه‌ترین را اول می‌دهند — کنترل مانده و ورود به ترتیب زمانی
  const dated = rows.filter((r) => r.date);
  if (dated.length > 1 && dated[0].date! > dated[dated.length - 1].date!) rows = rows.reverse().map((r, i) => ({ ...r, key: `s${i + 1}` }));
  d.rows = rows;
  Object.assign(d, await matchStatementTreasury(db, d));
  return d;
}

export async function rematchStatement(db: Db, d: StatementDraft): Promise<StatementDraft> {
  return d.treasuryMatch === "manual" && d.treasuryId ? d : { ...d, ...(await matchStatementTreasury(db, d)) };
}

export async function statementContext(db: Db, doc: { id: string; fileHash: string | null }, d: StatementDraft): Promise<StatementCheckContext> {
  const [treasuries, fileDup] = await Promise.all([treasuryOptions(db, ["BANK", "POS"]), fileDuplicate(db, doc)]);
  const duplicates: Duplicate[] = [...fileDup];
  let openRecon: StatementCheckContext["openRecon"] = null;
  let lastClosed: StatementCheckContext["lastClosed"] = null;
  if (d.treasuryId) {
    const [open, closed] = await Promise.all([
      db.accBankRecon.findFirst({ where: { treasuryId: d.treasuryId, status: "OPEN" }, select: { id: true, fromDate: true, statementDate: true, _count: { select: { rows: true } } } }),
      db.accBankRecon.findFirst({ where: { treasuryId: d.treasuryId, status: "CLOSED" }, orderBy: [{ statementDate: "desc" }, { closedAt: "desc" }], select: { statementDate: true, closingBalance: true } }),
    ]);
    if (open) openRecon = { id: open.id, rows: open._count.rows, fromDate: dayValue(open.fromDate), statementDate: dayValue(open.statementDate) };
    if (closed) lastClosed = { statementDate: dayValue(closed.statementDate), closingBalance: closed.closingBalance.toString() };
  }
  return { today: dayValue(todayKey()), treasuries, openRecon, lastClosed, duplicates };
}

export async function postStatement(tx: Prisma.TransactionClient, d: StatementDraft, actor: Actor) {
  const rows = statementRows(d);
  const dates = rows.map((r) => r.date!).sort();
  const toToman = (v: bigint) => (d.currency === "RIAL" ? rialToToman(v) : v);
  const first = rows[0];
  const last = rows[rows.length - 1];
  const closing = d.closingBalance !== null ? big(d.closingBalance) : last.balance !== null ? big(last.balance) : 0n;
  const lastDay = new Date(`${dates[dates.length - 1]}T00:00:00.000Z`);
  let recon = await tx.accBankRecon.findFirst({ where: { treasuryId: d.treasuryId!, status: "OPEN" }, select: { id: true, statementDate: true, closingBalance: true } });
  if (recon) {
    // تطبیق بازِ بی‌ردیف: بازه و مانده‌ی پایان را تا آخر همین صورت‌حساب جلو می‌بریم
    await updateRecon(tx, recon.id, {
      ...(lastDay.getTime() > recon.statementDate.getTime() ? { statementDate: lastDay } : {}),
      ...(recon.closingBalance === 0n && closing !== 0n ? { closingBalance: toToman(closing) } : {}),
    });
  } else {
    const opening = d.openingBalance !== null ? big(d.openingBalance) : first.balance !== null ? big(first.balance) - big(first.amount) : 0n;
    recon = await createRecon(
      tx,
      { treasuryId: d.treasuryId!, fromDate: new Date(`${dates[0]}T00:00:00.000Z`), statementDate: lastDay, openingBalance: toToman(opening), closingBalance: toToman(closing) },
      actor,
    );
  }
  const r = await importStatement(tx, recon.id, {
    unit: d.currency,
    rows: rows.map((x) => ({ date: x.date, description: [x.description, d.note].filter(Boolean).join(" — ") || null, refNo: x.refNo, amount: x.amount, balance: x.balance })),
  });
  const matched = await autoMatchRecon(tx, recon.id, 3);
  return { reconId: recon.id, label: `تطبیق بانکی (${faNum(r.count)} ردیف، ${faNum(matched)} ردیف خودکار جور شد)` };
}
