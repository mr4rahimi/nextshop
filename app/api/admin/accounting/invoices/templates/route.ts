import { NextResponse } from "next/server";
import type { AccInvoiceType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { bodyFromInvoice, listTemplates, saveTemplate, templateForForm } from "@/lib/accounting/invoices/recurring";
import { assertWrite, RECUR_VIEW, visibleTypes, writableTypes } from "@/lib/accounting/invoices/recurring-access";
import type { InvoiceBody } from "@/lib/accounting/invoices/query";
import { INVOICE_TYPE_LABELS } from "@/lib/accounting/invoices/calc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * قالب فاکتور — webhesab-parity.md بخش ۳۵
 * GET ?type=        فهرست (نوع‌هایی که کاربر می‌بیند)
 * GET ?id=          قالب برای پر کردن فرم
 * POST {name, type, partyId?, body} یا {name, fromInvoiceId}
 */
export async function GET(req: Request) {
  const guard = await requirePermission(RECUR_VIEW);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const u = new URL(req.url);
    const visible = visibleTypes(guard.access);
    const id = u.searchParams.get("id");
    if (id) {
      const t = await templateForForm(prisma, id);
      if (!t || !visible.includes(t.template.type)) throw new AccError("قالب پیدا نشد", 404);
      return NextResponse.json(serialize(t));
    }
    const type = u.searchParams.get("type") as AccInvoiceType | null;
    const types = type ? visible.filter((t) => t === type) : visible;
    return NextResponse.json(serialize({ items: await listTemplates(prisma, types), canWrite: writableTypes(guard.access) }));
  } catch (e) {
    return accErrorResponse(e, "[acc-inv-templates]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission(["ACC_SALES", "ACC_PURCHASE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ name?: string; type?: string; partyId?: string | null; body?: InvoiceBody; fromInvoiceId?: string }>(req);
    const t = await prisma.$transaction(async (tx) => {
      if (b.fromInvoiceId) {
        const src = await bodyFromInvoice(tx, b.fromInvoiceId);
        assertWrite(guard.access, src.type);
        return saveTemplate(tx, null, { name: b.name, type: src.type, partyId: src.partyId, body: src.body }, actorOf(guard.access));
      }
      assertWrite(guard.access, String(b.type) as AccInvoiceType);
      return saveTemplate(tx, null, b, actorOf(guard.access));
    });
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: t.id, entityTitle: `قالب فاکتور ${t.name}`, summary: `قالب ${INVOICE_TYPE_LABELS[t.type]} «${t.name}» با ${t.lineCount} ردیف` });
    return NextResponse.json(serialize({ ok: true, id: t.id, name: t.name }));
  } catch (e) {
    return accErrorResponse(e, "[acc-inv-templates]");
  }
}
