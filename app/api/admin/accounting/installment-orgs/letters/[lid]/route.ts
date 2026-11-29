import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { parseDay } from "@/lib/accounting/dates";
import { LETTER_ORG, orgGuard } from "@/lib/accounting/org-api";
import { letterView, updateLetter, voidLetter } from "@/lib/accounting/org-letters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ lid: string }> };

/** GET — نامه برای چاپ و ویرایش (با سربرگ و امضا) */
export async function GET(_req: Request, { params }: P) {
  const g = await orgGuard();
  if (!g.ok) return g.res;
  try {
    const { lid } = await params;
    return NextResponse.json(serialize(await letterView(prisma, lid)));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter]");
  }
}

/** PATCH { recipient, subject, body, closing, date, refresh } — ویرایش متن؛ refresh = جدول از وضع امروز */
export async function PATCH(req: Request, { params }: P) {
  const g = await orgGuard(LETTER_ORG);
  if (!g.ok) return g.res;
  try {
    const { lid } = await params;
    const b = await readJson<{ recipient?: string; subject?: string; body?: string; closing?: string; date?: string; refresh?: boolean }>(req);
    const l = await prisma.$transaction((tx) => updateLetter(tx, lid, { ...b, date: b.date ? parseDay(b.date) : null, refresh: !!b.refresh }));
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: l.id, entityTitle: `نامه‌ی اقساط ${l.number}`, summary: b.refresh ? "به‌روزرسانی جدول نامه‌ی اقساط" : "ویرایش متن نامه‌ی اقساط" });
    return NextResponse.json(serialize({ ok: true, letter: l }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter]");
  }
}

/** POST — ابطال نامه */
export async function POST(_req: Request, { params }: P) {
  const g = await orgGuard(LETTER_ORG);
  if (!g.ok) return g.res;
  try {
    const { lid } = await params;
    const l = await prisma.$transaction((tx) => voidLetter(tx, lid));
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: l.id, entityTitle: `نامه‌ی اقساط ${l.number}`, summary: "ابطال نامه‌ی اقساط" });
    return NextResponse.json(serialize({ ok: true }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter]");
  }
}
