import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { posClearingStatus, settlePosClearing } from "@/lib/accounting/cash/pos-clearing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * تطبیق «کارتخوان در راه» — webhesab-parity.md بخش ۳۴.۸
 * GET   هر کارتخوان/درگاه: مانده، روزهای باز با سن و دیرکرد، پیشنهاد واریز از صورت‌حساب بانک، تسویه‌های اخیر
 * POST {treasuryId, toTreasuryId?, date, cleared, received, days?}  ثبت تسویه (انتقال وجه با کارمزد) — ACC_TREASURY
 */
export async function GET() {
  const guard = await requirePermission(["ACC_TREASURY", "ACC_VIEW", "ACC_REPORTS"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    return NextResponse.json(serialize({ ...(await posClearingStatus(prisma)), can: { settle: can(guard.access, "ACC_TREASURY") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-pos-clearing]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission("ACC_TREASURY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<Record<string, unknown>>(req);
    const doc = await prisma.$transaction((tx) => settlePosClearing(tx, b, actorOf(guard.access)), { timeout: 60_000 });
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: doc.id, entityTitle: `انتقال وجه ${doc.number}`, summary: `${doc.description ?? "تسویه‌ی کارتخوان"} — ${formatAmount(doc.total)} (انتقال ${faNum(doc.number)})` });
    return NextResponse.json(serialize({ ok: true, id: doc.id }));
  } catch (e) {
    return accErrorResponse(e, "[acc-pos-clearing]");
  }
}
