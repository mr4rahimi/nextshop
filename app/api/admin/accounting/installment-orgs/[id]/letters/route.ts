import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { parseDay, todayKey } from "@/lib/accounting/dates";
import { faNum } from "@/lib/accounting/money";
import { LETTER_ORG, orgGuard } from "@/lib/accounting/org-api";
import { periodOf } from "@/lib/accounting/org-installments";
import { createLetter, letterDraft, PLACEHOLDERS } from "@/lib/accounting/org-letters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string }> };

/** GET ?period=1405-09 — پیش‌نویس نامه‌ی ماهانه (متن پرشده + جدول) */
export async function GET(req: Request, { params }: P) {
  const g = await orgGuard();
  if (!g.ok) return g.res;
  try {
    const { id } = await params;
    const period = new URL(req.url).searchParams.get("period") || periodOf(todayKey());
    return NextResponse.json(serialize({ draft: await letterDraft(prisma, id, period), placeholders: PLACEHOLDERS }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter]");
  }
}

/** POST { period, date, recipient, subject, body, closing } — ذخیره‌ی نامه با شماره (اسنپ‌شات جدول) */
export async function POST(req: Request, { params }: P) {
  const g = await orgGuard(LETTER_ORG);
  if (!g.ok) return g.res;
  try {
    const { id } = await params;
    const b = await readJson<{ period?: string; date?: string; recipient?: string; subject?: string; body?: string; closing?: string }>(req);
    const l = await prisma.$transaction((tx) => createLetter(tx, id, { ...b, date: parseDay(b.date) }, actorOf(g.access)), { timeout: 60_000 });
    await logActivity({ action: "CREATE", entity: "OTHER", entityId: l.id, entityTitle: `نامه‌ی اقساط ${l.number}`, summary: `نامه‌ی کسر اقساط ${l.period} — ${faNum(l.people)} نفر` });
    return NextResponse.json(serialize({ ok: true, letter: l }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter]");
  }
}
