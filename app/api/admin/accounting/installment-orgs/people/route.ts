import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse, toAmount } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { parseDay } from "@/lib/accounting/dates";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { orgGuard } from "@/lib/accounting/org-api";
import { createManualContract, peopleReport } from "@/lib/accounting/org-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?q&orgId&state=open|late|pending|done|all — گزارش اقساط اشخاص (یک سطر هر شخص). docs/plans/org-installments.md بخش ۹.۵ */
export async function GET(req: Request) {
  const g = await orgGuard();
  if (!g.ok) return g.res;
  try {
    const u = new URL(req.url).searchParams;
    const [report, orgs] = await Promise.all([
      peopleReport(prisma, { q: u.get("q"), orgId: u.get("orgId"), state: u.get("state") }),
      prisma.accInstallmentOrg.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }], select: { id: true, name: true, color: true, selfPay: true, isActive: true, months: true, monthsMin: true, monthsMax: true, commissionBp: true } }),
    ]);
    return NextResponse.json(serialize({ ...report, orgs, can: g.can }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-people]");
  }
}

/**
 * POST — قسط‌بندی تازه برای یک شخص (بی صندوق): { partyId, orgId, amount, months, date?, firstDue?, invoiceId?, employeeCode?, letterNo?, note?, pending?, allowCredit? }
 * سازمانی: طلب از شخص به سازمان (سند دریافت اقساطی)؛ شخصی: فقط جدول روی بدهی خود شخص.
 */
export async function POST(req: Request) {
  const g = await orgGuard(["ACC_SALES", "ACC_TREASURY", "ACC_SETTINGS", "ACC_POS_MANAGE"]);
  if (!g.ok) return g.res;
  try {
    const b = await readJson<Record<string, unknown>>(req);
    const s = (k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim() : null);
    const c = await prisma.$transaction(
      (tx) =>
        createManualContract(
          tx,
          {
            partyId: s("partyId") ?? "",
            orgId: s("orgId") ?? "",
            amount: toAmount(b.amount, "مبلغ اقساطی"),
            months: Number(b.months),
            date: parseDay(b.date),
            firstDue: parseDay(b.firstDue),
            invoiceId: s("invoiceId"),
            employeeCode: s("employeeCode"),
            letterNo: s("letterNo"),
            note: s("note"),
            pending: b.pending === true,
            allowCredit: b.allowCredit === true,
          },
          actorOf(g.access),
        ),
      { timeout: 60_000 },
    );
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: c.id, entityTitle: `قرارداد اقساط ${c.number}`, summary: `قسط‌بندی دستی ${formatAmount(c.total)} تومان در ${faNum(c.months)} قسط — ${c.customerName}` });
    return NextResponse.json(serialize({ ok: true, contract: c }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-people]");
  }
}
