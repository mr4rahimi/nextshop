"use client";

/**
 * مشخصات کالا — docs/plans/item-specs.md بخش ۴.
 * سه زبانه: مشخصات مدل‌ها (پرکردن)، قالب‌ها (بلوز، کت و شلوار)، کتابخانه‌ی مشخصه‌ها.
 */

import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { GripVertical, Plus, Sparkles } from "lucide-react";
import { faNum } from "@/lib/accounting/money";
import InventoryTabs from "./InventoryTabs";
import ModelSpecsSheet, { VisBadge, VIS } from "./ModelSpecsSheet";
import SpecsGrid from "./SpecsGrid";
import LegacySpecsImport from "./LegacySpecsImport";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, Field, inputCls, PageHeader, Segmented, Sheet } from "../ui";

type FieldType = "TEXT" | "NUMBER" | "SELECT" | "MULTI" | "BOOL" | "PARTY" | "DATE";
type Visibility = "INTERNAL" | "PUBLIC" | "FILTER";

interface FieldRow {
  id: string;
  name: string;
  type: FieldType;
  unit: string | null;
  options: string[];
  visibility: Visibility;
  hint: string | null;
  storeAttribute: string | null;
  templates: number;
  models: number;
}
interface TplField {
  fieldId: string;
  section: string | null;
  required: boolean;
}
interface TplRow {
  id: string;
  name: string;
  groupId: string | null;
  axes: string[];
  fields: TplField[];
  models: number;
}
interface Lib {
  fields: FieldRow[];
  templates: TplRow[];
  groups: { id: string; path: string }[];
  axes: { id: string; name: string; values: number }[];
  presets: { key: string; name: string; axes: string[]; fields: number; installed: boolean }[];
  typeLabels: Record<FieldType, string>;
  can: { manage: boolean };
}
interface ModelRow {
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

type Tab = "models" | "grid" | "templates" | "fields" | "legacy";
const TABS: Tab[] = ["models", "grid", "templates", "fields", "legacy"];

export default function SpecsClient() {
  const router = useRouter();
  const sp = useSearchParams();
  const tab = ((TABS as string[]).includes(sp.get("tab") ?? "") ? sp.get("tab") : "models") as Tab;
  const setTab = (t: Tab) => router.replace(`?tab=${t}`, { scroll: false });
  const [lib, setLib] = useState<Lib | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Lib>("/api/admin/accounting/items/specs")
      .then(setLib)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="کالا و انبار"
        help="accountingItemSpecs"
        desc="هر مدل (مثلاً «بلوز سلانیک») یک قالب مشخصات می‌گیرد و مقدارهای ثابتش (جنس پارچه، برند، تأمین‌کننده…) یک بار برای همه‌ی رنگ‌ها و سایزهایش نوشته می‌شود؛ مشخصه‌های عمومی خودکار به جدول مشخصات و فیلتر سایت می‌روند."
        actions={
          <Link href="/admin/accounting/inventory/passport" className={btn.dark}>
            🧬 شناسنامه‌ی کالا
          </Link>
        }
      />
      <InventoryTabs />
      <Chips
        value={tab}
        onChange={setTab}
        options={[
          { value: "models", label: "مشخصات مدل‌ها" },
          { value: "grid", label: "ویرایش جدولی" },
          { value: "templates", label: `قالب‌ها${lib ? ` (${faNum(lib.templates.length)})` : ""}` },
          { value: "fields", label: `مشخصه‌ها${lib ? ` (${faNum(lib.fields.length)})` : ""}` },
          { value: "legacy", label: "از نرم‌افزار قبلی" },
        ]}
      />
      <ErrorText>{error}</ErrorText>
      {toast && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl px-3 py-2">{toast}</p>}
      {lib && tab === "models" && <ModelsTab lib={lib} onToast={setToast} goTemplates={() => setTab("templates")} />}
      {lib && tab === "grid" && <SpecsGrid templates={lib.templates} groups={lib.groups} onToast={setToast} />}
      {lib && tab === "legacy" && <LegacySpecsImport fields={lib.fields} templates={lib.templates} groups={lib.groups} reload={load} onToast={setToast} />}
      {lib && tab === "templates" && <TemplatesTab lib={lib} reload={load} onToast={setToast} />}
      {lib && tab === "fields" && <FieldsTab lib={lib} reload={load} />}
    </div>
  );
}

// ── مشخصات مدل‌ها ───────────────────────────────────────────────────

function ModelsTab({ lib, onToast, goTemplates }: { lib: Lib; onToast: (m: string) => void; goTemplates: () => void }) {
  const [q, setQ] = useState("");
  const [template, setTemplate] = useState("");
  const [state, setState] = useState<"all" | "none" | "incomplete" | "complete">("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ rows: ModelRow[]; total: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams({ q, template, state, page: String(page) });
    api<{ rows: ModelRow[]; total: number }>(`/api/admin/accounting/items/specs/models?${p}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [q, template, state, page]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  if (!lib.templates.length)
    return (
      <Card>
        <Empty
          title="هنوز قالب مشخصاتی نیست"
          desc="اول یک قالب بسازید — مثلاً «بلوز» با جنس پارچه، کالیته، یقه، برند و تأمین‌کننده. قالب‌های آماده‌ی پوشاک با یک کلیک ساخته می‌شوند."
          action={
            <button onClick={goTemplates} className={btn.primary}>
              <Sparkles className="h-4 w-4" aria-hidden />
              رفتن به قالب‌ها
            </button>
          }
        />
      </Card>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="کد مدل یا نام — مثلاً ۱۷۰۰۲۵" className={`${inputCls} flex-1 min-w-[12rem]`} />
        <select value={template} onChange={(e) => { setTemplate(e.target.value); setPage(1); }} className={`${inputCls} w-auto`}>
          <option value="">همه‌ی قالب‌ها</option>
          {lib.templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <Chips
        value={state}
        onChange={(v) => { setState(v); setPage(1); }}
        options={[
          { value: "all", label: "همه" },
          { value: "none", label: "بی‌قالب" },
          { value: "incomplete", label: "ناقص" },
          { value: "complete", label: "کامل" },
        ]}
      />
      <ErrorText>{error}</ErrorText>
      <Card className="divide-y divide-gray-100 dark:divide-white/5">
        {data?.rows.map((m) => (
          <button key={m.id} type="button" onClick={() => setOpen(m.id)} className="w-full text-right flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/[0.03] transition">
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold truncate">
                {m.code && (
                  <span dir="ltr" className="ml-1.5 font-mono text-[11px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-500">
                    {m.code}
                  </span>
                )}
                {m.title}
              </span>
              <span className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-gray-400">
                {m.template ? <Badge tone="blue">{m.template}</Badge> : <Badge tone="amber">بی‌قالب</Badge>}
                <span>{faNum(m.items)} تنوع</span>
                {m.group && <span>· {m.group}</span>}
                {m.hasProduct ? <Badge tone="green">در سایت</Badge> : <Badge>بی‌محصول</Badge>}
              </span>
            </span>
            {m.total > 0 && (
              <span className="w-24 shrink-0">
                <span className="block text-[10px] font-bold text-gray-400 text-left mb-1">
                  {faNum(m.filled)}/{faNum(m.total)}
                </span>
                <span className="block h-1.5 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden">
                  <span className={`block h-full rounded-full ${m.filled >= m.total ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${Math.min(100, (m.filled / m.total) * 100)}%` }} />
                </span>
              </span>
            )}
          </button>
        ))}
        {data && !data.rows.length && <Empty title="مدلی پیدا نشد" desc="مدل‌ها از «ورود سریع» (ماتریس رنگ و سایز)، برچسب‌گذاری دوباره یا انتقال نرم‌افزار قبلی ساخته می‌شوند." />}
      </Card>
      {data && data.total > 50 && (
        <div className="flex items-center justify-center gap-2 text-xs">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className={btn.small}>
            قبلی
          </button>
          <span className="text-gray-500">
            صفحه‌ی {faNum(page)} از {faNum(Math.ceil(data.total / 50))} · {faNum(data.total)} مدل
          </span>
          <button disabled={page * 50 >= data.total} onClick={() => setPage(page + 1)} className={btn.small}>
            بعدی
          </button>
        </div>
      )}
      {open && (
        <ModelSpecsSheet
          modelId={open}
          templates={lib.templates}
          onClose={() => setOpen(null)}
          onSaved={(msg) => {
            onToast(msg);
            load();
          }}
        />
      )}
    </div>
  );
}

// ── قالب‌ها ─────────────────────────────────────────────────────────

function TemplatesTab({ lib, reload, onToast }: { lib: Lib; reload: () => void; onToast: (m: string) => void }) {
  const [edit, setEdit] = useState<TplRow | "new" | null>(null);
  const [presets, setPresets] = useState(false);
  const fieldOf = useMemo(() => new Map(lib.fields.map((f) => [f.id, f])), [lib.fields]);
  const axisName = useMemo(() => new Map(lib.axes.map((a) => [a.id, a.name])), [lib.axes]);
  const groupPath = useMemo(() => new Map(lib.groups.map((g) => [g.id, g.path])), [lib.groups]);

  return (
    <div className="space-y-3">
      {lib.can.manage && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setEdit("new")} className={btn.primary}>
            <Plus className="h-4 w-4" aria-hidden />
            قالب تازه
          </button>
          <button onClick={() => setPresets(true)} className={btn.soft}>
            <Sparkles className="h-4 w-4" aria-hidden />
            قالب‌های آماده‌ی پوشاک
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {lib.templates.map((t) => {
          const fs = t.fields.map((x) => fieldOf.get(x.fieldId)).filter((x): x is FieldRow => !!x);
          return (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-black">{t.name}</p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {faNum(t.fields.length)} مشخصه · {faNum(t.models)} مدل{t.groupId && groupPath.get(t.groupId) ? ` · گروه ${groupPath.get(t.groupId)}` : ""}
                  </p>
                </div>
                {lib.can.manage && (
                  <button onClick={() => setEdit(t)} className={btn.small}>
                    ✏️ ویرایش
                  </button>
                )}
              </div>
              {t.axes.length > 0 && (
                <p className="text-[11px] text-gray-500 mt-2">
                  محور تنوع: {t.axes.map((a) => axisName.get(a) ?? "؟").join(" × ")}
                </p>
              )}
              <div className="flex flex-wrap gap-1 mt-2.5">
                {fs.map((f) => (
                  <span key={f.id} className={`text-[10px] px-1.5 py-0.5 rounded-md font-bold ${VIS[f.visibility].cls}`}>
                    {VIS[f.visibility].icon} {f.name}
                  </span>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
      {!lib.templates.length && (
        <Card>
          <Empty title="هنوز قالبی نیست" desc="«قالب‌های آماده‌ی پوشاک» بلوز، پیراهن، تیشرت، شلوار، کت و شلوار، مانتو و کاپشن را با مشخصه‌های رایج می‌سازد؛ بعد هر چه خواستید عوض کنید." />
        </Card>
      )}
      {edit && (
        <TemplateEditor
          lib={lib}
          tpl={edit === "new" ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={(msg) => {
            setEdit(null);
            onToast(msg);
            reload();
          }}
        />
      )}
      {presets && (
        <PresetsSheet
          lib={lib}
          onClose={() => setPresets(false)}
          onDone={(msg) => {
            setPresets(false);
            onToast(msg);
            reload();
          }}
        />
      )}
    </div>
  );
}

function PresetsSheet({ lib, onClose, onDone }: { lib: Lib; onClose: () => void; onDone: (m: string) => void }) {
  const [keys, setKeys] = useState<string[]>(lib.presets.filter((p) => !p.installed).map((p) => p.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ templates: string[]; fields: number }>("/api/admin/accounting/items/specs", { method: "POST", json: { kind: "presets", keys } });
      onDone(r.templates.length ? `ساخته شد: ${r.templates.join("، ")} — با ${faNum(r.fields)} مشخصه‌ی تازه` : "همه‌ی قالب‌های انتخابی از قبل بودند");
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title="قالب‌های آماده‌ی پوشاک"
      footer={
        <button onClick={run} disabled={busy || !keys.length} className={`${btn.primary} w-full`}>
          {busy ? "در حال ساخت…" : `ساخت ${faNum(keys.length)} قالب`}
        </button>
      }
    >
      <div className="space-y-2">
        <p className="text-xs text-gray-500 leading-6">
          مشخصه‌ها مشترک‌اند (یک «جنس پارچه» برای همه) و هم‌نام‌های موجود دوباره ساخته نمی‌شوند. گزینه‌ها (مثلاً برندها و جنس‌ها) را بعداً در «مشخصه‌ها» کامل کنید.
        </p>
        <ErrorText>{error}</ErrorText>
        {lib.presets.map((p) => (
          <label key={p.key} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${p.installed ? "opacity-50" : "cursor-pointer"} border-gray-100 dark:border-white/10`}>
            <input
              type="checkbox"
              disabled={p.installed}
              checked={keys.includes(p.key)}
              onChange={(e) => setKeys((k) => (e.target.checked ? [...k, p.key] : k.filter((x) => x !== p.key)))}
              className="h-4 w-4"
            />
            <span className="flex-1">
              <span className="block text-sm font-bold">{p.name}</span>
              <span className="block text-[11px] text-gray-400">
                {faNum(p.fields)} مشخصه · تنوع: {p.axes.join(" × ")}
                {p.installed && " · ساخته شده"}
              </span>
            </span>
          </label>
        ))}
      </div>
    </Sheet>
  );
}

function TemplateEditor({ lib, tpl, onClose, onSaved }: { lib: Lib; tpl: TplRow | null; onClose: () => void; onSaved: (m: string) => void }) {
  const [name, setName] = useState(tpl?.name ?? "");
  const [groupId, setGroupId] = useState(tpl?.groupId ?? "");
  const [axes, setAxes] = useState<string[]>(tpl?.axes ?? lib.axes.filter((a) => ["رنگ", "سایز"].includes(a.name)).map((a) => a.id));
  const [rows, setRows] = useState<TplField[]>(tpl?.fields ?? []);
  const [adding, setAdding] = useState("");
  const [newField, setNewField] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState(lib.fields);
  const fieldOf = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);
  const sections = useMemo(() => [...new Set(["پارچه", "طراحی و دوخت", "عمومی", "نگهداری", "خرید و تأمین", ...rows.map((r) => r.section).filter((s): s is string => !!s)])], [rows]);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    setRows(next);
  };
  const patch = (i: number, p: Partial<TplField>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const add = (fieldId: string) => {
    if (!fieldId || rows.some((r) => r.fieldId === fieldId)) return;
    setRows((r) => [...r, { fieldId, section: r[r.length - 1]?.section ?? null, required: false }]);
    setAdding("");
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/accounting/items/specs", { method: "POST", json: { kind: "template", id: tpl?.id, name, groupId: groupId || null, axes, fields: rows } });
      onSaved(tpl ? `قالب «${name}» ذخیره شد؛ محصول‌های سایتِ مدل‌هایش به‌روز شدند` : `قالب «${name}» ساخته شد`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!tpl || !confirm(`قالب «${tpl.name}» حذف شود؟`)) return;
    try {
      await api(`/api/admin/accounting/items/specs?kind=template&id=${tpl.id}`, { method: "DELETE" });
      onSaved(`قالب «${tpl.name}» حذف شد`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حذف نشد");
    }
  }

  // پیش‌نمایش جدول مشخصات سایت
  const preview = rows
    .map((r) => ({ r, f: fieldOf.get(r.fieldId) }))
    .filter((x): x is { r: TplField; f: FieldRow } => !!x.f);
  const publicRows = preview.filter((x) => x.f.visibility !== "INTERNAL");
  const internalRows = preview.filter((x) => x.f.visibility === "INTERNAL");

  return (
    <Sheet
      open
      onClose={onClose}
      wide
      help="accountingItemSpecs"
      title={tpl ? `قالب «${tpl.name}»` : "قالب تازه"}
      footer={
        <div className="flex gap-2">
          <button onClick={save} disabled={busy} className={`${btn.primary} flex-1`}>
            {busy ? "در حال ذخیره…" : "ذخیره‌ی قالب"}
          </button>
          {tpl && !tpl.models && (
            <button onClick={remove} className={btn.danger}>
              حذف
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorText>{error}</ErrorText>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="نام قالب">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً بلوز، کت و شلوار" className={inputCls} />
          </Field>
          <Field label="گروه کالا (پیشنهاد خودکار)" hint="مدل‌های این گروه و زیرگروه‌هایش همین قالب را پیشنهاد می‌گیرند">
            <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={inputCls}>
              <option value="">—</option>
              {lib.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.path}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div>
          <p className="text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">محورهای تنوع (متغیرها — ترکیب موجودی می‌سازند)</p>
          <div className="flex flex-wrap gap-1.5">
            {lib.axes.map((a) => {
              const on = axes.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAxes((x) => (on ? x.filter((y) => y !== a.id) : [...x, a.id]))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${on ? "bg-gray-900 dark:bg-white text-white dark:text-gray-900 border-transparent" : "border-gray-200 dark:border-white/10 text-gray-500"}`}
                >
                  {on ? "✓ " : ""}
                  {a.name}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-gray-400 mt-1">مشخصه‌های پایین برای همه‌ی ترکیب‌های یک مدل یکسان‌اند.</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
          <div className="lg:col-span-3 space-y-2">
            <p className="text-xs font-black">مشخصه‌های ثابت مدل</p>
            {rows.map((r, i) => {
              const f = fieldOf.get(r.fieldId);
              if (!f) return null;
              return (
                <div
                  key={r.fieldId}
                  draggable
                  onDragStart={() => setDrag(i)}
                  onDragOver={(e: DragEvent) => e.preventDefault()}
                  onDrop={() => {
                    if (drag !== null) move(drag, i);
                    setDrag(null);
                  }}
                  className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 bg-white dark:bg-white/[0.02] ${drag === i ? "opacity-50" : ""} border-gray-100 dark:border-white/10`}
                >
                  <GripVertical className="h-4 w-4 text-gray-300 cursor-grab shrink-0" aria-hidden />
                  <span className="flex-1 min-w-[7rem]">
                    <span className="block text-xs font-bold">{f.name}</span>
                    <span className="flex items-center gap-1 mt-0.5">
                      <VisBadge v={f.visibility} short />
                      <span className="text-[10px] text-gray-400">{lib.typeLabels[f.type]}</span>
                    </span>
                  </span>
                  <input
                    value={r.section ?? ""}
                    onChange={(e) => patch(i, { section: e.target.value || null })}
                    list="tpl-sections"
                    placeholder="بخش"
                    className={`${inputCls} !py-1.5 !text-xs w-28`}
                  />
                  <label className="flex items-center gap-1 text-[11px] font-bold text-gray-500">
                    <input type="checkbox" checked={r.required} onChange={(e) => patch(i, { required: e.target.checked })} />
                    الزامی
                  </label>
                  <span className="flex gap-0.5">
                    <button type="button" onClick={() => move(i, i - 1)} className={btn.small} aria-label="بالا">
                      ↑
                    </button>
                    <button type="button" onClick={() => move(i, i + 1)} className={btn.small} aria-label="پایین">
                      ↓
                    </button>
                    <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className={btn.small} aria-label="برداشتن">
                      ✕
                    </button>
                  </span>
                </div>
              );
            })}
            <datalist id="tpl-sections">
              {sections.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <div className="flex gap-2">
              <select value={adding} onChange={(e) => add(e.target.value)} className={`${inputCls} flex-1`}>
                <option value="">+ افزودن مشخصه از کتابخانه…</option>
                {fields
                  .filter((f) => !rows.some((r) => r.fieldId === f.id))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {VIS[f.visibility].icon} {f.name}
                    </option>
                  ))}
              </select>
              <button type="button" onClick={() => setNewField(true)} className={btn.soft}>
                مشخصه‌ی تازه
              </button>
            </div>
          </div>

          <div className="lg:col-span-2">
            <p className="text-xs font-black mb-2">پیش‌نمایش در سایت</p>
            <div className="rounded-2xl border border-gray-100 dark:border-white/10 overflow-hidden">
              <p className="px-3 py-2 text-[11px] font-black bg-gray-50 dark:bg-white/5">مشخصات فنی — {name || "قالب"}</p>
              {publicRows.map(({ f }) => (
                <div key={f.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] border-t border-gray-50 dark:border-white/5">
                  <span className="text-gray-500">{f.name}</span>
                  <span className="flex items-center gap-1 text-gray-400">
                    {f.options[0] ?? "…"}
                    {f.visibility === "FILTER" && <span className="text-emerald-600 font-bold">⚲ فیلتر</span>}
                  </span>
                </div>
              ))}
              {!publicRows.length && <p className="px-3 py-4 text-[11px] text-gray-400">مشخصه‌ی عمومی ندارد</p>}
            </div>
            {internalRows.length > 0 && (
              <p className="text-[11px] text-gray-400 mt-2 leading-5">🔒 فقط در حسابداری: {internalRows.map((x) => x.f.name).join("، ")}</p>
            )}
          </div>
        </div>
      </div>
      {newField && (
        <FieldForm
          field={null}
          typeLabels={lib.typeLabels}
          onClose={() => setNewField(false)}
          onSaved={(f) => {
            setNewField(false);
            setFields((x) => [...x, f]);
            setRows((r) => [...r, { fieldId: f.id, section: r[r.length - 1]?.section ?? null, required: false }]);
          }}
        />
      )}
    </Sheet>
  );
}

// ── کتابخانه‌ی مشخصه‌ها ─────────────────────────────────────────────

function FieldsTab({ lib, reload }: { lib: Lib; reload: () => void }) {
  const [edit, setEdit] = useState<FieldRow | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function remove(f: FieldRow) {
    if (!confirm(`مشخصه‌ی «${f.name}» حذف شود؟`)) return;
    try {
      await api(`/api/admin/accounting/items/specs?kind=field&id=${f.id}`, { method: "DELETE" });
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حذف نشد");
    }
  }
  return (
    <div className="space-y-3">
      {lib.can.manage && (
        <button onClick={() => setEdit("new")} className={btn.primary}>
          <Plus className="h-4 w-4" aria-hidden />
          مشخصه‌ی تازه
        </button>
      )}
      <ErrorText>{error}</ErrorText>
      <Card className="divide-y divide-gray-100 dark:divide-white/5">
        {lib.fields.map((f) => (
          <div key={f.id} className="flex items-center gap-3 px-4 py-3">
            <span className="flex-1 min-w-0">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold">{f.name}</span>
                <VisBadge v={f.visibility} />
                <Badge>{lib.typeLabels[f.type]}</Badge>
                {f.unit && <span className="text-[11px] text-gray-400">({f.unit})</span>}
              </span>
              <span className="block text-[11px] text-gray-400 mt-1 truncate">
                {f.options.length > 0 && `${f.options.slice(0, 8).join("، ")}${f.options.length > 8 ? ` و ${faNum(f.options.length - 8)} تای دیگر` : ""} · `}
                در {faNum(f.templates)} قالب · روی {faNum(f.models)} مدل
                {f.storeAttribute && ` · فیلتر سایت: ${f.storeAttribute}`}
              </span>
            </span>
            {lib.can.manage && (
              <>
                <button onClick={() => setEdit(f)} className={btn.small}>
                  ✏️
                </button>
                {!f.models && (
                  <button onClick={() => remove(f)} className={btn.small}>
                    🗑
                  </button>
                )}
              </>
            )}
          </div>
        ))}
        {!lib.fields.length && <Empty title="کتابخانه خالی است" desc="مشخصه‌ها با «قالب‌های آماده‌ی پوشاک» یا دستی ساخته می‌شوند." />}
      </Card>
      {edit && (
        <FieldForm
          field={edit === "new" ? null : edit}
          typeLabels={lib.typeLabels}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function FieldForm({
  field,
  typeLabels,
  onClose,
  onSaved,
}: {
  field: FieldRow | null;
  typeLabels: Record<FieldType, string>;
  onClose: () => void;
  onSaved: (f: FieldRow) => void;
}) {
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "SELECT");
  const [visibility, setVisibility] = useState<Visibility>(field?.visibility ?? "PUBLIC");
  const [unit, setUnit] = useState(field?.unit ?? "");
  const [options, setOptions] = useState((field?.options ?? []).join("\n"));
  const [hint, setHint] = useState(field?.hint ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasOptions = type === "SELECT" || type === "MULTI";
  const visOptions = (type === "PARTY" ? ["INTERNAL"] : type === "MULTI" || type === "DATE" ? ["INTERNAL", "PUBLIC"] : ["INTERNAL", "PUBLIC", "FILTER"]) as Visibility[];
  useEffect(() => {
    if (!visOptions.includes(visibility)) setVisibility(visOptions[visOptions.length - 1]);
  }, [type]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ item: FieldRow }>("/api/admin/accounting/items/specs", {
        method: "POST",
        json: { kind: "field", id: field?.id, name, type, visibility, unit, options: options.split("\n"), hint },
      });
      onSaved({ ...r.item, options: options.split("\n").map((s) => s.trim()).filter(Boolean), storeAttribute: field?.storeAttribute ?? null, templates: field?.templates ?? 0, models: field?.models ?? 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title={field ? `مشخصه‌ی «${field.name}»` : "مشخصه‌ی تازه"}
      footer={
        <button onClick={save} disabled={busy} className={`${btn.primary} w-full`}>
          {busy ? "در حال ذخیره…" : "ذخیره"}
        </button>
      }
    >
      <div className="space-y-3">
        <ErrorText>{error}</ErrorText>
        <Field label="نام">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً جنس پارچه" className={inputCls} />
        </Field>
        <Field label="نوع" hint={field?.models ? "نوع مشخصه‌ای که مقدار دارد عوض نمی‌شود" : undefined}>
          <select value={type} onChange={(e) => setType(e.target.value as FieldType)} disabled={!!field?.models} className={inputCls}>
            {(Object.keys(typeLabels) as FieldType[]).map((t) => (
              <option key={t} value={t}>
                {typeLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <p className="text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">کجا دیده شود</p>
          <Segmented value={visibility} onChange={setVisibility} options={visOptions.map((v) => ({ value: v, label: `${VIS[v].icon} ${VIS[v].label}` }))} />
          <p className="text-[11px] text-gray-400 mt-1 leading-5">
            {visibility === "INTERNAL" && "فقط در حسابداری و شناسنامه — هرگز به سایت نمی‌رود (تأمین‌کننده، کد تأمین‌کننده)."}
            {visibility === "PUBLIC" && "در جدول «مشخصات فنی» صفحه‌ی محصول و ترب."}
            {visibility === "FILTER" && "جدول مشخصات + فیلتر صفحه‌ی دسته (مثلاً فیلتر «جنس پارچه» در دسته‌ی بلوز)."}
          </p>
        </div>
        {hasOptions && (
          <Field label="گزینه‌ها" hint="هر گزینه یک خط. ترتیب همین‌جا ترتیب نمایش است.">
            <textarea value={options} onChange={(e) => setOptions(e.target.value)} rows={6} className={inputCls} />
          </Field>
        )}
        {(type === "NUMBER" || type === "TEXT") && (
          <Field label="واحد (اختیاری)">
            <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="مثلاً گرم بر متر مربع" className={inputCls} />
          </Field>
        )}
        <Field label="راهنمای پرکردن (اختیاری)">
          <input value={hint} onChange={(e) => setHint(e.target.value)} className={inputCls} />
        </Field>
      </div>
    </Sheet>
  );
}
