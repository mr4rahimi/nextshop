import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { commitLegacy, legacyKeys, planLegacy, type LegacyInput } from "@/lib/accounting/inventory/specs-bulk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET — کلیدهای مشخصه‌ی نرم‌افزار قبلی روی مدل‌ها با پیشنهاد نگاشت (docs/plans/item-specs.md بخش ۹) */
export async function GET() {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  return NextResponse.json({ keys: await legacyKeys() });
}

/** POST {mode: plan|commit, templateId, map, groupId?, addOptions?} */
export async function POST(req: Request) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<LegacyInput & { mode?: string }>(req);
    const input: LegacyInput = { templateId: String(b.templateId ?? ""), map: b.map && typeof b.map === "object" ? b.map : {}, groupId: b.groupId || null, addOptions: b.addOptions === true };
    return NextResponse.json(b.mode === "commit" ? { ok: true, done: await commitLegacy(input) } : { ok: true, plan: await planLegacy(input) });
  } catch (e) {
    return accErrorResponse(e, "[acc-specs-legacy]");
  }
}
