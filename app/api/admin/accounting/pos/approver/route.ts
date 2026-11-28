import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { posGuard } from "@/lib/accounting/pos/api";
import { approverList, approverStatus, setApproverPin } from "@/lib/accounting/pos/discount-cap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * رمز تأیید مدیر صندوق — webhesab-parity.md بخش ۳۴.۸
 * GET   وضعیت رمز من، سقف تخفیف، فهرست مدیرانی که رمز دارند (برای پنجره‌ی صندوق)
 * POST {pin}  گذاشتن/عوض کردن رمز خودم (خالی = برداشتن) — فقط ACC_POS_MANAGE
 */
export async function GET() {
  const g = await posGuard();
  if (!g.ok) return g.res;
  try {
    const [status, approvers] = await Promise.all([approverStatus(prisma, g.access), approverList(prisma)]);
    return NextResponse.json(serialize({ ...status, approvers }));
  } catch (e) {
    return accErrorResponse(e, "[acc-pos-approver]");
  }
}

export async function POST(req: Request) {
  const g = await posGuard();
  if (!g.ok) return g.res;
  try {
    const b = await readJson<{ pin?: unknown }>(req);
    await prisma.$transaction((tx) => setApproverPin(tx, g.access, b.pin));
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: g.access.userId, entityTitle: "رمز تأیید صندوق", summary: `${g.access.name} رمز تأیید صندوق را ${String(b.pin ?? "").trim() ? "گذاشت/عوض کرد" : "برداشت"}` });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-pos-approver]");
  }
}
