import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { deleteTemplate, saveTemplate } from "@/lib/accounting/invoices/recurring";
import { assertWrite } from "@/lib/accounting/invoices/recurring-access";
import type { InvoiceBody } from "@/lib/accounting/invoices/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** PUT {name?, partyId?, body?} — تغییر نام، طرف حساب پیش‌فرض یا اقلام. فاکتورهای ساخته‌شده دست نمی‌خورند */
export async function PUT(req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson<{ name?: string; partyId?: string | null; body?: InvoiceBody }>(req);
    const t = await prisma.$transaction(async (tx) => {
      const cur = await tx.accInvoiceTemplate.findUnique({ where: { id }, select: { type: true } });
      if (!cur) throw new AccError("قالب پیدا نشد", 404);
      assertWrite(guard.access, cur.type);
      return saveTemplate(tx, id, b, actorOf(guard.access));
    });
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: t.id, entityTitle: `قالب فاکتور ${t.name}`, summary: `ویرایش قالب «${t.name}»${b.body ? " و اقلامش" : ""}` });
    return NextResponse.json(serialize({ ok: true, id: t.id, name: t.name }));
  } catch (e) {
    return accErrorResponse(e, "[acc-inv-templates]");
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const t = await prisma.$transaction(async (tx) => {
      const cur = await tx.accInvoiceTemplate.findUnique({ where: { id }, select: { type: true } });
      if (!cur) throw new AccError("قالب پیدا نشد", 404);
      assertWrite(guard.access, cur.type);
      return deleteTemplate(tx, id);
    });
    await logActivity({ action: "DELETE", entity: "OTHER", entityId: t.id, entityTitle: `قالب فاکتور ${t.name}`, summary: `حذف قالب «${t.name}»` });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-inv-templates]");
  }
}
