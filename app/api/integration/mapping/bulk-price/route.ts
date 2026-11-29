import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { getStaffAccess } from "@/lib/permissions";
import {
  applyBulk,
  listRuns,
  previewBulk,
  pushRunItems,
  revertRun,
  runItems,
  validateChange,
  type BulkChange,
  type BulkScope,
} from "@/lib/integration/core/bulk-price";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * افزایش گروهی قیمت پایه‌ی نگاشت‌ها — docs/integrations/bulk-price.md
 *
 * GET               ← تاریخچه + دسته‌ها و برندها برای فیلتر
 * GET ?runId=       ← ردیف‌های یک اجرا
 * POST { action: "preview" | "apply", scope, change, excludeIds?, label? }
 * POST { action: "push", runId, ids }   ← یک دسته (تا ۲۵) ارسال به پلتفرم‌ها
 * POST { action: "revert", runId }
 */
export async function GET(req: NextRequest) {
  const runId = req.nextUrl.searchParams.get("runId");
  if (runId) return NextResponse.json(serialize({ items: await runItems(runId) }));

  const [runs, categories, brands] = await Promise.all([
    listRuns(),
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, title: true, parentId: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
    prisma.brand.findMany({ where: { isActive: true }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
  ]);
  return NextResponse.json(serialize({ runs, categories, brands }));
}

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as {
    action?: string;
    scope?: BulkScope;
    change?: BulkChange;
    excludeIds?: string[];
    label?: string;
    runId?: string;
    ids?: string[];
  };

  try {
    if (b.action === "push") {
      if (!b.runId || !Array.isArray(b.ids)) return NextResponse.json({ error: "داده ناقص است" }, { status: 400 });
      return NextResponse.json(await pushRunItems(b.runId, b.ids));
    }

    if (b.action === "revert") {
      if (!b.runId) return NextResponse.json({ error: "اجرا مشخص نیست" }, { status: 400 });
      const who = (await getStaffAccess())?.name ?? "مدیر";
      return NextResponse.json(await revertRun(b.runId, who));
    }

    if (b.action === "preview" || b.action === "apply") {
      const scope = b.scope;
      if (!scope || !["all", "filter", "pick"].includes(scope.kind)) {
        return NextResponse.json({ error: "محدوده را انتخاب کنید" }, { status: 400 });
      }
      const change = { mode: b.change?.mode, value: Number(b.change?.value), roundTo: b.change?.roundTo ? Number(b.change.roundTo) : null } as BulkChange;
      const bad = validateChange(change);
      if (bad) return NextResponse.json({ error: bad }, { status: 400 });

      if (b.action === "preview") return NextResponse.json(serialize(await previewBulk(scope, change)));

      const who = (await getStaffAccess())?.name ?? "مدیر";
      const r = await applyBulk(scope, change, { excludeIds: b.excludeIds, byName: who, label: (b.label ?? "").slice(0, 200) || "همه‌ی نگاشت‌ها" });
      return NextResponse.json(r);
    }

    return NextResponse.json({ error: "عملیات نامعتبر" }, { status: 400 });
  } catch (e) {
    console.error("[bulk-price]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "انجام نشد" }, { status: 400 });
  }
}
