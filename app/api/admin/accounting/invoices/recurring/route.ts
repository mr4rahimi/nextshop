import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";
import { listRecurring, listTemplates, RECUR_TYPES, runRecurring, saveRecurring, type RecurringBody } from "@/lib/accounting/invoices/recurring";
import { assertWrite, RECUR_VIEW, visibleTypes, writableTypes } from "@/lib/accounting/invoices/recurring-access";
import { todayKey } from "@/lib/accounting/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * فاکتور مکرر — webhesab-parity.md بخش ۳۵
 * GET                      فهرست + قالب‌های فروش/خرید برای فرم
 * POST {…}                 تازه
 * POST {action: "runDue"}  صدور همه‌ی موعدرسیده‌هایی که کاربر اجازه‌ی نوعشان را دارد (هر کدام تراکنش خودش)
 */
export async function GET() {
  const guard = await requirePermission(RECUR_VIEW);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const types = visibleTypes(guard.access).filter((t) => RECUR_TYPES.includes(t));
    const [items, templates] = await Promise.all([listRecurring(prisma, types), listTemplates(prisma, types)]);
    return NextResponse.json(serialize({ items, templates, canWrite: writableTypes(guard.access).filter((t) => RECUR_TYPES.includes(t)), today: todayKey() }));
  } catch (e) {
    return accErrorResponse(e, "[acc-recurring]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<RecurringBody & { action?: string }>(req);
    const actor = actorOf(guard.access);
    if (b.action === "runDue") {
      const types = writableTypes(guard.access).filter((t) => RECUR_TYPES.includes(t));
      const due = await prisma.accRecurringInvoice.findMany({
        where: { isActive: true, nextDate: { lte: todayKey() }, template: { type: { in: types } } },
        orderBy: { nextDate: "asc" },
        select: { id: true, title: true },
      });
      const results: { id: string; title: string; count: number; batchId: string | null; error?: string }[] = [];
      for (const r of due) {
        try {
          const out = await prisma.$transaction((tx) => runRecurring(tx, r.id, actor), { timeout: 300_000 });
          results.push({ id: r.id, title: r.title, count: out.invoices.length, batchId: out.batchId });
        } catch (e) {
          if (!(e instanceof AccError)) throw e;
          await prisma.accRecurringInvoice.update({ where: { id: r.id }, data: { lastError: e.message.slice(0, 500), lastRunAt: new Date() } });
          results.push({ id: r.id, title: r.title, count: 0, batchId: null, error: e.message });
        }
      }
      const total = results.reduce((s, r) => s + r.count, 0);
      if (total) await logActivity({ action: "CREATE", entity: "OTHER", entityTitle: "فاکتور مکرر", summary: `صدور موعدرسیده‌های فاکتور مکرر: ${faNum(total)} فاکتور از ${results.map((r) => r.title).join("، ").slice(0, 300)}` });
      return NextResponse.json(serialize({ ok: true, results, total }));
    }
    const r = await prisma.$transaction(async (tx) => {
      const t = typeof b.templateId === "string" ? await tx.accInvoiceTemplate.findUnique({ where: { id: b.templateId }, select: { type: true } }) : null;
      if (t) assertWrite(guard.access, t.type);
      return saveRecurring(tx, null, b, actor);
    });
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: r.id, entityTitle: `فاکتور مکرر ${r.title}`, summary: `فاکتور مکرر «${r.title}»` });
    return NextResponse.json(serialize({ ok: true, id: r.id }));
  } catch (e) {
    return accErrorResponse(e, "[acc-recurring]");
  }
}
