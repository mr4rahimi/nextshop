/**
 * دسته‌چک و برگ‌هایش — docs/plans/webhesab-parity.md بخش ۳۶.
 *
 * هر برگ یکی از سه حالت است: «صادر شد» (چک صادره‌ی همان حساب با همان شماره)، «باطل» (`AccChequeLeaf`: پاره، خط‌خورده،
 * گم‌شده — بی‌اثر مالی) یا «سفید». برگ سفیدی که شماره‌ی بزرگ‌تری از آن صادر شده «جاافتاده» است — یا چکش ثبت نشده یا
 * برگ گم شده و باید پیگیری شود. شماره‌ی بعدی پیشنهادی از برگ‌های صادر و باطل رد می‌شود.
 */

import type { AccChequeBook, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "../errors";
import { faNum, toLatinDigits } from "../money";
import { parseDay, todayKey } from "../dates";
import type { Actor } from "../ledger/post";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/** دسته‌چکی که کمتر از این برگ سفید دارد «رو به اتمام» است */
export const LOW_LEAVES = 5;
const MAX_LEAVES = 500;

export const cleanSerial = (v: unknown) => toLatinDigits(String(v ?? "")).replace(/[\s-]/g, "");
const pad = (n: bigint, like: string) => n.toString().padStart(like.length, "0");
/** شماره‌ی چک بی صفر اول — «001005» و «1005» یک برگ‌اند */
export const serialKey = (v: string) => (/^\d+$/.test(v) ? BigInt(v).toString() : v);
const inBook = (b: Pick<AccChequeBook, "fromSerial" | "toSerial">, serial: string) =>
  /^\d+$/.test(serial) && BigInt(serial) >= BigInt(b.fromSerial) && BigInt(serial) <= BigInt(b.toSerial);

/** دسته‌چکِ یک شماره در یک حساب (فعال یا بایگانی) */
export async function bookOfSerial(db: Db, treasuryId: string, serial: string) {
  const books = await db.accChequeBook.findMany({ where: { treasuryId } });
  return books.find((b) => inBook(b, serial)) ?? null;
}

/** پیش از صدور چک: برگ باطل‌شده صادر نمی‌شود؛ دسته‌چک از روی شماره پیدا می‌شود */
export async function checkIssueLeaf(db: Db, treasuryId: string, serial: string): Promise<string | null> {
  const book = await bookOfSerial(db, treasuryId, serial);
  if (!book) return null;
  const leaf = await db.accChequeLeaf.findUnique({ where: { bookId_serialNo: { bookId: book.id, serialNo: pad(BigInt(serial), book.fromSerial) } } });
  if (leaf) throw new AccError(`برگ ${faNum(serial)} این دسته‌چک باطل شده (${leaf.reason})؛ شماره‌ی دیگری بزنید یا ابطال برگ را برگردانید`, 409);
  return book.id;
}

interface BookStats {
  leaves: number;
  used: number;
  voided: number;
  blank: number;
  gaps: number;
  next: string | null;
}

function statsOf(b: AccChequeBook, issued: Set<string>, voided: Set<string>): BookStats {
  const from = BigInt(b.fromSerial);
  const to = BigInt(b.toSerial);
  let used = 0;
  let vd = 0;
  let maxTaken = -1n;
  let next: string | null = null;
  for (let n = from; n <= to; n++) {
    const s = n.toString();
    if (issued.has(s)) {
      used++;
      maxTaken = n;
    } else if (voided.has(s)) {
      vd++;
      maxTaken = n;
    } else if (!next) next = pad(n, b.fromSerial);
  }
  const leaves = Number(to - from + 1n);
  let gaps = 0;
  for (let n = from; n < maxTaken; n++) {
    const s = n.toString();
    if (!issued.has(s) && !voided.has(s)) gaps++;
  }
  return { leaves, used, voided: vd, blank: leaves - used - vd, gaps, next };
}

async function issuedSerials(db: Db, treasuryIds: string[]) {
  const rows = await db.accCheque.findMany({ where: { direction: "ISSUED", treasuryId: { in: treasuryIds } }, select: { treasuryId: true, serialNo: true } });
  const m = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!m.has(r.treasuryId!)) m.set(r.treasuryId!, new Set());
    m.get(r.treasuryId!)!.add(serialKey(r.serialNo));
  }
  return m;
}

export async function listBooks(db: Db) {
  const [books, banks] = await Promise.all([
    db.accChequeBook.findMany({ orderBy: [{ isActive: "desc" }, { createdAt: "desc" }], include: { leaves: { select: { serialNo: true } } } }),
    db.accTreasury.findMany({ where: { kind: "BANK" }, orderBy: { code: "asc" }, select: { id: true, name: true, isActive: true, bankName: true, accountNo: true } }),
  ]);
  const issued = await issuedSerials(db, [...new Set(books.map((b) => b.treasuryId))]);
  const items = books.map(({ leaves, ...b }) => ({ ...b, ...statsOf(b as AccChequeBook, issued.get(b.treasuryId) ?? new Set(), new Set(leaves.map((l) => serialKey(l.serialNo)))) }));
  // رو به اتمام: جمع برگ سفید دسته‌چک‌های فعالِ یک حساب فعال
  const lowBanks = banks
    .filter((bk) => bk.isActive)
    .map((bk) => {
      const mine = items.filter((i) => i.isActive && i.treasuryId === bk.id);
      return { id: bk.id, name: bk.name, books: mine.length, blank: mine.reduce((s, i) => s + i.blank, 0) };
    })
    .filter((x) => x.books > 0 && x.blank <= LOW_LEAVES);
  return { items, banks, lowBanks };
}

/** گزارش یک دسته‌چک: هر برگ با حالتش */
export async function bookDetail(db: Db, id: string) {
  const book = await db.accChequeBook.findUnique({ where: { id }, include: { leaves: true } });
  if (!book) return null;
  const [bank, cheques] = await Promise.all([
    db.accTreasury.findUnique({ where: { id: book.treasuryId }, select: { id: true, name: true, bankName: true, accountNo: true } }),
    db.accCheque.findMany({
      where: { direction: "ISSUED", treasuryId: book.treasuryId },
      select: { id: true, serialNo: true, amount: true, dueDate: true, issueDate: true, status: true, sayadId: true, moneyDocId: true, createdAt: true, party: { select: { id: true, name: true } } },
    }),
  ]);
  const bySerial = new Map(cheques.filter((c) => inBook(book, c.serialNo)).map((c) => [serialKey(c.serialNo), c]));
  const voided = new Map(book.leaves.map((l) => [serialKey(l.serialNo), l]));
  const stats = statsOf(book, new Set(bySerial.keys()), new Set(voided.keys()));
  let maxTaken = -1n;
  for (const s of [...bySerial.keys(), ...voided.keys()]) if (BigInt(s) > maxTaken) maxTaken = BigInt(s);
  const leaves = [];
  for (let n = BigInt(book.fromSerial); n <= BigInt(book.toSerial); n++) {
    const s = pad(n, book.fromSerial);
    const c = bySerial.get(n.toString());
    const v = voided.get(n.toString());
    leaves.push(
      c
        ? { serial: s, state: "ISSUED" as const, cheque: c }
        : v
          ? { serial: s, state: "VOID" as const, leaf: { reason: v.reason, date: v.date, byName: v.byName } }
          : { serial: s, state: "BLANK" as const, gap: n < maxTaken },
    );
  }
  const live = [...bySerial.values()].filter((c) => c.status === "ISSUED");
  return {
    book: { ...book, leaves: undefined },
    bank,
    stats: { ...stats, outstanding: live.reduce((s, c) => s + c.amount, 0n), outstandingCount: live.length, total: [...bySerial.values()].reduce((s, c) => s + c.amount, 0n) },
    leaves,
  };
}

export async function saveChequeBook(
  tx: Tx,
  input: { treasuryId?: unknown; fromSerial?: unknown; toSerial?: unknown; title?: unknown; receivedAt?: unknown; note?: unknown },
  actor?: Actor,
) {
  const bank = typeof input.treasuryId === "string" ? await tx.accTreasury.findUnique({ where: { id: input.treasuryId } }) : null;
  if (!bank || bank.kind !== "BANK") throw new AccError("دسته‌چک مال یک حساب بانکی است");
  const from = cleanSerial(input.fromSerial);
  const to = cleanSerial(input.toSerial);
  if (!/^\d+$/.test(from) || !/^\d+$/.test(to)) throw new AccError("شماره‌ی اول و آخر دسته‌چک عددی است");
  if (BigInt(to) < BigInt(from)) throw new AccError("شماره‌ی آخر از اول کوچک‌تر است");
  if (BigInt(to) - BigInt(from) >= BigInt(MAX_LEAVES)) throw new AccError(`دسته‌چک بیش از ${faNum(MAX_LEAVES)} برگ نمی‌شود؛ شماره‌ها را بررسی کنید`);
  const others = await tx.accChequeBook.findMany({ where: { treasuryId: bank.id } });
  const clash = others.find((o) => BigInt(o.fromSerial) <= BigInt(to) && BigInt(from) <= BigInt(o.toSerial));
  if (clash) throw new AccError(`این شماره‌ها با دسته‌چک ${faNum(clash.fromSerial)} تا ${faNum(clash.toSerial)} همین حساب هم‌پوشانی دارد`, 409);
  const receivedAt = input.receivedAt ? parseDay(input.receivedAt) : null;
  return tx.accChequeBook.create({
    data: {
      treasuryId: bank.id,
      fromSerial: from,
      toSerial: to.padStart(from.length, "0"),
      title: String(input.title ?? "").trim().slice(0, 80) || null,
      receivedAt,
      note: String(input.note ?? "").trim().slice(0, 500) || null,
      createdByName: actor?.name ?? null,
    },
  });
}

export async function updateChequeBook(tx: Tx, id: string, b: { isActive?: unknown; title?: unknown; note?: unknown; receivedAt?: unknown }) {
  const book = await tx.accChequeBook.findUnique({ where: { id } });
  if (!book) throw new AccError("دسته‌چک پیدا نشد", 404);
  return tx.accChequeBook.update({
    where: { id },
    data: {
      ...(b.isActive !== undefined ? { isActive: !!b.isActive } : {}),
      ...(b.title !== undefined ? { title: String(b.title ?? "").trim().slice(0, 80) || null } : {}),
      ...(b.note !== undefined ? { note: String(b.note ?? "").trim().slice(0, 500) || null } : {}),
      ...(b.receivedAt !== undefined ? { receivedAt: b.receivedAt ? parseDay(b.receivedAt) : null } : {}),
    },
  });
}

/** حذف فقط وقتی هیچ برگی صادر یا باطل نشده (اشتباه ثبت) — وگرنه «بایگانی» */
export async function deleteChequeBook(tx: Tx, id: string) {
  const book = await tx.accChequeBook.findUnique({ where: { id }, include: { _count: { select: { leaves: true } } } });
  if (!book) throw new AccError("دسته‌چک پیدا نشد", 404);
  const issued = await tx.accCheque.findMany({ where: { direction: "ISSUED", treasuryId: book.treasuryId }, select: { serialNo: true } });
  if (book._count.leaves || issued.some((c) => inBook(book, c.serialNo))) throw new AccError("از این دسته‌چک برگ صادر یا باطل شده؛ حذف نمی‌شود — «بایگانی» بزنید", 409);
  await tx.accChequeBook.delete({ where: { id } });
  return book;
}

/** ابطال برگ — پاره، خط‌خورده، گم‌شده. چندتایی با «از … تا …» */
export async function voidLeaves(tx: Tx, bookId: string, b: { serial?: unknown; toSerial?: unknown; reason?: unknown; date?: unknown }, actor: Actor) {
  const book = await tx.accChequeBook.findUnique({ where: { id: bookId } });
  if (!book) throw new AccError("دسته‌چک پیدا نشد", 404);
  const reason = String(b.reason ?? "").trim().slice(0, 200);
  if (!reason) throw new AccError("دلیل ابطال برگ را بنویسید (مثلاً «خط خورد» یا «گم شد»)");
  const from = cleanSerial(b.serial);
  const to = b.toSerial ? cleanSerial(b.toSerial) : from;
  if (!inBook(book, from) || !inBook(book, to)) throw new AccError(`شماره باید بین ${faNum(book.fromSerial)} و ${faNum(book.toSerial)} باشد`);
  if (BigInt(to) < BigInt(from)) throw new AccError("شماره‌ی آخر از اول کوچک‌تر است");
  if (BigInt(to) - BigInt(from) >= 100n) throw new AccError("هر بار حداکثر ۱۰۰ برگ");
  const date = b.date ? parseDay(b.date) : todayKey();
  if (!date) throw new AccError("تاریخ نامعتبر است");
  const serials: string[] = [];
  for (let n = BigInt(from); n <= BigInt(to); n++) serials.push(pad(n, book.fromSerial));
  const keys = new Set(serials.map(serialKey));
  const [issuedAll, already] = await Promise.all([
    tx.accCheque.findMany({ where: { direction: "ISSUED", treasuryId: book.treasuryId }, select: { serialNo: true } }),
    tx.accChequeLeaf.findMany({ where: { bookId, serialNo: { in: serials } }, select: { serialNo: true } }),
  ]);
  const issued = issuedAll.filter((c) => keys.has(serialKey(c.serialNo)));
  if (issued.length) throw new AccError(`برگ ${issued.map((c) => faNum(c.serialNo)).join("، ")} چک صادرشده دارد؛ برای ابطال آن چک از صفحه‌ی خود چک «باطل / پس گرفته شد» بزنید`, 409);
  const skip = new Set(already.map((l) => l.serialNo));
  const fresh = serials.filter((s) => !skip.has(s));
  if (!fresh.length) throw new AccError("این برگ‌ها از قبل باطل شده‌اند");
  await tx.accChequeLeaf.createMany({ data: fresh.map((serialNo) => ({ bookId, serialNo, reason, date, byName: actor.name })) });
  return { book, serials: fresh };
}

export async function unvoidLeaf(tx: Tx, bookId: string, serialRaw: unknown) {
  const book = await tx.accChequeBook.findUnique({ where: { id: bookId } });
  if (!book) throw new AccError("دسته‌چک پیدا نشد", 404);
  const raw = cleanSerial(serialRaw);
  if (!inBook(book, raw)) throw new AccError("این برگ در این دسته‌چک نیست", 404);
  const serial = pad(BigInt(raw), book.fromSerial);
  const r = await tx.accChequeLeaf.deleteMany({ where: { bookId, serialNo: serial } });
  if (!r.count) throw new AccError("این برگ باطل نشده بود", 404);
  return serial;
}

/** هشدار خانه‌ی حسابداری */
export async function chequeBookAlerts(db: Db) {
  const { lowBanks, items } = await listBooks(db);
  return { low: lowBanks, gaps: items.filter((i) => i.isActive).reduce((s, i) => s + i.gaps, 0) };
}
