import { after, NextResponse } from "next/server";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf } from "@/lib/accounting/api";
import { faNum } from "@/lib/accounting/money";
import { isSmartKind } from "@/lib/accounting/smart/draft";
import { lowResPages } from "@/lib/accounting/smart/cross";
import { createSmartDoc, enqueueRead, getSmartSettings, listSmartDocs, recoverStuck } from "@/lib/accounting/smart/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ثبت هوشمند — docs/plans/smart-entry.md.
 * GET ?status=OPEN|READY|AWAITING|POSTED|DISCARDED|ALL&q= — صف مدرک‌ها (مدرکِ ماندهِ ری‌استارت دوباره در صف می‌رود).
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_SMART", "ACC_APPROVE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const url = new URL(req.url);
    const stuck = await recoverStuck();
    if (stuck.length) after(() => Promise.all(stuck.map(enqueueRead)));
    const [data, s] = await Promise.all([
      listSmartDocs({ status: url.searchParams.get("status"), q: url.searchParams.get("q"), source: url.searchParams.get("source") }),
      getSmartSettings(),
    ]);
    return NextResponse.json(
      serialize({
        ...data,
        settings: { approval: s.approval, threshold: s.threshold, aiEnabled: s.aiEnabled, model: s.model, crossCheck: s.crossCheck, botEnabled: s.botEnabled },
        can: { upload: can(guard.access, "ACC_SMART"), approve: can(guard.access, "ACC_APPROVE"), settings: can(guard.access, "ACC_SETTINGS"), purchase: can(guard.access, "ACC_PURCHASE") },
      }),
    );
  } catch (e) {
    return accErrorResponse(e, "[acc-smart]");
  }
}

/**
 * POST multipart — یک مدرک: `file` (یک یا چند فایل اصلی، همه یک مدرک)، `page` (عکس JPEG صفحه‌های PDF که
 * مرورگر ساخته، به ترتیب)، `text` (متن لایه‌ی PDF)، `kind` (اختیاری)، `note`.
 */
export async function POST(req: Request) {
  const guard = await requirePermission("ACC_SMART");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const form = await req.formData().catch(() => null);
    if (!form) throw new AccError("درخواست نامعتبر است");
    const isFile = (f: FormDataEntryValue): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f;
    const files = form.getAll("file").filter(isFile);
    const pages = form.getAll("page").filter(isFile);
    if (!files.length) throw new AccError("فایلی انتخاب نشده است");
    if (pages.length > 12) throw new AccError("حداکثر ۱۲ صفحه در هر مدرک");
    const kind = form.get("kind");
    const doc = await createSmartDoc(
      {
        kindHint: isSmartKind(kind) ? kind : null,
        note: String(form.get("note") ?? "").trim() || null,
        files: await Promise.all(files.map(async (f) => ({ name: f.name, size: f.size, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) }))),
        pages: await Promise.all(pages.map(async (p) => Buffer.from(await p.arrayBuffer()))),
        text: String(form.get("text") ?? "").slice(0, 60_000) || null,
      },
      actorOf(guard.access),
    );
    after(() => enqueueRead(doc.id));
    await logActivity({
      action: "UPLOAD",
      entity: "OTHER",
      entityId: doc.id,
      entityTitle: `ثبت هوشمند ${doc.number}`,
      summary: `آپلود مدرک ${faNum(doc.number)} برای ثبت هوشمند: ${files.map((f) => f.name).join("، ")}`,
    });
    // عکس کم‌وضوح: همین حالا بگوییم تا اگر می‌شود عکس بهتری بفرستد
    const low = lowResPages(Array.isArray(doc.pages) ? (doc.pages as unknown as { w: number; h: number }[]) : []);
    return NextResponse.json(serialize({ ok: true, id: doc.id, number: doc.number, lowRes: low.length > 0 }));
  } catch (e) {
    return accErrorResponse(e, "[acc-smart]");
  }
}
