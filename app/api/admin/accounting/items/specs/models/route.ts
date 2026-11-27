import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import { listModelsForSpecs } from "@/lib/accounting/inventory/specs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?q&template&state=all|none|incomplete|complete&page — مدل‌ها با قالب و درصد تکمیل */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const sp = new URL(req.url).searchParams;
  const state = sp.get("state");
  return NextResponse.json(
    await listModelsForSpecs({
      search: sp.get("q"),
      templateId: sp.get("template"),
      state: state === "none" || state === "incomplete" || state === "complete" ? state : "all",
      page: Number(sp.get("page")) || 1,
    }),
  );
}
