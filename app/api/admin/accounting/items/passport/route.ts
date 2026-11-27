import { NextResponse } from "next/server";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { accErrorResponse } from "@/lib/accounting/errors";
import { passport, resolvePassport, type Passport } from "@/lib/accounting/inventory/passport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** بها، حاشیه و فی خرید بی مجوز «دیدن بهای تمام‌شده» حذف می‌شوند */
function hideCost(p: Passport): Passport {
  return {
    ...p,
    cost: { avg: null, last: null, value: 0n },
    prices: { ...p.prices, marginBp: null },
    purchases: p.purchases.map((x) => ({ ...x, unitPrice: 0n })),
  };
}

/**
 * GET ?q=کد — پیدا کردن (کالا، مدل یا فهرست)؛ ?item= یا ?model= — شناسنامه‌ی کامل.
 * docs/plans/item-specs.md بخش ۴
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY", "ACC_REPORTS"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const sp = new URL(req.url).searchParams;
    const q = sp.get("q");
    let itemId = sp.get("item");
    let modelId = sp.get("model");
    if (q !== null) {
      const hit = await resolvePassport(q);
      if (hit.kind === "list") return NextResponse.json({ hit });
      if (hit.kind === "item") itemId = hit.itemId;
      else modelId = hit.modelId;
    }
    const costs = can(guard.access, "ACC_COST_VIEW");
    const data = await passport({ itemId, modelId });
    return NextResponse.json(
      serialize({ hit: itemId ? { kind: "item", itemId } : { kind: "model", modelId }, passport: costs ? data : hideCost(data), can: { costs, manage: can(guard.access, "ACC_INVENTORY") } }),
    );
  } catch (e) {
    return accErrorResponse(e, "[acc-passport]");
  }
}
