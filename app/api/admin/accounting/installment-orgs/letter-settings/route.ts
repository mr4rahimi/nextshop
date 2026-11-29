import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { logActivity } from "@/lib/activity";
import { accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { MANAGE_ORG, orgGuard } from "@/lib/accounting/org-api";
import { DEFAULT_LETTER, getLetterSettings, PLACEHOLDERS, saveLetterSettings } from "@/lib/accounting/org-letters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — تنظیمات نامه‌ی ماهانه (متن پیش‌فرض، امضاکننده، حساب واریز) */
export async function GET() {
  const g = await orgGuard();
  if (!g.ok) return g.res;
  try {
    return NextResponse.json(serialize({ settings: await getLetterSettings(prisma), defaults: DEFAULT_LETTER, placeholders: PLACEHOLDERS, can: g.can }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter-settings]");
  }
}

/** PUT — ذخیره */
export async function PUT(req: Request) {
  const g = await orgGuard(MANAGE_ORG);
  if (!g.ok) return g.res;
  try {
    const body = await readJson<unknown>(req);
    const settings = await prisma.$transaction((tx) => saveLetterSettings(tx, body));
    await logActivity({ action: "UPDATE", entity: "OTHER", entityId: "org-letter", entityTitle: "نامه‌ی اقساط سازمانی", summary: "ویرایش تنظیمات نامه‌ی ماهانه‌ی اقساط" });
    return NextResponse.json(serialize({ ok: true, settings }));
  } catch (e) {
    return accErrorResponse(e, "[acc-org-letter-settings]");
  }
}
