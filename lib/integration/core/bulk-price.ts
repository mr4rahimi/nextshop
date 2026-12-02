/**
 * افزایش (یا کاهش) گروهی قیمت پایه‌ی نگاشت‌ها — docs/integrations/bulk-price.md
 *
 * قیمت پایه = `IntegMapping.purchasePrice` (تومان). قیمت سایت و هر بازارگاه با
 * `calculatePrice` از قوانین قیمت روی همین عدد ساخته می‌شود، پس بالا بردن قیمت
 * پایه قیمت همه‌ی پلتفرم‌ها را به همان نسبت بالا می‌برد.
 *
 * منبع قیمت پایه‌ی نگاشت‌های تغییرکرده «دستی» می‌شود؛ وگرنه دور بعدی خواندن
 * بهای خرید از حسابداری (`syncPurchasePricesFromInternal` / حسابان) عدد را به
 * بهای قدیمی برمی‌گرداند. «برگرداندن» قیمت و منبع قبلی را با هم برمی‌گرداند.
 *
 * ارسال به پلتفرم‌ها جداست (`pushRunItems`) تا رابط بتواند دسته‌دسته بفرستد و
 * پیشرفت نشان دهد؛ ذخیره‌ی قیمت پایه یک تراکنش است.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calculatePrice, loadActiveRules, pickRule, repriceMappings } from "./pricing";

export type BulkMode = "PERCENT" | "FIXED";

export interface BulkScope {
  kind: "all" | "filter" | "pick";
  categoryIds?: string[];
  brandIds?: string[];
  mappingIds?: string[];
}

export interface BulkChange {
  mode: BulkMode;
  /** علامت‌دار؛ منفی = کاهش */
  value: number;
  roundTo?: number | null;
}

export interface BulkRow {
  mappingId: string;
  title: string;
  sku: string | null;
  image: string | null;
  source: "HESABAN" | "MANUAL";
  syncPriceEnabled: boolean;
  fromPrice: number | null;
  toPrice: number | null;
  /** قیمت فعلی و تازه‌ی سایت؛ تازه null = قانونی برای سایت نیست و قیمت سایت دست نمی‌خورد */
  shopFrom: number | null;
  shopTo: number | null;
  platforms: { code: string; from: number | null; to: number | null; rule: string | null }[];
  /** چرا رد می‌شود */
  skip: string | null;
}

const MAX_ROWS = 5000;

export function newBasePrice(from: number, c: BulkChange): number {
  let to = c.mode === "PERCENT" ? from * (1 + c.value / 100) : from + c.value;
  const r = c.roundTo && c.roundTo > 0 ? c.roundTo : 0;
  to = r ? (c.value >= 0 ? Math.ceil(to / r) * r : Math.floor(to / r) * r) : Math.round(to);
  return Math.max(0, to);
}

export function validateChange(c: Partial<BulkChange>): string | null {
  if (c.mode !== "PERCENT" && c.mode !== "FIXED") return "نوع تغییر (درصد یا مبلغ) را انتخاب کنید";
  if (typeof c.value !== "number" || !Number.isFinite(c.value) || c.value === 0) return "مقدار تغییر را وارد کنید";
  if (c.mode === "PERCENT" && (c.value <= -100 || c.value > 1000)) return "درصد باید بین ۱۰۰- و ۱۰۰۰ باشد";
  if (c.roundTo != null && (!Number.isInteger(c.roundTo) || c.roundTo < 0)) return "گرد کردن نامعتبر است";
  return null;
}

/** دسته‌ها با همه‌ی زیرشاخه‌هایشان */
async function expandCategories(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const all = await prisma.category.findMany({ select: { id: true, parentId: true } });
  const kids = new Map<string, string[]>();
  for (const c of all) if (c.parentId) kids.set(c.parentId, [...(kids.get(c.parentId) ?? []), c.id]);
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(kids.get(id) ?? []));
  }
  return [...out];
}

async function scopeWhere(scope: BulkScope): Promise<Prisma.IntegMappingWhereInput | null> {
  const and: Prisma.IntegMappingWhereInput[] = [{ isActive: true }];
  if (scope.kind === "pick") {
    const ids = [...new Set(scope.mappingIds ?? [])];
    if (!ids.length) return null;
    and.push({ id: { in: ids } });
  } else if (scope.kind === "filter") {
    const cats = await expandCategories(scope.categoryIds ?? []);
    const brands = scope.brandIds ?? [];
    if (!cats.length && !brands.length) return null;
    const pw: Prisma.ProductWhereInput = {
      ...(cats.length ? { categoryId: { in: cats } } : {}),
      ...(brands.length ? { brandId: { in: brands } } : {}),
    };
    const ids = (await prisma.product.findMany({ where: pw, select: { id: true } })).map((p) => p.id);
    if (!ids.length) return { id: "__none__" };
    and.push({ links: { some: { platformCode: "shop", isActive: true, externalId: { in: ids } } } });
  }
  return { AND: and };
}

/** پیش‌نمایش — هیچ چیزی نمی‌نویسد */
export async function previewBulk(scope: BulkScope, change: BulkChange): Promise<{ rows: BulkRow[]; truncated: boolean }> {
  const where = await scopeWhere(scope);
  if (!where) return { rows: [], truncated: false };

  const [mappings, rules, platforms] = await Promise.all([
    prisma.integMapping.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: MAX_ROWS + 1,
      select: {
        id: true, purchasePrice: true, purchasePriceSource: true, stock: true, syncPriceEnabled: true,
        links: { where: { isActive: true }, select: { platformCode: true, externalId: true, externalTitle: true } },
      },
    }),
    loadActiveRules(),
    prisma.integPlatform.findMany({ select: { code: true, type: true, isActive: true } }),
  ]);
  const truncated = mappings.length > MAX_ROWS;
  const list = mappings.slice(0, MAX_ROWS);
  const skipCode = new Set(platforms.filter((p) => p.type === "ACCOUNTING" || !p.isActive).map((p) => p.code));

  const shopIds = list.flatMap((m) => m.links.filter((l) => l.platformCode === "shop").map((l) => l.externalId));
  const products = shopIds.length
    ? await prisma.product.findMany({
        where: { id: { in: shopIds } },
        select: { id: true, title: true, sku: true, mainImage: true, price: true, categoryId: true, brandId: true },
      })
    : [];
  const pmap = new Map(products.map((p) => [p.id, p]));

  const rows: BulkRow[] = list.map((m) => {
    const shopLink = m.links.find((l) => l.platformCode === "shop");
    const p = shopLink ? pmap.get(shopLink.externalId) ?? null : null;
    const from = m.purchasePrice;
    const to = from != null && from > 0 ? newBasePrice(from, change) : null;
    const priceAt = (code: string, base: number | null) => {
      if (base == null) return { v: null, rule: null as string | null };
      const rule = pickRule(rules, code, p ? { categoryId: p.categoryId, brandId: p.brandId } : null);
      return rule ? { v: calculatePrice(rule, base, m.stock), rule: rule.name } : { v: null, rule: null };
    };
    const shopTo = shopLink ? priceAt("shop", to).v : null;
    return {
      mappingId: m.id,
      title: p?.title ?? m.links[0]?.externalTitle ?? m.links[0]?.externalId ?? "—",
      sku: p?.sku ?? null,
      image: p?.mainImage ?? null,
      source: m.purchasePriceSource,
      syncPriceEnabled: m.syncPriceEnabled,
      fromPrice: from,
      toPrice: to,
      shopFrom: p ? Number(p.price) : null,
      shopTo,
      platforms: m.links
        .filter((l) => l.platformCode !== "shop" && !skipCode.has(l.platformCode))
        .map((l) => {
          const a = priceAt(l.platformCode, from);
          const b = priceAt(l.platformCode, to);
          return { code: l.platformCode, from: a.v, to: b.v, rule: b.rule };
        }),
      skip: from == null || from <= 0 ? "قیمت پایه ندارد" : to === from ? "بی‌تغییر" : null,
    };
  });
  return { rows, truncated };
}

/**
 * ذخیره‌ی قیمت پایه‌ی تازه — یک تراکنش. ارسال به پلتفرم‌ها با `pushRunItems`.
 * `excludeIds` ردیف‌هایی است که کاربر در پیش‌نمایش تیکشان را برداشته.
 */
export async function applyBulk(
  scope: BulkScope,
  change: BulkChange,
  opts: { excludeIds?: string[]; byName: string; label: string },
): Promise<{ runId: string; count: number; pushIds: string[] }> {
  const { rows } = await previewBulk(scope, change);
  const exclude = new Set(opts.excludeIds ?? []);
  const take = rows.filter((r) => !r.skip && !exclude.has(r.mappingId));
  if (!take.length) throw new Error("ردیفی برای تغییر نمانده");

  const run = await prisma.$transaction(
    async (tx) => {
      const run = await tx.integPriceRun.create({
        data: {
          mode: change.mode,
          value: change.value,
          roundTo: change.roundTo || null,
          scope: { ...scope, label: opts.label } as Prisma.InputJsonValue,
          count: take.length,
          byName: opts.byName,
        },
      });
      for (const r of take) {
        // قیمت از لحظه‌ی پیش‌نمایش عوض شده باشد ← همان ردیف کنار گذاشته می‌شود
        const u = await tx.integMapping.updateMany({
          where: { id: r.mappingId, purchasePrice: r.fromPrice },
          data: { purchasePrice: r.toPrice, purchasePriceSource: "MANUAL" },
        });
        if (!u.count) continue;
        await tx.integPriceRunItem.create({
          data: { runId: run.id, mappingId: r.mappingId, title: r.title, fromPrice: r.fromPrice!, toPrice: r.toPrice!, fromSource: r.source },
        });
      }
      const n = await tx.integPriceRunItem.count({ where: { runId: run.id } });
      if (n !== take.length) await tx.integPriceRun.update({ where: { id: run.id }, data: { count: n } });
      return run;
    },
    { timeout: 120_000 },
  );

  const items = await prisma.integPriceRunItem.findMany({ where: { runId: run.id }, select: { mappingId: true } });
  const enabled = await prisma.integMapping.findMany({
    where: { id: { in: items.map((i) => i.mappingId) }, syncPriceEnabled: true },
    select: { id: true },
  });
  return { runId: run.id, count: items.length, pushIds: enabled.map((m) => m.id) };
}

/**
 * ارسال قیمت تازه‌ی چند نگاشت (یک دسته از رابط) و ثبت نتیجه روی ردیف‌های همان اجرا.
 * سایت همین حالا عوض می‌شود؛ بازارگاه‌ها گروهی از صف می‌روند تا باسلام با
 * ده‌ها درخواست پشت‌سرهم «درخواست بیش از حد» ندهد — docs/integrations/price-sync.md
 * کاربر خودش این تغییر را تأیید کرده، پس نگهبان جهش خاموش است.
 */
export async function pushRunItems(runId: string, mappingIds: string[]) {
  const ids = mappingIds.slice(0, 25);
  const out = { pushed: 0, failed: 0, skipped: 0, queued: 0 };
  let note = "";
  let failed = 0;
  try {
    const r = await repriceMappings(ids, { guard: false, reason: "افزایش گروهی قیمت" });
    const queued = Object.values(r.queued).reduce((a, b) => a + b, 0);
    out.pushed = r.shopUpdated;
    out.queued = queued;
    out.skipped = r.noRule;
    note = queued ? "سایت به‌روز شد · بازارگاه‌ها در صف ارسال" : "سایت به‌روز شد";
  } catch (e) {
    failed = 1;
    out.failed = ids.length;
    note = e instanceof Error ? e.message.slice(0, 200) : "خطا";
  }
  await prisma.integPriceRunItem.updateMany({
    where: { runId, mappingId: { in: ids } },
    data: { pushedAt: new Date(), pushNote: note, pushFailed: failed },
  });
  return out;
}

/**
 * برگرداندن یک اجرا: قیمت و منبع قبلی هر نگاشت، فقط اگر قیمتش هنوز همان قیمتِ
 * همین اجراست (بعدش دستی یا با اجرای دیگری عوض نشده باشد).
 */
export async function revertRun(runId: string, byName: string): Promise<{ reverted: number; kept: number; pushIds: string[] }> {
  const run = await prisma.integPriceRun.findUnique({ where: { id: runId }, include: { items: true } });
  if (!run) throw new Error("اجرا پیدا نشد");
  if (run.revertedAt) throw new Error("این اجرا قبلاً برگردانده شده");

  const ids: string[] = [];
  await prisma.$transaction(
    async (tx) => {
      for (const it of run.items) {
        const u = await tx.integMapping.updateMany({
          where: { id: it.mappingId, purchasePrice: it.toPrice },
          data: { purchasePrice: it.fromPrice, purchasePriceSource: it.fromSource },
        });
        if (u.count) ids.push(it.mappingId);
      }
      await tx.integPriceRun.update({ where: { id: runId }, data: { revertedAt: new Date(), revertedBy: byName } });
    },
    { timeout: 120_000 },
  );
  const enabled = ids.length
    ? await prisma.integMapping.findMany({ where: { id: { in: ids }, syncPriceEnabled: true }, select: { id: true } })
    : [];
  return { reverted: ids.length, kept: run.items.length - ids.length, pushIds: enabled.map((m) => m.id) };
}

export async function listRuns(take = 30) {
  const runs = await prisma.integPriceRun.findMany({ orderBy: { createdAt: "desc" }, take });
  const stats = runs.length
    ? await prisma.integPriceRunItem.groupBy({
        by: ["runId"],
        where: { runId: { in: runs.map((r) => r.id) } },
        _count: { _all: true, pushedAt: true },
        _sum: { pushFailed: true },
      })
    : [];
  const sm = new Map(stats.map((s) => [s.runId, s]));
  return runs.map((r) => ({
    ...r,
    pushed: sm.get(r.id)?._count.pushedAt ?? 0,
    failed: sm.get(r.id)?._sum.pushFailed ?? 0,
  }));
}

export async function runItems(runId: string) {
  return prisma.integPriceRunItem.findMany({ where: { runId }, orderBy: { title: "asc" } });
}
