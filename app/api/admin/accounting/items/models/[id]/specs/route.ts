import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { can, requirePermission } from "@/lib/permissions";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { getModelSpecs, saveModelSpecs } from "@/lib/accounting/inventory/specs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET [?template=] — مشخصات مدل؛ با `template` پیش‌نمایش قالب دیگر پیش از ذخیره */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const sp = new URL(req.url).searchParams;
    const data = await getModelSpecs(id, sp.has("template") ? { templateId: sp.get("template") || null } : {});
    return NextResponse.json({ ...data, can: { manage: can(guard.access, "ACC_INVENTORY") } });
  } catch (e) {
    return accErrorResponse(e, "[acc-model-specs]");
  }
}

/** PUT {templateId, values: {fieldId: value}} — ذخیره و انتشار به محصول سایت */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson(req);
    const r = await prisma.$transaction((tx) => saveModelSpecs(tx, id, b), { timeout: 30_000 });
    return NextResponse.json({ ok: true, ...r, specs: await getModelSpecs(id) });
  } catch (e) {
    return accErrorResponse(e, "[acc-model-specs]");
  }
}
