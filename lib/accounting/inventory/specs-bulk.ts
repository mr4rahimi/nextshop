/**
 * کار گروهی روی مشخصات مدل‌ها — docs/plans/item-specs.md فاز ۲ (بخش ۹).
 *
 * - ویرایشگر جدولی: `gridView` / `saveGrid` — همه یا هیچ؛ اول همه‌ی خانه‌ها اعتبارسنجی می‌شوند.
 * - تبدیل مشخصه‌های قدیمی (`AccItemModel.specs.specs` از انتقال نرم‌افزار قبلی):
 *   `legacyKeys` / `planLegacy` / `commitLegacy`. مقدار موجود هرگز بازنویسی نمی‌شود.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "../errors";
import { groupTree } from "./counts";
import { displayValue, normalizeValue, publishModelSpecs, saveField, saveModelSpecs } from "./specs";

type Db = Prisma.TransactionClient | typeof prisma;

const norm = (s: string) =>
  s
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[‌‏‎]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const optionsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map((x) => String(x ?? "").trim()).filter(Boolean) : []);
const legacyOf = (raw: unknown): Record<string, string> => {
  const s = (raw as { specs?: unknown } | null)?.specs;
  if (!s || typeof s !== "object") return {};
  return Object.fromEntries(Object.entries(s as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k.trim(), (v as string).trim()]));
};

// ── ویرایشگر جدولی ──────────────────────────────────────────────────

export interface GridField {
  id: string;
  name: string;
  type: string;
  unit: string | null;
  options: string[];
  visibility: string;
  required: boolean;
  section: string | null;
}

export interface GridRow {
  id: string;
  code: string | null;
  title: string;
  items: number;
  hasProduct: boolean;
  /** بی‌قالب — با ذخیره قالب جدول را می‌گیرد */
  untemplated: boolean;
  values: Record<string, string>;
}

const GRID_MAX = 400;

export async function gridView(
  q: { templateId: string; groupId?: string | null; search?: string | null; untemplated?: boolean; incomplete?: boolean },
  db: Db = prisma,
) {
  const tpl = await db.accSpecTemplate.findUnique({ where: { id: q.templateId }, include: { fields: { orderBy: { sortOrder: "asc" }, include: { field: true } } } });
  if (!tpl) throw new AccError("قالب پیدا نشد", 404);
  const groups = q.groupId ? [...(await groupTree(db, q.groupId))] : null;
  const term = q.search?.trim();
  const where: Prisma.AccItemModelWhereInput = {
    OR: [{ templateId: tpl.id }, ...(q.untemplated ? [{ templateId: null }] : [])],
    ...(groups ? { groupId: { in: groups } } : {}),
    ...(term ? { AND: [{ OR: [{ title: { contains: term, mode: "insensitive" as const } }, { code: { startsWith: term } }] }] } : {}),
  };
  const [models, total] = await Promise.all([
    db.accItemModel.findMany({
      where,
      orderBy: [{ code: "asc" }, { title: "asc" }],
      take: GRID_MAX,
      select: { id: true, code: true, title: true, productId: true, templateId: true, _count: { select: { items: true } }, specValues: { select: { fieldId: true, value: true } } },
    }),
    db.accItemModel.count({ where }),
  ]);
  const fields: GridField[] = tpl.fields.map((tf) => ({
    id: tf.fieldId,
    name: tf.field.name,
    type: tf.field.type,
    unit: tf.field.unit,
    options: optionsOf(tf.field.options),
    visibility: tf.field.visibility,
    required: tf.required,
    section: tf.section,
  }));
  const ids = new Set(fields.map((f) => f.id));
  let rows: GridRow[] = models.map((m) => ({
    id: m.id,
    code: m.code,
    title: m.title,
    items: m._count.items,
    hasProduct: !!m.productId,
    untemplated: !m.templateId,
    values: Object.fromEntries(m.specValues.filter((v) => ids.has(v.fieldId)).map((v) => [v.fieldId, v.value])),
  }));
  if (q.incomplete) rows = rows.filter((r) => fields.some((f) => !r.values[f.id]));
  // شخص‌ها برای ستون تأمین‌کننده — عرضه‌کنندگان + هر شخصی که در جدول هست
  const partyIds = rows.flatMap((r) => fields.filter((f) => f.type === "PARTY").map((f) => r.values[f.id]).filter(Boolean));
  const parties = fields.some((f) => f.type === "PARTY")
    ? await db.accParty.findMany({
        where: { OR: [{ isSupplier: true, isActive: true }, { id: { in: partyIds } }] },
        orderBy: { name: "asc" },
        take: 1000,
        select: { id: true, name: true, code: true },
      })
    : [];
  return { template: { id: tpl.id, name: tpl.name }, fields, rows, total, capped: total > GRID_MAX, parties };
}

export interface GridSaveRow {
  modelId: string;
  values: Record<string, unknown>;
}

/** همه یا هیچ: خطای هر خانه با مدل و مشخصه برمی‌گردد و هیچ چیز نوشته نمی‌شود */
export async function saveGrid(templateId: string, rows: GridSaveRow[]) {
  if (!rows.length) throw new AccError("تغییری نیست");
  if (rows.length > GRID_MAX) throw new AccError(`حداکثر ${GRID_MAX.toLocaleString("fa-IR")} مدل در هر ذخیره`);
  const tpl = await prisma.accSpecTemplate.findUnique({ where: { id: templateId }, include: { fields: { include: { field: true } } } });
  if (!tpl) throw new AccError("قالب پیدا نشد", 404);
  const fieldOf = new Map(tpl.fields.map((f) => [f.fieldId, f.field]));
  const models = await prisma.accItemModel.findMany({ where: { id: { in: rows.map((r) => r.modelId) } }, select: { id: true, title: true, code: true, templateId: true } });
  const modelOf = new Map(models.map((m) => [m.id, m]));

  const errors: { modelId: string; fieldId: string | null; message: string }[] = [];
  const partyIds = new Set<string>();
  for (const r of rows) {
    const m = modelOf.get(r.modelId);
    if (!m) {
      errors.push({ modelId: r.modelId, fieldId: null, message: "مدل پیدا نشد" });
      continue;
    }
    if (m.templateId && m.templateId !== templateId) errors.push({ modelId: m.id, fieldId: null, message: "قالب این مدل در این میان عوض شده — جدول را دوباره بار کنید" });
    for (const [fid, raw] of Object.entries(r.values ?? {})) {
      const f = fieldOf.get(fid);
      if (!f) {
        errors.push({ modelId: m.id, fieldId: fid, message: "مشخصه در این قالب نیست" });
        continue;
      }
      try {
        const v = normalizeValue(f, raw);
        if (v && f.type === "PARTY") partyIds.add(v);
      } catch (e) {
        errors.push({ modelId: m.id, fieldId: fid, message: e instanceof Error ? e.message : "نامعتبر" });
      }
    }
  }
  if (partyIds.size) {
    const found = new Set((await prisma.accParty.findMany({ where: { id: { in: [...partyIds] } }, select: { id: true } })).map((p) => p.id));
    for (const r of rows) for (const [fid, raw] of Object.entries(r.values ?? {})) if (fieldOf.get(fid)?.type === "PARTY" && raw && !found.has(String(raw))) errors.push({ modelId: r.modelId, fieldId: fid, message: "شخص پیدا نشد" });
  }
  if (errors.length) return { ok: false as const, errors };

  let changed = 0;
  let published = 0;
  await prisma.$transaction(
    async (tx) => {
      for (const r of rows) {
        const res = await saveModelSpecs(tx, r.modelId, { templateId, values: r.values });
        changed += res.changed;
        if (res.published) published++;
      }
    },
    { timeout: 180_000, maxWait: 10_000 },
  );
  return { ok: true as const, models: rows.length, changed, published };
}

// ── تبدیل مشخصه‌های قدیمی ───────────────────────────────────────────

/** نام‌های رایج کلید قدیمی ← نام مشخصه‌ی کتابخانه */
const ALIASES: Record<string, string[]> = {
  "کد کالای تأمین‌کننده": ["کد تامین کننده", "کد تأمین کننده", "کد تامین‌کننده", "کد تأمین‌کننده", "کد عرضه کننده", "کد کالای تامین کننده"],
  "تأمین‌کننده": ["تامین کننده", "تأمین کننده", "عرضه کننده", "تولیدکننده", "تولید کننده", "تامین‌کننده"],
  "برند": ["مارک", "brand"],
  "طرح": ["طرح پارچه", "نقش"],
  "جنس پارچه": ["جنس", "پارچه"],
  "کشور سازنده": ["کشور", "ساخت"],
};

export async function legacyKeys(db: Db = prisma) {
  const [models, fields] = await Promise.all([
    db.accItemModel.findMany({ where: { specs: { not: Prisma.DbNull } }, select: { id: true, specs: true, templateId: true }, take: 50_000 }),
    db.accSpecField.findMany({ select: { id: true, name: true, type: true } }),
  ]);
  const stat = new Map<string, { models: number; values: Map<string, number> }>();
  for (const m of models)
    for (const [k, v] of Object.entries(legacyOf(m.specs))) {
      const s = stat.get(k) ?? { models: 0, values: new Map() };
      s.models++;
      s.values.set(v, (s.values.get(v) ?? 0) + 1);
      stat.set(k, s);
    }
  const suggest = (key: string) => {
    const nk = norm(key);
    const direct = fields.find((f) => norm(f.name) === nk);
    if (direct) return direct.id;
    for (const [name, al] of Object.entries(ALIASES)) if (al.some((a) => norm(a) === nk)) return fields.find((f) => norm(f.name) === norm(name))?.id ?? null;
    return null;
  };
  return [...stat]
    .map(([key, s]) => ({
      key,
      models: s.models,
      distinct: s.values.size,
      top: [...s.values].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([value, n]) => ({ value, n })),
      suggestedFieldId: suggest(key),
    }))
    .sort((a, b) => b.models - a.models);
}

export interface LegacyInput {
  /** قالبی که مدل‌های بی‌قالب می‌گیرند؛ مشخصه‌ی نگاشت‌شده‌ای که در قالب نیست به آخرش اضافه می‌شود */
  templateId: string;
  /** کلید قدیمی ← شناسه‌ی مشخصه (خالی = نادیده) */
  map: Record<string, string | null>;
  /** فقط مدل‌های این گروه (و زیرگروه‌ها) */
  groupId?: string | null;
  /** گزینه‌ی نبود SELECT/MULTI ساخته شود؛ وگرنه آن مقدار کنار می‌ماند */
  addOptions?: boolean;
}

interface LegacyWrite {
  modelId: string;
  fieldId: string;
  value: string;
}

async function buildLegacy(input: LegacyInput, db: Db) {
  const tpl = await db.accSpecTemplate.findUnique({ where: { id: input.templateId }, include: { fields: true } });
  if (!tpl) throw new AccError("قالب را انتخاب کنید", 404);
  const fieldIds = [...new Set(Object.values(input.map).filter((x): x is string => !!x))];
  if (!fieldIds.length) throw new AccError("دست‌کم یک کلید را به مشخصه‌ای نگاشت کنید");
  const fields = await db.accSpecField.findMany({ where: { id: { in: fieldIds } } });
  if (fields.length !== fieldIds.length) throw new AccError("یکی از مشخصه‌ها پیدا نشد", 404);
  const fieldOf = new Map(fields.map((f) => [f.id, f]));
  const groups = input.groupId ? [...(await groupTree(db, input.groupId))] : null;
  const models = await db.accItemModel.findMany({
    where: { specs: { not: Prisma.DbNull }, OR: [{ templateId: null }, { templateId: tpl.id }], ...(groups ? { groupId: { in: groups } } : {}) },
    select: { id: true, specs: true, templateId: true, specValues: { select: { fieldId: true } } },
    take: 50_000,
  });
  const otherTemplate = await db.accItemModel.count({ where: { specs: { not: Prisma.DbNull }, templateId: { notIn: [tpl.id] }, ...(groups ? { groupId: { in: groups } } : {}) } });

  // شخص‌ها با نام (تأمین‌کننده)
  const needParty = fields.some((f) => f.type === "PARTY");
  const parties = needParty ? await db.accParty.findMany({ where: { isActive: true }, select: { id: true, name: true, isSupplier: true }, take: 20_000 }) : [];
  const partyByName = new Map<string, string>();
  for (const p of parties.sort((a, b) => Number(a.isSupplier) - Number(b.isSupplier))) partyByName.set(norm(p.name), p.id);

  const writes: LegacyWrite[] = [];
  const newOptions = new Map<string, Set<string>>();
  const skipped = new Map<string, { fieldId: string; value: string; reason: string; n: number }>();
  const skip = (fieldId: string, value: string, reason: string) => {
    const k = `${fieldId}|${value}`;
    const s = skipped.get(k) ?? { fieldId, value, reason, n: 0 };
    s.n++;
    skipped.set(k, s);
  };
  let kept = 0;
  const touched = new Set<string>();
  for (const m of models) {
    const has = new Set(m.specValues.map((v) => v.fieldId));
    const seen = new Set<string>();
    for (const [key, raw] of Object.entries(legacyOf(m.specs))) {
      const fid = input.map[key];
      if (!fid) continue;
      const f = fieldOf.get(fid)!;
      if (has.has(fid) || seen.has(fid)) {
        kept++;
        continue;
      }
      let value: string | null = null;
      if (f.type === "PARTY") {
        value = partyByName.get(norm(raw)) ?? null;
        if (!value) skip(fid, raw, "شخصی با این نام نیست");
      } else if (f.type === "SELECT" || f.type === "MULTI") {
        const opts = optionsOf(f.options);
        const parts = f.type === "MULTI" ? raw.split(/[،,]/).map((x) => x.trim()).filter(Boolean) : [raw];
        const out: string[] = [];
        for (const p of parts) {
          const hit = opts.find((o) => norm(o) === norm(p)) ?? [...(newOptions.get(fid) ?? [])].find((o) => norm(o) === norm(p));
          if (hit) out.push(hit);
          else if (input.addOptions) {
            newOptions.set(fid, (newOptions.get(fid) ?? new Set()).add(p));
            out.push(p);
          } else skip(fid, p, "در گزینه‌ها نیست");
        }
        value = out.length ? out.join("، ") : null;
      } else {
        try {
          value = normalizeValue(f, raw);
        } catch (e) {
          skip(fid, raw, e instanceof Error ? e.message : "نامعتبر");
        }
      }
      if (value) {
        writes.push({ modelId: m.id, fieldId: fid, value });
        seen.add(fid);
        touched.add(m.id);
      }
    }
  }
  const missingInTemplate = fieldIds.filter((id) => !tpl.fields.some((f) => f.fieldId === id));
  return {
    tpl,
    fieldOf,
    writes,
    newOptions,
    summary: {
      models: touched.size,
      assignTemplate: models.filter((m) => !m.templateId && touched.has(m.id)).length,
      values: writes.length,
      kept,
      otherTemplate,
      addToTemplate: missingInTemplate.map((id) => fieldOf.get(id)!.name),
      newOptions: [...newOptions].map(([fid, set]) => ({ field: fieldOf.get(fid)!.name, values: [...set].slice(0, 30), count: set.size })),
      skipped: [...skipped.values()].sort((a, b) => b.n - a.n).slice(0, 60).map((s) => ({ field: fieldOf.get(s.fieldId)!.name, value: s.value, reason: s.reason, n: s.n })),
      skippedTotal: [...skipped.values()].reduce((n, s) => n + s.n, 0),
      sample: writes.slice(0, 8).map((w) => ({ field: fieldOf.get(w.fieldId)!.name, value: displayValue(fieldOf.get(w.fieldId)!, w.value, (id) => parties.find((p) => p.id === id)?.name) })),
    },
  };
}

/** پیش‌نمایش — هیچ چیز نوشته نمی‌شود */
export async function planLegacy(input: LegacyInput) {
  return (await buildLegacy(input, prisma)).summary;
}

export async function commitLegacy(input: LegacyInput) {
  return prisma.$transaction(
    async (tx) => {
      const b = await buildLegacy(input, tx);
      // ۱) گزینه‌های تازه
      for (const [fid, set] of b.newOptions) {
        const f = b.fieldOf.get(fid)!;
        await saveField(tx, fid, { name: f.name, type: f.type, unit: f.unit, visibility: f.visibility, hint: f.hint, options: [...optionsOf(f.options), ...set] });
      }
      // ۲) مشخصه‌های نبود در قالب، آخر قالب
      let order = b.tpl.fields.reduce((n, f) => Math.max(n, f.sortOrder), 0);
      for (const fid of new Set(b.writes.map((w) => w.fieldId)))
        if (!b.tpl.fields.some((f) => f.fieldId === fid)) await tx.accSpecTemplateField.create({ data: { templateId: b.tpl.id, fieldId: fid, section: "از نرم‌افزار قبلی", sortOrder: ++order } });
      // ۳) قالب مدل‌های بی‌قالب و مقدارها
      const modelIds = [...new Set(b.writes.map((w) => w.modelId))];
      await tx.accItemModel.updateMany({ where: { id: { in: modelIds }, templateId: null }, data: { templateId: b.tpl.id } });
      await tx.accModelSpec.createMany({ data: b.writes, skipDuplicates: true });
      // ۴) تأمین‌کننده ← کالاهای بی‌عرضه‌کننده
      for (const w of b.writes) {
        const f = b.fieldOf.get(w.fieldId)!;
        if (f.type === "PARTY" && ["تأمین کننده", "تامین کننده", "عرضه کننده", "تولیدکننده", "تولید کننده"].includes(norm(f.name)))
          await tx.accItem.updateMany({ where: { modelId: w.modelId, supplierId: null }, data: { supplierId: w.value } });
      }
      // ۵) انتشار به سایت
      const withProduct = await tx.accItemModel.findMany({ where: { id: { in: modelIds }, productId: { not: null } }, select: { id: true } });
      for (const m of withProduct) await publishModelSpecs(tx, m.id);
      return { ...b.summary, published: withProduct.length };
    },
    { timeout: 300_000, maxWait: 10_000 },
  );
}
