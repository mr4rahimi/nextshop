import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { getSmartSettings } from "@/lib/accounting/smart/service";
import { normalizeSmartSettings, SMART_APPROVAL_LABELS, SMART_MODELS } from "@/lib/accounting/smart/settings";
import { getAiSettingsForClient } from "@/lib/ai/settings";
import { toLatinDigits } from "@/lib/accounting/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** تنظیمات ثبت هوشمند — docs/plans/smart-entry.md تصمیم ۳ */
export async function GET() {
  const guard = await requirePermission(["ACC_SETTINGS", "ACC_SMART", "ACC_APPROVE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const [s, ai] = await Promise.all([getSmartSettings(), getAiSettingsForClient()]);
  return NextResponse.json(serialize({ settings: s, models: SMART_MODELS, approvals: SMART_APPROVAL_LABELS, aiKey: ai.keySource !== "none" }));
}

export async function PATCH(req: Request) {
  const guard = await requirePermission("ACC_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<Record<string, unknown>>(req);
    const cur = await getSmartSettings();
    const threshold = "threshold" in b ? toLatinDigits(String(b.threshold ?? "0")).replace(/\D/g, "") || "0" : cur.threshold;
    const next = normalizeSmartSettings({ ...cur, ...b, threshold });
    await prisma.accSettings.upsert({
      where: { id: "singleton" },
      update: { smartEntry: next as unknown as Prisma.InputJsonValue },
      create: { id: "singleton", smartEntry: next as unknown as Prisma.InputJsonValue },
    });
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: "smart-entry", entityTitle: "تنظیمات ثبت هوشمند", summary: `ثبت هوشمند: ${SMART_APPROVAL_LABELS[next.approval]}` });
    return NextResponse.json(serialize({ ok: true, settings: next }));
  } catch (e) {
    return accErrorResponse(e, "[acc-smart-settings]");
  }
}
