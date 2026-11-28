/**
 * قالب فاکتور و فاکتور مکرر — docs/plans/webhesab-parity.md بخش ۳۵.
 *
 * قالب = اقلام و تنظیم‌های فرم فاکتور (بی تاریخ و بی شماره) با یک نام. فرم فاکتور تازه از قالب پر می‌شود؛
 * فاکتور مکرر هر N روز یا N ماه شمسی از روی قالب برای چند طرف حساب (با ضریب تعداد) فاکتور می‌سازد.
 *
 * - موعدها از روی تاریخ شروع شمرده می‌شوند (نه از موعد قبلی): «هر ماه، ۳۱ام» در مهر ۳۰ام می‌شود و در آبان باز ۳۰ام،
 *   در فروردین بعد دوباره ۳۱ام.
 * - هر فاکتور `sourceKey = recur:<id>:<روز>:<شخص>` دارد — دو بار صادر نمی‌شود (دکمه و زمان‌بند هم‌زمان).
 * - هر اجرا یک `batchId` دارد؛ بعد از صدور دستی فهرست همان صدور با «چاپ همه» باز می‌شود.
 * - یک اجرا همه یا هیچ است: یک شخص غیرفعال یا تاریخ قفل ← هیچ فاکتوری از آن اجرا نمی‌ماند و خطا روی ردیف می‌نشیند.
 * - قیمت‌ها همان قیمت قالب‌اند (اجاره، اشتراک، قرارداد خدمت).
 */

import { randomUUID } from "node:crypto";
import type { AccInvoiceType, AccRecurUnit, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fromJalali, jalaliMonthLength, toJalali, formatJalali } from "@/lib/club/jalali";
import { AccError } from "../errors";
import { faNum } from "../money";
import { parseDay, todayKey } from "../dates";
import type { Actor } from "../ledger/post";
import { calcInvoice, CalcError, INVOICE_TYPE_LABELS } from "./calc";
import { inputFromBody, type InvoiceBody } from "./query";
import { saveInvoice } from "./service";
import { itemCards } from "../inventory/items";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const DAY = 86_400_000;
export const TEMPLATE_TYPES: AccInvoiceType[] = ["SALES", "PURCHASE", "PROFORMA"];
export const RECUR_TYPES: AccInvoiceType[] = ["SALES", "PURCHASE"];
/** هر اجرا حداکثر این تعداد دوره‌ی عقب‌افتاده را می‌گیرد */
const MAX_PERIODS = 24;

export interface TemplateLine {
  productId: string | null;
  title: string | null;
  qty: number;
  packSize: number | null;
  unitPrice: string;
  discount: string;
  vatRateBp: number;
  accountId: string | null;
}

export interface TemplateBody {
  warehouseId: string | null;
  pricesIncludeVat: boolean;
  invoiceDiscount: string;
  additions: string;
  additionsTitle: string | null;
  note: string | null;
  dueDays?: number | null;
  lines: TemplateLine[];
}

// ─────────────────────────── قالب ───────────────────────────

/** بدنه‌ی فرم ← شکل ذخیره‌ی قالب؛ همان اعتبارسنجی فرم و جمع با `calcInvoice` */
export function cleanTemplateBody(type: AccInvoiceType, raw: InvoiceBody): { body: TemplateBody; total: bigint } {
  const input = inputFromBody({ ...raw, type, date: "2000-01-01", partyId: "template", refInvoiceId: null });
  if (!input.lines.length) throw new AccError("قالب دست‌کم یک ردیف می‌خواهد");
  if (input.lines.length > 300) throw new AccError("قالب حداکثر ۳۰۰ ردیف دارد");
  let total = 0n;
  try {
    total = calcInvoice({
      lines: input.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, packSize: l.packSize, discount: l.discount, vatRateBp: l.vatRateBp })),
      invoiceDiscount: input.invoiceDiscount,
      additions: input.additions,
      pricesIncludeVat: input.pricesIncludeVat,
    }).total;
  } catch (e) {
    if (e instanceof CalcError) throw new AccError(e.message);
    throw e;
  }
  for (const [i, l] of input.lines.entries()) {
    if (!l.productId && !l.accountId) throw new AccError(`ردیف ${faNum(i + 1)}: کالا یا حساب خدمت را انتخاب کنید`);
  }
  return {
    total,
    body: {
      warehouseId: input.warehouseId ?? null,
      pricesIncludeVat: !!input.pricesIncludeVat,
      invoiceDiscount: String(input.invoiceDiscount ?? 0n),
      additions: String(input.additions ?? 0n),
      additionsTitle: input.additionsTitle?.trim() || null,
      note: input.note?.trim() || null,
      lines: input.lines.map((l) => ({
        productId: l.productId ?? null,
        title: l.title?.trim() || null,
        qty: l.qty,
        packSize: l.packSize ?? null,
        unitPrice: String(l.unitPrice),
        discount: String(l.discount ?? 0n),
        vatRateBp: l.vatRateBp ?? 0,
        accountId: l.productId ? null : l.accountId ?? null,
      })),
    },
  };
}

/** فاکتور موجود ← بدنه‌ی قالب (سریال، مرجع و ردیف سفارش نمی‌آیند) */
export async function bodyFromInvoice(db: Db, invoiceId: string): Promise<{ type: AccInvoiceType; partyId: string; body: InvoiceBody }> {
  const inv = await db.accInvoice.findUnique({ where: { id: invoiceId }, include: { lines: { orderBy: { seq: "asc" } } } });
  if (!inv) throw new AccError("فاکتور پیدا نشد", 404);
  if (!TEMPLATE_TYPES.includes(inv.type)) throw new AccError("از برگشتی قالب ساخته نمی‌شود");
  return {
    type: inv.type,
    partyId: inv.partyId,
    body: {
      warehouseId: inv.warehouseId,
      pricesIncludeVat: inv.pricesIncludeVat,
      invoiceDiscount: String(inv.invoiceDiscount),
      additions: String(inv.additions),
      additionsTitle: inv.additionsTitle,
      note: inv.note,
      lines: inv.lines.map((l) => ({
        productId: l.productId,
        title: l.title,
        qty: l.qty,
        packSize: l.packSize,
        unitPrice: String(l.unitPrice),
        discount: String(l.discount),
        vatRateBp: l.vatRateBp,
        accountId: l.accountId,
      })),
    },
  };
}

export async function saveTemplate(
  tx: Tx,
  id: string | null,
  b: { name?: unknown; type?: unknown; partyId?: unknown; body?: InvoiceBody },
  actor: Actor,
) {
  const current = id ? await tx.accInvoiceTemplate.findUnique({ where: { id } }) : null;
  if (id && !current) throw new AccError("قالب پیدا نشد", 404);
  const name = String(b.name ?? current?.name ?? "").trim().slice(0, 120);
  if (!name) throw new AccError("نام قالب را بنویسید");
  const type = (current?.type ?? String(b.type ?? "")) as AccInvoiceType;
  if (!TEMPLATE_TYPES.includes(type)) throw new AccError("قالب فقط برای فروش، خرید و پیش‌فاکتور است");
  const dup = await tx.accInvoiceTemplate.findFirst({ where: { type, name, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
  if (dup) throw new AccError(`قالب «${name}» برای ${INVOICE_TYPE_LABELS[type]} از قبل هست؛ نام دیگری بگذارید`, 409);
  const partyId = b.partyId === undefined ? current?.partyId ?? null : typeof b.partyId === "string" && b.partyId ? b.partyId : null;
  if (partyId && !(await tx.accParty.findUnique({ where: { id: partyId }, select: { id: true } }))) throw new AccError("طرف حساب پیدا نشد", 404);
  const data: Prisma.AccInvoiceTemplateUncheckedUpdateInput = { name, partyId };
  if (b.body) {
    const c = cleanTemplateBody(type, b.body);
    if (c.body.warehouseId && !(await tx.accWarehouse.findUnique({ where: { id: c.body.warehouseId }, select: { id: true } }))) c.body.warehouseId = null;
    Object.assign(data, { body: c.body as unknown as Prisma.InputJsonValue, total: c.total, lineCount: c.body.lines.length });
  } else if (!current) throw new AccError("اقلام قالب نیامده");
  if (current) return tx.accInvoiceTemplate.update({ where: { id: current.id }, data });
  return tx.accInvoiceTemplate.create({
    data: { ...(data as Prisma.AccInvoiceTemplateUncheckedCreateInput), name, type, createdById: actor.id ?? null, createdByName: actor.name },
  });
}

export async function deleteTemplate(tx: Tx, id: string) {
  const t = await tx.accInvoiceTemplate.findUnique({ where: { id }, include: { _count: { select: { recurrings: true } } } });
  if (!t) throw new AccError("قالب پیدا نشد", 404);
  if (t._count.recurrings) throw new AccError(`این قالب در ${faNum(t._count.recurrings)} فاکتور مکرر به کار رفته؛ اول آن‌ها را حذف کنید یا قالب دیگری بدهید`, 409);
  await tx.accInvoiceTemplate.delete({ where: { id } });
  return t;
}

export async function listTemplates(db: Db, types: AccInvoiceType[]) {
  return db.accInvoiceTemplate.findMany({
    where: { type: { in: types } },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      type: true,
      total: true,
      lineCount: true,
      createdByName: true,
      updatedAt: true,
      party: { select: { id: true, name: true } },
      _count: { select: { recurrings: true } },
    },
  });
}

/** قالب برای پر کردن فرم — ردیف‌ها به شکل ردیف جزئیات فاکتور (عکس، کد، سریال، بسته) */
export async function templateForForm(db: Db, id: string) {
  const t = await db.accInvoiceTemplate.findUnique({ where: { id }, include: { party: { select: { id: true, code: true, name: true, mobile: true, isActive: true } } } });
  if (!t) return null;
  const body = t.body as unknown as TemplateBody;
  const cards = await itemCards(body.lines.map((l) => l.productId).filter((x): x is string => !!x), db as typeof prisma);
  const lines = body.lines.map((l, i) => {
    const c = l.productId ? cards.get(l.productId) : undefined;
    return {
      id: `t${i}`,
      productId: l.productId,
      title: l.title ?? c?.title ?? "",
      qty: l.qty,
      unitPrice: l.unitPrice,
      discount: l.discount,
      invoiceDiscountShare: "0",
      vatRateBp: l.vatRateBp,
      accountId: l.accountId,
      image: c?.image ?? null,
      sku: c?.code ?? null,
      returnedQty: 0,
      refLineId: null,
      poLineId: null,
      poLeft: null,
      hasSerial: c?.hasSerial ?? false,
      serials: [],
      unit: l.packSize ? c?.packUnit ?? "بسته" : null,
      packSize: l.packSize,
      itemUnit: c?.unit ?? null,
      itemPack: c?.packSize && c.packUnit ? { unit: c.packUnit, size: c.packSize } : null,
      missing: !!l.productId && !c,
    };
  });
  return { template: { id: t.id, name: t.name, type: t.type, total: t.total, party: t.party?.isActive ? t.party : null, ...body, lines } };
}

// ─────────────────────────── زمان‌بندی ───────────────────────────

/** موعد kام (k از صفر) — همیشه از تاریخ شروع، تا روز آخر ماه گم نشود */
export function occurrence(start: Date, unit: AccRecurUnit, everyN: number, k: number): Date {
  if (unit === "DAY") return new Date(start.getTime() + k * everyN * DAY);
  const j = toJalali(start);
  const idx = j.month - 1 + k * everyN;
  const y = j.year + Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return fromJalali(y, m, Math.min(j.day, jalaliMonthLength(y, m)))!;
}

/** نخستین موعد بعد از `after` (یا خود شروع) که از پایان نگذشته باشد */
export function nextOccurrence(r: { startDate: Date; unit: AccRecurUnit; everyN: number; endDate: Date | null }, after: Date | null): Date | null {
  for (let k = 0; k < 20_000; k++) {
    const d = occurrence(r.startDate, r.unit, r.everyN, k);
    if (r.endDate && d > r.endDate) return null;
    if (!after || d > after) return d;
  }
  return null;
}

export function upcoming(r: { startDate: Date; unit: AccRecurUnit; everyN: number; endDate: Date | null; nextDate: Date | null }, n = 5): Date[] {
  const out: Date[] = [];
  let d = r.nextDate;
  while (d && out.length < n) {
    out.push(d);
    d = nextOccurrence(r, d);
  }
  return out;
}

export function scheduleText(r: { unit: AccRecurUnit; everyN: number; startDate: Date }): string {
  if (r.unit === "DAY") return r.everyN === 1 ? "هر روز" : r.everyN === 7 ? "هر هفته" : `هر ${faNum(r.everyN)} روز`;
  const day = toJalali(r.startDate).day;
  const every = r.everyN === 1 ? "هر ماه" : r.everyN === 3 ? "هر سه ماه" : r.everyN === 12 ? "هر سال" : `هر ${faNum(r.everyN)} ماه`;
  return `${every}، روز ${faNum(day)}`;
}

// ─────────────────────────── فاکتور مکرر ───────────────────────────

export interface RecurringBody {
  title?: unknown;
  templateId?: unknown;
  everyN?: unknown;
  unit?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  dueDays?: unknown;
  issue?: unknown;
  auto?: unknown;
  isActive?: unknown;
  parties?: { partyId?: unknown; factor?: unknown }[];
}

const int = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))));
  return Number.isFinite(n) ? Math.trunc(n) : NaN;
};

export async function saveRecurring(tx: Tx, id: string | null, b: RecurringBody, actor: Actor) {
  const current = id ? await tx.accRecurringInvoice.findUnique({ where: { id } }) : null;
  if (id && !current) throw new AccError("فاکتور مکرر پیدا نشد", 404);
  const title = String(b.title ?? "").trim().slice(0, 120);
  if (!title) throw new AccError("عنوان را بنویسید (مثلاً «اجاره‌ی غرفه»)");
  const template = typeof b.templateId === "string" ? await tx.accInvoiceTemplate.findUnique({ where: { id: b.templateId } }) : null;
  if (!template) throw new AccError("قالب فاکتور را انتخاب کنید");
  if (!RECUR_TYPES.includes(template.type)) throw new AccError("فاکتور مکرر فقط از قالب فروش یا خرید ساخته می‌شود");
  const unit: AccRecurUnit = b.unit === "DAY" ? "DAY" : "MONTH";
  const everyN = int(b.everyN ?? 1);
  if (!(everyN >= 1 && everyN <= (unit === "DAY" ? 365 : 24))) throw new AccError(unit === "DAY" ? "فاصله بین ۱ تا ۳۶۵ روز است" : "فاصله بین ۱ تا ۲۴ ماه است");
  const startDate = parseDay(b.startDate);
  if (!startDate) throw new AccError("تاریخ نخستین فاکتور را انتخاب کنید");
  const endDate = b.endDate ? parseDay(b.endDate) : null;
  if (b.endDate && !endDate) throw new AccError("تاریخ پایان نامعتبر است");
  if (endDate && endDate < startDate) throw new AccError("تاریخ پایان پیش از شروع است");
  const dueDays = b.dueDays === undefined || b.dueDays === null || b.dueDays === "" ? null : int(b.dueDays);
  if (dueDays !== null && !(dueDays >= 0 && dueDays <= 365)) throw new AccError("مهلت پرداخت بین ۰ تا ۳۶۵ روز است");

  const raw = (b.parties ?? []).filter((p) => typeof p.partyId === "string" && p.partyId);
  if (!raw.length) throw new AccError(template.type === "PURCHASE" ? "دست‌کم یک فروشنده انتخاب کنید" : "دست‌کم یک مشتری انتخاب کنید");
  if (raw.length > 200) throw new AccError("حداکثر ۲۰۰ طرف حساب");
  const ids = raw.map((p) => String(p.partyId));
  if (new Set(ids).size !== ids.length) throw new AccError("یک شخص دو بار آمده است");
  const parties = await tx.accParty.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, isActive: true } });
  for (const pid of ids) {
    const p = parties.find((x) => x.id === pid);
    if (!p) throw new AccError("طرف حسابی پیدا نشد", 404);
    if (!p.isActive) throw new AccError(`«${p.name}» غیرفعال است`);
  }
  const rows = raw.map((p, seq) => {
    const factor = int(p.factor ?? 1);
    if (!(factor >= 1 && factor <= 10_000)) throw new AccError("ضریب باید عدد صحیح مثبت باشد");
    return { partyId: String(p.partyId), factor, seq };
  });

  const sched = { startDate, unit, everyN, endDate };
  const nextDate = nextOccurrence(sched, current?.lastDate ?? null);
  const data = {
    title,
    templateId: template.id,
    unit,
    everyN,
    startDate,
    endDate,
    dueDays,
    issue: b.issue === undefined ? current?.issue ?? true : !!b.issue,
    auto: b.auto === undefined ? current?.auto ?? false : !!b.auto,
    isActive: b.isActive === undefined ? current?.isActive ?? true : !!b.isActive,
    nextDate,
    lastError: null,
  };
  if (current) {
    await tx.accRecurringParty.deleteMany({ where: { recurringId: current.id } });
    return tx.accRecurringInvoice.update({ where: { id: current.id }, data: { ...data, parties: { create: rows } } });
  }
  return tx.accRecurringInvoice.create({ data: { ...data, createdById: actor.id ?? null, createdByName: actor.name, parties: { create: rows } } });
}

export async function listRecurring(db: Db, types: AccInvoiceType[]) {
  const today = todayKey();
  const rows = await db.accRecurringInvoice.findMany({
    where: { template: { type: { in: types } } },
    orderBy: [{ isActive: "desc" }, { nextDate: "asc" }, { title: "asc" }],
    include: {
      template: { select: { id: true, name: true, type: true, total: true } },
      parties: { orderBy: { seq: "asc" }, include: { party: { select: { id: true, code: true, name: true, mobile: true } } } },
    },
  });
  const counts = rows.length
    ? await Promise.all(rows.map((r) => db.accInvoice.count({ where: { sourceKey: { startsWith: `recur:${r.id}:` }, status: { not: "VOID" } } })))
    : [];
  return rows.map((r, i) => ({
    ...r,
    schedule: scheduleText(r),
    upcoming: upcoming(r, 4),
    due: r.isActive && !!r.nextDate && r.nextDate <= today,
    /** دوره‌های موعدرسیده تا امروز */
    dueCount: r.isActive ? countDue(r, today) : 0,
    invoiceCount: counts[i],
    perRun: r.parties.reduce((s, p) => s + r.template.total * BigInt(p.factor), 0n),
  }));
}

function countDue(r: { startDate: Date; unit: AccRecurUnit; everyN: number; endDate: Date | null; nextDate: Date | null }, today: Date): number {
  let n = 0;
  let d = r.nextDate;
  while (d && d <= today && n < 99) {
    n++;
    d = nextOccurrence(r, d);
  }
  return n;
}

const keyOf = (id: string, d: Date, partyId: string) => `recur:${id}:${d.toISOString().slice(0, 10)}:${partyId}`;

/**
 * صدور دوره‌های موعدرسیده تا `upTo` (پیش‌فرض امروز). همه یا هیچ؛ خطا بالا می‌رود و فراخواننده آن را روی ردیف می‌نویسد.
 */
export async function runRecurring(tx: Tx, id: string, actor: Actor, opts: { upTo?: Date } = {}) {
  await tx.$executeRaw`SELECT id FROM "AccRecurringInvoice" WHERE id = ${id} FOR UPDATE`;
  const r = await tx.accRecurringInvoice.findUnique({ where: { id }, include: { template: true, parties: { orderBy: { seq: "asc" }, include: { party: { select: { name: true } } } } } });
  if (!r) throw new AccError("فاکتور مکرر پیدا نشد", 404);
  if (!r.isActive) throw new AccError("این فاکتور مکرر متوقف است");
  const upTo = opts.upTo ?? todayKey();
  const body = r.template.body as unknown as TemplateBody;
  const batchId = randomUUID();
  const made: { id: string; number: number | null; partyName: string; date: Date; status: string }[] = [];
  let d = r.nextDate;
  let periods = 0;
  let last = r.lastDate;
  while (d && d <= upTo && periods < MAX_PERIODS) {
    for (const p of r.parties) {
      const sourceKey = keyOf(r.id, d, p.partyId);
      if (await tx.accInvoice.findUnique({ where: { sourceKey }, select: { id: true } })) continue;
      const due = r.dueDays !== null ? new Date(d.getTime() + r.dueDays * DAY) : null;
      const note = [body.note, `${r.title} — دوره‌ی ${formatJalali(d)}`].filter(Boolean).join("\n");
      try {
        const input = inputFromBody({
          type: r.template.type,
          date: d.toISOString().slice(0, 10),
          dueDate: due ? due.toISOString().slice(0, 10) : null,
          partyId: p.partyId,
          warehouseId: body.warehouseId,
          pricesIncludeVat: body.pricesIncludeVat,
          invoiceDiscount: body.invoiceDiscount,
          additions: body.additions,
          additionsTitle: body.additionsTitle,
          note,
          lines: body.lines.map((l) => ({ ...l, qty: l.qty * p.factor })),
        });
        const inv = await saveInvoice(tx, null, { ...input, sourceKey }, { issue: r.issue, allowOverCredit: true }, actor);
        await tx.accInvoice.update({ where: { id: inv.id }, data: { batchId } });
        made.push({ id: inv.id, number: inv.number, partyName: inv.partyName, date: d, status: inv.status });
      } catch (e) {
        if (e instanceof AccError) throw new AccError(`${p.party.name} (${formatJalali(d)}): ${e.message}`, e.status);
        throw e;
      }
    }
    last = d;
    periods++;
    d = nextOccurrence(r, d);
  }
  await tx.accRecurringInvoice.update({
    where: { id: r.id },
    data: { lastDate: last, nextDate: d, runCount: { increment: periods }, lastRunAt: new Date(), lastError: null },
  });
  return { batchId: made.length ? batchId : null, invoices: made, periods, more: !!d && d <= upTo };
}

/** پرش از یک دوره بی صدور (مثلاً ماهی که مستأجر نبود) */
export async function skipRecurring(tx: Tx, id: string) {
  const r = await tx.accRecurringInvoice.findUnique({ where: { id } });
  if (!r) throw new AccError("فاکتور مکرر پیدا نشد", 404);
  if (!r.nextDate) throw new AccError("دوره‌ی دیگری نمانده");
  return tx.accRecurringInvoice.update({ where: { id }, data: { lastDate: r.nextDate, nextDate: nextOccurrence(r, r.nextDate), lastError: null } });
}

/** زمان‌بند: هر فاکتور مکرر خودکارِ موعدرسیده در تراکنش خودش؛ خطا روی ردیف می‌ماند */
export async function runAutoRecurring(): Promise<{ invoices: number; failed: number }> {
  const today = todayKey();
  const due = await prisma.accRecurringInvoice.findMany({ where: { isActive: true, auto: true, nextDate: { lte: today } }, select: { id: true, title: true, lastError: true, createdById: true, createdByName: true } });
  let invoices = 0;
  let failed = 0;
  for (const r of due) {
    try {
      const out = await prisma.$transaction((tx) => runRecurring(tx, r.id, { id: r.createdById, name: `${r.createdByName} (فاکتور مکرر خودکار)` }), { timeout: 300_000 });
      invoices += out.invoices.length;
    } catch (e) {
      failed++;
      const msg = (e instanceof AccError ? e.message : "خطای غیرمنتظره").slice(0, 500);
      if (msg !== r.lastError) {
        await prisma.accRecurringInvoice.update({ where: { id: r.id }, data: { lastError: msg, lastRunAt: new Date() } });
        if (!(e instanceof AccError)) console.error(`[acc-recurring] ${r.title}:`, e);
      }
    }
  }
  return { invoices, failed };
}

