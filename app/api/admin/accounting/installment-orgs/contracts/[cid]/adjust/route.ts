import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse, toAmount } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { parseDay } from "@/lib/accounting/dates";
import { orgGuard } from "@/lib/accounting/org-api";
import { adjustSummary, reduceContract } from "@/lib/accounting/org-adjust";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { kind: "RETURN" | "TRANSFER", gross?, reason, date?, personalSchedule?, targetOrgId? }
 * `targetOrgId`: انتقال مانده به سازمان دیگر یا وصل کردن اقساط شخصی به سازمان (بخش ۹.۴)
 * مرجوعی (مبلغ ناخالص برگشت فاکتور) یا انتقال همه‌ی مانده به خود مشتری — docs/plans/org-installments.md بخش ۸
 */
export async function POST(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  const g = await orgGuard(["ACC_SALES", "ACC_TREASURY"]);
  if (!g.ok) return g.res;
  try {
    const { cid } = await params;
    const b = await readJson<{ kind?: string; gross?: unknown; reason?: string; date?: string; personalSchedule?: boolean; targetOrgId?: string }>(req);
    if (b.kind !== "RETURN" && b.kind !== "TRANSFER") throw new AccError("نوع اصلاح را انتخاب کنید");
    const kind = b.kind;
    const r = await prisma.$transaction(
      (tx) =>
        reduceContract(
          tx,
          { contractId: cid, kind, gross: kind === "RETURN" ? toAmount(b.gross, "مبلغ مرجوعی") : undefined, reason: b.reason ?? "", date: parseDay(b.date) ?? undefined, personalSchedule: b.personalSchedule !== false, targetOrgId: kind === "TRANSFER" && typeof b.targetOrgId === "string" && b.targetOrgId ? b.targetOrgId : null },
          actorOf(g.access),
        ),
      { timeout: 60_000 },
    );
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: cid, entityTitle: `قرارداد اقساط ${r.contract.number}`, summary: `${adjustSummary(kind, r.gross, r.contract.number)} — ${r.contract.customerName}: ${b.reason ?? ""}` });
    return NextResponse.json(serialize({ ok: true, adjustment: r.adjustment }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-adjust]");
  }
}
