"use client";

/**
 * فرم مشخصات یک مدل — docs/plans/item-specs.md بخش ۴.
 * یک بار برای کل مدل (همه‌ی رنگ‌ها و سایزها)؛ ذخیره ← انتشار خودکار به محصول سایت.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import { faNum } from "@/lib/accounting/money";
import { api, btn, ErrorText, inputCls, Sheet } from "../ui";

type FieldType = "TEXT" | "NUMBER" | "SELECT" | "MULTI" | "BOOL" | "PARTY" | "DATE";
type Visibility = "INTERNAL" | "PUBLIC" | "FILTER";

interface SpecField {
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
  party: PartyOption | null;
  suggestions: string[];
}

export interface ModelSpecsData {
  model: { id: string; title: string; code: string | null; groupId: string | null; productId: string | null; items: number };
  template: { id: string; name: string } | null;
  suggestedTemplateId: string | null;
  fields: SpecField[];
  extra: { fieldId: string; name: string; display: string }[];
  legacy: Record<string, string>;
  completeness: { filled: number; total: number; missingRequired: string[] };
  can?: { manage: boolean };
}

export const VIS: Record<Visibility, { icon: string; label: string; cls: string }> = {
  INTERNAL: { icon: "🔒", label: "فقط داخلی", cls: "bg-gray-500/10 text-gray-500" },
  PUBLIC: { icon: "🌐", label: "نمایش در سایت", cls: "bg-blue-500/10 text-blue-600" },
  FILTER: { icon: "⚲", label: "سایت + فیلتر", cls: "bg-emerald-500/10 text-emerald-600" },
};

export function VisBadge({ v, short }: { v: Visibility; short?: boolean }) {
  const x = VIS[v];
  return (
    <span className={`inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-md font-bold ${x.cls}`} title={x.label}>
      {x.icon}
      {!short && <span>{x.label}</span>}
    </span>
  );
}

const norm = (s: string) => s.replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[‌\s]+/g, " ").trim().toLowerCase();

export default function ModelSpecsSheet({
  modelId,
  templates,
  onClose,
  onSaved,
}: {
  modelId: string;
  templates: { id: string; name: string }[];
  onClose: () => void;
  onSaved?: (msg: string) => void;
}) {
  const [data, setData] = useState<ModelSpecsData | null>(null);
  const [templateId, setTemplateId] = useState<string>("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [parties, setParties] = useState<Record<string, PartyOption | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((d: ModelSpecsData) => {
    setData(d);
    setValues(Object.fromEntries(d.fields.map((f) => [f.fieldId, f.value ?? ""])));
    setParties(Object.fromEntries(d.fields.filter((f) => f.party).map((f) => [f.fieldId, f.party])));
  }, []);

  useEffect(() => {
    api<ModelSpecsData>(`/api/admin/accounting/items/models/${modelId}/specs`)
      .then((d) => {
        setTemplateId(d.template?.id ?? d.suggestedTemplateId ?? "");
        if (!d.template && d.suggestedTemplateId) {
          // قالب پیشنهادی گروه — پیش‌نمایش با مقدارهای موجود
          return api<ModelSpecsData>(`/api/admin/accounting/items/models/${modelId}/specs?template=${d.suggestedTemplateId}`).then((p) => apply({ ...p, can: d.can }));
        }
        apply(d);
      })
      .catch((e) => setError(e.message));
  }, [modelId, apply]);

  async function changeTemplate(id: string) {
    setTemplateId(id);
    setError(null);
    try {
      const keep = values;
      const d = await api<ModelSpecsData>(`/api/admin/accounting/items/models/${modelId}/specs?template=${id}`);
      apply({ ...d, can: data?.can });
      // مقدارهای نوشته‌شده‌ی مشخصه‌های مشترک دو قالب نمی‌پرند
      setValues((cur) => ({ ...cur, ...Object.fromEntries(Object.entries(keep).filter(([k, v]) => v && d.fields.some((f) => f.fieldId === k))) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "قالب بار نشد");
    }
  }

  const sections = useMemo(() => {
    const out: { title: string; fields: SpecField[] }[] = [];
    for (const f of data?.fields ?? []) {
      const t = f.section || "مشخصات";
      const s = out.find((x) => x.title === t);
      if (s) s.fields.push(f);
      else out.push({ title: t, fields: [f] });
    }
    return out;
  }, [data]);

  const filled = (data?.fields ?? []).filter((f) => values[f.fieldId]?.trim()).length;
  const total = data?.fields.length ?? 0;
  const missing = (data?.fields ?? []).filter((f) => f.required && !values[f.fieldId]?.trim()).map((f) => f.name);
  const set = (id: string, v: string) => setValues((cur) => ({ ...cur, [id]: v }));

  /** مشخصه‌ی قدیمی هم‌نام (از انتقال) که هنوز در فرم نیامده */
  const legacyFor = (f: SpecField) => {
    if (!data || values[f.fieldId]?.trim()) return null;
    const hit = Object.entries(data.legacy).find(([k]) => norm(k) === norm(f.name));
    return hit?.[1] ?? null;
  };

  async function save() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ changed: number; published: { specs: number; filters: number; brand: string | null } | null }>(
        `/api/admin/accounting/items/models/${modelId}/specs`,
        { method: "PUT", json: { templateId: templateId || null, values: Object.fromEntries(data.fields.map((f) => [f.fieldId, values[f.fieldId] ?? ""])) } },
      );
      const pub = r.published
        ? ` — در سایت: ${faNum(r.published.specs)} مشخصه، ${faNum(r.published.filters)} فیلتر${r.published.brand ? `، برند ${r.published.brand}` : ""}`
        : data.model.productId
          ? ""
          : " — مدل هنوز محصول سایت ندارد؛ با «ساخت محصول» مشخصات خودکار می‌رود";
      onSaved?.(`مشخصات «${data.model.title}» ذخیره شد${pub}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }

  const manage = data?.can?.manage !== false;

  return (
    <Sheet
      open
      onClose={onClose}
      wide
      help="accountingItemSpecs"
      title={
        <span>
          مشخصات مدل
          {data && (
            <span className="block text-xs font-bold text-gray-400 mt-0.5">
              {data.model.code && <span dir="ltr" className="font-mono ml-1">{data.model.code}</span>}
              {data.model.title} · {faNum(data.model.items)} تنوع
            </span>
          )}
        </span>
      }
      footer={
        manage && (
          <div className="flex items-center gap-2">
            <button onClick={save} disabled={busy || !data} className={`${btn.primary} flex-1`}>
              {busy ? "در حال ذخیره…" : data?.model.productId ? "ذخیره و انتشار در سایت" : "ذخیره"}
            </button>
            <button onClick={onClose} className={btn.soft}>
              انصراف
            </button>
          </div>
        )
      }
    >
      <div className="space-y-4">
        <ErrorText>{error}</ErrorText>
        {!data && !error && <p className="text-sm text-gray-400 py-8 text-center">در حال بارگذاری…</p>}
        {data && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block flex-1 min-w-[12rem]">
                <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">قالب مشخصات</span>
                <select value={templateId} onChange={(e) => changeTemplate(e.target.value)} disabled={!manage} className={inputCls}>
                  <option value="">— بی‌قالب —</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.id === data.suggestedTemplateId ? " (پیشنهاد گروه کالا)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              {total > 0 && (
                <div className="min-w-[10rem]">
                  <div className="flex justify-between text-[11px] font-bold text-gray-500 mb-1">
                    <span>تکمیل</span>
                    <span>
                      {faNum(filled)} از {faNum(total)}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden">
                    <div className={`h-full rounded-full ${filled === total ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${(filled / total) * 100}%` }} />
                  </div>
                </div>
              )}
            </div>
            <p className="text-[11px] text-gray-400 leading-5">
              این مقدارها برای <b>همه‌ی {faNum(data.model.items)} تنوع</b> این مدل است. رنگ، سایز و دراپ محور تنوع‌اند و روی هر کالا جدا ثبت می‌شوند.{" "}
              <VisBadge v="INTERNAL" short /> فقط در حسابداری · <VisBadge v="PUBLIC" short /> جدول مشخصات سایت · <VisBadge v="FILTER" short /> جدول + فیلتر دسته
            </p>
            {missing.length > 0 && (
              <p className="text-[11px] font-bold text-amber-700 bg-amber-50 dark:bg-amber-500/10 rounded-xl px-3 py-2">مانده‌ی الزامی: {missing.join("، ")}</p>
            )}
            {!templateId && <p className="text-sm text-gray-400 text-center py-6">یک قالب انتخاب کنید تا فرم مشخصات بیاید.</p>}

            {sections.map((s) => (
              <fieldset key={s.title} className="rounded-2xl border border-gray-100 dark:border-white/[0.06] p-3 sm:p-4">
                <legend className="px-2 text-xs font-black text-gray-700 dark:text-gray-200">{s.title}</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {s.fields.map((f) => (
                    <div key={f.fieldId} className={f.type === "MULTI" || (f.type === "SELECT" && f.options.length <= 8) || f.type === "TEXT" && f.name.length > 14 ? "sm:col-span-2" : ""}>
                      <div className="flex items-center gap-1.5 mb-1.5">
                        <span className="text-xs font-bold text-gray-600 dark:text-gray-300">
                          {f.name}
                          {f.required && <span className="text-red-500 mr-0.5">*</span>}
                        </span>
                        <VisBadge v={f.visibility} short />
                      </div>
                      <FieldInput f={f} value={values[f.fieldId] ?? ""} onChange={(v) => set(f.fieldId, v)} disabled={!manage} party={parties[f.fieldId] ?? null} onParty={(p) => { setParties((c) => ({ ...c, [f.fieldId]: p })); set(f.fieldId, p?.id ?? ""); }} />
                      {legacyFor(f) && manage && (
                        <button type="button" onClick={() => set(f.fieldId, legacyFor(f)!)} className="mt-1 text-[11px] font-bold text-blue-600 hover:underline">
                          از نرم‌افزار قبلی: «{legacyFor(f)}» ← بگذار
                        </button>
                      )}
                      {f.hint && <span className="block text-[11px] text-gray-400 mt-1 leading-5">{f.hint}</span>}
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}

            {data.extra.length > 0 && (
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2.5 text-[11px] text-gray-500 leading-6">
                <b>مقدارهای بیرون از این قالب</b> (از قالب قبلی؛ نگه داشته شده‌اند ولی جایی نمایش داده نمی‌شوند):{" "}
                {data.extra.map((x) => `${x.name}: ${x.display}`).join(" · ")}
              </div>
            )}
            {Object.keys(data.legacy).length > 0 && (
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2.5 text-[11px] text-gray-500 leading-6">
                <b>مشخصه‌های نرم‌افزار قبلی:</b> {Object.entries(data.legacy).map(([k, v]) => `${k}: ${v}`).join(" · ")}
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function FieldInput({
  f,
  value,
  onChange,
  disabled,
  party,
  onParty,
}: {
  f: SpecField;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  party: PartyOption | null;
  onParty: (p: PartyOption | null) => void;
}) {
  const listId = `sugg-${f.fieldId}`;
  const chip = (on: boolean) =>
    `px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
      on ? "bg-blue-600 border-blue-600 text-white" : "bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:border-blue-300"
    }`;
  switch (f.type) {
    case "SELECT":
      if (f.options.length <= 8)
        return (
          <div className="flex flex-wrap gap-1.5">
            {f.options.map((o) => (
              <button key={o} type="button" disabled={disabled} onClick={() => onChange(value === o ? "" : o)} className={chip(value === o)}>
                {o}
              </button>
            ))}
          </div>
        );
      return (
        <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={inputCls}>
          <option value="">—</option>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case "MULTI": {
      const cur = value ? value.split(/[،,]\s*/).filter(Boolean) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {f.options.map((o) => {
            const on = cur.includes(o);
            return (
              <button key={o} type="button" disabled={disabled} onClick={() => onChange((on ? cur.filter((x) => x !== o) : [...cur, o]).join("، "))} className={chip(on)}>
                {on ? "✓ " : ""}
                {o}
              </button>
            );
          })}
        </div>
      );
    }
    case "BOOL":
      return (
        <div className="flex gap-1.5">
          {[
            ["1", "بله"],
            ["0", "خیر"],
          ].map(([v, l]) => (
            <button key={v} type="button" disabled={disabled} onClick={() => onChange(value === v ? "" : v)} className={chip(value === v)}>
              {l}
            </button>
          ))}
        </div>
      );
    case "PARTY":
      return <PartyPicker value={party} onChange={onParty} role="supplier" compact />;
    case "DATE":
      return <JalaliDatePicker value={value} onChange={onChange} />;
    case "NUMBER":
      return (
        <div className="relative">
          <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} inputMode="decimal" dir="ltr" className={`${inputCls} ${f.unit ? "pl-24" : ""}`} list={listId} />
          {f.unit && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-gray-400">{f.unit}</span>}
          <datalist id={listId}>{f.suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
      );
    default:
      return (
        <>
          <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={inputCls} list={listId} placeholder={f.suggestions[0] ? `مثلاً ${f.suggestions[0]}` : undefined} />
          <datalist id={listId}>{f.suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        </>
      );
  }
}
