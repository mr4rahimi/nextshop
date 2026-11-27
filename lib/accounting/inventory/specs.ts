/**
 * قالب مشخصات و مشخصات مدل — docs/plans/item-specs.md.
 *
 * - کتابخانه (`AccSpecField`): یک «جنس پارچه» برای همه‌ی قالب‌ها.
 * - قالب (`AccSpecTemplate`): «بلوز»، «کت و شلوار» — مشخصه‌ها به ترتیب، با سرتیتر بخش.
 * - مقدار (`AccModelSpec`): یک بار روی **مدل**، برای همه‌ی رنگ‌ها و سایزها.
 *
 * ⚠️ تصمیم کاربر: مشخصه‌ی ثابت در یک مدل هرگز فرق نمی‌کند؛ هر چه فرق می‌کند (رنگ، سایز،
 *    دراپ) محور تنوع (`AccAxis`) است. مقدار در سطح تنوع ساخته نمی‌شود.
 * ⚠️ انتشار به سایت فقط از `publishModelSpecs`: ردیف‌های گروه مشخصات «مدیریت‌شده»
 *    (`SpecGroup.accTemplateId`) و `ProductAttribute` مشخصه‌های FILTER همین قالب؛ مشخصه‌ی
 *    INTERNAL هرگز در جدول‌های سایت نوشته نمی‌شود.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { slugify } from "@/lib/slug";
import { formatJalali } from "@/lib/club/jalali";
import { addAttributeValue } from "@/lib/variants-admin";
import { AccError } from "../errors";

type Db = Prisma.TransactionClient | typeof prisma;
type Tx = Prisma.TransactionClient;

export const FIELD_TYPES = ["TEXT", "NUMBER", "SELECT", "MULTI", "BOOL", "PARTY", "DATE"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const VISIBILITIES = ["INTERNAL", "PUBLIC", "FILTER"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "متن",
  NUMBER: "عدد",
  SELECT: "یک گزینه",
  MULTI: "چند گزینه",
  BOOL: "بله / خیر",
  PARTY: "شخص (تأمین‌کننده)",
  DATE: "تاریخ",
};

/** فیلتر سایت یک مقدار برای هر محصول می‌گیرد (`ProductAttribute` یکتا) */
const FILTERABLE: FieldType[] = ["SELECT", "TEXT", "NUMBER", "BOOL"];
/** مشخصه‌ی شخص (تأمین‌کننده) داخلی است — نام عرضه‌کننده نباید به سایت برسد */
const INTERNAL_ONLY: FieldType[] = ["PARTY"];

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
/** همان `normName` در to-product.ts — این‌جا تکرار شد تا دو ماژول هم را وارد نکنند */
const normName = (s: string) =>
  s
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u200c\u200f\u200e]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const MULTI_SEP = "، ";
const latin = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

export interface FieldRow {
  id: string;
  name: string;
  type: FieldType;
  unit: string | null;
  options: string[];
  visibility: Visibility;
  hint: string | null;
  storeAttributeId: string | null;
  storeAttribute: string | null;
  /** تعداد قالب‌ها و مدل‌های دارای مقدار */
  templates: number;
  models: number;
}

export interface TemplateFieldRow {
  fieldId: string;
  section: string | null;
  required: boolean;
}

export interface TemplateRow {
  id: string;
  name: string;
  groupId: string | null;
  axes: string[];
  fields: TemplateFieldRow[];
  models: number;
}

const optionsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map((x) => clean(typeof x === "object" && x ? (x as { value?: unknown }).value : x)).filter(Boolean) : []);
const axesOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);

// ── کتابخانه و قالب‌ها ──────────────────────────────────────────────

export async function listSpecLibrary(db: Db = prisma): Promise<{ fields: FieldRow[]; templates: TemplateRow[] }> {
  const [fields, templates, valueCounts, modelCounts] = await Promise.all([
    db.accSpecField.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { storeAttribute: { select: { title: true } }, _count: { select: { templates: true } } },
    }),
    db.accSpecTemplate.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { fields: { orderBy: { sortOrder: "asc" } } } }),
    db.accModelSpec.groupBy({ by: ["fieldId"], _count: { _all: true } }),
    db.accItemModel.groupBy({ by: ["templateId"], where: { templateId: { not: null } }, _count: { _all: true } }),
  ]);
  const vc = new Map(valueCounts.map((v) => [v.fieldId, v._count._all]));
  const mc = new Map(modelCounts.map((m) => [m.templateId!, m._count._all]));
  return {
    fields: fields.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type as FieldType,
      unit: f.unit,
      options: optionsOf(f.options),
      visibility: f.visibility as Visibility,
      hint: f.hint,
      storeAttributeId: f.storeAttributeId,
      storeAttribute: f.storeAttribute?.title ?? null,
      templates: f._count.templates,
      models: vc.get(f.id) ?? 0,
    })),
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      groupId: t.groupId,
      axes: axesOf(t.axes),
      fields: t.fields.map((x) => ({ fieldId: x.fieldId, section: x.section, required: x.required })),
      models: mc.get(t.id) ?? 0,
    })),
  };
}

export interface FieldInput {
  name?: unknown;
  type?: unknown;
  unit?: unknown;
  options?: unknown;
  visibility?: unknown;
  hint?: unknown;
}

export async function saveField(tx: Tx, id: string | null, input: FieldInput) {
  const name = clean(input.name);
  if (!name) throw new AccError("نام مشخصه را بنویسید");
  if (name.length > 60) throw new AccError("نام مشخصه کوتاه‌تر باشد");
  const type = (FIELD_TYPES as readonly string[]).includes(String(input.type)) ? (input.type as FieldType) : "TEXT";
  let visibility = (VISIBILITIES as readonly string[]).includes(String(input.visibility)) ? (input.visibility as Visibility) : "PUBLIC";
  if (INTERNAL_ONLY.includes(type)) visibility = "INTERNAL";
  if (visibility === "FILTER" && !FILTERABLE.includes(type)) throw new AccError("مشخصه‌ی «چند گزینه» و «تاریخ» قابل فیلتر نیست — «نمایش در سایت» را انتخاب کنید");
  const options = [...new Set((Array.isArray(input.options) ? input.options : String(input.options ?? "").split(/[\n،,]/)).map(clean).filter(Boolean))];
  if ((type === "SELECT" || type === "MULTI") && !options.length) throw new AccError("دست‌کم یک گزینه بنویسید");
  const dup = await tx.accSpecField.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
  if (dup) throw new AccError(`مشخصه‌ی «${name}» هست`, 409);

  const data = {
    name,
    type,
    unit: clean(input.unit) || null,
    options: type === "SELECT" || type === "MULTI" ? options : [],
    visibility,
    hint: clean(input.hint) || null,
  };
  if (!id) {
    const last = await tx.accSpecField.aggregate({ _max: { sortOrder: true } });
    return tx.accSpecField.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  }
  const before = await tx.accSpecField.findUnique({ where: { id } });
  if (!before) throw new AccError("مشخصه پیدا نشد", 404);
  if (before.type !== type && (await tx.accModelSpec.count({ where: { fieldId: id } }))) {
    throw new AccError("نوع مشخصه‌ای که مقدار دارد عوض نمی‌شود — مشخصه‌ی تازه بسازید");
  }
  return tx.accSpecField.update({ where: { id }, data });
}

export async function deleteField(tx: Tx, id: string) {
  const n = await tx.accModelSpec.count({ where: { fieldId: id } });
  if (n) throw new AccError(`این مشخصه روی ${n.toLocaleString("fa-IR")} مدل مقدار دارد — اول از قالب‌ها برش دارید یا مقدارها را پاک کنید`, 409);
  await tx.accSpecField.delete({ where: { id } });
}

export interface TemplateInput {
  name?: unknown;
  groupId?: unknown;
  axes?: unknown;
  fields?: unknown;
}

export async function saveTemplate(tx: Tx, id: string | null, input: TemplateInput) {
  const name = clean(input.name);
  if (!name) throw new AccError("نام قالب را بنویسید");
  const dup = await tx.accSpecTemplate.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
  if (dup) throw new AccError(`قالب «${name}» هست`, 409);
  const groupId = clean(input.groupId) || null;
  if (groupId && !(await tx.accItemGroup.findUnique({ where: { id: groupId }, select: { id: true } }))) throw new AccError("گروه کالا پیدا نشد", 404);
  const axisIds = axesOf(input.axes);
  if (axisIds.length) {
    const found = await tx.accAxis.count({ where: { id: { in: axisIds } } });
    if (found !== new Set(axisIds).size) throw new AccError("یکی از محورهای تنوع پیدا نشد", 404);
  }
  const rows = (Array.isArray(input.fields) ? input.fields : []) as { fieldId?: unknown; section?: unknown; required?: unknown }[];
  const fields: TemplateFieldRow[] = [];
  for (const r of rows) {
    const fieldId = clean(r.fieldId);
    if (!fieldId || fields.some((f) => f.fieldId === fieldId)) continue;
    fields.push({ fieldId, section: clean(r.section) || null, required: r.required === true });
  }
  if (fields.length) {
    const found = await tx.accSpecField.count({ where: { id: { in: fields.map((f) => f.fieldId) } } });
    if (found !== fields.length) throw new AccError("یکی از مشخصه‌ها پیدا نشد", 404);
  }

  const data = { name, groupId, axes: [...new Set(axisIds)] };
  let tplId = id;
  if (!tplId) {
    const last = await tx.accSpecTemplate.aggregate({ _max: { sortOrder: true } });
    tplId = (await tx.accSpecTemplate.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } })).id;
  } else {
    if (!(await tx.accSpecTemplate.findUnique({ where: { id: tplId }, select: { id: true } }))) throw new AccError("قالب پیدا نشد", 404);
    await tx.accSpecTemplate.update({ where: { id: tplId }, data });
    await tx.accSpecTemplateField.deleteMany({ where: { templateId: tplId } });
    // نام گروه مشخصات مدیریت‌شده‌ی سایت همراه قالب
    await tx.specGroup.updateMany({ where: { accTemplateId: tplId }, data: { title: name } });
  }
  if (fields.length) await tx.accSpecTemplateField.createMany({ data: fields.map((f, i) => ({ templateId: tplId!, ...f, sortOrder: i })) });
  return tx.accSpecTemplate.findUniqueOrThrow({ where: { id: tplId } });
}

export async function deleteTemplate(tx: Tx, id: string) {
  const n = await tx.accItemModel.count({ where: { templateId: id } });
  if (n) throw new AccError(`${n.toLocaleString("fa-IR")} مدل این قالب را دارند — اول قالب آن‌ها را عوض کنید`, 409);
  await tx.accSpecTemplate.delete({ where: { id } });
}

// ── قالب‌های آماده‌ی پوشاک ──────────────────────────────────────────

interface PresetField {
  name: string;
  type: FieldType;
  visibility: Visibility;
  options?: string[];
  unit?: string;
  hint?: string;
}

const PF: PresetField[] = [
  { name: "برند", type: "SELECT", visibility: "FILTER", options: ["متفرقه"], hint: "گزینه‌ی تازه را در «مشخصه‌ها» اضافه کنید؛ در سایت برند محصول هم می‌شود" },
  { name: "جنس پارچه", type: "SELECT", visibility: "FILTER", options: ["پنبه", "نخ", "ویسکوز", "لینن (کتان)", "پلی‌استر", "کرپ", "ساتن", "حریر", "شیفون", "مخمل", "جین", "کتان کش", "فاستونی", "پشم", "بافت", "ترکیبی"] },
  { name: "ترکیب الیاف", type: "TEXT", visibility: "PUBLIC", hint: "مثلاً «۸۰٪ پنبه، ۲۰٪ پلی‌استر»" },
  { name: "کالیته پارچه", type: "SELECT", visibility: "PUBLIC", options: ["اکسترا", "درجه یک", "درجه دو"] },
  { name: "وزن پارچه", type: "NUMBER", visibility: "PUBLIC", unit: "گرم بر متر مربع" },
  { name: "طرح", type: "SELECT", visibility: "FILTER", options: ["ساده", "راه‌راه", "چهارخانه", "گل‌دار", "طرح‌دار", "پیچازی", "خال‌خالی", "چاپی"] },
  { name: "سبک", type: "SELECT", visibility: "FILTER", options: ["رسمی", "اسپرت", "کژوال", "مجلسی", "اداری"] },
  { name: "یقه", type: "SELECT", visibility: "FILTER", options: ["گرد", "هفت", "انگلیسی", "دیپلمات", "ایستاده", "مردانه", "شومیزی", "کلاه‌دار", "قایقی"] },
  { name: "آستین", type: "SELECT", visibility: "FILTER", options: ["بلند", "سه‌ربع", "کوتاه", "حلقه‌ای", "بی‌آستین"] },
  { name: "قد", type: "SELECT", visibility: "PUBLIC", options: ["کوتاه", "متوسط", "بلند"] },
  { name: "فاق", type: "SELECT", visibility: "PUBLIC", options: ["کوتاه", "متوسط", "بلند"] },
  { name: "نوع کمر", type: "SELECT", visibility: "PUBLIC", options: ["دکمه و زیپ", "کش", "بندی", "کش و بند"] },
  { name: "فیت", type: "SELECT", visibility: "FILTER", options: ["اسلیم‌فیت", "رگولار", "آزاد", "اورسایز"] },
  { name: "تعداد دکمه", type: "NUMBER", visibility: "PUBLIC" },
  { name: "چاک", type: "SELECT", visibility: "PUBLIC", options: ["بی‌چاک", "یک چاک", "دو چاک"] },
  { name: "آستر دارد", type: "BOOL", visibility: "PUBLIC" },
  { name: "جنسیت", type: "SELECT", visibility: "FILTER", options: ["زنانه", "مردانه", "دخترانه", "پسرانه", "بچگانه", "یونیسکس"] },
  { name: "کالکشن", type: "SELECT", visibility: "FILTER", options: ["بهاره", "تابستانه", "پاییزه", "زمستانه", "چهارفصل"] },
  { name: "کاربرد", type: "MULTI", visibility: "PUBLIC", options: ["روزمره", "مجلسی", "رسمی", "اداری", "ورزشی", "مهمانی"] },
  { name: "کشور سازنده", type: "SELECT", visibility: "FILTER", options: ["ایران", "ترکیه", "چین", "هند", "بنگلادش"] },
  { name: "راهنمای شستشو", type: "TEXT", visibility: "PUBLIC", hint: "مثلاً «شستشو با آب سرد، بدون سفیدکننده، اتوی ملایم»" },
  { name: "تأمین‌کننده", type: "PARTY", visibility: "INTERNAL", hint: "کالاهای بی‌عرضه‌کننده‌ی این مدل همین را می‌گیرند" },
  { name: "کد کالای تأمین‌کننده", type: "TEXT", visibility: "INTERNAL" },
  { name: "یادداشت داخلی", type: "TEXT", visibility: "INTERNAL" },
];

type PresetRow = [field: string, section: string, required?: boolean];
const FABRIC: PresetRow[] = [["جنس پارچه", "پارچه", true], ["ترکیب الیاف", "پارچه"], ["کالیته پارچه", "پارچه"], ["وزن پارچه", "پارچه"], ["طرح", "پارچه"]];
const GENERAL: PresetRow[] = [["برند", "عمومی", true], ["جنسیت", "عمومی", true], ["کالکشن", "عمومی"], ["کاربرد", "عمومی"], ["کشور سازنده", "عمومی"], ["راهنمای شستشو", "نگهداری"]];
const SUPPLY: PresetRow[] = [["تأمین‌کننده", "خرید و تأمین", true], ["کد کالای تأمین‌کننده", "خرید و تأمین"], ["یادداشت داخلی", "خرید و تأمین"]];
const D = "طراحی و دوخت";

export const APPAREL_PRESETS: { key: string; name: string; axes: string[]; rows: PresetRow[] }[] = [
  { key: "blouse", name: "بلوز و شومیز", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["یقه", D], ["آستین", D], ["قد", D], ["فیت", D], ...GENERAL, ...SUPPLY] },
  { key: "shirt", name: "پیراهن", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["یقه", D], ["آستین", D], ["فیت", D], ["سبک", D], ...GENERAL, ...SUPPLY] },
  { key: "tshirt", name: "تیشرت و پولوشرت", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["یقه", D], ["آستین", D], ["فیت", D], ...GENERAL, ...SUPPLY] },
  { key: "pants", name: "شلوار", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["فیت", D], ["فاق", D], ["نوع کمر", D], ["سبک", D], ...GENERAL, ...SUPPLY] },
  { key: "suit", name: "کت و شلوار", axes: ["رنگ", "سایز", "دراپ"], rows: [...FABRIC, ["سبک", D], ["یقه", D], ["تعداد دکمه", D], ["چاک", D], ["آستر دارد", D], ["فیت", D], ...GENERAL, ...SUPPLY] },
  { key: "manto", name: "مانتو", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["یقه", D], ["آستین", D], ["قد", D], ["فیت", D], ["سبک", D], ...GENERAL, ...SUPPLY] },
  { key: "outer", name: "کاپشن و پالتو", axes: ["رنگ", "سایز"], rows: [...FABRIC, ["یقه", D], ["قد", D], ["آستر دارد", D], ["فیت", D], ...GENERAL, ...SUPPLY] },
];

/** قالب‌های آماده — فقط چیزهای نبود ساخته می‌شوند (مشخصه و قالب هم‌نام دست نمی‌خورند) */
export async function installPresets(tx: Tx, keys: string[]) {
  const presets = APPAREL_PRESETS.filter((p) => keys.includes(p.key));
  if (!presets.length) throw new AccError("دست‌کم یک قالب انتخاب کنید");
  const need = new Set(presets.flatMap((p) => p.rows.map((r) => r[0])));
  const fieldId = new Map<string, string>();
  let createdFields = 0;
  for (const f of PF) {
    if (!need.has(f.name)) continue;
    const hit = await tx.accSpecField.findFirst({ where: { name: { equals: f.name, mode: "insensitive" } }, select: { id: true } });
    if (hit) fieldId.set(f.name, hit.id);
    else {
      fieldId.set(f.name, (await saveField(tx, null, f)).id);
      createdFields++;
    }
  }
  const axes = await tx.accAxis.findMany({ select: { id: true, name: true } });
  const axisId = async (name: string) => {
    const hit = axes.find((a) => normName(a.name) === normName(name) || (name === "سایز" && normName(a.name) === "اندازه"));
    if (hit) return hit.id;
    // دراپ کت و شلوار در بیشتر نصب‌ها نیست — محور تهی ساخته می‌شود
    const last = await tx.accAxis.aggregate({ _max: { sortOrder: true } });
    const a = await tx.accAxis.create({ data: { name, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
    axes.push(a);
    return a.id;
  };
  const created: string[] = [];
  for (const p of presets) {
    if (await tx.accSpecTemplate.findFirst({ where: { name: { equals: p.name, mode: "insensitive" } }, select: { id: true } })) continue;
    const ax: string[] = [];
    for (const a of p.axes) ax.push(await axisId(a));
    await saveTemplate(tx, null, { name: p.name, axes: ax, fields: p.rows.map(([f, section, required]) => ({ fieldId: fieldId.get(f), section, required: !!required })) });
    created.push(p.name);
  }
  return { templates: created, fields: createdFields };
}

// ── مقدار ───────────────────────────────────────────────────────────

interface FieldLike {
  id: string;
  name: string;
  type: string;
  options: unknown;
  unit: string | null;
}

/** مقدار خام ورودی ← رشته‌ی ذخیره، یا null برای خالی؛ مقدار نامعتبر AccError */
export function normalizeValue(field: FieldLike, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const type = field.type as FieldType;
  if (type === "MULTI") {
    const list = (Array.isArray(raw) ? raw : String(raw).split(/[،,]/)).map(clean).filter(Boolean);
    if (!list.length) return null;
    const opts = optionsOf(field.options);
    const out: string[] = [];
    for (const v of list) {
      const hit = opts.find((o) => normName(o) === normName(v));
      if (!hit) throw new AccError(`«${v}» در گزینه‌های «${field.name}» نیست`);
      if (!out.includes(hit)) out.push(hit);
    }
    return out.join(MULTI_SEP);
  }
  const v = clean(raw);
  if (!v) return null;
  switch (type) {
    case "NUMBER": {
      const n = latin(v).replace(/[٬,]/g, "").replace("٫", ".");
      if (!/^-?\d+(\.\d+)?$/.test(n)) throw new AccError(`«${field.name}» عدد است`);
      return String(Number(n));
    }
    case "SELECT": {
      const hit = optionsOf(field.options).find((o) => normName(o) === normName(v));
      if (!hit) throw new AccError(`«${v}» در گزینه‌های «${field.name}» نیست — اول در «مشخصه‌ها» اضافه‌اش کنید`);
      return hit;
    }
    case "BOOL":
      if (["1", "true", "بله", "دارد", "yes"].includes(v.toLowerCase())) return "1";
      if (["0", "false", "خیر", "ندارد", "no"].includes(v.toLowerCase())) return "0";
      throw new AccError(`«${field.name}» بله یا خیر است`);
    case "DATE": {
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new AccError(`تاریخ «${field.name}» نامعتبر است`);
      return d.toISOString().slice(0, 10);
    }
    default:
      if (v.length > 500) throw new AccError(`«${field.name}» بیش از ۵۰۰ نویسه است`);
      return v;
  }
}

/** متن نمایشی مقدار — `partyName` برای مشخصه‌ی شخص */
export function displayValue(field: FieldLike, value: string, partyName?: (id: string) => string | undefined): string {
  switch (field.type as FieldType) {
    case "BOOL":
      return value === "1" ? "بله" : "خیر";
    case "PARTY":
      return partyName?.(value) ?? "—";
    case "DATE":
      return formatJalali(new Date(value));
    case "NUMBER":
      return `${Number(value).toLocaleString("fa-IR")}${field.unit ? ` ${field.unit}` : ""}`;
    default:
      return field.unit ? `${value} ${field.unit}` : value;
  }
}

// ── مشخصات یک مدل ───────────────────────────────────────────────────

export interface ModelSpecField {
  fieldId: string;
  name: string;
  type: FieldType;
  unit: string | null;
  options: string[];
  visibility: Visibility;
  hint: string | null;
  section: string | null;
  required: boolean;
  value: string | null;
  display: string | null;
  /** مشخصه‌ی شخص — برای نمایش انتخابگر */
  party: { id: string; code: number; name: string; mobile: string | null } | null;
  /** پرتکرارترین مقدارهای همین مشخصه در مدل‌های دیگر — تکمیل خودکار */
  suggestions: string[];
}

export interface ModelSpecs {
  model: { id: string; title: string; code: string | null; groupId: string | null; productId: string | null; items: number };
  template: { id: string; name: string } | null;
  /** قالب پیشنهادی از گروه کالا وقتی مدل قالب ندارد */
  suggestedTemplateId: string | null;
  fields: ModelSpecField[];
  /** مقدارهای بیرون از قالب فعلی (بعد از عوض‌کردن قالب) — پاک نمی‌شوند */
  extra: { fieldId: string; name: string; display: string }[];
  /** مشخصه‌های قدیمی JSON (`specs.specs`) — از انتقال نرم‌افزار قبلی */
  legacy: Record<string, string>;
  completeness: { filled: number; total: number; missingRequired: string[] };
}

const legacyOf = (raw: unknown): Record<string, string> => {
  const s = (raw as { specs?: unknown } | null)?.specs;
  if (!s || typeof s !== "object") return {};
  return Object.fromEntries(Object.entries(s as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.trim()) as [string, string][]);
};

async function partyRows(db: Db, ids: string[]) {
  const uniq = [...new Set(ids)].filter(Boolean);
  if (!uniq.length) return new Map<string, { id: string; code: number; name: string; mobile: string | null }>();
  const rows = await db.accParty.findMany({ where: { id: { in: uniq } }, select: { id: true, code: true, name: true, mobile: true } });
  return new Map(rows.map((r) => [r.id, r]));
}
async function partyNames(db: Db, ids: string[]) {
  return new Map([...(await partyRows(db, ids))].map(([k, v]) => [k, v.name]));
}

/** قالب پیشنهادی: قالبِ گروه مدل، وگرنه قالب نزدیک‌ترین گروه بالاتر */
async function suggestTemplate(db: Db, groupId: string | null): Promise<string | null> {
  if (!groupId) return null;
  const [groups, templates] = await Promise.all([
    db.accItemGroup.findMany({ select: { id: true, parentId: true } }),
    db.accSpecTemplate.findMany({ where: { groupId: { not: null } }, select: { id: true, groupId: true } }),
  ]);
  const parent = new Map(groups.map((g) => [g.id, g.parentId]));
  const byGroup = new Map(templates.map((t) => [t.groupId!, t.id]));
  const seen = new Set<string>();
  for (let g: string | null | undefined = groupId; g && !seen.has(g); g = parent.get(g)) {
    seen.add(g);
    if (byGroup.has(g)) return byGroup.get(g)!;
  }
  return null;
}

export async function getModelSpecs(modelId: string, opts: { templateId?: string | null } = {}, db: Db = prisma): Promise<ModelSpecs> {
  const model = await db.accItemModel.findUnique({
    where: { id: modelId },
    select: { id: true, title: true, code: true, groupId: true, productId: true, specs: true, templateId: true, _count: { select: { items: true } }, specValues: { include: { field: true } } },
  });
  if (!model) throw new AccError("مدل پیدا نشد", 404);
  // پیش‌نمایش قالب دیگر پیش از ذخیره (`templateId` ورودی)
  const tplId = opts.templateId !== undefined ? opts.templateId : model.templateId;
  const template = tplId
    ? await db.accSpecTemplate.findUnique({ where: { id: tplId }, include: { fields: { orderBy: { sortOrder: "asc" }, include: { field: true } } } })
    : null;
  if (tplId && !template) throw new AccError("قالب پیدا نشد", 404);

  const valueOf = new Map(model.specValues.map((v) => [v.fieldId, v.value]));
  const tplFieldIds = template?.fields.map((f) => f.fieldId) ?? [];
  const sugg = tplFieldIds.length
    ? await db.accModelSpec.groupBy({ by: ["fieldId", "value"], where: { fieldId: { in: tplFieldIds } }, _count: { _all: true } })
    : [];
  const suggOf = new Map<string, { value: string; n: number }[]>();
  for (const s of sugg) suggOf.set(s.fieldId, [...(suggOf.get(s.fieldId) ?? []), { value: s.value, n: s._count._all }]);
  const parties = await partyRows(db, [
    ...model.specValues.filter((v) => v.field.type === "PARTY").map((v) => v.value),
    ...(template?.fields.filter((f) => f.field.type === "PARTY").flatMap((f) => (suggOf.get(f.fieldId) ?? []).map((s) => s.value)) ?? []),
  ]);

  const fields: ModelSpecField[] = (template?.fields ?? []).map((tf) => {
    const f = tf.field;
    const value = valueOf.get(f.id) ?? null;
    const top = (suggOf.get(f.id) ?? []).sort((a, b) => b.n - a.n).slice(0, 12).map((s) => s.value);
    return {
      fieldId: f.id,
      name: f.name,
      type: f.type as FieldType,
      unit: f.unit,
      options: optionsOf(f.options),
      visibility: f.visibility as Visibility,
      hint: f.hint,
      section: tf.section,
      required: tf.required,
      value,
      display: value === null ? null : displayValue(f, value, (id) => parties.get(id)?.name),
      party: f.type === "PARTY" && value ? (parties.get(value) ?? null) : null,
      // شخص: «شناسه|نام» تا انتخابگر بی‌جستجوی دوباره نشانش دهد
      suggestions: f.type === "PARTY" ? top.map((id) => `${id}|${parties.get(id)?.name ?? ""}`) : top,
    };
  });
  const extra = model.specValues
    .filter((v) => !tplFieldIds.includes(v.fieldId))
    .map((v) => ({ fieldId: v.fieldId, name: v.field.name, display: displayValue(v.field, v.value, (id) => parties.get(id)?.name) }));
  const missingRequired = fields.filter((f) => f.required && f.value === null).map((f) => f.name);
  return {
    model: { id: model.id, title: model.title, code: model.code, groupId: model.groupId, productId: model.productId, items: model._count.items },
    template: template ? { id: template.id, name: template.name } : null,
    suggestedTemplateId: model.templateId ? null : await suggestTemplate(db, model.groupId),
    fields,
    extra,
    legacy: legacyOf(model.specs),
    completeness: { filled: fields.filter((f) => f.value !== null).length, total: fields.length, missingRequired },
  };
}

export interface SaveModelSpecsInput {
  templateId?: unknown;
  /** fieldId ← مقدار؛ مشخصه‌ای که نیامده دست نمی‌خورد، null/"" پاک می‌کند */
  values?: unknown;
}

export async function saveModelSpecs(tx: Tx, modelId: string, input: SaveModelSpecsInput) {
  const model = await tx.accItemModel.findUnique({ where: { id: modelId }, select: { id: true, templateId: true } });
  if (!model) throw new AccError("مدل پیدا نشد", 404);
  const templateId = input.templateId === undefined ? model.templateId : clean(input.templateId) || null;
  const template = templateId
    ? await tx.accSpecTemplate.findUnique({ where: { id: templateId }, include: { fields: { include: { field: true } } } })
    : null;
  if (templateId && !template) throw new AccError("قالب پیدا نشد", 404);
  if (templateId !== model.templateId) await tx.accItemModel.update({ where: { id: modelId }, data: { templateId } });

  const values = (input.values && typeof input.values === "object" ? input.values : {}) as Record<string, unknown>;
  const fieldOf = new Map((template?.fields ?? []).map((f) => [f.fieldId, f.field]));
  let changed = 0;
  for (const [fieldId, raw] of Object.entries(values)) {
    const field = fieldOf.get(fieldId);
    if (!field) throw new AccError("مشخصه در این قالب نیست");
    const value = normalizeValue(field, raw);
    if (value !== null && field.type === "PARTY" && !(await tx.accParty.findUnique({ where: { id: value }, select: { id: true } }))) throw new AccError("شخص پیدا نشد", 404);
    const cur = await tx.accModelSpec.findUnique({ where: { modelId_fieldId: { modelId, fieldId } }, select: { value: true } });
    if ((cur?.value ?? null) === value) continue;
    changed++;
    if (value === null) await tx.accModelSpec.delete({ where: { modelId_fieldId: { modelId, fieldId } } });
    else await tx.accModelSpec.upsert({ where: { modelId_fieldId: { modelId, fieldId } }, create: { modelId, fieldId, value }, update: { value } });
    // تأمین‌کننده‌ی مدل ← کالاهای بی‌عرضه‌کننده‌اش (گزارش «بر اساس عرضه‌کننده» هم درست می‌شود)
    if (value && field.type === "PARTY" && isSupplierField(field.name)) {
      await tx.accItem.updateMany({ where: { modelId, supplierId: null }, data: { supplierId: value } });
    }
  }
  const published = await publishModelSpecs(tx, modelId);
  return { changed, published };
}

const isSupplierField = (name: string) => ["تأمین کننده", "تامین کننده", "عرضه کننده", "تولیدکننده", "تولید کننده"].includes(normName(name));
const isBrandField = (name: string) => ["برند", "brand", "مارک"].includes(normName(name));

// ── انتشار به سایت ──────────────────────────────────────────────────

export interface PublishResult {
  productId: string;
  specs: number;
  filters: number;
  brand: string | null;
}

/** گروه ویژگی پیش‌فرض برای مشخصه‌های قابل فیلتری که ویژگی هم‌نام در سایت ندارند */
const FILTER_GROUP = "مشخصات کالا";

async function ensureStoreAttribute(tx: Tx, field: { id: string; name: string; storeAttributeId: string | null }, avoid: Set<string>) {
  if (field.storeAttributeId) {
    const at = await tx.attribute.findUnique({ where: { id: field.storeAttributeId }, select: { id: true, groupId: true } });
    if (at) return at;
  }
  // ویژگی هم‌نام موجود (مثلاً «جنس پارچه» که دستی ساخته شده بود)، جز محورهای تنوع
  const all = await tx.attribute.findMany({ select: { id: true, title: true, groupId: true, group: { select: { title: true } } } });
  let at: { id: string; groupId: string } | undefined = all.find((a) => normName(a.title) === normName(field.name) && !avoid.has(a.id) && a.group.title !== "تنوع محصول");
  if (!at) {
    const group =
      (await tx.attributeGroup.findFirst({ where: { title: FILTER_GROUP } })) ?? (await tx.attributeGroup.create({ data: { title: FILTER_GROUP, sortOrder: 50 } }));
    const siblings = await tx.attribute.findMany({ where: { groupId: group.id }, select: { slug: true } });
    const base = slugify(field.name) || "spec";
    let slug = base;
    for (let n = 2; siblings.some((s) => s.slug === slug); n++) slug = `${base}-${n}`;
    at = await tx.attribute.create({ data: { groupId: group.id, title: field.name, slug, isFilterable: true, sortOrder: siblings.length + 1 }, select: { id: true, groupId: true } });
  }
  await tx.accSpecField.update({ where: { id: field.id }, data: { storeAttributeId: at.id } });
  return at;
}

async function ensureBrand(tx: Tx, title: string) {
  const brands = await tx.brand.findMany({ select: { id: true, title: true, slug: true } });
  const hit = brands.find((b) => normName(b.title) === normName(title));
  if (hit) return hit.id;
  const base = slugify(title) || "brand";
  let slug = base;
  for (let n = 2; brands.some((b) => b.slug === slug); n++) slug = `${base}-${n}`;
  return (await tx.brand.create({ data: { title, slug } })).id;
}

/**
 * مشخصه‌های عمومی مدل ← محصول سایتش. بی‌محصول: null.
 * فقط ردیف‌های مدیریت‌شده (گروه‌های `accTemplateId` و ویژگی‌های FILTER همین قالب) بازنویسی می‌شوند.
 */
export async function publishModelSpecs(tx: Tx, modelId: string): Promise<PublishResult | null> {
  const model = await tx.accItemModel.findUnique({
    where: { id: modelId },
    select: {
      productId: true,
      template: { include: { fields: { orderBy: { sortOrder: "asc" }, include: { field: true } } } },
      specValues: { select: { fieldId: true, value: true } },
    },
  });
  if (!model?.productId) return null;
  const product = await tx.product.findUnique({ where: { id: model.productId }, select: { id: true, categoryId: true, brandId: true, variantAxes: { select: { attributeId: true } } } });
  if (!product) return null;
  const valueOf = new Map(model.specValues.map((v) => [v.fieldId, v.value]));

  // ── جدول مشخصات ──
  await tx.productSpecValue.deleteMany({ where: { productId: product.id, specItem: { group: { accTemplateId: { not: null } } } } });
  const tpl = model.template;
  if (!tpl) return { productId: product.id, specs: 0, filters: 0, brand: null };
  const shown = tpl.fields.filter((tf) => tf.field.visibility !== "INTERNAL");
  let specs = 0;
  if (shown.length) {
    const group =
      (await tx.specGroup.findUnique({ where: { accTemplateId: tpl.id }, include: { items: true } })) ??
      (await tx.specGroup.create({ data: { title: tpl.name, accTemplateId: tpl.id }, include: { items: true } }));
    for (const [i, tf] of shown.entries()) {
      let item = group.items.find((x) => normName(x.title) === normName(tf.field.name));
      if (!item) {
        item = await tx.specItem.create({ data: { groupId: group.id, title: tf.field.name, sortOrder: i } });
        group.items.push(item);
      } else if (item.sortOrder !== i || item.title !== tf.field.name) {
        await tx.specItem.update({ where: { id: item.id }, data: { sortOrder: i, title: tf.field.name } });
      }
      const v = valueOf.get(tf.fieldId);
      if (v === undefined) continue;
      await tx.productSpecValue.create({ data: { productId: product.id, specItemId: item.id, value: displayValue(tf.field, v) } });
      specs++;
    }
  }

  // ── فیلتر دسته ──
  const axisAttrs = new Set(product.variantAxes.map((a) => a.attributeId));
  let filters = 0;
  for (const tf of tpl.fields) {
    if (tf.field.visibility !== "FILTER") continue;
    const v = valueOf.get(tf.fieldId);
    if (v === undefined) {
      if (tf.field.storeAttributeId && !axisAttrs.has(tf.field.storeAttributeId)) {
        await tx.productAttribute.deleteMany({ where: { productId: product.id, attributeId: tf.field.storeAttributeId } });
      }
      continue;
    }
    const at = await ensureStoreAttribute(tx, tf.field, axisAttrs);
    if (axisAttrs.has(at.id)) continue;
    const text = tf.field.type === "BOOL" ? displayValue(tf.field, v) : tf.field.type === "NUMBER" ? displayValue(tf.field, v) : v;
    const values = await tx.attributeValue.findMany({ where: { attributeId: at.id }, select: { id: true, value: true } });
    const valueId = values.find((x) => normName(x.value) === normName(text))?.id ?? (await addAttributeValue(tx, at.id, text)).id;
    await tx.productAttribute.upsert({
      where: { productId_attributeId: { productId: product.id, attributeId: at.id } },
      create: { productId: product.id, attributeId: at.id, attributeValueId: valueId },
      update: { attributeValueId: valueId },
    });
    await tx.categoryAttributeGroup.upsert({
      where: { categoryId_attributeGroupId: { categoryId: product.categoryId, attributeGroupId: at.groupId } },
      create: { categoryId: product.categoryId, attributeGroupId: at.groupId },
      update: {},
    });
    filters++;
  }

  // ── برند ──
  let brand: string | null = null;
  const bf = tpl.fields.find((tf) => isBrandField(tf.field.name) && tf.field.visibility !== "INTERNAL");
  const bv = bf ? valueOf.get(bf.fieldId) : undefined;
  if (bv && normName(bv) !== "متفرقه") {
    const brandId = await ensureBrand(tx, bv);
    if (brandId !== product.brandId) await tx.product.update({ where: { id: product.id }, data: { brandId } });
    brand = bv;
  }
  return { productId: product.id, specs, filters, brand };
}

/** همه‌ی مدل‌های محصول‌دار یک قالب (بعد از عوض‌کردن قالب یا نوع دیده‌شدن مشخصه) */
export async function republishTemplate(templateId: string | null) {
  const models = await prisma.accItemModel.findMany({ where: { productId: { not: null }, ...(templateId ? { templateId } : { templateId: { not: null } }) }, select: { id: true } });
  let done = 0;
  for (const m of models) {
    await prisma.$transaction((tx) => publishModelSpecs(tx, m.id), { timeout: 30_000 });
    done++;
  }
  return { models: done };
}

// ── فهرست مدل‌ها برای صفحه‌ی «مشخصات مدل‌ها» ──────────────────────

export interface ModelListRow {
  id: string;
  title: string;
  code: string | null;
  group: string | null;
  template: string | null;
  templateId: string | null;
  items: number;
  hasProduct: boolean;
  filled: number;
  total: number;
}

export async function listModelsForSpecs(
  q: { search?: string | null; templateId?: string | null; state?: "all" | "none" | "incomplete" | "complete"; page?: number },
  db: Db = prisma,
): Promise<{ rows: ModelListRow[]; total: number }> {
  const term = clean(q.search);
  const where: Prisma.AccItemModelWhereInput = {
    ...(term ? { OR: [{ title: { contains: term, mode: "insensitive" } }, { code: term }, { code: { startsWith: term } }] } : {}),
    ...(q.templateId ? { templateId: q.templateId } : {}),
    ...(q.state === "none" ? { templateId: null } : {}),
    ...(q.state === "incomplete" || q.state === "complete" ? { templateId: { not: null } } : {}),
  };
  const all = await db.accItemModel.findMany({
    where,
    orderBy: [{ code: "asc" }, { title: "asc" }],
    select: {
      id: true,
      title: true,
      code: true,
      productId: true,
      templateId: true,
      group: { select: { name: true } },
      template: { select: { name: true, _count: { select: { fields: true } } } },
      _count: { select: { items: true, specValues: true } },
    },
    take: 5000,
  });
  // مقدارهای بیرون از قالب در شمارش تکمیل نیایند
  const tplFields = await db.accSpecTemplateField.findMany({ select: { templateId: true, fieldId: true } });
  const inTpl = new Set(tplFields.map((t) => `${t.templateId}|${t.fieldId}`));
  const valueRows = await db.accModelSpec.findMany({ where: { modelId: { in: all.filter((m) => m.templateId).map((m) => m.id) } }, select: { modelId: true, fieldId: true } });
  const filledOf = new Map<string, number>();
  const tplOf = new Map(all.map((m) => [m.id, m.templateId]));
  for (const v of valueRows) if (inTpl.has(`${tplOf.get(v.modelId)}|${v.fieldId}`)) filledOf.set(v.modelId, (filledOf.get(v.modelId) ?? 0) + 1);

  let rows: ModelListRow[] = all.map((m) => ({
    id: m.id,
    title: m.title,
    code: m.code,
    group: m.group?.name ?? null,
    template: m.template?.name ?? null,
    templateId: m.templateId,
    items: m._count.items,
    hasProduct: !!m.productId,
    filled: filledOf.get(m.id) ?? 0,
    total: m.template?._count.fields ?? 0,
  }));
  if (q.state === "incomplete") rows = rows.filter((r) => r.filled < r.total);
  if (q.state === "complete") rows = rows.filter((r) => r.total > 0 && r.filled >= r.total);
  const page = Math.max(1, q.page ?? 1);
  return { rows: rows.slice((page - 1) * 50, page * 50), total: rows.length };
}

/** مقدار مشخصه‌های مدل برای جاهای دیگر (شناسنامه، گزارش‌ها) — fieldId ← متن نمایشی */
export async function modelSpecMap(modelIds: string[], db: Db = prisma) {
  const rows = await db.accModelSpec.findMany({ where: { modelId: { in: modelIds } }, include: { field: true } });
  const parties = await partyNames(db, rows.filter((r) => r.field.type === "PARTY").map((r) => r.value));
  const out = new Map<string, Map<string, string>>();
  for (const r of rows) {
    if (!out.has(r.modelId)) out.set(r.modelId, new Map());
    out.get(r.modelId)!.set(r.field.name, displayValue(r.field, r.value, (id) => parties.get(id)));
  }
  return out;
}
