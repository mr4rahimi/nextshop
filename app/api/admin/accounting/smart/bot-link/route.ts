import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import { managerLink } from "@/lib/accounting/smart/bot-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** لینک امضاشده‌ی اتصال همین مدیر به ربات بله برای تأیید مدرک‌ها (۲۴ ساعت) — docs/plans/smart-entry.md */
export async function POST() {
  const guard = await requirePermission("ACC_APPROVE");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const r = await managerLink(guard.access.userId);
  return NextResponse.json(r.error ? { ok: false, error: r.error } : { ok: true, link: r.link });
}
