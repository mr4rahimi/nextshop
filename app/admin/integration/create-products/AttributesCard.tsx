"use client";

/**
 * ویژگی‌های دسته‌ی بازارگاه (برند، جنس، نحوه‌ی نگهداری…) ← مشخصات محصول — docs/plans/item-specs.md بخش ۱۱.
 * پیش‌فرض تطبیق خودکار با نام است؛ این‌جا می‌شود منبع هر ویژگی را عوض کرد یا نفرستاد، و پیش‌نمایش یک محصول را دید.
 */

import { useCallback, useEffect, useState } from "react";

interface Attr {
  key: string;
  title: string;
  required: boolean;
  selectable: boolean;
  categories: number;
  auto: string | null;
  mapped: string | null;
}
interface Resolved {
  title: string;
  required: boolean;
  selectable: boolean;
  source: string | null;
  from: string | null;
  manual: boolean;
  value: string | null;
}

const card = "bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-white/[0.06] p-5";
const inp = "w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.03] text-sm text-gray-900 dark:text-white focus:outline-none focus:border-blue-500";
const btn = "px-4 py-2 rounded-xl text-sm font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed";
const fa = (n: number) => n.toLocaleString("fa-IR");

export default function AttributesCard({
  platform,
  attrMap,
  mappedCategories,
  products,
  onSave,
}: {
  platform: { code: string; name: string };
  attrMap: Record<string, string>;
  mappedCategories: number;
  products: { id: string; title: string; categoryMapped: boolean }[];
  onSave: (attrMap: Record<string, string>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [attrs, setAttrs] = useState<Attr[] | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [map, setMap] = useState<Record<string, string>>(attrMap);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState("");
  const [preview, setPreview] = useState<{ product: string; detail: Resolved[]; missingRequired: string[] } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const r = await fetch(`/api/integration/create-products/attributes?platform=${platform.code}`).then((x) => x.json());
    if (!r.ok) return setError(r.error ?? "دریافت نشد");
    setAttrs(r.attributes);
    setNames(r.names);
  }, [platform.code]);
  useEffect(() => {
    if (open && !attrs) void load();
  }, [open, attrs, load]);
  useEffect(() => setMap(attrMap), [attrMap]);

  async function showPreview(id: string) {
    setPreviewId(id);
    setPreview(null);
    if (!id) return;
    const r = await fetch(`/api/integration/create-products/attributes?platform=${platform.code}&productId=${id}`).then((x) => x.json());
    if (!r.ok) return setError(r.error ?? "پیش‌نمایش نشد");
    setPreview(r);
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(map);
      if (previewId) await showPreview(previewId);
    } finally {
      setSaving(false);
    }
  }

  const dirty = JSON.stringify(map) !== JSON.stringify(attrMap);
  const filled = attrs?.filter((a) => (map[a.key] ?? a.auto) && map[a.key] !== "-" && !a.selectable).length ?? 0;

  return (
    <div className={card}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between">
        <h2 className="font-black text-sm text-gray-900 dark:text-white">ویژگی‌های {platform.name} (برند، جنس…)</h2>
        <span className="text-xs text-gray-400">
          {attrs ? `${fa(filled)} از ${fa(attrs.length)} از مشخصات پر می‌شود` : "از مشخصات محصول"} {open ? "▲" : "▼"}
        </span>
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-gray-500 leading-6">
            ویژگی‌های دسته‌های نگاشت‌شده ({fa(mappedCategories)} دسته) خودکار از مشخصات محصول پر می‌شوند: مشخصات کالا (قالب حسابداری)، جدول مشخصات سایت، ویژگی‌های فیلتر، مقدارهای تنوع (رنگ: «آبی، مشکی») و برند. مشخصه‌ی «فقط داخلی» (مثل تأمین‌کننده) هرگز فرستاده نمی‌شود. ویژگی اجباری‌ای که پر نشود جلوی ساخت را می‌گیرد.
          </p>
          {error && <p className="text-sm text-red-500">{error}</p>}
          {!attrs && !error && <p className="text-sm text-gray-400">در حال دریافت ویژگی‌ها...</p>}
          {attrs && !attrs.length && <p className="text-sm text-gray-400">اول دسته‌ها را نگاشت کنید.</p>}
          {attrs && attrs.length > 0 && (
            <>
              <div className="divide-y divide-gray-100 dark:divide-white/[0.04]">
                {attrs.map((a) => {
                  const cur = map[a.key] ?? "";
                  return (
                    <div key={a.key} className="py-2.5 grid sm:grid-cols-2 gap-2 items-center">
                      <div className="text-sm text-gray-800 dark:text-gray-200">
                        {a.title}
                        {a.required && <span className="mr-1.5 text-[10px] font-bold text-red-600 bg-red-500/10 px-1.5 py-0.5 rounded">اجباری</span>}
                        <span className="text-xs text-gray-400"> · {fa(a.categories)} دسته</span>
                      </div>
                      {a.selectable ? (
                        <p className="text-xs text-amber-600">انتخاب از فهرست بازارگاه — فعلاً فرستاده نمی‌شود</p>
                      ) : (
                        <select value={cur} onChange={(e) => setMap((m) => { const n = { ...m }; if (e.target.value) n[a.key] = e.target.value; else delete n[a.key]; return n; })} className={inp}>
                          <option value="">{a.auto ? `خودکار: ${a.auto}` : "خودکار (هم‌نامی پیدا نشد)"}</option>
                          <option value="-">— نفرست —</option>
                          {names.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
              <button disabled={saving || !dirty} onClick={() => void save()} className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}>
                {saving ? "ذخیره..." : "ذخیره‌ی ویژگی‌ها"}
              </button>
            </>
          )}
          {attrs && attrs.length > 0 && (
            <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-gray-600 dark:text-gray-300">پیش‌نمایش برای</span>
                <select value={previewId} onChange={(e) => void showPreview(e.target.value)} className={`${inp} w-auto flex-1`}>
                  <option value="">یک محصول از فهرست پایین…</option>
                  {products.filter((p) => p.categoryMapped).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
              {preview && (
                <>
                  {preview.missingRequired.length > 0 && <p className="text-xs font-bold text-red-600">پر نمی‌شود (اجباری): {preview.missingRequired.join("، ")} — ساخت این محصول رد می‌شود</p>}
                  <table className="w-full text-xs">
                    <tbody>
                      {preview.detail.map((d) => (
                        <tr key={d.title} className="border-t border-gray-100 dark:border-white/[0.04]">
                          <td className="py-1.5 text-gray-500 w-36">{d.title}</td>
                          <td className={`py-1.5 ${d.value ? "font-bold text-gray-900 dark:text-white" : d.required ? "text-red-600" : "text-gray-300"}`}>{d.value ?? "—"}</td>
                          <td className="py-1.5 text-[10px] text-gray-400 text-left">{d.value ? `${d.source} · ${d.from}` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
