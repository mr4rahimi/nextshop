import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { applyShopStockSync, shopStockPreview } from "@/lib/accounting/inventory/shop-sync";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * یکسان‌سازی موجودی سایت با حسابداری — docs/plans/inventory-items.md بخش ۱۷.
 * GET  پیش‌نمایش اختلاف‌ها
 * POST { keys?: string[] } — یکسان‌سازی ردیف‌های انتخاب‌شده (خالی = همه) و ارسال به بازارگاه‌ها
 */
export async function GET() {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const preview = await shopStockPreview();
    return NextResponse.json(serialize({ ...preview, can: { manage: can(guard.access, "ACC_INVENTORY") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-shop-sync]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ keys?: unknown }>(req);
    const keys = Array.isArray(b.keys) ? b.keys.map(String) : null;
    const result = await prisma.$transaction((tx) => applyShopStockSync(tx, keys), { timeout: 300_000 });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return accErrorResponse(e, "[acc-shop-sync]");
  }
}
