import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { approvalDetail, decideApproval, listApprovals } from "@/lib/accounting/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** هر کسی که می‌تواند درخواست بدهد درخواست‌های خودش را می‌بیند؛ `ACC_APPROVE` همه را */
const VIEW = ["ACC_APPROVE", "ACC_VOUCHER", "ACC_SALES", "ACC_PURCHASE", "ACC_TREASURY", "ACC_EXPENSE"];

/**
 * تأیید نفر دوم — webhesab-parity.md بخش ۳۴.۸
 * GET ?status=PENDING|DONE   فهرست (تأییدکننده همه، بقیه فقط درخواست‌های خودشان)
 * GET ?id=                   جزئیات با ردیف‌های سند پیشنهادی
 * POST {id, action: "approve"|"reject"|"cancel", note?}
 */
export async function GET(req: Request) {
  const guard = await requirePermission(VIEW);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const u = new URL(req.url);
    const id = u.searchParams.get("id");
    if (id) {
      const d = await approvalDetail(prisma, id);
      if (!can(guard.access, "ACC_APPROVE") && d.approval.requestedById !== guard.access.userId) throw new AccError("درخواست پیدا نشد", 404);
      return NextResponse.json(serialize(d));
    }
    const s = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { approveManualVouchers: true, approveVoids: true } });
    const data = await listApprovals(prisma, guard.access, { status: u.searchParams.get("status") ?? "PENDING" });
    return NextResponse.json(serialize({ ...data, me: guard.access.userId, rules: s }));
  } catch (e) {
    return accErrorResponse(e, "[acc-approvals]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission(VIEW);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ id?: string; action?: string; note?: string }>(req);
    if (b.action !== "approve" && b.action !== "reject" && b.action !== "cancel") throw new AccError("اقدام نامعتبر است");
    const actor = actorOf(guard.access);
    const a = await prisma.$transaction((tx) => decideApproval(tx, String(b.id ?? ""), b.action as "approve", String(b.note ?? ""), actor, guard.access), { timeout: 120_000 });
    const verb = a.status === "APPROVED" ? "تأیید و اجرا" : a.status === "REJECTED" ? "رد" : "پس گرفتن";
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: a.id, entityTitle: `درخواست تأیید ${a.number}`, summary: `${verb} درخواست ${a.number} (${a.requestedByName}): ${a.title}${a.decisionNote ? ` — ${a.decisionNote}` : ""}` });
    return NextResponse.json(serialize({ ok: true, status: a.status, resultId: a.resultId }));
  } catch (e) {
    return accErrorResponse(e, "[acc-approvals]");
  }
}
