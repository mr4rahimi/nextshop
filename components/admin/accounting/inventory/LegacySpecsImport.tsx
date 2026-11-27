"use client";

/**
 * تبدیل مشخصه‌های نرم‌افزار قبلی به قالب مشخصات — docs/plans/item-specs.md بخش ۹.
 * هر کلید قدیمی (برند، تأمین‌کننده، طرح…) ← یک مشخصه؛ پیش‌نمایش، بعد ثبت. مقدار موجود بازنویسی نمی‌شود.
 */

import { useEffect, useState } from "react";
import { faNum } from "@/lib/accounting/money";
import { VIS } from "./ModelSpecsSheet";
import { api, Badge, btn, Card, Empty, ErrorText, Field, inputCls, Segmented, Sheet } from "../ui";

interface Key {
  key: string;
  models: number;
  distinct: number;
  top: { value: string; n: number }[];
  suggestedFieldId: string | null;
}
interface FieldLite {
  id: string;
  name: string;
  type: string;
  visibility: "INTERNAL" | "PUBLIC" | "FILTER";
}
interface Plan {
  models: number;
  assignTemplate: number;
  values: number;
  kept: number;
  otherTemplate: number;
  addToTemplate: string[];
  newOptions: { field: string; values: string[]; count: number }[];
  skipped: { field: string; value: string; reason: string; n: number }[];
  skippedTotal: number;
  sample: { field: string; value: string }[];
  published?: number;
}

export default function LegacySpecsImport({
  fields,
  templates,
  groups,
  reload,
  onToast,
}: {
  fields: FieldLite[];
  templates: { id: string; name: string }[];
  groups: { id: string; path: string }[];
  reload: () => void;
  onToast: (m: string) => void;
}) {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [groupId, setGroupId] = useState("");
  const [addOptions, setAddOptions] = useState(true);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [creating, setCreating] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ keys: Key[] }>("/api/admin/accounting/items/specs/legacy")
      .then((d) => {
        setKeys(d.keys);
        setMap(Object.fromEntries(d.keys.filter((k) => k.suggestedFieldId).map((k) => [k.key, k.suggestedFieldId!])));
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => setPlan(null), [map, templateId, groupId, addOptions]);

  const body = () => ({ templateId, groupId: groupId || null, addOptions, map: Object.fromEntries(Object.entries(map).filter(([, v]) => v)) });
  async function preview() {
    setBusy(true);
    setError(null);
    try {
      setPlan((await api<{ plan: Plan }>("/api/admin/accounting/items/specs/legacy", { method: "POST", json: { mode: "plan", ...body() } })).plan);
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }
  async function commit() {
    if (!plan || !confirm(`${faNum(plan.values)} مقدار روی ${faNum(plan.models)} مدل نوشته شود؟`)) return;
    setBusy(true);
    setError(null);
    try {
      const d = (await api<{ done: Plan }>("/api/admin/accounting/items/specs/legacy", { method: "POST", json: { mode: "commit", ...body() } })).done;
      onToast(`تبدیل شد: ${faNum(d.values)} مقدار روی ${faNum(d.models)} مدل · ${faNum(d.published ?? 0)} محصول سایت به‌روز شد`);
      setPlan(null);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!keys) return <Card><p className="p-6 text-center text-sm text-gray-400">{error ?? "در حال بارگذاری…"}</p></Card>;
  if (!keys.length)
    return (
      <Card>
        <Empty title="مشخصه‌ی قدیمی‌ای نیست" desc="این بخش مشخصه‌هایی را که هنگام انتقال از نرم‌افزار قبلی روی مدل‌ها نشسته (برند، تأمین‌کننده، طرح…) به قالب مشخصات می‌برد. این نصب چنین داده‌ای ندارد." />
      </Card>
    );
  if (!templates.length) return <Card><Empty title="اول یک قالب بسازید" desc="مدل‌های بی‌قالب در تبدیل همان قالب را می‌گیرند." /></Card>;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500 leading-6">
        هر کلید نرم‌افزار قبلی را به یک مشخصه نگاشت کنید. مدل‌های بی‌قالب، قالب انتخابی را می‌گیرند؛ مقداری که از قبل نوشته شده <b>هرگز بازنویسی نمی‌شود</b>. اول پیش‌نمایش ببینید.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Field label="قالب">
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={inputCls}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="فقط مدل‌های گروه">
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={inputCls}>
            <option value="">همه‌ی گروه‌ها</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.path}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-xs font-bold text-gray-600 dark:text-gray-300 sm:pt-6">
          <input type="checkbox" checked={addOptions} onChange={(e) => setAddOptions(e.target.checked)} />
          گزینه‌های تازه (برند، جنس…) خودکار اضافه شوند
        </label>
      </div>
      <ErrorText>{error}</ErrorText>
      <Card className="divide-y divide-gray-100 dark:divide-white/5">
        {keys.map((k) => {
          const fid = map[k.key] ?? "";
          const f = fields.find((x) => x.id === fid);
          return (
            <div key={k.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="flex-1 min-w-[12rem]">
                <span className="block text-sm font-black">{k.key}</span>
                <span className="block text-[11px] text-gray-400 mt-0.5">
                  روی {faNum(k.models)} مدل · {faNum(k.distinct)} مقدار جدا
                </span>
                <span className="flex flex-wrap gap-1 mt-1.5">
                  {k.top.slice(0, 8).map((t) => (
                    <span key={t.value} className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
                      {t.value} <span className="text-gray-400">{faNum(t.n)}</span>
                    </span>
                  ))}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-gray-300">←</span>
                <select
                  value={fid}
                  onChange={(e) => (e.target.value === "__new" ? setCreating(k) : setMap((m) => ({ ...m, [k.key]: e.target.value })))}
                  className={`${inputCls} !py-2 w-52`}
                >
                  <option value="">— نادیده —</option>
                  {fields.map((x) => (
                    <option key={x.id} value={x.id}>
                      {VIS[x.visibility].icon} {x.name}
                    </option>
                  ))}
                  <option value="__new">+ مشخصه‌ی تازه «{k.key}»</option>
                </select>
                {f && <Badge tone={f.visibility === "INTERNAL" ? "gray" : "blue"}>{VIS[f.visibility].label}</Badge>}
              </span>
            </div>
          );
        })}
      </Card>
      <button onClick={preview} disabled={busy} className={btn.primary}>
        {busy && !plan ? "در حال بررسی…" : "پیش‌نمایش تبدیل"}
      </button>

      {plan && (
        <Card className="p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            {[
              ["مدل", plan.models],
              ["مقدار تازه", plan.values],
              ["قالب می‌گیرند", plan.assignTemplate],
              ["از قبل پر (دست نمی‌خورد)", plan.kept],
            ].map(([l, n]) => (
              <div key={l as string} className="rounded-xl bg-gray-50 dark:bg-white/5 px-2 py-2">
                <p className="text-lg font-black">{faNum(n as number)}</p>
                <p className="text-[10px] text-gray-500">{l}</p>
              </div>
            ))}
          </div>
          {plan.otherTemplate > 0 && <p className="text-[11px] text-amber-700">{faNum(plan.otherTemplate)} مدلِ دارای قالب دیگر کنار ماندند؛ برای آن‌ها قالب خودشان را انتخاب کنید و دوباره اجرا کنید.</p>}
          {plan.addToTemplate.length > 0 && <p className="text-[11px] text-gray-600">به آخر قالب اضافه می‌شود (بخش «از نرم‌افزار قبلی»): {plan.addToTemplate.join("، ")}</p>}
          {plan.newOptions.map((o) => (
            <p key={o.field} className="text-[11px] text-gray-600">
              گزینه‌ی تازه برای «{o.field}» ({faNum(o.count)}): {o.values.join("، ")}
              {o.count > o.values.length ? " …" : ""}
            </p>
          ))}
          {plan.sample.length > 0 && <p className="text-[11px] text-gray-500">نمونه: {plan.sample.map((s) => `${s.field}: ${s.value}`).join(" · ")}</p>}
          {plan.skippedTotal > 0 && (
            <details className="text-[11px]">
              <summary className="cursor-pointer font-bold text-red-600">{faNum(plan.skippedTotal)} مقدار کنار ماند — ببینید</summary>
              <ul className="mt-1.5 space-y-0.5 text-gray-600">
                {plan.skipped.map((s, i) => (
                  <li key={i}>
                    {s.field}: «{s.value}» × {faNum(s.n)} — {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <button onClick={commit} disabled={busy || !plan.values} className={`${btn.dark} w-full`}>
            {busy ? "در حال تبدیل…" : `تبدیل ${faNum(plan.values)} مقدار`}
          </button>
        </Card>
      )}

      {creating && (
        <NewFieldSheet
          k={creating}
          onClose={() => setCreating(null)}
          onCreated={(id) => {
            setMap((m) => ({ ...m, [creating.key]: id }));
            setCreating(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function NewFieldSheet({ k, onClose, onCreated }: { k: Key; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(k.key);
  // کلیدهای کد و یادداشت متنی و داخلی؛ مقدارهای کم‌تنوع گزینه‌ای
  const looksCode = /کد|شماره|یادداشت|توضیح/.test(k.key);
  const [type, setType] = useState<"SELECT" | "TEXT">(looksCode || k.distinct > 60 ? "TEXT" : "SELECT");
  const [visibility, setVisibility] = useState<"INTERNAL" | "PUBLIC" | "FILTER">(looksCode ? "INTERNAL" : "PUBLIC");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ item: { id: string } }>("/api/admin/accounting/items/specs", {
        method: "POST",
        json: { kind: "field", name, type, visibility, options: type === "SELECT" ? k.top.map((t) => t.value) : [] },
      });
      onCreated(r.item.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ساخته نشد");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open onClose={onClose} title={`مشخصه‌ی تازه از «${k.key}»`} footer={<button onClick={save} disabled={busy} className={`${btn.primary} w-full`}>{busy ? "…" : "ساختن"}</button>}>
      <div className="space-y-3">
        <ErrorText>{error}</ErrorText>
        <Field label="نام">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </Field>
        <Segmented value={type} onChange={setType} options={[{ value: "SELECT", label: "یک گزینه" }, { value: "TEXT", label: "متن" }]} />
        <Segmented
          value={visibility}
          onChange={setVisibility}
          options={(type === "SELECT" ? (["INTERNAL", "PUBLIC", "FILTER"] as const) : (["INTERNAL", "PUBLIC", "FILTER"] as const)).map((v) => ({ value: v, label: `${VIS[v].icon} ${VIS[v].label}` }))}
        />
        {type === "SELECT" && <p className="text-[11px] text-gray-400">گزینه‌های پرتکرار همین حالا ساخته می‌شوند؛ بقیه با تیک «گزینه‌های تازه» در تبدیل.</p>}
      </div>
    </Sheet>
  );
}
