import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { formatAmount } from "@/lib/accounting/money";
import { payVat, seasonLabel, settleVatSeason, undoVatSeason, vatSeasonStatus, voidVatPayment } from "@/lib/accounting/vat-settlement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * تسویه‌ی فصلی ارزش افزوده و پرداخت به سازمان — webhesab-parity.md بخش ۳۴.۷
 * GET ?jy=&season=   وضعیت فصل، پیش‌نمایش تسویه، بدهی به سازمان، پرداخت‌های اخیر (ACC_REPORTS یا ACC_SETTINGS)
 * POST {action: "settle"|"undo", jy, season, reason?, note?}   (ACC_SETTINGS)
 * POST {action: "pay", date, amount, treasuryId, periodId?, note?} | {action: "void-pay", id, reason}   (ACC_SETTINGS)
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_REPORTS", "ACC_SETTINGS"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const u = new URL(req.url);
    const data = await vatSeasonStatus(prisma, Number(u.searchParams.get("jy")), Number(u.searchParams.get("season")));
    return NextResponse.json(serialize({ ...data, can: { manage: can(guard.access, "ACC_SETTINGS") } }));
  } catch (e) {
    return accErrorResponse(e, "[acc-vat]");
  }
}

export async function POST(req: Request) {
  const guard = await requirePermission("ACC_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const b = await readJson<{ action?: string; jy?: unknown; season?: unknown; reason?: unknown; note?: unknown; id?: unknown; date?: unknown; amount?: unknown; treasuryId?: unknown; periodId?: unknown }>(req);
    const actor = actorOf(guard.access);
    const jy = Number(b.jy);
    const season = Number(b.season);
    const reason = typeof b.reason === "string" ? b.reason : "";
    switch (b.action) {
      case "settle": {
        const p = await prisma.$transaction((tx) => settleVatSeason(tx, jy, season, actor, typeof b.note === "string" ? b.note : null));
        await logActivity({ action: "CREATE", entity: "OTHER", entityId: p.id, entityTitle: "تسویه‌ی ارزش افزوده", summary: `تسویه‌ی ارزش افزوده‌ی ${seasonLabel(jy, season)} — ${p.net >= 0n ? "قابل پرداخت" : "بستانکار"} ${formatAmount(p.net < 0n ? -p.net : p.net)}` });
        return NextResponse.json({ ok: true });
      }
      case "undo": {
        const p = await prisma.$transaction((tx) => undoVatSeason(tx, jy, season, reason, actor));
        await logActivity({ action: "UPDATE", entity: "OTHER", entityId: p.id, entityTitle: "تسویه‌ی ارزش افزوده", summary: `برگرداندن تسویه‌ی ارزش افزوده‌ی ${seasonLabel(jy, season)}: ${reason}` });
        return NextResponse.json({ ok: true });
      }
      case "pay": {
        const p = await prisma.$transaction((tx) => payVat(tx, b, actor));
        await logActivity({ action: "CREATE", entity: "OTHER", entityId: p.id, entityTitle: "پرداخت ارزش افزوده", summary: `پرداخت ارزش افزوده به سازمان ${formatAmount(p.amount)}` });
        return NextResponse.json({ ok: true });
      }
      case "void-pay": {
        await prisma.$transaction((tx) => voidVatPayment(tx, String(b.id ?? ""), reason, actor));
        return NextResponse.json({ ok: true });
      }
    }
    throw new AccError("اقدام نامعتبر است");
  } catch (e) {
    return accErrorResponse(e, "[acc-vat]");
  }
}
