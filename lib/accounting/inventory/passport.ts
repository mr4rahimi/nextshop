/**
 * شناسنامه‌ی کالا — docs/plans/item-specs.md بخش ۴.
 *
 * یک کد (کد تنوع، کد مدل، بارکد، کد قبلی) ← همه‌چیز: مشخصات مدل، ویژگی‌های تنوع، موجودی هر
 * انبار، ماتریس تنوع‌های هم‌مدل، بها و قیمت، تأمین، فروش و کانال‌ها، خریداران.
 *
 * فقط خواندن. فروش = `lineTotal − vatAmount` ردیف فاکتور فروش صادرشده، برگشت از فروش منفی —
 * همان تعریف `reports/sales.ts`.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toJalali, jalaliMonthName } from "@/lib/club/jalali";
import { AccError } from "../errors";
import { CHANNEL_LABELS } from "../reports/profit";
import { exactItem, itemSearchWhere, normalizeItemCode } from "./items";
import { getModelSpecs, type ModelSpecs } from "./specs";

type Db = Prisma.TransactionClient | typeof prisma;

const DAY = 86_400_000;

export type PassportHit =
  | { kind: "item"; itemId: string }
  | { kind: "model"; modelId: string }
  | { kind: "list"; models: { id: string; title: string; code: string | null; items: number }[]; items: { id: string; title: string; code: string }[] };

/** کد ← کالا یا مدل؛ نبود ← فهرست شبیه‌ها */
export async function resolvePassport(raw: string, db: Db = prisma): Promise<PassportHit> {
  const term = raw.trim();
  if (!term) throw new AccError("کد، بارکد یا نام کالا را بنویسید");
  const code = normalizeItemCode(term);
  if (code) {
    const model = await db.accItemModel.findUnique({ where: { code }, select: { id: true } });
    if (model) return { kind: "model", modelId: model.id };
    const legacy = await db.accLegacyItem.findUnique({ where: { code }, select: { itemId: true, modelId: true } });
    if (legacy?.itemId) return { kind: "item", itemId: legacy.itemId };
    if (legacy) return { kind: "model", modelId: legacy.modelId };
    const item = await exactItem(code, db);
    if (item) return { kind: "item", itemId: item };
  }
  const [models, items] = await Promise.all([
    db.accItemModel.findMany({
      where: { OR: [{ title: { contains: term, mode: "insensitive" } }, ...(code ? [{ code: { startsWith: code } }] : [])] },
      orderBy: { title: "asc" },
      take: 12,
      select: { id: true, title: true, code: true, _count: { select: { items: true } } },
    }),
    db.accItem.findMany({ where: { ...(await itemSearchWhere(term, db)), isActive: true }, orderBy: { title: "asc" }, take: 12, select: { id: true, title: true, code: true } }),
  ]);
  if (models.length + items.length === 1) return models.length ? { kind: "model", modelId: models[0].id } : { kind: "item", itemId: items[0].id };
  return { kind: "list", models: models.map((m) => ({ id: m.id, title: m.title, code: m.code, items: m._count.items })), items };
}

export interface SaleLine {
  invoiceId: string;
  number: number | null;
  type: "SALES" | "SALES_RETURN";
  date: Date;
  partyId: string;
  partyName: string;
  itemId: string;
  itemCode: string;
  qty: number;
  amount: bigint;
  channel: string;
  /** «۱۴۰۵-۰۸» لاتین — کلید ماه */
  month: string;
}

export interface Passport {
  scope: "item" | "model";
  item: {
    id: string;
    code: string;
    title: string;
    unit: string;
    attrs: { axis: string; value: string; hex: string | null }[];
    barcodes: string[];
    isActive: boolean;
    supplier: { id: string; name: string } | null;
  } | null;
  model: { id: string; title: string; code: string | null; group: string | null } | null;
  specs: ModelSpecs | null;
  product: { id: string; title: string; slug: string; isActive: boolean; image: string | null; variant: string | null } | null;
  /** ماتریس تنوع‌های هم‌مدل */
  variants: { id: string; code: string; title: string; attrs: Record<string, string>; stock: number; sold90: number; isActive: boolean }[];
  axes: string[];
  stock: { total: number; sellable: number; warehouses: { id: string; name: string; qty: number; sellable: boolean }[] };
  cost: { avg: bigint | null; last: bigint | null; value: bigint };
  prices: { shop: bigint | null; site: bigint | null; siteSale: bigint | null; marginBp: number | null };
  purchases: { invoiceId: string; number: number | null; date: Date; partyId: string; partyName: string; itemCode: string; qty: number; unitPrice: bigint }[];
  sales: {
    windows: { days: 30 | 90 | 365; qty: number; amount: bigint }[];
    avgMonthly: number;
    daysOfCover: number | null;
    sellThroughBp: number | null;
    returnsQty: number;
    returnRateBp: number | null;
    firstSale: Date | null;
    lastSale: Date | null;
    months: { key: string; label: string; qty: number; amount: bigint }[];
    channels: { key: string; label: string; qty: number; amount: bigint }[];
    lines: SaleLine[];
  };
  buyers: {
    ages: { key: string; label: string; qty: number }[];
    genders: { key: string; label: string; qty: number }[];
    cities: { city: string; qty: number }[];
    known: number;
    total: number;
  };
}

const monthKey = (d: Date) => {
  const j = toJalali(d);
  return `${j.year}-${String(j.month).padStart(2, "0")}`;
};

const AGE_BUCKETS: { key: string; label: string; max: number }[] = [
  { key: "u18", label: "زیر ۱۸", max: 18 },
  { key: "18", label: "۱۸ تا ۲۴", max: 25 },
  { key: "25", label: "۲۵ تا ۳۴", max: 35 },
  { key: "35", label: "۳۵ تا ۴۴", max: 45 },
  { key: "45", label: "۴۵ تا ۵۴", max: 55 },
  { key: "55", label: "۵۵ و بالاتر", max: 200 },
];

export async function passport(target: { itemId?: string | null; modelId?: string | null }, db: Db = prisma): Promise<Passport> {
  // ── کالا و مدل ──
  const item = target.itemId
    ? await db.accItem.findUnique({
        where: { id: target.itemId },
        select: {
          id: true,
          code: true,
          title: true,
          unit: true,
          isActive: true,
          modelId: true,
          salePrice: true,
          supplier: { select: { id: true, name: true } },
          barcodes: { select: { barcode: true } },
          attrs: { select: { axis: { select: { name: true, sortOrder: true } }, value: { select: { value: true } } } },
        },
      })
    : null;
  if (target.itemId && !item) throw new AccError("کالا پیدا نشد", 404);
  const modelId = item?.modelId ?? target.modelId ?? null;
  const model = modelId
    ? await db.accItemModel.findUnique({ where: { id: modelId }, select: { id: true, title: true, code: true, productId: true, group: { select: { name: true } } } })
    : null;
  if (!item && !model) throw new AccError("مدل پیدا نشد", 404);

  const modelItems = model
    ? await db.accItem.findMany({
        where: { modelId: model.id },
        orderBy: { code: "asc" },
        select: { id: true, code: true, title: true, isActive: true, salePrice: true, attrs: { select: { axisId: true, axis: { select: { name: true, sortOrder: true } }, value: { select: { value: true, sortOrder: true } } } } },
      })
    : [];
  const scopeIds = item ? [item.id] : modelItems.map((i) => i.id);
  const allIds = [...new Set([...scopeIds, ...modelItems.map((i) => i.id)])];
  const codeOf = new Map<string, string>([...modelItems.map((i) => [i.id, i.code] as const), ...(item ? [[item.id, item.code] as const] : [])]);

  // ── رنگ تنوع (نمونه‌رنگ فروشگاه هم‌نام) ──
  const colorValues = item?.attrs.map((a) => a.value.value) ?? [];
  const hexRows = colorValues.length ? await db.attributeValue.findMany({ where: { value: { in: colorValues }, colorHex: { not: null } }, select: { value: true, colorHex: true } }) : [];
  const hexOf = new Map(hexRows.map((h) => [h.value, h.colorHex]));

  // ── موجودی و بها ──
  const [stocks, warehouses, costs] = await Promise.all([
    db.accStock.findMany({ where: { productId: { in: allIds }, qty: { not: 0 } }, select: { productId: true, warehouseId: true, qty: true } }),
    db.accWarehouse.findMany({ select: { id: true, name: true, sellable: true }, orderBy: [{ isDefault: "desc" }, { code: "asc" }] }),
    db.accProductCost.findMany({ where: { productId: { in: scopeIds } }, select: { qtyOnHand: true, totalValue: true, avgCost: true, lastCost: true } }),
  ]);
  const scopeSet = new Set(scopeIds);
  const whQty = new Map<string, number>();
  const stockOf = new Map<string, number>();
  for (const s of stocks) {
    stockOf.set(s.productId, (stockOf.get(s.productId) ?? 0) + s.qty);
    if (scopeSet.has(s.productId)) whQty.set(s.warehouseId, (whQty.get(s.warehouseId) ?? 0) + s.qty);
  }
  const whRows = warehouses.filter((w) => whQty.get(w.id)).map((w) => ({ id: w.id, name: w.name, qty: whQty.get(w.id)!, sellable: w.sellable }));
  const totalStock = whRows.reduce((n, w) => n + w.qty, 0);
  const sellable = whRows.filter((w) => w.sellable).reduce((n, w) => n + w.qty, 0);
  const qtyOnHand = costs.reduce((n, c) => n + c.qtyOnHand, 0);
  const value = costs.reduce((n, c) => n + c.totalValue, 0n);
  const avg = qtyOnHand > 0 ? value / BigInt(qtyOnHand) : costs.length === 1 ? costs[0].avgCost || null : null;
  const lastCost = costs.length === 1 ? costs[0].lastCost || null : null;

  // ── محصول سایت ──
  const variant = item ? await db.productVariant.findUnique({ where: { accItemId: item.id }, select: { productId: true, title: true, price: true, salePrice: true } }) : null;
  const productId = variant?.productId ?? model?.productId ?? (item ? (await db.product.findUnique({ where: { id: item.id }, select: { id: true } }))?.id : null) ?? null;
  const prod = productId
    ? await db.product.findUnique({ where: { id: productId }, select: { id: true, title: true, slug: true, isActive: true, mainImage: true, price: true, salePrice: true, priceFrom: true } })
    : null;
  const site = variant?.price ?? (prod ? (prod.priceFrom ?? prod.price) : null);
  const siteSale = variant ? (variant.salePrice ?? (variant.price ? null : prod?.salePrice ?? null)) : (prod?.salePrice ?? null);
  const shop = item ? item.salePrice : (modelItems.find((i) => i.salePrice)?.salePrice ?? null);
  const priceForMargin = siteSale ?? site ?? shop;
  const marginBp = priceForMargin && avg && priceForMargin > 0n ? Number(((priceForMargin - avg) * 10_000n) / priceForMargin) : null;

  // ── خریدها ──
  const purchaseLines = await db.accInvoiceLine.findMany({
    where: { productId: { in: scopeIds }, invoice: { status: "ISSUED", type: "PURCHASE" } },
    orderBy: { invoice: { date: "desc" } },
    take: 10,
    select: { productId: true, qty: true, unitPrice: true, invoice: { select: { id: true, number: true, date: true, partyId: true, partyName: true } } },
  });

  // ── فروش ──
  const since = new Date(Date.now() - 365 * DAY);
  const saleLines = await db.accInvoiceLine.findMany({
    where: { productId: { in: allIds }, invoice: { status: "ISSUED", type: { in: ["SALES", "SALES_RETURN"] }, date: { gte: since } } },
    select: {
      productId: true,
      qty: true,
      lineTotal: true,
      vatAmount: true,
      invoice: { select: { id: true, number: true, type: true, date: true, partyId: true, partyName: true, channel: true, platformCode: true } },
    },
  });
  const invIds = [...new Set(saleLines.map((l) => l.invoice.id))];
  const [tickets, platforms] = await Promise.all([
    invIds.length ? db.accPosTicket.findMany({ where: { OR: [{ saleInvoiceId: { in: invIds } }, { returnInvoiceId: { in: invIds } }] }, select: { saleInvoiceId: true, returnInvoiceId: true } }) : [],
    db.integPlatform.findMany({ select: { code: true, name: true } }),
  ]);
  const posInv = new Set(tickets.flatMap((t) => [t.saleInvoiceId, t.returnInvoiceId]).filter((x): x is string => !!x));
  const platformName = new Map(platforms.map((p) => [p.code, p.name]));
  const channelOf = (inv: { id: string; channel: keyof typeof CHANNEL_LABELS; platformCode: string | null }): [string, string] => {
    if (posInv.has(inv.id)) return ["POS", "صندوق فروشگاه"];
    if (inv.platformCode) return [`MP:${inv.platformCode}`, platformName.get(inv.platformCode) ?? inv.platformCode];
    return [inv.channel, CHANNEL_LABELS[inv.channel]];
  };
  const channelLabel = new Map<string, string>();
  const lines: SaleLine[] = saleLines.map((l) => {
    const sign = l.invoice.type === "SALES" ? 1 : -1;
    const [ck, cl] = channelOf(l.invoice);
    channelLabel.set(ck, cl);
    return {
      invoiceId: l.invoice.id,
      number: l.invoice.number,
      type: l.invoice.type as "SALES" | "SALES_RETURN",
      date: l.invoice.date,
      partyId: l.invoice.partyId,
      partyName: l.invoice.partyName,
      itemId: l.productId!,
      itemCode: codeOf.get(l.productId!) ?? "",
      qty: sign * l.qty,
      amount: BigInt(sign) * (l.lineTotal - l.vatAmount),
      channel: ck,
      month: monthKey(l.invoice.date),
    };
  });
  const scopeLines = lines.filter((l) => scopeSet.has(l.itemId)).sort((a, b) => b.date.getTime() - a.date.getTime());
  const now = Date.now();
  const windows = ([30, 90, 365] as const).map((days) => {
    const ls = scopeLines.filter((l) => now - l.date.getTime() <= days * DAY);
    return { days, qty: ls.reduce((n, l) => n + l.qty, 0), amount: ls.reduce((n, l) => n + l.amount, 0n) };
  });
  const sold90Of = new Map<string, number>();
  for (const l of lines) if (now - l.date.getTime() <= 90 * DAY) sold90Of.set(l.itemId, (sold90Of.get(l.itemId) ?? 0) + l.qty);

  const [first, last] = await Promise.all([
    db.accInvoice.findFirst({ where: { status: "ISSUED", type: "SALES", lines: { some: { productId: { in: scopeIds } } } }, orderBy: { date: "asc" }, select: { date: true } }),
    db.accInvoice.findFirst({ where: { status: "ISSUED", type: "SALES", lines: { some: { productId: { in: scopeIds } } } }, orderBy: { date: "desc" }, select: { date: true } }),
  ]);
  // میانگین ماهانه روی ماه‌هایی که کالا واقعاً در فروش بود (حداکثر ۱۲)
  const activeMonths = first ? Math.min(12, Math.max(1, Math.round((now - first.date.getTime()) / (30 * DAY)))) : 1;
  const sold365 = windows[2].qty;
  const sold90 = windows[1].qty;
  const grossSold = scopeLines.filter((l) => l.type === "SALES").reduce((n, l) => n + l.qty, 0);
  const returnsQty = -scopeLines.filter((l) => l.type === "SALES_RETURN").reduce((n, l) => n + l.qty, 0);

  // ماه‌ها: ۱۲ ماه شمسی اخیر، حتی بی‌فروش
  const months: Passport["sales"]["months"] = [];
  const t = toJalali(new Date());
  for (let i = 11; i >= 0; i--) {
    let y = t.year;
    let m = t.month - i;
    while (m < 1) {
      m += 12;
      y--;
    }
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const ls = scopeLines.filter((l) => l.month === key);
    months.push({ key, label: jalaliMonthName(m), qty: ls.reduce((n, l) => n + l.qty, 0), amount: ls.reduce((n, l) => n + l.amount, 0n) });
  }
  const chMap = new Map<string, { qty: number; amount: bigint }>();
  for (const l of scopeLines) {
    const c = chMap.get(l.channel) ?? { qty: 0, amount: 0n };
    chMap.set(l.channel, { qty: c.qty + l.qty, amount: c.amount + l.amount });
  }
  const channels = [...chMap].map(([key, v]) => ({ key, label: channelLabel.get(key) ?? key, ...v })).sort((a, b) => b.qty - a.qty);

  // ── خریداران (فروش، نه برگشت) ──
  const buyLines = scopeLines.filter((l) => l.type === "SALES");
  const partyIds = [...new Set(buyLines.map((l) => l.partyId))];
  const parties = partyIds.length ? await db.accParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, userId: true, city: true, isMarketplace: true } }) : [];
  const profiles = await db.clubProfile.findMany({ where: { userId: { in: parties.map((p) => p.userId).filter((x): x is string => !!x) } }, select: { userId: true, birthDate: true, gender: true } });
  const profOf = new Map(profiles.map((p) => [p.userId, p]));
  const partyOf = new Map(parties.map((p) => [p.id, p]));
  const ages = new Map<string, number>();
  const genders = new Map<string, number>();
  const cities = new Map<string, number>();
  let known = 0;
  for (const l of buyLines) {
    const p = partyOf.get(l.partyId);
    const prof = p?.userId ? profOf.get(p.userId) : undefined;
    if (prof?.birthDate) {
      const age = (now - prof.birthDate.getTime()) / (365.25 * DAY);
      const b = AGE_BUCKETS.find((x) => age < x.max)!;
      ages.set(b.key, (ages.get(b.key) ?? 0) + l.qty);
    }
    if (prof?.gender) genders.set(prof.gender, (genders.get(prof.gender) ?? 0) + l.qty);
    if (prof?.birthDate || prof?.gender) known += l.qty;
    if (p?.city && !p.isMarketplace) cities.set(p.city.trim(), (cities.get(p.city.trim()) ?? 0) + l.qty);
  }
  const GENDER: Record<string, string> = { male: "مرد", female: "زن", MALE: "مرد", FEMALE: "زن", M: "مرد", F: "زن" };

  // ── ماتریس ──
  const axisOrder = new Map<string, number>();
  for (const i of modelItems) for (const a of i.attrs) axisOrder.set(a.axis.name, a.axis.sortOrder);
  const axes = [...axisOrder].sort((a, b) => a[1] - b[1]).map(([n]) => n);

  const specs = model ? await getModelSpecs(model.id, {}, db) : null;

  return {
    scope: item ? "item" : "model",
    item: item
      ? {
          id: item.id,
          code: item.code,
          title: item.title,
          unit: item.unit,
          attrs: item.attrs.sort((a, b) => a.axis.sortOrder - b.axis.sortOrder).map((a) => ({ axis: a.axis.name, value: a.value.value, hex: hexOf.get(a.value.value) ?? null })),
          barcodes: item.barcodes.map((b) => b.barcode),
          isActive: item.isActive,
          supplier: item.supplier,
        }
      : null,
    model: model ? { id: model.id, title: model.title, code: model.code, group: model.group?.name ?? null } : null,
    specs,
    product: prod ? { id: prod.id, title: prod.title, slug: prod.slug, isActive: prod.isActive, image: prod.mainImage, variant: variant?.title ?? null } : null,
    variants: modelItems.map((i) => ({
      id: i.id,
      code: i.code,
      title: i.title,
      attrs: Object.fromEntries(i.attrs.map((a) => [a.axis.name, a.value.value])),
      stock: stockOf.get(i.id) ?? 0,
      sold90: sold90Of.get(i.id) ?? 0,
      isActive: i.isActive,
    })),
    axes,
    stock: { total: totalStock, sellable, warehouses: whRows },
    cost: { avg, last: lastCost, value },
    prices: { shop, site, siteSale, marginBp },
    purchases: purchaseLines.map((l) => ({
      invoiceId: l.invoice.id,
      number: l.invoice.number,
      date: l.invoice.date,
      partyId: l.invoice.partyId,
      partyName: l.invoice.partyName,
      itemCode: codeOf.get(l.productId!) ?? "",
      qty: l.qty,
      unitPrice: l.unitPrice,
    })),
    sales: {
      windows,
      avgMonthly: Math.round((sold365 / activeMonths) * 10) / 10,
      daysOfCover: sold90 > 0 ? Math.round(totalStock / (sold90 / 90)) : null,
      sellThroughBp: sold365 + totalStock > 0 ? Math.round((Math.max(0, sold365) * 10_000) / (Math.max(0, sold365) + Math.max(0, totalStock))) : null,
      returnsQty,
      returnRateBp: grossSold > 0 ? Math.round((returnsQty * 10_000) / grossSold) : null,
      firstSale: first?.date ?? null,
      lastSale: last?.date ?? null,
      months,
      channels,
      lines: scopeLines.slice(0, 1500),
    },
    buyers: {
      ages: AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label, qty: ages.get(b.key) ?? 0 })),
      genders: [...genders].map(([k, qty]) => ({ key: k, label: GENDER[k] ?? k, qty })).sort((a, b) => b.qty - a.qty),
      cities: [...cities].map(([city, qty]) => ({ city, qty })).sort((a, b) => b.qty - a.qty).slice(0, 6),
      known,
      total: buyLines.reduce((n, l) => n + l.qty, 0),
    },
  };
}
