import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { deleteChequeBook, listBooks, saveChequeBook, updateChequeBook } from "@/lib/accounting/cash/cheque-books";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — دسته‌چک‌ها با برگ صادر/باطل/سفید، جاافتاده و شماره‌ی بعدی (webhesab-parity.md بخش ۳۶) */
export async function GET() {
  const guard = await requirePermission(["ACC_VIEW", "ACC_CHEQUE", "ACC_TREASURY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const d = await listBooks(prisma);
    return NextResponse.json(serialize({ ...d, can: { manage: can(guard.access, "ACC_CHEQUE") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}

/** POST { treasuryId, fromSerial, toSerial, title?, receivedAt?, note? } */
export async function POST(req: Request) {
  const guard = await requirePermission("ACC_CHEQUE");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<Record<string, unknown>>(req);
    const book = await prisma.$transaction((tx) => saveChequeBook(tx, b, actorOf(guard.access)));
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: book.id, entityTitle: "دسته‌چک", summary: `دسته‌چک ${faNum(book.fromSerial)} تا ${faNum(book.toSerial)}${book.title ? ` (${book.title})` : ""}` });
    return NextResponse.json(serialize({ ok: true, item: book }));
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}

/** PATCH { id, isActive?, title?, note?, receivedAt? } */
export async function PATCH(req: Request) {
  const guard = await requirePermission("ACC_CHEQUE");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ id?: string; isActive?: boolean; title?: string; note?: string; receivedAt?: string }>(req);
    if (!b.id) throw new AccError("دسته‌چک پیدا نشد", 404);
    const { id, ...rest } = b;
    await prisma.$transaction((tx) => updateChequeBook(tx, id, rest));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}

/** DELETE ?id= — فقط دسته‌چکی که هیچ برگش صادر یا باطل نشده */
export async function DELETE(req: Request) {
  const guard = await requirePermission("ACC_CHEQUE");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const book = await prisma.$transaction((tx) => deleteChequeBook(tx, id));
    await logActivity({ action: "DELETE", entity: "OTHER", entityId: book.id, entityTitle: "دسته‌چک", summary: `حذف دسته‌چک ${faNum(book.fromSerial)} تا ${faNum(book.toSerial)}` });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}
