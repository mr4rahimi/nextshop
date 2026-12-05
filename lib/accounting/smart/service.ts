/**
 * چرخه‌ی ثبت هوشمند — docs/plans/smart-entry.md «روند کار».
 *
 * آپلود ← صف خواندن (درون پردازه، سقف همزمانی) ← پیش‌نویس ← بازبینی ← [تأیید مدیر] ← ثبت از `saveInvoice`.
 *
 * ⚠️ هر انتقال وضعیت با `updateMany` شرطی (وضعیت قبلی) انجام می‌شود تا دو کلیک یا دو نفر یک مدرک را دو
 *    بار ثبت نکنند؛ `sourceKey = smart:<id>` فاکتور هم سد دوم است.
 * ⚠️ ثبت نهایی پیش از فرستادن برای مدیر یک بار پیش‌اجرا و برگردانده می‌شود (مثل approvals.ts).
 */

import type { AccSmartDoc, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, type StaffAccess } from "@/lib/permissions";
import { getAiSettings } from "@/lib/ai/settings";
import { AccError } from "../errors";
import { faNum, formatAmount } from "../money";
import { addAttachment, listAttachments, type UploadFile } from "../attachments";
import { saveInvoice, type InvoiceInput } from "../invoices/service";
import { createParty } from "../parties";
import type { Actor } from "../ledger/post";
import {
  big, checkDraft, draftAdditions, draftLines, draftTotals, emptyPurchaseDraft, hasRed, isSmartKind, READY_KINDS, sanitizeDraft,
  SMART_KIND_LABELS, type CheckContext, type Flag, type PurchaseDraft, type SmartKind, type SmartStatus,
} from "./draft";
import {
  checkOrgDraft, checkReceiptDraft, emptyReceiptDraft, isMoneyKind, orgTotal, sanitizeOrgDraft, sanitizeReceiptDraft,
  type OrgCheckContext, type OrgDraft, type ReceiptCheckContext, type ReceiptDraft,
} from "./draft-money";
import {
  checkExpenseDraft, checkStatementDraft, expenseTotal, sanitizeExpenseDraft, sanitizeStatementDraft, statementRows,
  type ExpenseCheckContext, type ExpenseDraft, type StatementCheckContext, type StatementDraft,
} from "./draft-docs";
import { buildExpenseDraft, expenseContext, postExpense, rematchExpense } from "./expense";
import { notifyBotSender } from "./bot-notify";
import { withSenderHint } from "./bot";
import { chequeHref, orgHref, partyHref, resultHref, RESULT_TYPE_LABELS } from "./links";
import { buildStatementDraft, postStatement, rematchStatement, statementContext } from "./statement";
import { isImageName, isPdfName, isSheetName, MAX_PAGES, pageDataUrls, savePage, sha256, sheetText, type PageRef } from "./files";
import { buildPurchaseDraft, checkContext, learn, matchLines, matchParty, refNote } from "./match";
import { buildOrgDraft, orgContext, postOrg, recentPeriods, rematchOrg } from "./org";
import { readDocument, type Extracted } from "./read";
import { buildReceiptDraft, postReceipt, receiptContext, rematchReceipt } from "./receipt";
import { crossModelOf, modelShortName, needsManager, normalizeSmartSettings, type SmartSettings } from "./settings";
import { compareExtracted, crossFlags, crossOf, qualityFlags, withSnapshots, lowResPages, type CrossCheck } from "./cross";

type Tx = Prisma.TransactionClient;

export const SMART_DOC_TYPE = "AccSmartDoc";

// ── نوع‌ها ────────────────────────────────────────────────────────────────

type AnyDraft = PurchaseDraft | OrgDraft | ReceiptDraft | ExpenseDraft | StatementDraft;
type AnyContext = CheckContext | OrgCheckContext | ReceiptCheckContext | ExpenseCheckContext | StatementCheckContext;

/** مجوز ثبت هر نوع (علاوه بر `ACC_SMART`) */
const POST_PERM: Partial<Record<SmartKind, { perm: string; label: string }>> = {
  PURCHASE_INVOICE: { perm: "ACC_PURCHASE", label: "فاکتور خرید" },
  ORG_PAYMENTS: { perm: "ACC_TREASURY", label: "خزانه‌داری (دریافت و پرداخت)" },
  RECEIPT: { perm: "ACC_TREASURY", label: "خزانه‌داری (دریافت و پرداخت)" },
  PAYMENT: { perm: "ACC_TREASURY", label: "خزانه‌داری (دریافت و پرداخت)" },
  CHEQUE: { perm: "ACC_TREASURY", label: "خزانه‌داری (دریافت و پرداخت)" },
  EXPENSE: { perm: "ACC_EXPENSE", label: "هزینه‌ها" },
  BANK_STATEMENT: { perm: "ACC_TREASURY", label: "خزانه‌داری (دریافت و پرداخت)" },
};

function sanitizeFor(kind: string | null, raw: unknown): AnyDraft | null {
  if (!raw) return null;
  if (kind === "PURCHASE_INVOICE") return sanitizeDraft(raw);
  if (kind === "ORG_PAYMENTS") return sanitizeOrgDraft(raw);
  // نوع پیش‌نویس همیشه همان نوع مدرک است (دریافت / پرداخت / چک یک قالب دارند)
  if (isMoneyKind(kind)) return sanitizeReceiptDraft({ ...(raw as object), kind });
  if (kind === "EXPENSE") return sanitizeExpenseDraft(raw);
  if (kind === "BANK_STATEMENT") return sanitizeStatementDraft(raw);
  return null;
}

/** پیش‌نویس تازه برای یک نوع از خروجی مدل (یا بی آن: خالی، فایل سازمان از خود اکسل) */
async function buildFor(kind: SmartKind, doc: AccSmartDoc, raw: Extracted | null): Promise<AnyDraft | null> {
  // مدرک ربات: شماره‌ی فرستنده کمک تطبیق طرف حساب
  const x = withSenderHint(raw, kind, doc.senderPhone);
  if (kind === "PURCHASE_INVOICE") {
    if (!x) return emptyPurchaseDraft();
    const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { vatRateBp: true } });
    return buildPurchaseDraft(prisma, x, acc?.vatRateBp ?? 1000);
  }
  if (kind === "ORG_PAYMENTS") return (await buildOrgDraft(prisma, doc, x)).draft;
  if (isMoneyKind(kind)) return x ? buildReceiptDraft(prisma, doc, x, kind) : emptyReceiptDraft(kind);
  if (kind === "EXPENSE") return buildExpenseDraft(prisma, x);
  if (kind === "BANK_STATEMENT") return buildStatementDraft(prisma, x);
  return null;
}

/**
 * `flags` همه‌ی هشدارها؛ `extra` آن‌هایی که مرورگر خودش حساب نمی‌کند (ربات، کیفیت عکس) و کنار کنترل‌های
 * زنده‌ی صفحه می‌آیند. هشدار خواندن دوگانه را مرورگر با `crossFlags` و هر ویرایش دوباره حساب می‌کند.
 */
async function contextFor(doc: AccSmartDoc, d: AnyDraft, s: SmartSettings): Promise<{ ctx: AnyContext; flags: Flag[]; extra: Flag[]; total: bigint }> {
  const out = await contextForKind(doc, d, s);
  const pages = Array.isArray(doc.pages) ? (doc.pages as unknown as PageRef[]) : [];
  const extra = [...qualityFlags(pages), ...(doc.source === "BALE" ? await botFlags(doc, d) : [])];
  return { ...out, flags: [...out.flags, ...crossFlags(d, crossOf(doc.extracted)), ...extra], extra };
}

/**
 * هشدارهای مدرکی که از بیرون (ربات) رسیده — هیچ‌کدام قرمز نیست، ولی بازبین باید ببیند:
 * فرستنده‌ی بی‌شماره یا ناشناس، و رسید/چکی که تا پول در حساب دیده نشود فقط یک عکس است.
 */
async function botFlags(doc: AccSmartDoc, d: AnyDraft): Promise<Flag[]> {
  const flags: Flag[] = [];
  if (!doc.senderPhone) flags.push({ level: "amber", field: "sender", msg: "فرستنده‌ی ربات شماره‌اش را نداده است" });
  else {
    const tail = doc.senderPhone.replace(/\D/g, "").slice(-10);
    const p = await prisma.accParty.findFirst({ where: { mergedIntoId: null, mobile: { endsWith: tail } }, select: { id: true, name: true } });
    const partyId = "partyId" in d ? d.partyId : null;
    if (!p) flags.push({ level: "amber", field: "sender", msg: `فرستنده (${doc.senderPhone}) در اشخاص نیست` });
    else if (partyId && partyId !== p.id) flags.push({ level: "amber", field: "sender", msg: `فرستنده «${p.name}» است ولی مدرک به نام شخص دیگری ثبت می‌شود` });
  }
  if (d.kind === "RECEIPT" || d.kind === "CHEQUE") {
    flags.push({ level: "amber", field: "sender", msg: d.kind === "CHEQUE" ? "عکس چک از بیرون رسیده؛ پیش از تأیید اصل چک را تحویل بگیرید" : "رسید از بیرون رسیده؛ پیش از تأیید نشستن پول در حساب بانک را ببینید" });
  }
  return flags;
}

async function contextForKind(doc: AccSmartDoc, d: AnyDraft, s: SmartSettings): Promise<{ ctx: AnyContext; flags: Flag[]; total: bigint }> {
  if (d.kind === "ORG_PAYMENTS") {
    const ctx = await orgContext(prisma, doc, d);
    return { ctx, flags: checkOrgDraft(d, ctx), total: orgTotal(d) };
  }
  if (isMoneyKind(d.kind)) {
    const r = d as ReceiptDraft;
    const ctx = await receiptContext(prisma, doc, r);
    return { ctx, flags: checkReceiptDraft(r, ctx), total: big(r.amount) };
  }
  if (d.kind === "EXPENSE") {
    const ctx = await expenseContext(prisma, doc, d);
    return { ctx, flags: checkExpenseDraft(d, ctx), total: expenseTotal(d, ctx.vatEnabled) };
  }
  if (d.kind === "BANK_STATEMENT") {
    // مبلغ تأیید مدیر برای صورت‌حساب معنا ندارد (سندی نمی‌سازد، فقط ردیف تطبیق)
    const ctx = await statementContext(prisma, doc, d);
    return { ctx, flags: checkStatementDraft(d, ctx), total: 0n };
  }
  const p = d as PurchaseDraft;
  const ctx = await checkContext(prisma, doc, p, s);
  return { ctx, flags: checkDraft(p, ctx), total: draftTotals(p, ctx.vatEnabled).total };
}

// ── تنظیمات ───────────────────────────────────────────────────────────────

export async function getSmartSettings(db: Tx | typeof prisma = prisma): Promise<SmartSettings> {
  const row = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { smartEntry: true } });
  return normalizeSmartSettings(row?.smartEntry);
}

// ── سابقه ────────────────────────────────────────────────────────────────

interface LogEntry {
  at: string;
  by: string;
  action: string;
  detail?: string;
}
function withLog(doc: Pick<AccSmartDoc, "log">, by: string, action: string, detail?: string): Prisma.InputJsonValue {
  const prev = Array.isArray(doc.log) ? (doc.log as unknown as LogEntry[]) : [];
  return [...prev, { at: new Date().toISOString(), by, action, ...(detail ? { detail: detail.slice(0, 500) } : {}) }].slice(-100) as unknown as Prisma.InputJsonValue;
}

async function findDoc(db: Tx | typeof prisma, id: string): Promise<AccSmartDoc> {
  const d = await db.accSmartDoc.findUnique({ where: { id } });
  if (!d) throw new AccError("مدرک پیدا نشد", 404);
  return d;
}

/** انتقال وضعیت فقط از وضعیت‌های مجاز — دو کلیک هم‌زمان یکی‌اش می‌ماند */
async function transition(db: Tx | typeof prisma, id: string, from: SmartStatus[], data: Prisma.AccSmartDocUpdateManyMutationInput) {
  const r = await db.accSmartDoc.updateMany({ where: { id, status: { in: from } }, data });
  if (r.count !== 1) throw new AccError("وضعیت این مدرک همین حالا عوض شد؛ صفحه را تازه کنید", 409);
}

// ── آپلود ────────────────────────────────────────────────────────────────

export interface UploadInput {
  kindHint: SmartKind | null;
  note: string | null;
  /** فایل(های) اصلی — همه یک مدرک‌اند (مثلاً سه عکس از یک فاکتور) */
  files: UploadFile[];
  /** عکس صفحه‌های PDF که مرورگر ساخته، به ترتیب */
  pages: Buffer[];
  /** متن لایه‌ی PDF */
  text: string | null;
}

export async function createSmartDoc(input: UploadInput, actor: Actor): Promise<AccSmartDoc> {
  if (!input.files.length) throw new AccError("فایلی انتخاب نشده است");
  if (input.files.length > MAX_PAGES) throw new AccError(`هر مدرک حداکثر ${faNum(MAX_PAGES)} فایل دارد`);
  const first = input.files[0];
  const hasPdf = input.files.some((f) => isPdfName(f.name));
  const hasSheet = input.files.some((f) => isSheetName(f.name));
  const allKnown = input.files.every((f) => isImageName(f.name) || isPdfName(f.name) || isSheetName(f.name));
  if (!allKnown) throw new AccError("فقط عکس، PDF یا اکسل (xlsx/csv) پذیرفته می‌شود");
  if (hasPdf && !input.pages.length && !input.text) throw new AccError("صفحه‌های PDF در مرورگر آماده نشد؛ صفحه را تازه کنید و دوباره بفرستید");

  // متن لایه‌ی PDF گاهی «شکل‌های نمایشی» عربی است (ﻣﻬﺪﯼ) — NFKC به حروف عادی برمی‌گرداند
  let text = input.text?.normalize("NFKC").trim() || null;
  if (hasSheet) {
    const parts = input.files.filter((f) => isSheetName(f.name)).map((f) => sheetText(f.name, f.bytes));
    text = [text, ...parts].filter(Boolean).join("\n\n");
  }

  const doc = await prisma.$transaction(async (tx) => {
    const d = await tx.accSmartDoc.create({
      data: {
        title: (input.note?.trim() || first.name).slice(0, 200),
        kindHint: input.kindHint,
        note: input.note?.trim().slice(0, 500) || null,
        fileHash: sha256(first.bytes),
        sourceText: text?.slice(0, 60_000) ?? null,
        createdById: actor.id ?? null,
        createdByName: actor.name,
        log: [{ at: new Date().toISOString(), by: actor.name, action: "آپلود", detail: input.files.map((f) => f.name).join("، ") }],
      },
    });
    for (const f of input.files) await addAttachment(tx, SMART_DOC_TYPE as "AccSmartDoc", d.id, f, null, actor);
    return d;
  }, { timeout: 60_000 });

  // عکس صفحه‌ها: مرورگر همه را به ترتیب می‌فرستد (PDF ← صفحه‌ها، عکس ← کوچک‌شده)؛ بی آن (API مستقیم) خود عکس‌ها
  const pages: PageRef[] = [];
  const sources = input.pages.length ? input.pages : input.files.filter((f) => isImageName(f.name)).map((f) => f.bytes);
  for (const [i, b] of sources.slice(0, MAX_PAGES).entries()) pages.push(await savePage(doc.id, i, b));
  return prisma.accSmartDoc.update({ where: { id: doc.id }, data: { pages: pages as unknown as Prisma.InputJsonValue } });
}

// ── صف خواندن ────────────────────────────────────────────────────────────

const CONCURRENCY = 2;
interface ReadQueue {
  waiting: string[];
  running: Set<string>;
  done: Map<string, (() => void)[]>;
}
// روی globalThis تا HMR در dev دو صف نسازد
const holder = globalThis as unknown as { __smartQueue?: ReadQueue };
const Q: ReadQueue = holder.__smartQueue ?? (holder.__smartQueue = { waiting: [], running: new Set<string>(), done: new Map() });

/** مدرک را در صف می‌گذارد؛ promise وقتی خواندن همین مدرک تمام شد برمی‌گردد (برای `after()`) */
export function enqueueRead(id: string): Promise<void> {
  return new Promise((resolve) => {
    const list = Q.done.get(id) ?? [];
    list.push(resolve);
    Q.done.set(id, list);
    if (!Q.running.has(id) && !Q.waiting.includes(id)) Q.waiting.push(id);
    pump();
  });
}

function pump() {
  while (Q.running.size < CONCURRENCY && Q.waiting.length) {
    const id = Q.waiting.shift()!;
    Q.running.add(id);
    readDoc(id)
      .then(() => afterRead(id))
      .catch((e) => console.error("[smart-read]", id, e))
      .finally(() => {
        Q.running.delete(id);
        for (const r of Q.done.get(id) ?? []) r();
        Q.done.delete(id);
        pump();
      });
  }
}

/** مدرک ربات که خوانده شد ← اعلان به مدیرهای وصل در ربات (یک بار) */
async function afterRead(id: string) {
  const doc = await prisma.accSmartDoc.findUnique({ where: { id }, select: { source: true, status: true, log: true } });
  if (!doc || doc.source !== "BALE" || doc.status !== "READY") return;
  const told = Array.isArray(doc.log) && (doc.log as { action?: string }[]).some((l) => l?.action === "اعلان در ربات بله");
  if (told) return;
  const { notifyManagers } = await import("./bot-manager");
  await notifyManagers(id, "ready");
}

/** مدرک‌هایی که با ری‌استارت سرور در صف یا وسط خواندن ماندند دوباره در صف می‌روند */
export async function recoverStuck(): Promise<string[]> {
  const stale = new Date(Date.now() - 5 * 60_000);
  const rows = await prisma.accSmartDoc.findMany({
    where: { needsPages: false, OR: [{ status: "READING", updatedAt: { lt: stale } }, { status: "QUEUED", updatedAt: { lt: new Date(Date.now() - 60_000) } }] },
    select: { id: true, status: true },
    take: 20,
  });
  const ids: string[] = [];
  for (const r of rows) {
    if (Q.running.has(r.id) || Q.waiting.includes(r.id)) continue;
    if (r.status === "READING") await prisma.accSmartDoc.updateMany({ where: { id: r.id, status: "READING" }, data: { status: "QUEUED" } });
    ids.push(r.id);
  }
  return ids;
}

async function readDoc(id: string) {
  const claim = await prisma.accSmartDoc.updateMany({ where: { id, status: "QUEUED" }, data: { status: "READING", error: null } });
  if (claim.count !== 1) return;
  const doc = await findDoc(prisma, id);
  const s = await getSmartSettings();
  const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { sellerName: true } });
  const hint = isSmartKind(doc.kindHint) ? doc.kindHint : null;
  try {
    const pages = (Array.isArray(doc.pages) ? (doc.pages as unknown as PageRef[]) : []).slice(0, MAX_PAGES);
    // اکسل فایل سازمان بی هوش مصنوعی (تصمیم ۶): اگر افرادش با مشتری‌های یک سازمان جور شدند
    if (!pages.length && doc.sourceText && (hint === null || hint === "ORG_PAYMENTS")) {
      const org = await buildOrgDraft(prisma, doc, null);
      if (hint === "ORG_PAYMENTS" || (org.hits >= 2 && org.hits * 2 >= org.rows)) {
        await prisma.accSmartDoc.update({
          where: { id },
          data: {
            status: "READY",
            kind: "ORG_PAYMENTS",
            draft: org.draft as unknown as Prisma.InputJsonValue,
            ...summaryOf(org.draft),
            readAt: new Date(),
            error: null,
            log: withLog(doc, "سیستم", "خواندن اکسل", `${SMART_KIND_LABELS.ORG_PAYMENTS}، ${faNum(org.rows)} ردیف، ${faNum(org.hits)} نفر شناخته شد`),
          },
        });
        return;
      }
    }
    const ai = await getAiSettings();
    if (!s.aiEnabled || !ai.apiKey) {
      const kind = hint ?? "PURCHASE_INVOICE";
      const draft = await buildFor(kind, doc, null);
      await prisma.accSmartDoc.update({
        where: { id },
        data: {
          status: "READY",
          kind,
          draft: (draft ?? undefined) as unknown as Prisma.InputJsonValue,
          ...summaryOf(draft),
          error: !s.aiEnabled ? "خواندن خودکار در تنظیمات ثبت هوشمند خاموش است؛ پیش‌نویس را دستی پر کنید" : "کلید هوش مصنوعی تنظیم نشده؛ پیش‌نویس را دستی پر کنید",
          readAt: new Date(),
        },
      });
      return;
    }
    if (!pages.length && !doc.sourceText) throw new AccError("نه عکسی از مدرک هست نه متنی");
    const images = await pageDataUrls(pages);
    const lowRes = lowResPages(pages).length > 0;
    const input = { images, text: doc.sourceText, kindHint: hint, note: doc.note, ourName: acc?.sellerName ?? null, apiKey: ai.apiKey, lowRes };
    // خواندن دوگانه: دو مدل همزمان؛ اگر مدل اصلی نشد، خواندن مدل دوم جایش می‌نشیند
    const second = s.crossCheck ? crossModelOf(s) : null;
    const [r1, r2] = await Promise.allSettled([
      readDocument({ ...input, model: s.model }),
      second ? readDocument({ ...input, model: second }) : Promise.reject(new Error("off")),
    ]);
    if (r1.status === "rejected" && r2.status === "rejected") throw r1.reason;
    const main = r1.status === "fulfilled" ? r1.value : (r2 as PromiseFulfilledResult<Awaited<ReturnType<typeof readDocument>>>).value;
    const other = r1.status === "fulfilled" && r2.status === "fulfilled" ? r2.value : null;
    const { extracted, usage } = main;
    const cost = usage.costUsd + (r1.status === "fulfilled" && r2.status === "fulfilled" ? r2.value.usage.costUsd : 0);
    const kind: SmartKind = hint ?? extracted.kind;
    const draft = await buildFor(kind, doc, extracted);
    let cross: CrossCheck | null = null;
    if (other) {
      const c = compareExtracted(extracted, other.extracted, kind, !hint);
      cross = withSnapshots(
        { kind, mainModel: usage.model, model: other.usage.model, mainName: modelShortName(usage.model), name: modelShortName(other.usage.model), currency: extracted.currency, ...c },
        draft,
      );
    }
    const count = kind === "ORG_PAYMENTS" ? `${faNum(extracted.people.length)} نفر` : kind === "BANK_STATEMENT" ? `${faNum(extracted.statement?.rows.length ?? 0)} ردیف` : kind === "PURCHASE_INVOICE" ? `${faNum(extracted.lines.length)} ردیف` : extracted.total ? `${formatAmount(extracted.total)} ${extracted.currency === "RIAL" ? "ریال" : "تومان"}` : "";
    const crossNote = !second
      ? null
      : cross
        ? cross.diffs.length
          ? `${faNum(cross.diffs.length)} اختلاف میان ${cross.mainName} و ${cross.name}`
          : `${cross.mainName} و ${cross.name} یکسان خواندند`
        : r1.status === "rejected"
          ? `${modelShortName(s.model)} خوانده نشد؛ با ${modelShortName(second)} خوانده شد`
          : `خواندن دوم با ${modelShortName(second)} نشد`;
    await prisma.accSmartDoc.update({
      where: { id },
      data: {
        status: "READY",
        kind,
        extracted: { ...extracted, ...(cross ? { cross } : {}) } as unknown as Prisma.InputJsonValue,
        draft: (draft ?? undefined) as unknown as Prisma.InputJsonValue,
        ...summaryOf(draft),
        aiModel: other ? `${usage.model} + ${other.usage.model}` : usage.model,
        aiCostUsd: (doc.aiCostUsd ?? 0) + cost,
        aiMs: usage.ms,
        readAt: new Date(),
        error: null,
        log: withLog(doc, "سیستم", "خواندن", [SMART_KIND_LABELS[kind], count, `${faNum(Math.round(usage.ms / 1000))} ثانیه`, lowRes ? "عکس کم‌وضوح" : null, crossNote].filter(Boolean).join("، ")),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "خطای ناشناخته";
    await prisma.accSmartDoc.update({ where: { id }, data: { status: "FAILED", error: msg.slice(0, 500), log: withLog(doc, "سیستم", "خواندن نشد", msg) } });
  }
}

function summaryOf(d: AnyDraft | null): Pick<Prisma.AccSmartDocUpdateInput, "partyId" | "docRef" | "docDate" | "total"> {
  if (!d) return {};
  if (d.kind === "BANK_STATEMENT") {
    const rows = statementRows(d);
    const last = rows.map((r) => r.date).filter(Boolean).sort().pop();
    return { partyId: null, docRef: d.printed.accountNo || d.printed.cardNo || null, docDate: last ? new Date(`${last}T00:00:00.000Z`) : null, total: null };
  }
  const docDate = d.date ? new Date(`${d.date}T00:00:00.000Z`) : null;
  if (d.kind === "ORG_PAYMENTS") return { partyId: null, docRef: d.trackingCode?.trim() || null, docDate, total: orgTotal(d) || null };
  if (isMoneyKind(d.kind)) {
    const r = d as ReceiptDraft;
    return { partyId: r.partyId, docRef: (r.kind === "CHEQUE" ? r.cheque?.serialNo : r.trackingCode)?.trim() || null, docDate, total: big(r.amount) || null };
  }
  if (d.kind === "EXPENSE") return { partyId: d.partyId, docRef: d.docRef?.trim() || d.printed.billId || null, docDate, total: expenseTotal(d, true) || null };
  const p = d as PurchaseDraft;
  return { partyId: p.partyId, docRef: p.docRef?.trim() || null, docDate, total: p.printedTotal ? big(p.printedTotal) : null };
}

// ── خواندن برای صفحه ──────────────────────────────────────────────────────

export async function smartDocView(id: string, access: StaffAccess) {
  const doc = await findDoc(prisma, id);
  const s = await getSmartSettings();
  const draft = sanitizeFor(doc.kind, doc.draft);
  const checked = draft ? await contextFor(doc, draft, s) : null;
  const ctx = checked?.ctx ?? null;
  const flags = checked?.flags ?? [];
  const extraFlags = checked?.extra ?? qualityFlags(Array.isArray(doc.pages) ? (doc.pages as unknown as PageRef[]) : []);
  const [files, result] = await Promise.all([
    // تطبیق بانکی پیوست نمی‌گیرد؛ فایل صورت‌حساب روی خود مدرک می‌ماند
    doc.resultType && doc.resultId && doc.resultType !== "AccBankRecon" ? listAttachments(prisma, doc.resultType as "AccSmartDoc", doc.resultId) : listAttachments(prisma, SMART_DOC_TYPE, doc.id),
    resultOf(doc),
  ]);
  const pages = Array.isArray(doc.pages) ? (doc.pages as unknown as PageRef[]) : [];
  const total = checked?.total ?? 0n;
  const [links, next] = await Promise.all([relatedLinks(doc, draft, result), nextOpenDoc(doc)]);
  const isSubmitter = isOwnRequest(doc, access);
  const post = POST_PERM[(doc.kind ?? "OTHER") as SmartKind];
  return {
    doc: { ...doc, draft: undefined, sourceText: doc.sourceText ? doc.sourceText.slice(0, 3000) : null },
    pages: pages.map((p, i) => ({ url: `/api/admin/accounting/smart/${doc.id}/page/${i + 1}`, w: p.w, h: p.h })),
    files,
    draft,
    ctx,
    flags,
    extraFlags,
    cross: crossOf(doc.extracted),
    result,
    links,
    next,
    settings: { approval: s.approval, threshold: s.threshold, aiEnabled: s.aiEnabled, botManager: s.botManager, receiptManager: s.receiptManager },
    periods: doc.kind === "ORG_PAYMENTS" ? recentPeriods() : undefined,
    postPermLabel: post?.label ?? null,
    needsManager: needsManager(s, total, doc.source, doc.kind) && !can(access, "ACC_APPROVE"),
    can: {
      edit: can(access, "ACC_SMART") && (doc.status === "READY" || doc.status === "FAILED"),
      post: !!post && can(access, post.perm),
      approve: can(access, "ACC_APPROVE") && doc.status === "AWAITING" && !isSubmitter,
      selfApprove: can(access, "ACC_APPROVE"),
      createParty: can(access, "ACC_PARTY_MANAGE") || can(access, doc.kind === "PURCHASE_INVOICE" ? "ACC_PURCHASE" : doc.kind === "EXPENSE" ? "ACC_EXPENSE" : "ACC_TREASURY"),
      createItem: can(access, "ACC_INVENTORY") || can(access, "ACC_PURCHASE"),
    },
  };
}

/**
 * پیوندهای مرتبط کنار مدرک تا کاربر نگردد: سند نهایی، طرف حساب، چک، سازمان، تطبیق باز همان حساب.
 */
async function relatedLinks(doc: AccSmartDoc, d: AnyDraft | null, result: Awaited<ReturnType<typeof resultOf>>): Promise<{ label: string; href: string }[]> {
  const out: { label: string; href: string }[] = [];
  if (result) out.push({ label: result.label, href: result.href });
  const partyId = doc.partyId ?? (d && "partyId" in d ? d.partyId : null);
  if (partyId) {
    const p = await prisma.accParty.findUnique({ where: { id: partyId }, select: { name: true } });
    if (p) out.push({ label: `حساب ${p.name}`, href: partyHref(partyId) });
  }
  if (doc.resultType === "AccMoneyDoc" && doc.resultId) {
    const items = await prisma.accMoneyItem.findMany({ where: { moneyDocId: doc.resultId, chequeId: { not: null } }, select: { chequeId: true } });
    for (const i of items) out.push({ label: "چک", href: chequeHref(i.chequeId!) });
  }
  if (d?.kind === "ORG_PAYMENTS" && d.orgId) out.push({ label: `سازمان ${d.orgName ?? ""}`.trim(), href: orgHref(d.orgId) });
  if (d?.kind === "BANK_STATEMENT" && d.treasuryId && doc.resultType !== "AccBankRecon") {
    const open = await prisma.accBankRecon.findFirst({ where: { treasuryId: d.treasuryId, status: "OPEN" }, select: { id: true } });
    if (open) out.push({ label: "تطبیق باز همین حساب", href: `/admin/accounting/treasury/reconcile/${open.id}` });
  }
  return out;
}

/** مدرک بعدیِ آماده‌ی بازبینی (قدیمی‌ترین اول) — تا بعد از ثبت یکی، دیگری یک کلیک فاصله داشته باشد */
async function nextOpenDoc(doc: AccSmartDoc) {
  const n = await prisma.accSmartDoc.findFirst({ where: { id: { not: doc.id }, status: { in: ["READY", "AWAITING"] } }, orderBy: { createdAt: "asc" }, select: { id: true, number: true, status: true } });
  return n ? { id: n.id, number: n.number, status: n.status } : null;
}

/** سند نهایی برای نمایش: فاکتور خرید یا دریافت (فایل سازمان و رسید) */
async function resultOf(doc: AccSmartDoc) {
  if (!doc.resultId) return null;
  if (doc.resultType === "AccInvoice") {
    const r = await prisma.accInvoice.findUnique({ where: { id: doc.resultId }, select: { id: true, number: true, total: true, status: true } });
    return r ? { ...r, kind: "invoice" as const, label: `فاکتور خرید ${faNum(r.number ?? 0)}`, href: `/admin/accounting/invoices/${r.id}` } : null;
  }
  if (doc.resultType === "AccMoneyDoc") {
    const r = await prisma.accMoneyDoc.findUnique({ where: { id: doc.resultId }, select: { id: true, number: true, total: true, status: true, kind: true } });
    const what: Record<string, string> = { RECEIPT: "دریافت", PAYMENT: "پرداخت", EXPENSE: "هزینه" };
    return r ? { id: r.id, number: r.number, total: r.total, status: r.status, kind: "money" as const, label: `${what[r.kind] ?? "سند"} ${faNum(r.number)}`, href: `/admin/accounting/money/${r.id}` } : null;
  }
  if (doc.resultType === "AccBankRecon") {
    const r = await prisma.accBankRecon.findUnique({ where: { id: doc.resultId }, select: { id: true, status: true, closingBalance: true, treasury: { select: { name: true } } } });
    return r ? { id: r.id, number: null, total: r.closingBalance, status: r.status, kind: "recon" as const, label: `تطبیق بانکی ${r.treasury.name}`, href: `/admin/accounting/treasury/reconcile/${r.id}` } : null;
  }
  return null;
}

export async function listSmartDocs(f: { status?: string | null; q?: string | null; take?: number; source?: string | null }) {
  const where: Prisma.AccSmartDocWhereInput = {};
  if (f.source === "BALE") where.source = "BALE";
  if (f.status === "OPEN") where.status = { in: ["QUEUED", "READING", "READY", "FAILED"] };
  else if (f.status && f.status !== "ALL") where.status = f.status;
  const term = f.q?.trim();
  if (term) where.OR = [{ title: { contains: term, mode: "insensitive" } }, { docRef: { contains: term } }, { note: { contains: term, mode: "insensitive" } }];
  const [rows, counts] = await Promise.all([
    prisma.accSmartDoc.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: Math.min(f.take ?? 100, 300),
      select: {
        id: true, number: true, kind: true, kindHint: true, status: true, title: true, docRef: true, docDate: true, total: true,
        partyId: true, error: true, createdByName: true, createdAt: true, submittedByName: true, approvedByName: true,
        resultType: true, resultId: true, aiCostUsd: true, pages: true,
        source: true, senderName: true, senderPhone: true, needsPages: true,
      },
    }),
    prisma.accSmartDoc.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const botOpen = await prisma.accSmartDoc.count({ where: { source: "BALE", status: { in: ["QUEUED", "READING", "READY", "FAILED", "AWAITING"] } } });
  const partyIds = [...new Set(rows.map((r) => r.partyId).filter((x): x is string => !!x))];
  const parties = partyIds.length ? await prisma.accParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : [];
  const pn = new Map(parties.map((p) => [p.id, p.name]));
  // PDF ربات که هنوز صفحه ندارد: آدرس فایل تا مرورگر صف صفحه‌ها را بسازد
  const pdfIds = rows.filter((r) => r.needsPages).map((r) => r.id);
  const pdfs = pdfIds.length
    ? await prisma.accAttachment.findMany({ where: { docType: SMART_DOC_TYPE, docId: { in: pdfIds }, deletedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, docId: true, fileName: true } })
    : [];
  const pdfOf = new Map<string, { url: string; name: string }>();
  for (const a of pdfs) if (!pdfOf.has(a.docId)) pdfOf.set(a.docId, { url: `/api/admin/accounting/attachments/${a.id}`, name: a.fileName });
  return {
    items: rows.map(({ pages, ...r }) => ({
      ...r,
      partyName: r.partyId ? pn.get(r.partyId) ?? null : null,
      thumb: Array.isArray(pages) && pages.length ? `/api/admin/accounting/smart/${r.id}/page/1` : null,
      resultHref: r.status === "POSTED" ? resultHref(r.resultType, r.resultId) : null,
      resultLabel: r.resultType ? RESULT_TYPE_LABELS[r.resultType] ?? null : null,
      pdf: r.needsPages ? pdfOf.get(r.id) ?? null : null,
    })),
    counts: { ...Object.fromEntries(counts.map((c) => [c.status, c._count._all])), BOT: botOpen } as Record<string, number>,
  };
}

// ── ویرایش ───────────────────────────────────────────────────────────────

export async function saveSmartDraft(id: string, raw: unknown, actor: Actor) {
  const doc = await findDoc(prisma, id);
  if (doc.status !== "READY" && doc.status !== "FAILED") throw new AccError("این مدرک دیگر ویرایش نمی‌شود", 409);
  const draft = sanitizeFor(doc.kind, raw);
  if (!draft) throw new AccError("ثبت این نوع مدرک هنوز ساخته نشده است");
  await transition(prisma, id, ["READY", "FAILED"], {
    status: "READY",
    draft: draft as unknown as Prisma.InputJsonValue,
    ...(summaryOf(draft) as Prisma.AccSmartDocUpdateManyMutationInput),
    log: withLog(doc, actor.name, "ویرایش پیش‌نویس"),
  });
  return draft;
}

export async function changeKind(id: string, kind: SmartKind, actor: Actor) {
  const doc = await findDoc(prisma, id);
  if (doc.status !== "READY" && doc.status !== "FAILED") throw new AccError("این مدرک دیگر ویرایش نمی‌شود", 409);
  const draft = await buildFor(kind, doc, (doc.extracted ?? null) as unknown as Extracted | null);
  await transition(prisma, id, ["READY", "FAILED"], {
    status: "READY",
    kind,
    draft: (draft ?? undefined) as unknown as Prisma.InputJsonValue,
    ...(summaryOf(draft) as Prisma.AccSmartDocUpdateManyMutationInput),
    log: withLog(doc, actor.name, "تغییر نوع", SMART_KIND_LABELS[kind]),
  });
}

/** تطبیق دوباره‌ی فروشنده و ردیف‌هایی که دست کاربر نخورده‌اند (بعد از ساخت شخص یا کالای تازه) */
export async function rematch(id: string, raw: unknown, actor: Actor) {
  const doc = await findDoc(prisma, id);
  if (doc.status !== "READY") throw new AccError("این مدرک دیگر ویرایش نمی‌شود", 409);
  if (doc.kind === "ORG_PAYMENTS") return saveSmartDraft(id, await rematchOrg(prisma, doc, sanitizeOrgDraft(raw)), actor);
  if (isMoneyKind(doc.kind)) return saveSmartDraft(id, await rematchReceipt(prisma, doc, sanitizeReceiptDraft({ ...(raw as object), kind: doc.kind })), actor);
  if (doc.kind === "EXPENSE") return saveSmartDraft(id, await rematchExpense(prisma, sanitizeExpenseDraft(raw)), actor);
  if (doc.kind === "BANK_STATEMENT") return saveSmartDraft(id, await rematchStatement(prisma, sanitizeStatementDraft(raw)), actor);
  const d = sanitizeDraft(raw);
  if (!d.partyId || d.partyMatch === null) Object.assign(d, await matchParty(prisma, d.printed));
  const keep = d.lines.map((l) => l.match === "manual" || l.match === "new" || !!l.accountId);
  const redo = await matchLines(prisma, d.partyId, d.lines.map((l, i) => (keep[i] ? l : { ...l, itemId: null, itemTitle: null, itemCode: null, itemPackSize: null, itemUnit: null, factor: 1, match: null, candidates: undefined })));
  d.lines = redo.map((l, i) => (keep[i] ? { ...d.lines[i], lastPrice: l.lastPrice } : l));
  return saveSmartDraft(id, d, actor);
}

/**
 * «خودت تشخیص بده» در بازبینی: اگر آپلودکننده نوع را گفته بود، مدرک بی آن دوباره خوانده می‌شود؛
 * وگرنه همان تشخیص مدل (`extracted.kind`) بی هزینه‌ی دوباره به کار می‌رود.
 */
export async function autoKind(id: string, actor: Actor): Promise<{ reread: boolean }> {
  const doc = await findDoc(prisma, id);
  if (doc.status !== "READY" && doc.status !== "FAILED") throw new AccError("این مدرک دیگر ویرایش نمی‌شود", 409);
  const x = (doc.extracted ?? null) as unknown as Extracted | null;
  if (!doc.kindHint && x && isSmartKind(x.kind) && x.kind !== "OTHER") {
    await changeKind(id, x.kind, actor);
    return { reread: false };
  }
  await transition(prisma, id, ["READY", "FAILED"], { status: "QUEUED", kindHint: null, error: null, log: withLog(doc, actor.name, "تشخیص خودکار نوع — خواندن دوباره") });
  return { reread: true };
}

export async function rereadDoc(id: string, actor: Actor) {
  const doc = await findDoc(prisma, id);
  await transition(prisma, id, ["READY", "FAILED"], { status: "QUEUED", error: null, log: withLog(doc, actor.name, "خواندن دوباره") });
}

export async function discardDoc(id: string, note: string | null, actor: Actor) {
  const doc = await findDoc(prisma, id);
  await transition(prisma, id, ["READY", "FAILED", "QUEUED"], { status: "DISCARDED", rejectNote: note?.trim().slice(0, 300) || null, log: withLog(doc, actor.name, "کنار گذاشتن", note ?? undefined) });
  if (doc.source === "BALE") void notifyBotSender(id, "discarded");
}

/**
 * PDF رسیده از ربات: مرورگر صف ثبت هوشمند صفحه‌ها را عکس می‌کند و می‌فرستد؛ بعد خواندن شروع می‌شود.
 * `false` = کس دیگری زودتر فرستاده بود.
 */
export async function attachPages(id: string, pages: Buffer[], text: string | null): Promise<boolean> {
  const doc = await findDoc(prisma, id);
  if (!doc.needsPages) return false;
  const refs: PageRef[] = [];
  for (const [i, b] of pages.slice(0, MAX_PAGES).entries()) refs.push(await savePage(doc.id, i, b));
  const r = await prisma.accSmartDoc.updateMany({
    where: { id, needsPages: true },
    data: { needsPages: false, pages: refs as unknown as Prisma.InputJsonValue, sourceText: text?.normalize("NFKC").trim().slice(0, 60_000) || null },
  });
  return r.count === 1;
}

export async function restoreDoc(id: string, actor: Actor) {
  const doc = await findDoc(prisma, id);
  await transition(prisma, id, ["DISCARDED"], { status: doc.readAt ? "READY" : "QUEUED", log: withLog(doc, actor.name, "برگرداندن") });
}

/** شخص تازه (تأمین‌کننده) از اطلاعات چاپ‌شده روی فاکتور */
export async function createSupplierFromDraft(id: string, raw: unknown, actor: Actor) {
  const d = sanitizeDraft(raw);
  const p = d.printed;
  if (!p.name) throw new AccError("نام فروشنده روی فاکتور خوانده نشده؛ از «شخص تازه» در انتخابگر استفاده کنید");
  const digits = (v: string | null) => (v ? v.replace(/\D/g, "") : "");
  const nid = digits(p.nationalId);
  const phone = digits(p.phone);
  const legal = nid.length === 11 || /شرکت|بازرگانی|گروه|صنایع|تولیدی/.test(p.name);
  const party = await prisma.$transaction((tx) =>
    createParty(tx, {
      personType: legal ? "LEGAL" : "REAL",
      name: p.name,
      companyName: legal ? p.name : null,
      nationalId: /^\d{10,11}$/.test(nid) ? nid : null,
      economicCode: digits(p.economicCode) || null,
      mobile: /^09\d{9}$/.test(phone) ? phone : null,
      phone: phone && !/^09\d{9}$/.test(phone) ? phone.slice(0, 20) : null,
      postalCode: /^\d{10}$/.test(digits(p.postalCode)) ? digits(p.postalCode) : null,
      address: p.address,
      isSupplier: true,
      note: `ساخته از ثبت هوشمند — ${actor.name}`,
    }),
  );
  d.partyId = party.id;
  d.partyName = party.name;
  d.partyMatch = "new";
  return rematch(id, d, actor);
}

// ── تأیید و ثبت ──────────────────────────────────────────────────────────

class Rollback extends Error {}

/** کسی درخواست خودش را تأیید نمی‌کند (همان قاعده‌ی approvals.ts) */
function isOwnRequest(doc: Pick<AccSmartDoc, "submittedById" | "submittedByName">, access: StaffAccess) {
  return doc.submittedById ? doc.submittedById === access.userId : !!doc.submittedByName && doc.submittedByName === access.name;
}

function invoiceInput(doc: AccSmartDoc, d: PurchaseDraft, vatEnabled: boolean): InvoiceInput {
  const { lines } = draftLines(d, vatEnabled);
  const add = draftAdditions(d, vatEnabled);
  const note = [d.docRef ? refNote(d.docRef.trim()) : null, `ثبت هوشمند ${faNum(doc.number)}`, d.note].filter(Boolean).join(" — ");
  return {
    type: "PURCHASE",
    date: new Date(`${d.date}T00:00:00.000Z`),
    dueDate: d.dueDate ? new Date(`${d.dueDate}T00:00:00.000Z`) : null,
    partyId: d.partyId!,
    warehouseId: d.warehouseId,
    pricesIncludeVat: false,
    invoiceDiscount: big(d.invoiceDiscount),
    additions: add.amount,
    additionsTitle: add.title,
    note,
    sourceKey: `smart:${doc.id}`,
    lines: lines.map((l) => ({ productId: l.productId, title: l.title, unit: l.unit, packSize: l.packSize, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, vatRateBp: l.vatRateBp, accountId: l.accountId })),
  };
}

async function postInvoice(tx: Tx, doc: AccSmartDoc, d: PurchaseDraft, actor: Actor) {
  const vat = await tx.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true } });
  const inv = await saveInvoice(tx, null, invoiceInput(doc, d, !!vat?.vatEnabled), { issue: true }, actor);
  await tx.accAttachment.updateMany({ where: { docType: SMART_DOC_TYPE, docId: doc.id, deletedAt: null }, data: { docType: "AccInvoice", docId: inv.id } });
  await learn(tx, d);
  return inv;
}

interface Ready {
  draft: AnyDraft;
  ctx: AnyContext;
  flags: Flag[];
  total: bigint;
}

async function assertReady(doc: AccSmartDoc, s: SmartSettings): Promise<Ready> {
  if (!READY_KINDS.includes(doc.kind as SmartKind)) throw new AccError(`ثبت «${SMART_KIND_LABELS[(doc.kind as SmartKind) ?? "OTHER"]}» هنوز ساخته نشده است`);
  const draft = sanitizeFor(doc.kind, doc.draft);
  if (!draft) throw new AccError("پیش‌نویسی برای ثبت نیست");
  const { ctx, flags, total } = await contextFor(doc, draft, s);
  if (hasRed(flags)) throw new AccError(`پیش از تأیید این موارد را درست کنید: ${flags.filter((f) => f.level === "red").map((f) => f.msg).join("؛ ")}`);
  return { draft, ctx, flags, total };
}

export interface PostResult {
  resultType: "AccInvoice" | "AccMoneyDoc" | "AccBankRecon";
  resultId: string;
  label: string;
}

/** ثبت نهایی از مسیر عادی همان نوع؛ پیوست‌ها به سند نهایی می‌روند */
async function postDoc(tx: Tx, doc: AccSmartDoc, r: Ready, actor: Actor): Promise<PostResult> {
  if (r.draft.kind === "PURCHASE_INVOICE") {
    const inv = await postInvoice(tx, doc, r.draft, actor);
    return { resultType: "AccInvoice", resultId: inv.id, label: `فاکتور خرید ${faNum(inv.number ?? 0)}` };
  }
  if (r.draft.kind === "BANK_STATEMENT") {
    // تطبیق پیوست نمی‌گیرد: فایل روی همین مدرک می‌ماند و از صفحه‌ی ثبت هوشمند دیده می‌شود
    const out = await postStatement(tx, r.draft, actor);
    return { resultType: "AccBankRecon", resultId: out.reconId, label: out.label };
  }
  const out = r.draft.kind === "ORG_PAYMENTS"
    ? await postOrg(tx, doc, r.draft, r.ctx as OrgCheckContext, actor)
    : r.draft.kind === "EXPENSE"
      ? await postExpense(tx, doc, r.draft, r.ctx as ExpenseCheckContext, actor)
      : await postReceipt(tx, doc, r.draft as ReceiptDraft, r.ctx as ReceiptCheckContext, actor);
  await tx.accAttachment.updateMany({ where: { docType: SMART_DOC_TYPE, docId: doc.id, deletedAt: null }, data: { docType: "AccMoneyDoc", docId: out.moneyDocId } });
  return { resultType: "AccMoneyDoc", resultId: out.moneyDocId, label: out.label };
}

/**
 * تأیید حسابدار. پیش‌نویس فرستاده‌شده اول ذخیره می‌شود. اگر سیاست تأیید مدیر بخواهد (و خودش `ACC_APPROVE`
 * ندارد) پیش‌اجرا و `AWAITING`؛ وگرنه همان‌جا ثبت.
 */
export async function submitDoc(id: string, raw: unknown, access: StaffAccess, actor: Actor) {
  if (raw) await saveSmartDraft(id, raw, actor);
  const doc = await findDoc(prisma, id);
  const perm = POST_PERM[(doc.kind ?? "OTHER") as SmartKind];
  if (perm && !can(access, perm.perm)) throw new AccError(`ثبت «${SMART_KIND_LABELS[doc.kind as SmartKind]}» مجوز «${perm.label}» می‌خواهد`, 403);
  if (doc.status !== "READY") throw new AccError("این مدرک آماده‌ی تأیید نیست", 409);
  const s = await getSmartSettings();
  const ready = await assertReady(doc, s);
  const total = ready.total;
  const manager = needsManager(s, total, doc.source, doc.kind) && !can(access, "ACC_APPROVE");

  if (manager) {
    // پیش‌اجرا: ایراد ثبت (تاریخ قفل، سال مالی، کالای غیرفعال) همین حالا به حسابدار گفته شود
    try {
      await prisma.$transaction(async (tx) => {
        await postDoc(tx, doc, ready, actor);
        throw new Rollback();
      }, { timeout: 60_000 });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    await transition(prisma, id, ["READY"], {
      status: "AWAITING",
      submittedById: actor.id ?? null,
      submittedByName: actor.name,
      submittedAt: new Date(),
      rejectNote: null,
      log: withLog(doc, actor.name, "تأیید حسابدار — فرستاده برای مدیر", `${formatAmount(total)} تومان`),
    });
    void import("./bot-manager").then((m) => m.notifyManagers(id, "awaiting"));
    return { status: "AWAITING" as const, resultType: null, resultId: null, label: null };
  }

  const res = await prisma.$transaction(async (tx) => {
    await transition(tx, id, ["READY"], {
      status: "POSTED",
      submittedById: actor.id ?? null,
      submittedByName: actor.name,
      submittedAt: new Date(),
      approvedById: actor.id ?? null,
      approvedByName: actor.name,
      approvedAt: new Date(),
    });
    const r = await postDoc(tx, doc, ready, actor);
    await tx.accSmartDoc.update({ where: { id }, data: { resultType: r.resultType, resultId: r.resultId, log: withLog(doc, actor.name, "تأیید و ثبت", r.label) } });
    return r;
  }, { timeout: 120_000 });
  if (doc.source === "BALE") void notifyBotSender(id, "posted");
  return { status: "POSTED" as const, ...res };
}

/** تأیید مدیر — ثبت به نام حسابدار، تأییدکننده روی مدرک */
export async function approveDoc(id: string, access: StaffAccess, actor: Actor) {
  if (!can(access, "ACC_APPROVE")) throw new AccError("تأیید مدیر مجوز «تأیید نفر دوم» می‌خواهد", 403);
  const doc = await findDoc(prisma, id);
  if (doc.status !== "AWAITING") throw new AccError("این مدرک منتظر تأیید نیست", 409);
  if (isOwnRequest(doc, access)) throw new AccError("درخواست خودتان را نمی‌توانید تأیید کنید", 403);
  // مجوز ثبت همان نوع را حسابدار هنگام تأیید داشت؛ مدیر فقط «تأیید نفر دوم» می‌خواهد (مثل approvals.ts)
  const s = await getSmartSettings();
  const ready = await assertReady(doc, s);
  const requester: Actor = { id: doc.submittedById ?? null, name: doc.submittedByName ?? doc.createdByName };
  const res = await prisma.$transaction(async (tx) => {
    await transition(tx, id, ["AWAITING"], { status: "POSTED", approvedById: actor.id ?? null, approvedByName: actor.name, approvedAt: new Date() });
    const r = await postDoc(tx, doc, ready, requester);
    await tx.accSmartDoc.update({ where: { id }, data: { resultType: r.resultType, resultId: r.resultId, log: withLog(doc, actor.name, "تأیید مدیر و ثبت", r.label) } });
    return r;
  }, { timeout: 120_000 });
  if (doc.source === "BALE") void notifyBotSender(id, "posted");
  return { status: "POSTED" as const, ...res };
}

/** مدیر برمی‌گرداند — دوباره آماده‌ی بازبینی با دلیل */
export async function returnDoc(id: string, note: string, access: StaffAccess, actor: Actor) {
  if (!can(access, "ACC_APPROVE")) throw new AccError("برگرداندن مجوز «تأیید نفر دوم» می‌خواهد", 403);
  const reason = note.trim();
  if (!reason) throw new AccError("دلیل برگرداندن را بنویسید");
  const doc = await findDoc(prisma, id);
  await transition(prisma, id, ["AWAITING"], { status: "READY", rejectNote: reason.slice(0, 300), log: withLog(doc, actor.name, "برگرداندن مدیر", reason) });
}

/** شمار مدرک‌های منتظر — صفحه‌ی «در انتظار تأیید» و خانه */
export async function smartPendingCounts() {
  const g = await prisma.accSmartDoc.groupBy({ by: ["status"], where: { status: { in: ["READY", "FAILED", "AWAITING"] } }, _count: { _all: true } });
  const c = Object.fromEntries(g.map((x) => [x.status, x._count._all]));
  return { review: (c.READY ?? 0) + (c.FAILED ?? 0), awaiting: c.AWAITING ?? 0 };
}
