import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { can, requirePermission } from "@/lib/permissions";
import { accErrorResponse, AccError } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { listGroups, listAxes } from "@/lib/accounting/inventory/catalog";
import {
  APPAREL_PRESETS,
  deleteField,
  deleteTemplate,
  FIELD_TYPE_LABELS,
  installPresets,
  listSpecLibrary,
  republishTemplate,
  saveField,
  saveTemplate,
} from "@/lib/accounting/inventory/specs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** کتابخانه‌ی مشخصه‌ها و قالب‌ها — docs/plans/item-specs.md */
export async function GET() {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const [lib, groups, axes] = await Promise.all([listSpecLibrary(), listGroups(), listAxes()]);
  const existing = new Set(lib.templates.map((t) => t.name));
  return NextResponse.json({
    ...lib,
    groups: groups.map((g) => ({ id: g.id, path: g.path })),
    axes: axes.map((a) => ({ id: a.id, name: a.name, values: a.values.length })),
    presets: APPAREL_PRESETS.map((p) => ({ key: p.key, name: p.name, axes: p.axes, fields: p.rows.length, installed: existing.has(p.name) })),
    typeLabels: FIELD_TYPE_LABELS,
    can: { manage: can(guard.access, "ACC_INVENTORY") },
  });
}

/** POST {kind: field|template|presets|republish, id?, …} */
export async function POST(req: Request) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<Record<string, unknown>>(req);
    const id = typeof b.id === "string" && b.id ? b.id : null;
    switch (b.kind) {
      case "field": {
        const f = await prisma.$transaction((tx) => saveField(tx, id, b));
        // نوع دیده‌شدن عوض شد ← جدول و فیلتر سایت مدل‌های محصول‌دار همان قالب‌ها
        if (id) await republishTemplate(null);
        return NextResponse.json({ ok: true, item: f });
      }
      case "template": {
        const t = await prisma.$transaction((tx) => saveTemplate(tx, id, b));
        if (id) await republishTemplate(t.id);
        return NextResponse.json({ ok: true, item: t });
      }
      case "presets": {
        const keys = Array.isArray(b.keys) ? b.keys.filter((k): k is string => typeof k === "string") : [];
        return NextResponse.json({ ok: true, ...(await prisma.$transaction((tx) => installPresets(tx, keys), { timeout: 60_000 })) });
      }
      case "republish":
        return NextResponse.json({ ok: true, ...(await republishTemplate(id)) });
      default:
        throw new AccError("درخواست نامعتبر");
    }
  } catch (e) {
    return accErrorResponse(e, "[acc-specs]");
  }
}

/** DELETE ?kind=field|template&id= */
export async function DELETE(req: Request) {
  const guard = await requirePermission("ACC_INVENTORY");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id") ?? "";
    const kind = url.searchParams.get("kind");
    if (kind === "field") await prisma.$transaction((tx) => deleteField(tx, id));
    else if (kind === "template") await prisma.$transaction((tx) => deleteTemplate(tx, id));
    else throw new AccError("درخواست نامعتبر");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-specs]");
  }
}
