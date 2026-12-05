/**
 * تطبیق خروجی مدل با داده‌ی پنل — docs/plans/smart-entry.md «روند کار» و تصمیم ۵.
 *
 * فروشنده: شناسه‌ی ملی/کد اقتصادی ← تلفن (۸ رقم آخر) ← شباهت نام.
 * کالا: حافظه‌ی همین تأمین‌کننده (`AccSupplierItemMap`) ← کد/بارکد دقیق ← شباهت نام (امتیاز ۰ تا ۱).
 * هیچ چیزی اینجا نوشته نمی‌شود جز `learn` که فقط بعد از ثبت نهایی صدا زده می‌شود.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fromJalali } from "@/lib/club/jalali";
import { divRound } from "../invoices/calc";
import { exactItem } from "../inventory/items";
import { dayValue, todayKey } from "../dates";
import { faNum, formatAmount, toLatinDigits } from "../money";
import { big, emptyPurchaseDraft, type Candidate, type CheckContext, type DraftLine, type FlagLevel, type PurchaseDraft } from "./draft";
import type { Extracted } from "./read";
import type { SmartSettings } from "./settings";

type Db = Prisma.TransactionClient | typeof prisma;

// ── متن ─────────────────────────────────────────────────────────────────

export function normFa(v: string | null | undefined): string {
  return toLatinDigits(String(v ?? ""))
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ۀة]/g, "ه")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ً-ٰٟ]/g, "")
    .replace(/[‌‏‎]/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(["و", "با", "از", "به", "در", "مدل", "عدد", "رنگ", "سایز", "کد", "نوع", "the", "and", "of", "-"]);
const PARTY_STOP = new Set(["شرکت", "فروشگاه", "بازرگانی", "گروه", "سهامی", "خاص", "عام", "تولیدی", "صنایع", "پخش", "تجارت", "مسئولیت", "محدود", "موسسه", "آقای", "خانم", "co", "ltd"]);

export function tokens(v: string | null | undefined, stop = STOP): string[] {
  return [...new Set(normFa(v).split(" ").filter((t) => t && !stop.has(t) && (t.length > 1 || /\d/.test(t))))];
}

/** شباهت دو مجموعه‌ی واژه (Dice) — رقم‌ها (مدل، ظرفیت) وزن دوبرابر دارند */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const w = (t: string) => (/\d/.test(t) ? 2 : 1);
  const sb = new Set(b);
  let common = 0;
  for (const t of a) if (sb.has(t)) common += w(t);
  const total = a.reduce((s, t) => s + w(t), 0) + b.reduce((s, t) => s + w(t), 0);
  return total ? (2 * common) / total : 0;
}

/** کلید حافظه: کد کالای تأمین‌کننده (اگر هست) یا شرح نرمال‌شده */
export function supplierKeys(code: string | null, title: string): string[] {
  const keys: string[] = [];
  const c = normFa(code).replace(/\s/g, "");
  if (c.length >= 2) keys.push(`c:${c}`);
  const t = normFa(title);
  if (t) keys.push(`t:${t.slice(0, 250)}`);
  return keys;
}

// ── تاریخ و مبلغ ─────────────────────────────────────────────────────────

/** «1405/09/10»، «05/9/10»، «2026-12-01» → «YYYY-MM-DD» میلادی */
export function parsePrintedDate(v: string | null): string | null {
  if (!v) return null;
  const m = toLatinDigits(v).match(/(\d{2,4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,4})/);
  if (!m) return null;
  // روز/ماه/سال وقتی سال آخر آمده
  const yearLast = m[3].length === 4;
  let y = Number(yearLast ? m[3] : m[1]);
  const mo = Number(m[2]);
  const d = Number(yearLast ? m[1] : m[3]);
  if (y > 1900) {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return Number.isNaN(dt.getTime()) || dt.getUTCMonth() !== mo - 1 ? null : dayValue(dt);
  }
  if (y < 100) y += 1400;
  if (y < 1300 || y > 1500) return null;
  const g = fromJalali(y, mo, d);
  return g ? dayValue(g) : null;
}

const toToman = (v: string | null, rial: boolean): string => {
  const b = big(v);
  return (rial ? divRound(b < 0n ? 0n : b, 10n) : b < 0n ? 0n : b).toString();
};

// ── فروشنده ───────────────────────────────────────────────────────────────

/** نام فروشنده بی برچسب‌هایی که مدل گاهی به آن می‌چسباند («… شناسه ملی: ۱۰۳…») */
export function cleanPartyName(v: string | null): string | null {
  if (!v) return null;
  const t = v.split(/\s*(?:شناسه|کد\s*ملی|کد\s*اقتصادی|شماره\s*اقتصادی|تلفن|تلفکس|نشانی|آدرس|کد\s*پستی|[:：|])/)[0].trim();
  return t || v.trim();
}

export async function matchParty(db: Db, printed: PurchaseDraft["printed"]): Promise<Pick<PurchaseDraft, "partyId" | "partyName" | "partyMatch" | "partyCandidates">> {
  const base = { mergedIntoId: null, isActive: true } satisfies Prisma.AccPartyWhereInput;
  // هر رشته‌ی رقمی ۱۰ تا ۱۴ رقمی در هر فیلد چاپ‌شده (مدل گاهی شناسه را در نام یا نشانی می‌گذارد)
  const runs = (s: string | null) => (toLatinDigits(s ?? "").match(/\d{10,14}/g) ?? []);
  const ids = [...new Set([printed.nationalId, printed.economicCode, ...runs(printed.name), ...runs(printed.address)].filter((x): x is string => !!x && x.length >= 10))];
  if (ids.length) {
    const hit = await db.accParty.findFirst({
      where: { ...base, OR: [{ nationalId: { in: ids } }, { economicCode: { in: ids } }] },
      orderBy: { isSupplier: "desc" },
      select: { id: true, name: true },
    });
    if (hit) return { partyId: hit.id, partyName: hit.name, partyMatch: "id" };
  }
  const phoneText = [printed.phone, printed.name, printed.address].filter(Boolean).join(" ");
  const phones = [...new Set((toLatinDigits(phoneText).match(/\d[\d\s-]{6,}\d/g) ?? []).map((p) => p.replace(/\D/g, "")).filter((p) => p.length >= 8 && p.length <= 12 && !ids.includes(p)).map((p) => p.slice(-8)))];
  if (phones.length) {
    const hit = await db.accParty.findFirst({
      where: { ...base, OR: phones.flatMap((p) => [{ mobile: { endsWith: p } }, { phone: { contains: p } }]) },
      orderBy: { isSupplier: "desc" },
      select: { id: true, name: true },
    });
    if (hit) return { partyId: hit.id, partyName: hit.name, partyMatch: "phone" };
  }
  const want = tokens(cleanPartyName(printed.name), new Set([...STOP, ...PARTY_STOP])).filter((t) => !/^\d+$/.test(t));
  if (!want.length) return { partyId: null, partyName: null, partyMatch: null, partyCandidates: [] };
  const rows = await db.accParty.findMany({
    where: { ...base, OR: want.slice(0, 4).map((t) => ({ name: { contains: t, mode: "insensitive" as const } })) },
    select: { id: true, name: true, code: true, isSupplier: true, companyName: true },
    take: 60,
  });
  const scored = rows
    .map((r) => ({ r, score: Math.max(similarity(want, tokens(r.name, new Set([...STOP, ...PARTY_STOP]))), similarity(want, tokens(r.companyName, new Set([...STOP, ...PARTY_STOP])))) + (r.isSupplier ? 0.05 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  const candidates = scored.map((x) => ({ id: x.r.id, name: x.r.name, code: x.r.code, why: `شباهت نام ${faNum(Math.round(Math.min(1, x.score) * 100))}٪` }));
  const top = scored[0];
  if (top && top.score >= 0.6 && (!scored[1] || top.score - scored[1].score >= 0.1)) {
    return { partyId: top.r.id, partyName: top.r.name, partyMatch: "name", partyCandidates: candidates };
  }
  return { partyId: null, partyName: null, partyMatch: null, partyCandidates: candidates };
}

// ── کالا ──────────────────────────────────────────────────────────────────

interface ItemBrief {
  id: string;
  title: string;
  code: string;
  unit: string;
  packUnit: string | null;
  packSize: number | null;
  supplierId: string | null;
}
const ITEM_SELECT = { id: true, title: true, code: true, unit: true, packUnit: true, packSize: true, supplierId: true } as const;

/** ضریب پیش‌فرض: واحد چاپ‌شده همان بسته‌ی کارت کالاست ← اندازه‌ی بسته */
function guessFactor(unit: string | null, it: ItemBrief): number {
  if (!unit || !it.packUnit || !it.packSize) return 1;
  return normFa(unit) === normFa(it.packUnit) ? it.packSize : 1;
}

function attach(l: DraftLine, it: ItemBrief, match: DraftLine["match"], factor?: number): DraftLine {
  return { ...l, itemId: it.id, itemTitle: it.title, itemCode: it.code, itemPackSize: it.packSize, itemUnit: it.unit, factor: factor ?? guessFactor(l.unit, it), match };
}

export async function matchLines(db: Db, partyId: string | null, lines: DraftLine[]): Promise<DraftLine[]> {
  // حافظه‌ی همین تأمین‌کننده یک‌جا
  const allKeys = lines.flatMap((l) => supplierKeys(l.code, l.title));
  const maps = partyId && allKeys.length
    ? await db.accSupplierItemMap.findMany({ where: { partyId, key: { in: allKeys }, item: { isActive: true } }, include: { item: { select: ITEM_SELECT } } })
    : [];
  const byKey = new Map(maps.map((m) => [m.key, m]));
  // کالاهایی که قبلاً از همین تأمین‌کننده خریده شده‌اند — امتیاز کمی بیشتر
  const boughtFrom = partyId
    ? new Set((await db.accInvoiceLine.findMany({ where: { invoice: { partyId, type: "PURCHASE", status: "ISSUED" }, productId: { not: null } }, select: { productId: true }, distinct: ["productId"], take: 2000 })).map((r) => r.productId!))
    : new Set<string>();

  const out: DraftLine[] = [];
  for (const l of lines) {
    // ۱) حافظه — کد تأمین‌کننده مقدم است. ⚠️ بعضی فاکتورها (کرال) شرح همه‌ی سایزها را یکی چاپ می‌کنند و فقط
    //    بارکد فرق دارد؛ پس اگر ردیف کد دارد و فقط شرحش در حافظه است، پیشنهاد زرد است نه سبز.
    const keys = supplierKeys(l.code, l.title);
    const codeKey = keys.find((k) => k.startsWith("c:"));
    const byCode = codeKey ? byKey.get(codeKey) : undefined;
    const byTitle = byKey.get(keys.find((k) => k.startsWith("t:")) ?? "");
    if (byCode || (byTitle && !codeKey)) {
      const mem = (byCode ?? byTitle)!;
      out.push(attach(l, mem.item, "memory", mem.factor));
      continue;
    }
    // ۲) کد یا بارکد دقیق
    if (l.code) {
      const id = await exactItem(l.code, db);
      const it = id ? await db.accItem.findFirst({ where: { id, isActive: true }, select: ITEM_SELECT }) : null;
      if (it) {
        out.push(attach(l, it, "code"));
        continue;
      }
    }
    // شرح همین در حافظه هست ولی با کد دیگری — احتمالاً سایز/رنگ دیگر همان کالا
    if (byTitle) {
      out.push({ ...attach(l, byTitle.item, "fuzzy", byTitle.factor), score: 0.9, candidates: [{ id: byTitle.item.id, title: byTitle.item.title, code: byTitle.item.code, score: 0.9 }] });
      continue;
    }
    // ۳) شباهت نام
    const want = tokens(l.title);
    if (!want.length) {
      out.push(l);
      continue;
    }
    const probe = [...want].sort((a, b) => b.length - a.length).slice(0, 4);
    const rows = await db.accItem.findMany({
      where: { isActive: true, OR: probe.map((t) => ({ title: { contains: t, mode: "insensitive" as const } })) },
      select: ITEM_SELECT,
      take: 80,
    });
    const scored = rows
      .map((it) => ({ it, score: similarity(want, tokens(it.title)) + (it.supplierId === partyId || boughtFrom.has(it.id) ? 0.08 : 0) }))
      .sort((a, b) => b.score - a.score);
    const candidates: Candidate[] = scored.slice(0, 5).map((x) => ({ id: x.it.id, title: x.it.title, code: x.it.code, score: Math.round(Math.min(1, x.score) * 100) / 100 }));
    const top = scored[0];
    if (top && top.score >= 0.5) out.push({ ...attach(l, top.it, "fuzzy"), score: candidates[0].score, candidates });
    else out.push({ ...l, candidates });
  }
  return withLastPrices(db, partyId, out);
}

/** آخرین فی خرید هر کالا برای یک واحد پایه — اول از همین تأمین‌کننده، بعد از هر کس */
export async function withLastPrices(db: Db, partyId: string | null, lines: DraftLine[]): Promise<DraftLine[]> {
  const ids = [...new Set(lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  if (!ids.length) return lines;
  const rows = await db.accInvoiceLine.findMany({
    where: { productId: { in: ids }, invoice: { type: "PURCHASE", status: "ISSUED" } },
    orderBy: { invoice: { date: "desc" } },
    select: { productId: true, unitPrice: true, packSize: true, invoice: { select: { partyId: true } } },
    take: 500,
  });
  const per = (r: (typeof rows)[number]) => (r.packSize ? divRound(r.unitPrice, BigInt(r.packSize)) : r.unitPrice);
  return lines.map((l) => {
    if (!l.itemId) return { ...l, lastPrice: null };
    const r = rows.find((x) => x.productId === l.itemId && x.invoice.partyId === partyId) ?? rows.find((x) => x.productId === l.itemId);
    return { ...l, lastPrice: r ? per(r).toString() : null };
  });
}

// ── ساخت پیش‌نویس ─────────────────────────────────────────────────────────

export async function buildPurchaseDraft(db: Db, x: Extracted, vatRateBp: number): Promise<PurchaseDraft> {
  const rial = x.currency === "RIAL";
  const d = emptyPurchaseDraft();
  d.currency = rial ? "RIAL" : "TOMAN";
  d.printed = { ...x.seller, name: cleanPartyName(x.seller.name) };
  d.docRef = x.docNumber;
  d.dateText = x.date;
  d.date = parsePrintedDate(x.date);
  d.dueDate = parsePrintedDate(x.dueDate);
  d.invoiceDiscount = toToman(x.discount, rial);
  d.additions = toToman(x.additions, rial);
  d.additionsTitle = x.additionsTitle;
  d.vatTotal = toToman(x.vat, rial);
  d.printedTotal = x.total ? toToman(x.total, rial) : null;
  // خلاصه‌ی مدل کنار عکس دیده می‌شود، نه در شرح فاکتور (ممکن است نام‌ها را اشتباه بخواند)
  const lines: DraftLine[] = x.lines.map((l, i) => {
    const qty = l.qty ?? 0;
    let unitPrice = toToman(l.unitPrice, rial);
    const total = l.total ? toToman(l.total, rial) : null;
    // فی خوانده نشد ولی مبلغ ردیف و تعداد هست
    if (big(unitPrice) === 0n && total && qty > 0 && Number.isInteger(qty)) unitPrice = divRound(big(total), BigInt(qty)).toString();
    return {
      key: `l${i + 1}`,
      code: l.code,
      title: l.title,
      unit: l.unit,
      qty,
      unitPrice,
      discount: toToman(l.discount, rial),
      printedTotal: total,
      itemId: null,
      itemTitle: null,
      itemCode: null,
      itemPackSize: null,
      itemUnit: null,
      factor: 1,
      match: null,
    };
  });
  const party = await matchParty(db, d.printed);
  Object.assign(d, party);
  d.lines = await matchLines(db, d.partyId, lines);
  // نرخ مالیات: از نسبت مالیات چاپ‌شده به جمع پس از تخفیف، نزدیک نرخ تنظیمات ← همان نرخ
  const vat = big(d.vatTotal);
  if (vat > 0n) {
    const net = d.lines.reduce((s, l) => s + (big(l.unitPrice) * BigInt(Math.round(l.qty * 1000))) / 1000n - big(l.discount), 0n) - big(d.invoiceDiscount);
    const guess = net > 0n ? Number((vat * 10000n) / net) : vatRateBp;
    d.vatRateBp = Math.abs(guess - vatRateBp) <= 100 ? vatRateBp : Math.round(guess / 50) * 50;
  }
  return d;
}

// ── زمینه‌ی کنترل‌ها ──────────────────────────────────────────────────────

export async function checkContext(db: Db, doc: { id: string; fileHash: string | null }, d: PurchaseDraft, s: SmartSettings): Promise<CheckContext> {
  const ids = [...new Set(d.lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const [settings, items] = await Promise.all([
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true } }),
    ids.length ? db.accItem.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, packSize: true, isActive: true, hasSerial: true } }) : [],
  ]);
  return {
    vatEnabled: !!settings?.vatEnabled,
    priceAlertPct: s.priceAlertPct,
    items: Object.fromEntries(items.map((i) => [i.id, { title: i.title, packSize: i.packSize, isActive: i.isActive, hasSerial: i.hasSerial }])),
    duplicates: await findDuplicates(db, doc, d),
    today: dayValue(todayKey()),
  };
}

const NOTE_REF = "شماره‌ی فاکتور فروشنده:";
/** یادداشت فاکتور ثبت‌شده — همین متن مبنای پیدا کردن تکراری است */
export const refNote = (ref: string) => `${NOTE_REF} ${ref}`;

export async function findDuplicates(db: Db, doc: { id: string; fileHash: string | null }, d: PurchaseDraft): Promise<CheckContext["duplicates"]> {
  const out: { level: FlagLevel; msg: string; href?: string | null }[] = [];
  const live = { id: { not: doc.id }, status: { not: "DISCARDED" } };
  if (doc.fileHash) {
    const same = await db.accSmartDoc.findFirst({ where: { ...live, fileHash: doc.fileHash }, select: { id: true, number: true, status: true } });
    if (same) out.push({ level: same.status === "POSTED" ? "red" : "amber", msg: `همین فایل قبلاً در مدرک ${faNum(same.number)} آپلود شده${same.status === "POSTED" ? " و ثبت شده است" : ""}`, href: `/admin/accounting/smart/${same.id}` });
  }
  if (d.partyId && d.docRef) {
    const ref = d.docRef.trim();
    const [other, inv] = await Promise.all([
      db.accSmartDoc.findFirst({ where: { ...live, partyId: d.partyId, docRef: ref, status: { in: ["POSTED", "AWAITING"] } }, select: { id: true, number: true } }),
      db.accInvoice.findFirst({ where: { partyId: d.partyId, type: "PURCHASE", status: { not: "VOID" }, note: { contains: refNote(ref) } }, select: { id: true, number: true } }),
    ]);
    if (other) out.push({ level: "red", msg: `فاکتور شماره‌ی ${ref} همین فروشنده در مدرک ${faNum(other.number)} ثبت شده است`, href: `/admin/accounting/smart/${other.id}` });
    else if (inv) out.push({ level: "red", msg: `فاکتور شماره‌ی ${ref} همین فروشنده قبلاً به‌عنوان فاکتور خرید ${inv.number ? faNum(inv.number) : "(پیش‌نویس)"} ثبت شده است`, href: `/admin/accounting/invoices/${inv.id}` });
  }
  if (d.partyId && d.date && d.printedTotal && big(d.printedTotal) > 0n) {
    const inv = await db.accInvoice.findFirst({
      where: { partyId: d.partyId, type: "PURCHASE", status: "ISSUED", date: new Date(`${d.date}T00:00:00.000Z`), total: big(d.printedTotal) },
      select: { id: true, number: true },
    });
    if (inv) out.push({ level: "amber", msg: `فاکتور خرید ${faNum(inv.number ?? 0)} با همین فروشنده، تاریخ و مبلغ ${formatAmount(d.printedTotal)} ثبت شده؛ تکراری نباشد`, href: `/admin/accounting/invoices/${inv.id}` });
  }
  return out;
}

// ── یادگیری ──────────────────────────────────────────────────────────────

/** بعد از ثبت نهایی: هر ردیف کالا ← حافظه‌ی همین تأمین‌کننده (کد و شرح هر دو) */
export async function learn(tx: Prisma.TransactionClient, d: PurchaseDraft) {
  if (!d.partyId) return;
  // شرحی که در همین فاکتور برای چند کالای متفاوت آمده (سایزها) کلید حافظه نمی‌شود
  const itemsOfTitle = new Map<string, Set<string>>();
  for (const l of d.lines) if (!l.skip && l.itemId) itemsOfTitle.set(normFa(l.title), (itemsOfTitle.get(normFa(l.title)) ?? new Set()).add(l.itemId));
  for (const l of d.lines) {
    if (l.skip || !l.itemId) continue;
    const factor = Math.max(1, Math.round(l.factor || 1));
    const lastPrice = divRound(big(l.unitPrice), BigInt(factor));
    for (const key of supplierKeys(l.code, l.title)) {
      if (key.startsWith("t:") && (itemsOfTitle.get(normFa(l.title))?.size ?? 0) > 1) continue;
      await tx.accSupplierItemMap.upsert({
        where: { partyId_key: { partyId: d.partyId, key } },
        create: { partyId: d.partyId, key, label: l.title.slice(0, 300), itemId: l.itemId, factor, lastPrice },
        update: { itemId: l.itemId, factor, lastPrice, label: l.title.slice(0, 300), hits: { increment: 1 } },
      });
    }
  }
}
