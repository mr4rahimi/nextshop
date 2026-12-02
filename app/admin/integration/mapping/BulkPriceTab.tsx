"use client";

/**
 * زبانه‌ی «افزایش قیمت گروهی» نگاشت‌ها — docs/integrations/bulk-price.md
 *
 * قیمت پایه‌ی نگاشت‌ها (همه، یک دسته/برند، یا تک‌تک) درصدی یا با مبلغ ثابت بالا/پایین
 * می‌رود؛ پیش‌نمایش قیمت سایت و بازارگاه‌ها را طبق قوانین قیمت نشان می‌دهد، بعد از
 * تأیید ذخیره و دسته‌دسته ارسال می‌شود. هر اجرا در تاریخچه با «برگرداندن» می‌ماند.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { History, Play, RotateCcw, Search, Send, TrendingDown, TrendingUp, X } from "lucide-react";
import { Badge, Card, Empty, ErrorText, Field, Segmented, Sheet, api, btn, inputCls } from "@/components/admin/accounting/ui";
import AmountInput from "@/components/admin/accounting/AmountInput";
import { toLatinDigits } from "@/lib/accounting/money";

interface Platform {
  code: string;
  name: string;
}

interface Option {
  id: string;
  title: string;
  parentId?: string | null;
}

interface Row {
  mappingId: string;
  title: string;
  sku: string | null;
  image: string | null;
  source: "HESABAN" | "MANUAL";
  syncPriceEnabled: boolean;
  fromPrice: number | null;
  toPrice: number | null;
  shopFrom: number | null;
  shopTo: number | null;
  platforms: { code: string; from: number | null; to: number | null; rule: string | null }[];
  skip: string | null;
}

interface Run {
  id: string;
  mode: "PERCENT" | "FIXED";
  value: number;
  roundTo: number | null;
  scope: { kind: string; label?: string };
  count: number;
  byName: string;
  createdAt: string;
  revertedAt: string | null;
  revertedBy: string | null;
  pushed: number;
  failed: number;
}

interface RunItem {
  id: string;
  mappingId: string;
  title: string;
  fromPrice: number;
  toPrice: number;
  pushedAt: string | null;
  pushNote: string | null;
  pushFailed: number;
}

type Kind = "all" | "filter" | "pick";

const fa = (n: number) => n.toLocaleString("fa-IR");
const toman = (n: number | null | undefined) => (n == null ? "—" : fa(Math.round(n)));
const when = (iso: string) =>
  new Date(iso).toLocaleString("fa-IR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function changeText(mode: string, value: number, roundTo?: number | null) {
  const up = value > 0;
  const abs = Math.abs(value);
  const s = mode === "PERCENT" ? `${fa(abs)}٪` : `${fa(abs)} تومان`;
  return `${up ? "افزایش" : "کاهش"} ${s}${roundTo ? ` · گرد ${fa(roundTo)}` : ""}`;
}

/** فهرست چندانتخابی با جستجو — دسته‌ها و برندها */
function MultiPick({ label, options, value, onChange }: { label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState("");
  const parentTitle = useMemo(() => new Map(options.map((o) => [o.id, o.title])), [options]);
  const shown = options.filter((o) => !q || o.title.includes(q)).slice(0, 80);
  const set = new Set(value);
  return (
    <Field label={`${label}${value.length ? ` (${fa(value.length)})` : ""}`}>
      <div className="rounded-xl border border-gray-200 dark:border-white/10">
        <div className="flex items-center gap-2 border-b border-gray-100 px-3 py-2 dark:border-white/5">
          <Search className="h-3.5 w-3.5 text-gray-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجو…" className="w-full bg-transparent text-xs outline-none" />
          {!!value.length && (
            <button type="button" className="text-[11px] font-bold text-gray-400" onClick={() => onChange([])}>
              پاک
            </button>
          )}
        </div>
        <div className="max-h-48 overflow-y-auto p-1.5">
          {!shown.length && <p className="py-3 text-center text-xs text-gray-400">چیزی نیست</p>}
          {shown.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-gray-50 dark:hover:bg-white/5">
              <input
                type="checkbox"
                checked={set.has(o.id)}
                onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))}
              />
              <span className="text-gray-800 dark:text-gray-200">{o.title}</span>
              {o.parentId && parentTitle.get(o.parentId) && <span className="text-[10px] text-gray-400">در {parentTitle.get(o.parentId)}</span>}
            </label>
          ))}
        </div>
      </div>
    </Field>
  );
}

/** انتخاب تک‌تک نگاشت‌ها با جستجو */
function PickMappings({ value, onChange }: { value: { id: string; title: string }[]; onChange: (v: { id: string; title: string }[]) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ id: string; title: string; price: number | null }[]>([]);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return;
    let live = true;
    const h = setTimeout(() => {
      api<{ mappings: { id: string; links: { platformCode: string; externalTitle: string | null; externalId: string; shopProduct: { title: string; price?: string | number } | null }[] }[] }>(
        `/api/integration/mapping?perPage=20&q=${encodeURIComponent(t)}`,
      )
        .then((d) => {
          if (!live) return;
          setRes(
            d.mappings.map((m) => {
              const shop = m.links.find((l) => l.platformCode === "shop")?.shopProduct;
              return { id: m.id, title: shop?.title ?? m.links[0]?.externalTitle ?? m.links[0]?.externalId ?? "—", price: shop?.price != null ? Number(shop.price) : null };
            }),
          );
        })
        .catch(() => live && setRes([]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [q]);
  const chosen = new Set(value.map((v) => v.id));
  const list = q.trim().length < 2 ? [] : res;
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام محصول، SKU یا کد بازارگاه…" className={`${inputCls} pr-9`} />
      </div>
      {!!list.length && (
        <div className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 p-1 dark:border-white/10">
          {list.map((r) => (
            <button
              key={r.id}
              type="button"
              disabled={chosen.has(r.id)}
              onClick={() => onChange([...value, { id: r.id, title: r.title }])}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-xs hover:bg-gray-50 disabled:opacity-40 dark:hover:bg-white/5"
            >
              <span className="truncate font-bold text-gray-800 dark:text-gray-200">{r.title}</span>
              <span className="shrink-0 text-gray-400">{chosen.has(r.id) ? "انتخاب شده" : r.price != null ? `${toman(r.price)} تومان` : "+ افزودن"}</span>
            </button>
          ))}
        </div>
      )}
      {!!value.length && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <span key={v.id} className="inline-flex max-w-full items-center gap-1 rounded-lg bg-blue-500/10 px-2 py-1 text-[11px] font-bold text-blue-700 dark:text-blue-300">
              <span className="truncate">{v.title}</span>
              <button type="button" onClick={() => onChange(value.filter((x) => x.id !== v.id))} aria-label="برداشتن">
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Arrow({ from, to }: { from: number | null; to: number | null }) {
  if (to == null) return <span className="text-gray-400">{toman(from)}</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="text-gray-400 line-through decoration-gray-300">{toman(from)}</span>
      <span className="mx-1 text-gray-300">←</span>
      <span className="font-black text-gray-900 dark:text-white">{toman(to)}</span>
    </span>
  );
}

const BATCH = 10;

export default function BulkPriceTab({ platforms, onChanged }: { platforms: Platform[]; onChanged: () => void }) {
  const [opts, setOpts] = useState<{ categories: Option[]; brands: Option[] }>({ categories: [], brands: [] });
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [kind, setKind] = useState<Kind>("filter");
  const [cats, setCats] = useState<string[]>([]);
  const [brands, setBrands] = useState<string[]>([]);
  const [picked, setPicked] = useState<{ id: string; title: string }[]>([]);
  const [dir, setDir] = useState<"up" | "down">("up");
  const [mode, setMode] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [pct, setPct] = useState("");
  const [amount, setAmount] = useState("");
  const [roundTo, setRoundTo] = useState("0");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(100);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number; pushed: number; failed: number } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [viewRun, setViewRun] = useState<Run | null>(null);

  const nameOf = (code: string) => platforms.find((p) => p.code === code)?.name ?? code;

  const loadRuns = useCallback(() => {
    api<{ runs: Run[]; categories: Option[]; brands: Option[] }>("/api/integration/mapping/bulk-price")
      .then((d) => {
        setRuns(d.runs);
        setOpts({ categories: d.categories, brands: d.brands });
      })
      .catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(loadRuns, [loadRuns]);

  const raw = Number(toLatinDigits(mode === "PERCENT" ? pct : amount).replace(/[^\d.]/g, "")) || 0;
  const value = dir === "up" ? raw : -raw;
  const change = { mode, value, roundTo: Number(roundTo) || null };
  const scope = { kind, categoryIds: cats, brandIds: brands, mappingIds: picked.map((p) => p.id) };

  const label = useMemo(() => {
    if (kind === "all") return "همه‌ی نگاشت‌ها";
    if (kind === "pick") return `${fa(picked.length)} نگاشت انتخابی`;
    const t = (ids: string[], list: Option[]) => ids.map((i) => list.find((o) => o.id === i)?.title ?? "").filter(Boolean).join("، ");
    return [cats.length ? `دسته: ${t(cats, opts.categories)}` : "", brands.length ? `برند: ${t(brands, opts.brands)}` : ""].filter(Boolean).join(" · ");
  }, [kind, picked, cats, brands, opts]);

  // هر تغییری در فرم پیش‌نمایش قبلی را بی‌اعتبار می‌کند
  useEffect(() => {
    setRows(null);
    setDone(null);
  }, [kind, cats, brands, picked, dir, mode, pct, amount, roundTo]);

  async function preview() {
    setErr(null);
    setBusy(true);
    try {
      const d = await api<{ rows: Row[]; truncated: boolean }>("/api/integration/mapping/bulk-price", { method: "POST", json: { action: "preview", scope, change } });
      setRows(d.rows);
      setTruncated(d.truncated);
      setOff(new Set());
      setLimit(100);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function pushAll(runId: string, ids: string[], title: string) {
    const p = { label: title, done: 0, total: ids.length, pushed: 0, failed: 0, queued: 0 };
    setProgress({ ...p });
    for (let i = 0; i < ids.length; i += BATCH) {
      const part = ids.slice(i, i + BATCH);
      try {
        const r = await api<{ pushed: number; failed: number; queued?: number }>("/api/integration/mapping/bulk-price", { method: "POST", json: { action: "push", runId, ids: part } });
        p.pushed += r.pushed;
        p.failed += r.failed;
        p.queued += r.queued ?? 0;
      } catch {
        p.failed += part.length;
      }
      p.done += part.length;
      setProgress({ ...p });
    }
    return p;
  }

  const active = rows?.filter((r) => !r.skip && !off.has(r.mappingId)) ?? [];
  const skipped = rows?.filter((r) => r.skip) ?? [];

  async function apply() {
    if (!active.length) return;
    if (!confirm(`قیمت پایه‌ی ${fa(active.length)} نگاشت ${changeText(mode, value)} شود و قیمت سایت و بازارگاه‌ها همین حالا ارسال شود؟`)) return;
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ runId: string; count: number; pushIds: string[] }>("/api/integration/mapping/bulk-price", {
        method: "POST",
        json: { action: "apply", scope, change, excludeIds: [...off], label },
      });
      const p = await pushAll(r.runId, r.pushIds, "ارسال قیمت تازه");
      setDone(
        `قیمت پایه‌ی ${fa(r.count)} نگاشت عوض شد؛ قیمت ${fa(p.pushed)} محصول در سایت عوض شد${p.queued ? ` و ${fa(p.queued)} ارسال به بازارگاه‌ها در صف است (تا چند دقیقه می‌رسد؛ نتیجه در گزارش عملیات)` : ""}${p.failed ? `، ${fa(p.failed)} ناموفق (از تاریخچه دوباره بفرستید)` : ""}.`,
      );
      setRows(null);
      loadRuns();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function revert(run: Run) {
    if (!confirm(`قیمت پایه‌ی نگاشت‌های این اجرا (${changeText(run.mode, run.value)}) به قبل برگردد و دوباره ارسال شود؟`)) return;
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ reverted: number; kept: number; pushIds: string[] }>("/api/integration/mapping/bulk-price", { method: "POST", json: { action: "revert", runId: run.id } });
      const p = await pushAll(run.id, r.pushIds, "ارسال قیمت قبلی");
      setDone(
        `${fa(r.reverted)} نگاشت به قیمت قبلی برگشت${r.kept ? `؛ ${fa(r.kept)} نگاشت که بعداً قیمتش دستی عوض شده بود دست نخورد` : ""}. سایت ${fa(p.pushed)}${p.queued ? ` · ${fa(p.queued)} ارسال بازارگاه در صف` : ""}${p.failed ? `، ${fa(p.failed)} ناموفق` : ""}.`,
      );
      loadRuns();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function resend(run: Run) {
    setBusy(true);
    try {
      const { items } = await api<{ items: RunItem[] }>(`/api/integration/mapping/bulk-price?runId=${run.id}`);
      const ids = items.filter((i) => !i.pushedAt || i.pushFailed > 0).map((i) => i.mappingId);
      if (!ids.length) {
        setDone("همه‌ی ردیف‌های این اجرا ارسال شده‌اند.");
        return;
      }
      const p = await pushAll(run.id, ids, "ارسال دوباره");
      setDone(`${fa(ids.length)} نگاشت دوباره ارسال شد؛ سایت ${fa(p.pushed)}${p.queued ? ` · ${fa(p.queued)} ارسال بازارگاه در صف` : ""}${p.failed ? `، ${fa(p.failed)} ناموفق` : ""}.`);
      loadRuns();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const canPreview = raw > 0 && (kind === "all" || (kind === "filter" ? cats.length + brands.length > 0 : picked.length > 0));
  const allOn = rows ? rows.filter((r) => !r.skip).every((r) => !off.has(r.mappingId)) : false;

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <div>
          <p className="text-sm font-black text-gray-900 dark:text-white">کدام محصولات؟</p>
          <p className="mt-0.5 text-xs leading-6 text-gray-400">
            قیمت پایه (قیمت خرید نگاشت) عوض می‌شود و قیمت سایت و هر بازارگاه طبق «قوانین قیمت» از روی آن دوباره ساخته و ارسال می‌شود.
          </p>
        </div>
        <Segmented<Kind>
          value={kind}
          onChange={setKind}
          options={[
            { value: "filter", label: "دسته و برند" },
            { value: "pick", label: "انتخاب تک‌تک" },
            { value: "all", label: "همه‌ی نگاشت‌ها" },
          ]}
        />
        {kind === "filter" && (
          <div className="grid gap-3 md:grid-cols-2">
            <MultiPick label="دسته‌بندی (با زیردسته‌ها)" options={opts.categories} value={cats} onChange={setCats} />
            <MultiPick label="برند" options={opts.brands} value={brands} onChange={setBrands} />
            {cats.length > 0 && brands.length > 0 && (
              <p className="text-[11px] text-gray-400 md:col-span-2">فقط محصولاتی که هم در این دسته‌ها و هم از این برندها هستند.</p>
            )}
          </div>
        )}
        {kind === "pick" && <PickMappings value={picked} onChange={setPicked} />}
        {kind === "all" && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">همه‌ی نگاشت‌های فعال تغییر می‌کنند؛ در پیش‌نمایش می‌توانید تیک هر ردیف را بردارید.</p>}
      </Card>

      <Card className="space-y-4 p-4">
        <p className="text-sm font-black text-gray-900 dark:text-white">چقدر؟</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Segmented<"up" | "down"> value={dir} onChange={setDir} options={[{ value: "up", label: "افزایش" }, { value: "down", label: "کاهش" }]} />
          <Segmented<"PERCENT" | "FIXED"> value={mode} onChange={setMode} options={[{ value: "PERCENT", label: "درصدی" }, { value: "FIXED", label: "مبلغ ثابت" }]} />
          <Field label={mode === "PERCENT" ? "درصد" : "مبلغ (تومان) برای هر کالا"} hint={mode === "PERCENT" ? "مثلاً ۱۵ یعنی قیمت پایه‌ی ۱۰۰٬۰۰۰ ← ۱۱۵٬۰۰۰" : "به قیمت پایه‌ی هر کالا همین مبلغ اضافه (یا کم) می‌شود"}>
            {mode === "PERCENT" ? (
              <input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" placeholder="۱۰" className={inputCls} />
            ) : (
              <AmountInput value={amount} onChange={setAmount} placeholder="۵۰٬۰۰۰" />
            )}
          </Field>
          <Field label="گرد کردن قیمت پایه‌ی تازه" hint="قیمت نهایی پلتفرم‌ها همچنان طبق گرد کردن قانون قیمت گرد می‌شود">
            <select value={roundTo} onChange={(e) => setRoundTo(e.target.value)} className={inputCls}>
              <option value="0">بدون گرد کردن</option>
              <option value="100">۱۰۰ تومان</option>
              <option value="1000">۱٬۰۰۰ تومان</option>
              <option value="10000">۱۰٬۰۰۰ تومان</option>
              <option value="100000">۱۰۰٬۰۰۰ تومان</option>
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn.dark} disabled={!canPreview || busy} onClick={preview}>
            <Search className="h-4 w-4" aria-hidden />
            پیش‌نمایش
          </button>
          {raw > 0 && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-gray-500">
              {dir === "up" ? <TrendingUp className="h-4 w-4 text-emerald-500" aria-hidden /> : <TrendingDown className="h-4 w-4 text-red-500" aria-hidden />}
              {changeText(mode, value, change.roundTo)} · {label || "—"}
            </span>
          )}
        </div>
      </Card>

      <ErrorText>{err}</ErrorText>
      {done && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{done}</p>}

      {progress && (
        <Card className="p-4">
          <p className="mb-2 text-xs font-bold text-gray-700 dark:text-gray-200">
            {progress.label}: {fa(progress.done)} از {fa(progress.total)} نگاشت · {fa(progress.pushed)} موفق{progress.failed ? ` · ${fa(progress.failed)} ناموفق` : ""}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-white/5">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 100}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-gray-400">تا پایان ارسال این صفحه را نبندید.</p>
        </Card>
      )}

      {rows && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--adm-border)] px-4 py-3">
            <p className="flex-1 text-sm font-black text-gray-900 dark:text-white">
              {fa(active.length)} نگاشت تغییر می‌کند
              {skipped.length > 0 && <span className="mr-2 text-xs font-bold text-gray-400">({fa(skipped.length)} بی قیمت پایه یا بی‌تغییر، رد می‌شود)</span>}
            </p>
            <button type="button" className={btn.primary} disabled={!active.length || busy} onClick={apply}>
              <Play className="h-4 w-4" aria-hidden />
              اعمال و ارسال
            </button>
          </div>
          <div className="space-y-1.5 bg-gray-50 px-4 py-2.5 text-[11px] leading-5 text-gray-500 dark:bg-white/[0.02]">
            <p>منبع قیمت پایه‌ی این نگاشت‌ها «دستی» می‌شود تا خواندن بعدی بهای خرید از حسابداری آن را به قیمت قبلی برنگرداند؛ «برگرداندن» در تاریخچه منبع قبلی را هم برمی‌گرداند.</p>
            <p>قیمت‌ها بدون تخفیف است؛ تخفیف فعال هر بازارگاه همراه قیمت تازه می‌رود. «—» یعنی برای آن پلتفرم قانون قیمتی نیست و قیمتش دست نمی‌خورد.</p>
            {truncated && <p className="font-bold text-amber-600">فقط ۵٬۰۰۰ نگاشت اول؛ برای بقیه دوباره اجرا کنید.</p>}
          </div>
          {!rows.length ? (
            <Empty title="نگاشتی با این انتخاب پیدا نشد" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 dark:bg-white/[0.03]">
                  <tr>
                    <th className="w-8 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={allOn}
                        onChange={(e) => setOff(e.target.checked ? new Set() : new Set(rows.filter((r) => !r.skip).map((r) => r.mappingId)))}
                        aria-label="همه"
                      />
                    </th>
                    <th className="px-3 py-2 text-right">محصول</th>
                    <th className="px-3 py-2 text-right">قیمت پایه</th>
                    <th className="px-3 py-2 text-right">سایت</th>
                    <th className="px-3 py-2 text-right">بازارگاه‌ها</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--adm-border)]">
                  {rows.slice(0, limit).map((r) => {
                    const on = !r.skip && !off.has(r.mappingId);
                    return (
                      <tr key={r.mappingId} className={on ? "" : "opacity-45"}>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            disabled={!!r.skip}
                            checked={on}
                            onChange={(e) =>
                              setOff((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.delete(r.mappingId);
                                else n.add(r.mappingId);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td className="max-w-[260px] px-3 py-2">
                          <p className="truncate font-bold text-gray-900 dark:text-white">{r.title}</p>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {r.sku && <span className="text-[10px] text-gray-400">{r.sku}</span>}
                            {r.skip && <Badge tone="gray">{r.skip}</Badge>}
                            {!r.skip && r.source === "HESABAN" && <Badge tone="blue">از حسابداری ← دستی</Badge>}
                            {!r.skip && !r.syncPriceEnabled && <Badge tone="amber">ارسال قیمت خاموش</Badge>}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <Arrow from={r.fromPrice} to={r.skip ? null : r.toPrice} />
                        </td>
                        <td className="px-3 py-2">{r.shopTo == null ? <span className="text-gray-400">{toman(r.shopFrom)}</span> : <Arrow from={r.shopFrom} to={r.skip ? null : r.shopTo} />}</td>
                        <td className="px-3 py-2">
                          <div className="space-y-0.5">
                            {!r.platforms.length && <span className="text-gray-400">—</span>}
                            {r.platforms.map((p) => (
                              <p key={p.code} className="whitespace-nowrap" title={p.rule ?? "قانون قیمتی نیست"}>
                                <span className="text-gray-500">{nameOf(p.code)}: </span>
                                {p.to == null ? <span className="text-gray-400">—</span> : <Arrow from={p.from} to={r.skip ? null : p.to} />}
                              </p>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length > limit && (
                <button type="button" className="w-full py-3 text-xs font-bold text-blue-600" onClick={() => setLimit((l) => l + 200)}>
                  نمایش بیشتر ({fa(rows.length - limit)} ردیف دیگر)
                </button>
              )}
            </div>
          )}
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-[var(--adm-border)] px-4 py-3">
          <History className="h-4 w-4 text-gray-400" aria-hidden />
          <p className="text-sm font-black text-gray-900 dark:text-white">تاریخچه‌ی تغییر قیمت گروهی</p>
        </div>
        {!runs ? (
          <p className="py-8 text-center text-xs text-gray-400">در حال بارگذاری…</p>
        ) : !runs.length ? (
          <Empty title="هنوز اجرایی نیست" />
        ) : (
          <div className="divide-y divide-[var(--adm-border)]">
            {runs.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black text-gray-900 dark:text-white">
                    {changeText(r.mode, r.value, r.roundTo)} · {fa(r.count)} نگاشت
                    {r.revertedAt && <span className="mr-2"><Badge tone="gray">برگردانده شد</Badge></span>}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-gray-400">
                    {r.scope?.label} · {when(r.createdAt)} · {r.byName}
                    {r.revertedAt && ` · برگرداندن: ${when(r.revertedAt)}${r.revertedBy ? ` (${r.revertedBy})` : ""}`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-gray-500">
                    ارسال‌شده {fa(r.pushed)} از {fa(r.count)}
                    {r.failed > 0 && <span className="font-bold text-red-500"> · {fa(r.failed)} ارسال ناموفق</span>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={btn.small} onClick={() => setViewRun(r)}>
                    ردیف‌ها
                  </button>
                  {(r.pushed < r.count || r.failed > 0) && (
                    <button type="button" className={btn.small} disabled={busy} onClick={() => resend(r)}>
                      <Send className="h-3.5 w-3.5" aria-hidden />
                      ارسال دوباره
                    </button>
                  )}
                  {!r.revertedAt && (
                    <button type="button" className={btn.small} disabled={busy} onClick={() => revert(r)}>
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      برگرداندن
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {viewRun && <RunSheet run={viewRun} onClose={() => setViewRun(null)} />}
    </div>
  );
}

function RunSheet({ run, onClose }: { run: Run; onClose: () => void }) {
  const [items, setItems] = useState<RunItem[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    api<{ items: RunItem[] }>(`/api/integration/mapping/bulk-price?runId=${run.id}`).then((d) => setItems(d.items)).catch(() => setItems([]));
  }, [run.id]);
  const shown = (items ?? []).filter((i) => !q || i.title.includes(q));
  return (
    <Sheet open onClose={onClose} wide title={`${changeText(run.mode, run.value, run.roundTo)} · ${when(run.createdAt)}`}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی محصول…" className={`${inputCls} mb-3`} />
      {!items ? (
        <p className="py-8 text-center text-xs text-gray-400">در حال بارگذاری…</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-gray-500">
            <tr>
              <th className="py-2 text-right">محصول</th>
              <th className="py-2 text-right">قیمت پایه</th>
              <th className="py-2 text-right">ارسال</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--adm-border)]">
            {shown.map((i) => (
              <tr key={i.id}>
                <td className="max-w-[240px] truncate py-2 font-bold text-gray-800 dark:text-gray-200">{i.title}</td>
                <td className="py-2">
                  <Arrow from={i.fromPrice} to={i.toPrice} />
                </td>
                <td className={`py-2 ${i.pushFailed ? "font-bold text-red-500" : "text-gray-500"}`}>{i.pushedAt ? i.pushNote : "ارسال نشده"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Sheet>
  );
}
