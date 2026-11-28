import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { requirePermission, type StaffAccess } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";
import { runRecurring, saveRecurring, skipRecurring, nextOccurrence, type RecurringBody } from "@/lib/accounting/invoices/recurring";
import { assertWrite } from "@/lib/accounting/invoices/recurring-access";
import type { Prisma } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function own(tx: Prisma.TransactionClient, id: string, access: StaffAccess) {
  const r = await tx.accRecurringInvoice.findUnique({ where: { id }, include: { template: { select: { type: true } } } });
  if (!r) throw new AccError("فاکتور مکرر پیدا نشد", 404);
  assertWrite(access, r.template.type);
  return r;
}

/** PUT {…} — ویرایش؛ موعد بعدی از آخرین دوره‌ی صادرشده دوباره حساب می‌شود */
export async function PUT(req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson<RecurringBody>(req);
    const r = await prisma.$transaction(async (tx) => {
      await own(tx, id, guard.access);
      const t = typeof b.templateId === "string" ? await tx.accInvoiceTemplate.findUnique({ where: { id: b.templateId }, select: { type: true } }) : null;
      if (t) assertWrite(guard.access, t.type);
      return saveRecurring(tx, id, b, actorOf(guard.access));
    });
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: r.id, entityTitle: `فاکتور مکرر ${r.title}`, summary: `ویرایش فاکتور مکرر «${r.title}»` });
    return NextResponse.json(serialize({ ok: true }));
  } catch (e) {
    return accErrorResponse(e, "[acc-recurring]");
  }
}

/** POST {action: "run" | "skip" | "pause" | "resume"} */
export async function POST(req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson<{ action?: string }>(req);
    const actor = actorOf(guard.access);
    if (b.action === "run") {
      const r = await prisma.$transaction((tx) => own(tx, id, guard.access));
      try {
        const out = await prisma.$transaction((tx) => runRecurring(tx, id, actor), { timeout: 300_000 });
        if (out.invoices.length)
          await logActivity({ action: "CREATE", entity: "OTHER", entityId: id, entityTitle: `فاکتور مکرر ${r.title}`, summary: `صدور ${faNum(out.invoices.length)} فاکتور از «${r.title}» (${faNum(out.periods)} دوره)` });
        return NextResponse.json(serialize({ ok: true, ...out }));
      } catch (e) {
        if (e instanceof AccError) await prisma.accRecurringInvoice.update({ where: { id }, data: { lastError: e.message.slice(0, 500), lastRunAt: new Date() } });
        throw e;
      }
    }
    const r = await prisma.$transaction(async (tx) => {
      const cur = await own(tx, id, guard.access);
      if (b.action === "skip") return skipRecurring(tx, id);
      if (b.action === "pause") return tx.accRecurringInvoice.update({ where: { id }, data: { isActive: false } });
      if (b.action === "resume") return tx.accRecurringInvoice.update({ where: { id }, data: { isActive: true, lastError: null, nextDate: nextOccurrence(cur, cur.lastDate) } });
      throw new AccError("کار نامعتبر");
    });
    const label = b.action === "skip" ? "پرش از یک دوره" : b.action === "pause" ? "توقف" : "ادامه";
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: id, entityTitle: `فاکتور مکرر ${r.title}`, summary: `${label} فاکتور مکرر «${r.title}»` });
    return NextResponse.json(serialize({ ok: true }));
  } catch (e) {
    return accErrorResponse(e, "[acc-recurring]");
  }
}

/** DELETE — فاکتورهای ساخته‌شده می‌مانند */
export async function DELETE(_req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const r = await prisma.$transaction(async (tx) => {
      const cur = await own(tx, id, guard.access);
      await tx.accRecurringInvoice.delete({ where: { id } });
      return cur;
    });
    await logActivity({ action: "DELETE", entity: "OTHER", entityId: id, entityTitle: `فاکتور مکرر ${r.title}`, summary: `حذف فاکتور مکرر «${r.title}» (فاکتورهای صادرشده ماندند)` });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-recurring]");
  }
}
