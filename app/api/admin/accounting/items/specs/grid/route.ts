import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import { accErrorResponse, AccError } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { gridView, saveGrid, type GridSaveRow } from "@/lib/accounting/inventory/specs-bulk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET ?template&group&q&untemplated=1&incomplete=1 — ویرایشگر جدولی (docs/plans/item-specs.md بخش ۹) */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const sp = new URL(req.url).searchParams;
    const templateId = sp.get("template");
    if (!templateId) throw new AccError("قالب را انتخاب کنید");
    return NextResponse.json(
      await gridView({ templateId, groupId: sp.get("group"), search: sp.get("q"), untemplated: sp.get("untemplated") === "1", incomplete: sp.get("incomplete") === "1" }),
    );
  } catch (e) {
    return accErrorResponse(e, "[acc-specs-grid]");
  }
}

/** PUT {templateId, rows: [{modelId, values}]} — همه یا هیچ؛ خطاها با مدل و مشخصه */
export async function PUT(req: Request) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ templateId?: string; rows?: GridSaveRow[] }>(req);
    if (!b.templateId) throw new AccError("قالب را انتخاب کنید");
    const r = await saveGrid(b.templateId, Array.isArray(b.rows) ? b.rows : []);
    return NextResponse.json(r, { status: r.ok ? 200 : 422 });
  } catch (e) {
    return accErrorResponse(e, "[acc-specs-grid]");
  }
}
