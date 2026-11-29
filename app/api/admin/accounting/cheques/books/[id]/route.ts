import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { bookDetail, unvoidLeaf, voidLeaves } from "@/lib/accounting/cash/cheque-books";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET — گزارش دسته‌چک: هر برگ با حالتش (webhesab-parity.md بخش ۳۶) */
export async function GET(_req: Request, { params }: Ctx) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_CHEQUE", "ACC_TREASURY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const d = await bookDetail(prisma, id);
    if (!d) throw new AccError("دسته‌چک پیدا نشد", 404);
    return NextResponse.json(serialize({ ...d, can: { manage: can(guard.access, "ACC_CHEQUE") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}

/** POST { action: "void", serial, toSerial?, reason, date? } | { action: "unvoid", serial } */
export async function POST(req: Request, { params }: Ctx) {
  const guard = await requirePermission("ACC_CHEQUE");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson<{ action?: string; serial?: string; toSerial?: string; reason?: string; date?: string }>(req);
    if (b.action === "void") {
      const r = await prisma.$transaction((tx) => voidLeaves(tx, id, b, actorOf(guard.access)));
      await logActivity({ action: "UPDATE", entity: "OTHER", entityId: id, entityTitle: "دسته‌چک", summary: `ابطال ${faNum(r.serials.length)} برگ دسته‌چک (${r.serials.map((s) => faNum(s)).join("، ").slice(0, 200)}): ${b.reason}` });
      return NextResponse.json({ ok: true, count: r.serials.length });
    }
    if (b.action === "unvoid") {
      const s = await prisma.$transaction((tx) => unvoidLeaf(tx, id, b.serial));
      await logActivity({ action: "UPDATE", entity: "OTHER", entityId: id, entityTitle: "دسته‌چک", summary: `برگرداندن ابطال برگ ${faNum(s)} دسته‌چک` });
      return NextResponse.json({ ok: true });
    }
    throw new AccError("کار نامعتبر");
  } catch (e) {
    return accErrorResponse(e, "[acc-chequebook]");
  }
}
