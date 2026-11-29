/**
 * مرتب‌سازی شماره‌ی اسناد — docs/plans/webhesab-parity.md بخش ۳۷.
 *
 * سند با تاریخ گذشته شماره‌ی بعدی سال را می‌گیرد، پس دفتر روزنامه به ترتیب شماره با ترتیب تاریخ نمی‌خواند. این‌جا شماره‌ی
 * اسناد یک سال **باز** به ترتیب (تاریخ، افتتاحیه اول و اختتامیه آخر، زمان ثبت) از نو داده می‌شود.
 *
 * - اسناد تا تاریخ قفل (`AccSettings.lockDate`) دست نمی‌خورند؛ شماره‌ی تازه از بزرگ‌ترین شماره‌ی آن‌ها + ۱ شروع می‌شود.
 * - سند باطل هم جای خودش را دارد (شماره‌اش مثل بقیه مرتب می‌شود).
 * - نسخه‌ی شماره در ردیف‌های تطبیق بانک و شرح «معکوس سند N» هم‌زمان عوض می‌شود.
 * - هر اجرا یک `AccRenumberRun` با جدول «قبلی ← تازه» دارد؛ صفحه‌ی سند شماره‌ی قبلی را نشان می‌دهد.
 * - ثبت سند هم‌زمان پشت قفل ردیف `AccSequence` (کلید voucher) می‌ماند تا کار تمام شود.
 */

import type { AccSource, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "../errors";
import { faNum, toLatinDigits } from "../money";
import type { Actor } from "./post";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const RANK: Partial<Record<AccSource, number>> = { OPENING: 0, CLOSING: 2 };
const rank = (s: AccSource) => RANK[s] ?? 1;

interface Row {
  id: string;
  number: number;
  date: Date;
  source: AccSource;
  createdAt: Date;
  status: string;
  description: string;
}

/** تعداد سندهایی که پیش از سندی با تاریخ دیرتر شماره خورده‌اند (یعنی «نامرتب») */
export async function outOfOrderCount(db: Db, yearId: string): Promise<number> {
  const r = await db.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM (
      SELECT "date", MAX("date") OVER (ORDER BY "number" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS m
      FROM "AccVoucher" WHERE "yearId" = ${yearId}
    ) x WHERE x."date" < x.m`;
  return Number(r[0]?.n ?? 0n);
}

async function plan(db: Db, yearId: string) {
  const year = await db.accFiscalYear.findUnique({ where: { id: yearId } });
  if (!year) throw new AccError("سال مالی پیدا نشد", 404);
  const s = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { lockDate: true } });
  const lock = s?.lockDate && s.lockDate >= year.startDate ? s.lockDate : null;
  const rows: Row[] = await db.accVoucher.findMany({
    where: { yearId },
    select: { id: true, number: true, date: true, source: true, createdAt: true, status: true, description: true },
  });
  const fixed = lock ? rows.filter((r) => r.date <= lock) : [];
  const movable = (lock ? rows.filter((r) => r.date > lock) : rows).sort(
    (a, b) => a.date.getTime() - b.date.getTime() || rank(a.source) - rank(b.source) || a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number,
  );
  const start = fixed.reduce((m, r) => Math.max(m, r.number), 0) + 1;
  const changes = movable.map((r, i) => ({ row: r, to: start + i })).filter((c) => c.row.number !== c.to);
  return { year, lock, rows, fixed, movable, start, changes };
}

export async function renumberPreview(db: Db, yearId: string) {
  const p = await plan(db, yearId);
  // داخل بازه‌ی قفل: نامرتب‌ها و شماره‌هایی که خالی می‌مانند (شماره‌ی تازه باید بعد از همه‌ی قفل‌شده‌ها باشد)
  let lockedOutOfOrder = 0;
  let maxDate = 0;
  for (const r of [...p.fixed].sort((x, y) => x.number - y.number)) {
    if (r.date.getTime() < maxDate) lockedOutOfOrder++;
    maxDate = Math.max(maxDate, r.date.getTime());
  }
  const holes = p.start - 1 - p.fixed.length;
  const runs = await db.accRenumberRun.findMany({ where: { yearId }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, keptUntil: true, startFrom: true, changed: true, byName: true, createdAt: true } });
  return {
    year: { id: p.year.id, title: p.year.title, status: p.year.status },
    lockDate: p.lock,
    total: p.rows.length,
    fixed: p.fixed.length,
    movable: p.movable.length,
    start: p.start,
    end: p.start + p.movable.length - 1,
    changed: p.changes.length,
    lockedOutOfOrder,
    holes,
    outOfOrder: await outOfOrderCount(db, yearId),
    sample: p.changes.slice(0, 200).map((c) => ({ id: c.row.id, from: c.row.number, to: c.to, date: c.row.date, description: c.row.description, status: c.row.status })),
    runs,
  };
}

export async function renumberVouchers(tx: Tx, yearId: string, actor: Actor) {
  // ثبت‌های هم‌زمان پشت همین قفل می‌مانند (nextNumber همین ردیف را UPSERT می‌کند)
  await tx.$executeRaw`INSERT INTO "AccSequence" ("yearId", "key", "next") VALUES (${yearId}, 'voucher', 1) ON CONFLICT DO NOTHING`;
  await tx.$queryRaw`SELECT "next" FROM "AccSequence" WHERE "yearId" = ${yearId} AND "key" = 'voucher' FOR UPDATE`;
  const p = await plan(tx, yearId);
  if (p.year.status === "CLOSED") throw new AccError(`سال مالی ${p.year.title} بسته شده؛ شماره‌ی اسنادش عوض نمی‌شود`, 409);
  if (!p.changes.length) throw new AccError("شماره‌ی اسناد همین حالا به ترتیب تاریخ است", 409);

  const ids = p.changes.map((c) => c.row.id);
  const nums = p.changes.map((c) => c.to);
  // دو مرحله برای یکتایی (yearId, number): اول منفی، بعد شماره‌ی تازه
  await tx.$executeRaw`UPDATE "AccVoucher" SET "number" = -"number" WHERE "id" = ANY(${ids}::text[])`;
  await tx.$executeRaw`
    UPDATE "AccVoucher" v SET "number" = m.n, "updatedAt" = NOW()
    FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${nums}::int[]) AS n) m
    WHERE v."id" = m.id`;
  // نسخه‌ی شماره در تطبیق بانک
  await tx.$executeRaw`
    UPDATE "AccBankReconItem" i SET "voucherNumber" = m.n
    FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${nums}::int[]) AS n) m
    WHERE i."voucherId" = m.id`;
  // شرح «معکوس سند N — …»
  const newOf = new Map(p.changes.map((c) => [c.row.id, c.to]));
  const oldOf = new Map(p.rows.map((r) => [r.id, r.number]));
  const reversals = await tx.accVoucher.findMany({ where: { yearId, reversalOfId: { in: ids } }, select: { id: true, reversalOfId: true, description: true } });
  for (const r of reversals) {
    // ارقام فارسی یا لاتین — فقط وقتی همان شماره‌ی قبلی مرجع است
    const m = /^معکوس سند ([0-9۰-۹]+) — /.exec(r.description);
    if (m && Number(toLatinDigits(m[1])) === oldOf.get(r.reversalOfId!)) {
      await tx.accVoucher.update({ where: { id: r.id }, data: { description: `معکوس سند ${faNum(newOf.get(r.reversalOfId!)!)} — ${r.description.slice(m[0].length)}` } });
    }
  }
  const max = await tx.accVoucher.aggregate({ where: { yearId }, _max: { number: true } });
  await tx.accSequence.update({ where: { yearId_key: { yearId, key: "voucher" } }, data: { next: (max._max.number ?? 0) + 1 } });
  const run = await tx.accRenumberRun.create({
    data: {
      yearId,
      keptUntil: p.lock,
      startFrom: p.start,
      changed: p.changes.length,
      map: p.changes.map((c) => [c.row.id, c.row.number, c.to]) as unknown as Prisma.InputJsonValue,
      byName: actor.name,
    },
  });
  return { runId: run.id, changed: p.changes.length, start: p.start, title: p.year.title };
}

/** شماره‌های قبلی یک سند در مرتب‌سازی‌ها — صفحه‌ی سند */
export async function previousNumbers(db: Db, voucherId: string, yearId: string) {
  const runs = await db.accRenumberRun.findMany({ where: { yearId }, orderBy: { createdAt: "asc" }, select: { createdAt: true, byName: true, map: true } });
  const out: { at: Date; byName: string; from: number; to: number }[] = [];
  for (const r of runs) {
    const hit = (r.map as [string, number, number][]).find((m) => m[0] === voucherId);
    if (hit) out.push({ at: r.createdAt, byName: r.byName, from: hit[1], to: hit[2] });
  }
  return out;
}

/** جدول قبلی ← تازه‌ی یک اجرا (جستجو با شماره‌ی قبلی) */
export async function runMap(db: Db, runId: string, q?: string | null) {
  const r = await db.accRenumberRun.findUnique({ where: { id: runId } });
  if (!r) throw new AccError("پیدا نشد", 404);
  let map = r.map as [string, number, number][];
  if (q && /^\d+$/.test(q)) map = map.filter((m) => m[1] === Number(q) || m[2] === Number(q));
  return { run: { ...r, map: undefined }, rows: map.slice(0, 500).map(([id, from, to]) => ({ id, from, to })), total: map.length };
}
