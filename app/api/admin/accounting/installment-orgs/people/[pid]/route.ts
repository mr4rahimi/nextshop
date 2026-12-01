import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { accErrorResponse } from "@/lib/accounting/errors";
import { orgGuard } from "@/lib/accounting/org-api";
import { personInstallments } from "@/lib/accounting/org-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — پرونده‌ی اقساط یک شخص: همه‌ی خریدها قسط به قسط، اقساط فاکتور، و خزانه‌ها برای ثبت دریافت تکی */
export async function GET(_req: Request, { params }: { params: Promise<{ pid: string }> }) {
  const g = await orgGuard();
  if (!g.ok) return g.res;
  try {
    const { pid } = await params;
    const [data, treasuries, orgs] = await Promise.all([
      personInstallments(prisma, pid),
      prisma.accTreasury.findMany({ where: { isActive: true, kind: { in: ["BANK", "CASH"] } }, orderBy: [{ kind: "asc" }, { code: "asc" }], select: { id: true, name: true, kind: true } }),
      prisma.accInstallmentOrg.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }], select: { id: true, name: true, color: true, selfPay: true, isActive: true, months: true, monthsMin: true, monthsMax: true, commissionBp: true } }),
    ]);
    return NextResponse.json(serialize({ ...data, treasuries, orgs, can: g.can }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-person]");
  }
}
