import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { createParty, partyWhere, type PartyInput, type PartyRole } from "@/lib/accounting/parties";
import { balancesBy, PARTY_BALANCE } from "@/lib/accounting/ledger/balances";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROLES: PartyRole[] = ["customer", "supplier", "employee", "marketplace"];

/**
 * GET ?q&role&balance=debtor|creditor&inactive=1&take — فهرست اشخاص با مانده.
 * `picker=1`: فقط شناسه، نام، کد و مانده — برای انتخابگر فرم‌ها.
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_PARTY_MANAGE", "ACC_VOUCHER", "ACC_SALES", "ACC_PURCHASE", "ACC_TREASURY", "ACC_CHEQUE", "ACC_EXPENSE", "ACC_POS", "ACC_POS_MANAGE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const url = new URL(req.url);
  const roleParam = url.searchParams.get("role") as PartyRole | null;
  const role = roleParam && ROLES.includes(roleParam) ? roleParam : null;
  // «اقساطی»: کسانی که خرید اقساطی باز دارند (org-installments.md بخش ۹.۵)
  const installment = url.searchParams.get("role") === "installment";
  const take = Math.min(Number(url.searchParams.get("take")) || 100, 300);
  const balanceFilter = url.searchParams.get("balance");
  const baseWhere = partyWhere(url.searchParams.get("q"), role, url.searchParams.get("inactive") === "1");
  const where = installment
    ? { AND: [baseWhere, { id: { in: (await prisma.accOrgContract.findMany({ where: { status: "ACTIVE" }, distinct: ["partyId"], select: { partyId: true } })).map((c) => c.partyId) } }] }
    : baseWhere;

  const [parties, total, bal] = await Promise.all([
    prisma.accParty.findMany({ where, orderBy: [{ name: "asc" }], take: balanceFilter ? 2000 : take }),
    prisma.accParty.count({ where }),
    balancesBy(prisma, "partyId", PARTY_BALANCE),
  ]);

  let rows = parties.map((p) => ({ ...p, balance: bal.get(p.id)?.balance ?? 0n }));
  if (balanceFilter === "debtor") rows = rows.filter((r) => r.balance > 0n).sort((a, b) => (b.balance > a.balance ? 1 : -1));
  if (balanceFilter === "creditor") rows = rows.filter((r) => r.balance < 0n).sort((a, b) => (a.balance > b.balance ? 1 : -1));
  rows = rows.slice(0, take);
  // سازمان(های) اقساط هر شخص — نشان کنار نام
  const orgRows = rows.length
    ? await prisma.accOrgContract.findMany({ where: { partyId: { in: rows.map((r) => r.id) }, status: "ACTIVE" }, distinct: ["partyId", "orgId"], select: { partyId: true, org: { select: { id: true, name: true, color: true } } } })
    : [];
  const orgsOf = new Map<string, { id: string; name: string; color: string | null }[]>();
  for (const o of orgRows) orgsOf.set(o.partyId, [...(orgsOf.get(o.partyId) ?? []), o.org]);
  const out = rows.map((r) => ({ ...r, installOrgs: orgsOf.get(r.id) ?? [] }));

  // جمع طلب و بدهی کل — بالای صفحه
  let receivable = 0n;
  let payable = 0n;
  for (const b of bal.values()) {
    if (b.balance > 0n) receivable += b.balance;
    else payable -= b.balance;
  }

  return NextResponse.json(
    serialize({
      parties: out,
      total,
      summary: { receivable, payable },
      can: { manage: can(guard.access, "ACC_PARTY_MANAGE") },
    }),
  );
}

export async function POST(req: Request) {
  const guard = await requirePermission(["ACC_PARTY_MANAGE", "ACC_SALES", "ACC_PURCHASE", "ACC_TREASURY", "ACC_EXPENSE", "ACC_POS", "ACC_POS_MANAGE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const body = await readJson<PartyInput>(req);
    const party = await prisma.$transaction((tx) => createParty(tx, body));
    return NextResponse.json(serialize({ ok: true, party }));
  } catch (e) {
    return accErrorResponse(e, "[acc-parties]");
  }
}
