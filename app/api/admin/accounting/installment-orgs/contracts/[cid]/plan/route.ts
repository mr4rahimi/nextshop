import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { parseDay } from "@/lib/accounting/dates";
import { faNum } from "@/lib/accounting/money";
import { orgGuard } from "@/lib/accounting/org-api";
import { confirmPlan, replanContract } from "@/lib/accounting/org-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { action: "preview" | "replan" | "confirm", months, firstDue?, reason? } — docs/plans/org-installments.md بخش ۹.۱
 * قسط‌بندی دوباره‌ی مانده‌ی باز یک قرارداد (تعداد دلخواه، سررسید اول دلخواه) یا تأیید همین جدول («منتظر قسط‌بندی» برداشته شود).
 */
export async function POST(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  const g = await orgGuard(["ACC_SALES", "ACC_TREASURY", "ACC_SETTINGS", "ACC_POS_MANAGE"]);
  if (!g.ok) return g.res;
  try {
    const { cid } = await params;
    const b = await readJson<{ action?: string; months?: unknown; firstDue?: string; reason?: string }>(req);
    const actor = actorOf(g.access);
    if (b.action === "confirm") {
      const c = await prisma.$transaction((tx) => confirmPlan(tx, cid, actor));
      return NextResponse.json(serialize({ ok: true, contract: c }));
    }
    if (b.action !== "preview" && b.action !== "replan") throw new AccError("کار نامعتبر است");
    const dry = b.action === "preview";
    const input = { months: Number(b.months), firstDue: parseDay(b.firstDue), reason: b.reason ?? null };
    // پیش‌نمایش هم در تراکنش (قفل خواندنی) ولی چیزی نمی‌نویسد
    const r = await prisma.$transaction((tx) => replanContract(tx, cid, input, actor, dry), { timeout: 60_000 });
    if (!dry) {
      await logActivity({ action: "UPDATE", entity: "OTHER", entityId: cid, entityTitle: `قرارداد اقساط ${r.contract.number}`, summary: `قسط‌بندی دوباره‌ی قرارداد ${faNum(r.contract.number)} — ${r.contract.customerName}: ${faNum(input.months)} قسط` });
    }
    return NextResponse.json(serialize({ ok: true, preview: { pool: r.pool, keep: r.keep, rows: r.rows, before: r.before, after: r.after, last: r.last } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-plan]");
  }
}
