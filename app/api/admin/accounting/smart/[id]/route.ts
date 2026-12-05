import { after, NextResponse } from "next/server";
import { serialize } from "@/lib/serialize";
import { requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { actorOf, readJson } from "@/lib/accounting/api";
import { isSmartKind } from "@/lib/accounting/smart/draft";
import {
  approveDoc, changeKind, createSupplierFromDraft, discardDoc, enqueueRead, rematch, restoreDoc, autoKind, rereadDoc, returnDoc,
  saveSmartDraft, smartDocView, submitDoc,
} from "@/lib/accounting/smart/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** مدرک + پیش‌نویس + کنترل‌ها + زمینه‌ی کنترل (مرورگر با هر ویرایش همان کنترل‌ها را دوباره حساب می‌کند) */
export async function GET(_req: Request, { params }: Params) {
  const guard = await requirePermission(["ACC_SMART", "ACC_APPROVE"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    return NextResponse.json(serialize(await smartDocView(id, guard.access)));
  } catch (e) {
    return accErrorResponse(e, "[acc-smart]");
  }
}

/** `{draft}` — ذخیره‌ی پیش‌نویس */
export async function PATCH(req: Request, { params }: Params) {
  const guard = await requirePermission("ACC_SMART");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const b = await readJson<{ draft?: unknown }>(req);
    await saveSmartDraft(id, b.draft, actorOf(guard.access));
    return NextResponse.json(serialize(await smartDocView(id, guard.access)));
  } catch (e) {
    return accErrorResponse(e, "[acc-smart]");
  }
}

type Action = "submit" | "approve" | "return" | "discard" | "restore" | "reread" | "rematch" | "kind" | "createParty";
const APPROVER_ONLY: Action[] = ["approve", "return"];

/** `{action, draft?, note?, kind?}` */
export async function POST(req: Request, { params }: Params) {
  const b = await readJson<{ action?: Action; draft?: unknown; note?: string; kind?: string }>(req).catch(() => ({}) as { action?: Action; draft?: unknown; note?: string; kind?: string });
  const approver = APPROVER_ONLY.includes(b.action as Action);
  const guard = await requirePermission(approver ? "ACC_APPROVE" : "ACC_SMART");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const { id } = await params;
    const actor = actorOf(guard.access);
    let result: Record<string, unknown> = {};
    switch (b.action) {
      case "submit": {
        const r = await submitDoc(id, b.draft ?? null, guard.access, actor);
        result = r;
        if (r.status === "POSTED") {
          await logActivity({ action: "CREATE", entity: "OTHER", entityId: r.resultId, entityTitle: r.label, summary: `ثبت هوشمند: ${r.label} تأیید و ثبت شد` });
        }
        break;
      }
      case "approve": {
        const r = await approveDoc(id, guard.access, actor);
        result = r;
        await logActivity({ action: "CREATE", entity: "OTHER", entityId: r.resultId, entityTitle: r.label, summary: `ثبت هوشمند: تأیید مدیر، ${r.label} ثبت شد` });
        break;
      }
      case "return":
        await returnDoc(id, String(b.note ?? ""), guard.access, actor);
        break;
      case "discard":
        await discardDoc(id, b.note ?? null, actor);
        break;
      case "restore":
        await restoreDoc(id, actor);
        break;
      case "reread":
        await rereadDoc(id, actor);
        after(() => enqueueRead(id));
        break;
      case "rematch":
        await rematch(id, b.draft, actor);
        break;
      case "kind":
        if (b.kind === "AUTO") {
          if ((await autoKind(id, actor)).reread) after(() => enqueueRead(id));
          break;
        }
        if (!isSmartKind(b.kind)) throw new AccError("نوع مدرک نامعتبر است");
        await changeKind(id, b.kind, actor);
        break;
      case "createParty":
        await createSupplierFromDraft(id, b.draft, actor);
        break;
      default:
        throw new AccError("درخواست نامعتبر است");
    }
    return NextResponse.json(serialize({ ok: true, ...result, view: await smartDocView(id, guard.access) }));
  } catch (e) {
    return accErrorResponse(e, "[acc-smart]");
  }
}
