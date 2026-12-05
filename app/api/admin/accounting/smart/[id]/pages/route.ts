import { after, NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { attachPages, enqueueRead } from "@/lib/accounting/smart/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST multipart — عکس صفحه‌های PDF رسیده از ربات بله (`page` به ترتیب، `text` متن لایه) که مرورگر صف ثبت هوشمند
 * ساخته؛ بعدش خواندن شروع می‌شود. docs/plans/smart-entry.md «ربات بله».
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission(["ACC_SMART", "ACC_APPROVE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const form = await req.formData().catch(() => null);
    if (!form) throw new AccError("درخواست نامعتبر است");
    const pages = form.getAll("page").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
    if (!pages.length) throw new AccError("صفحه‌ای نرسید");
    if (pages.length > 12) throw new AccError("حداکثر ۱۲ صفحه در هر مدرک");
    const ok = await attachPages(id, await Promise.all(pages.map(async (p) => Buffer.from(await p.arrayBuffer()))), String(form.get("text") ?? "").slice(0, 60_000) || null);
    if (ok) after(() => enqueueRead(id));
    return NextResponse.json({ ok: true, started: ok });
  } catch (e) {
    return accErrorResponse(e);
  }
}
