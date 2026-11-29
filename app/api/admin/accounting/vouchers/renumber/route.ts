import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";
import { currentYear } from "@/lib/accounting/ledger/fiscal-year";
import { renumberPreview, renumberVouchers, runMap } from "@/lib/accounting/ledger/renumber";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * مرتب‌سازی شماره‌ی اسناد — webhesab-parity.md بخش ۳۷
 * GET ?yearId=       پیش‌نمایش (پیش‌فرض سال جاری) + سال‌ها
 * GET ?run=&q=       جدول قبلی ← تازه‌ی یک اجرا
 * POST {yearId}      اجرا (ACC_SETTINGS)
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VOUCHER", "ACC_VIEW", "ACC_SETTINGS"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const u = new URL(req.url);
    const run = u.searchParams.get("run");
    if (run) return NextResponse.json(serialize(await runMap(prisma, run, u.searchParams.get("q"))));
    const years = await prisma.accFiscalYear.findMany({ orderBy: { startDate: "desc" }, select: { id: true, title: true, status: true } });
    const yearId = u.searchParams.get("yearId") || (await currentYear())?.id || years[0]?.id;
    if (!yearId) throw new AccError("سال مالی تعریف نشده", 404);
    const preview = await renumberPreview(prisma, yearId);
    return NextResponse.json(serialize({ ...preview, years, can: { run: can(guard.access, "ACC_SETTINGS") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-renumber]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission("ACC_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ yearId?: string }>(req);
    if (!b.yearId) throw new AccError("سال مالی را انتخاب کنید");
    const r = await prisma.$transaction((tx) => renumberVouchers(tx, String(b.yearId), actorOf(guard.access)), { timeout: 300_000 });
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: r.runId, entityTitle: "مرتب‌سازی شماره‌ی اسناد", summary: `مرتب‌سازی شماره‌ی اسناد ${r.title}: ${faNum(r.changed)} سند شماره‌ی تازه گرفت (از ${faNum(r.start)})` });
    return NextResponse.json(serialize({ ok: true, ...r }));
  } catch (e) {
    return accErrorResponse(e, "[acc-renumber]");
  }
}
