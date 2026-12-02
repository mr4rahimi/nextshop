import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/permissions";
import { accErrorResponse, AccError } from "@/lib/accounting/errors";
import { readPage, type PageRef } from "@/lib/accounting/smart/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** عکس صفحه‌ی n مدرک (JPEG) — کنار فرم بازبینی و بندانگشتی صف */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const guard = await requirePermission(["ACC_SMART", "ACC_APPROVE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id, n } = await params;
    const doc = await prisma.accSmartDoc.findUnique({ where: { id }, select: { pages: true } });
    const pages = Array.isArray(doc?.pages) ? (doc.pages as unknown as PageRef[]) : [];
    const p = pages[Number(n) - 1];
    if (!p) throw new AccError("صفحه پیدا نشد", 404);
    const bytes = await readPage(p.path);
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "Content-Type": p.mime ?? "image/jpeg", "Content-Length": String(bytes.length), "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    return accErrorResponse(e, "[acc-smart-page]");
  }
}
