import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";
import { orgGuard } from "@/lib/accounting/org-api";
import { ADJ_LABEL, voidAdjustment } from "@/lib/accounting/org-adjust";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { reason } — ابطال مرجوعی یا انتقال مانده (دستی؛ مرجوعی صندوق با ابطال رسید) */
export async function POST(req: Request, { params }: { params: Promise<{ aid: string }> }) {
  const g = await orgGuard(["ACC_SALES", "ACC_TREASURY"]);
  if (!g.ok) return g.res;
  try {
    const { aid } = await params;
    const b = await readJson<{ reason?: string }>(req);
    const a = await prisma.$transaction((tx) => voidAdjustment(tx, aid, b.reason ?? "", actorOf(g.access)), { timeout: 60_000 });
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: a.id, entityTitle: `اصلاحیه‌ی اقساط ${a.number}`, summary: `ابطال ${ADJ_LABEL[a.kind]} ${faNum(a.number)}: ${b.reason ?? ""}` });
    return NextResponse.json(serialize({ ok: true }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-adjust]");
  }
}
