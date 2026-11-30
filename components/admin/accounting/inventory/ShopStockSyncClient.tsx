"use client";

/**
 * یکسان‌سازی موجودی سایت با حسابداری — docs/plans/inventory-items.md بخش ۱۷.
 * پیش‌نمایش اختلاف هر محصول/تنوع با کاردکس انبارهای قابل فروش؛ با برداشتن تیک یک ردیف
 * دست نمی‌خورد. اجرا موجودی سایت و نگاشت را یکی می‌کند و موجودی را به بازارگاه‌ها می‌فرستد.
 */

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { faNum } from "@/lib/accounting/money";
import InventoryTabs from "./InventoryTabs";
import { api, Badge, btn, Card, Empty, ErrorText, inputCls, PageHeader, Stat } from "../ui";

interface Row {
  key: string;
  productId: string;
  variantId: string | null;
  itemId: string;
  title: string;
  sku: string | null;
  image: string | null;
  site: number;
  kardex: number;
  pending: number;
  target: number;
  noMoves: boolean;
}
interface Resp {
  mode: string;
  warehouses: { id: string; name: string; sellable: boolean }[];
  rows: Row[];
  checked: number;
  pendingOrders: number;
  blockers: { type: string; aggregateType: string; status: string; count: number }[];
  marketplaces: string[];
  can: { manage: boolean };
}

type Filter = "all" | "more" | "less" | "none";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "همه" },
  { key: "more", label: "سایت بیشتر" },
  { key: "less", label: "سایت کمتر" },
  { key: "none", label: "بی‌گردش در حسابداری" },
];

export default function ShopStockSyncClient() {
  const [data, setData] = useState<Resp | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    api<Resp>("/api/admin/accounting/inventory/shop-sync")
      .then((d) => {
        setData(d);
        setOff(new Set());
      })
      .catch((e) => setError(e.message));
  }
  useEffect(load, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const s = q.trim();
    return data.rows.filter((r) => {
      if (filter === "more" && r.site <= r.target) return false;
      if (filter === "less" && r.site >= r.target) return false;
      if (filter === "none" && !r.noMoves) return false;
      return !s || r.title.includes(s) || (r.sku ?? "").includes(s);
    });
  }, [data, filter, q]);

  if (!data) return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;

  const picked = data.rows.filter((r) => !off.has(r.key));
  const siteTotal = data.rows.reduce((s, r) => s + r.site, 0);
  const targetTotal = data.rows.reduce((s, r) => s + r.target, 0);
  const zeroing = picked.filter((r) => r.target === 0 && r.site > 0).length;
  const internal = data.mode === "INTERNAL";
  const sellable = data.warehouses.filter((w) => w.sellable);
  const ro = !data.can.manage;
  const toggle = (key: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  async function run() {
    const keys = picked.map((r) => r.key);
    if (!keys.length) return;
    const msg = `موجودی ${faNum(keys.length)} ردیف در سایت برابر حسابداری شود${zeroing ? ` (${faNum(zeroing)} ردیف ناموجود می‌شود)` : ""}${data!.marketplaces.length ? ` و به ${data!.marketplaces.join("، ")} ارسال شود` : ""}؟`;
    if (!confirm(msg)) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const all = off.size === 0;
      const r = await api<{ updated: number; mappings: number; jobs: number }>("/api/admin/accounting/inventory/shop-sync", {
        method: "POST",
        json: all ? {} : { keys },
      });
      setDone(
        `${faNum(r.updated)} ردیف یکسان شد${r.jobs ? `؛ ارسال موجودی به ${faNum(r.jobs)} بازارگاه در صف است (یکپارچه‌سازی ← صف عملیات)` : ""}`,
      );
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="کالا و انبار"
        help="accountingShopSync"
        desc="موجودی سایت (و بازارگاه‌ها) را برابر موجودی حسابداری انبارهای قابل فروش می‌کند. پیش از اجرا اختلاف‌ها را ببینید و ردیف‌هایی را که نمی‌خواهید عوض شوند بردارید."
      />
      <InventoryTabs />

      {!internal && (
        <Card className="p-4 text-sm text-amber-700 dark:text-amber-400">
          این ابزار فقط وقتی کار می‌کند که حسابداری کسب‌وکار «داخلی» باشد (حسابداری ← تنظیمات). اکنون موجودی سایت از جای دیگری می‌آید.
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="ردیف بررسی‌شده" value={faNum(data.checked)} />
        <Stat label="اختلاف دارد" value={faNum(data.rows.length)} tone={data.rows.length ? "amber" : "green"} />
        <Stat label="جمع موجودی سایت (ردیف‌های اختلاف)" value={faNum(siteTotal)} />
        <Stat label="جمع حسابداری (همان ردیف‌ها)" value={faNum(targetTotal)} tone="blue" />
      </div>

      <Card className="p-3 text-xs leading-6 text-gray-500 dark:text-gray-400 space-y-1">
        <p>
          انبارهای قابل فروش: <b className="text-gray-700 dark:text-gray-200">{sellable.map((w) => w.name).join("، ") || "هیچ انباری"}</b>
          {data.warehouses.length > sellable.length && <> · بقیه‌ی انبارها در موجودی سایت حساب نمی‌شوند (حسابداری ← انبارها)</>}
        </p>
        {data.pendingOrders > 0 && (
          <p className="text-amber-600">
            {faNum(data.pendingOrders)} سفارش سایت موجودی را کم کرده ولی فاکتور فروشش هنوز ثبت نشده؛ تعدادش از عدد حسابداری کم شده تا دو بار کسر نشود.
          </p>
        )}
        {data.blockers.length > 0 && (
          <p className="text-red-600 font-bold">
            {faNum(data.blockers.reduce((s, b) => s + b.count, 0))} رویداد مالی اثرگذار بر موجودی (خرید، مرجوعی، لغو یا سفارش بازارگاه) هنوز پردازش نشده. اول آن‌ها را در{" "}
            <Link href="/admin/accounting/events" className="underline">
              رویدادهای مالی
            </Link>{" "}
            پردازش کنید.
          </p>
        )}
        <p>
          ردیف «بی‌گردش در حسابداری» یعنی هنوز هیچ فاکتور خرید، اول دوره یا انبارگردانی برایش ثبت نشده؛ با یکسان‌سازی ناموجود می‌شود. اگر موجود است، تیکش را بردارید و بعد از ثبت خریدش دوباره بیایید.
        </p>
      </Card>

      {data.rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${filter === f.key ? "bg-blue-600 text-white" : "bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300"}`}
            >
              {f.label}
            </button>
          ))}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی نام یا کد" className={`${inputCls} !w-auto flex-1 min-w-40`} />
          {!ro && (
            <>
              <button onClick={() => setOff((s) => new Set([...s].filter((k) => !shown.some((r) => r.key === k))))} className={btn.small}>
                انتخاب همه‌ی نمایش‌داده‌ها
              </button>
              <button onClick={() => setOff((s) => new Set([...s, ...shown.map((r) => r.key)]))} className={btn.small}>
                برداشتن همه‌ی نمایش‌داده‌ها
              </button>
            </>
          )}
        </div>
      )}

      <Card className="overflow-hidden divide-y divide-gray-100 dark:divide-white/5">
        {shown.map((r) => {
          const diff = r.target - r.site;
          return (
            <label key={r.key} className={`flex items-center gap-3 px-3 py-2.5 ${ro ? "" : "cursor-pointer"} ${off.has(r.key) ? "opacity-45" : ""}`}>
              {!ro && <input type="checkbox" checked={!off.has(r.key)} onChange={() => toggle(r.key)} className="w-4 h-4 accent-blue-600 shrink-0" />}
              {r.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.image} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0 bg-gray-100" />
              ) : (
                <span className="w-10 h-10 rounded-lg bg-gray-100 dark:bg-white/5 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <Link href={`/admin/accounting/inventory/${r.itemId}`} onClick={(e) => e.stopPropagation()} className="block text-sm font-bold truncate hover:text-blue-600">
                  {r.title}
                </Link>
                <p className="text-[11px] text-gray-400 flex flex-wrap gap-x-2">
                  {r.sku && <span dir="ltr">{r.sku}</span>}
                  {r.noMoves && <Badge tone="amber">بی‌گردش در حسابداری</Badge>}
                  {r.pending > 0 && <span>سفارش بی‌فاکتور: {faNum(r.pending)}</span>}
                  {r.kardex < 0 && <span className="text-red-600">کاردکس منفی {faNum(r.kardex)}</span>}
                </p>
              </div>
              <div className="text-left shrink-0 text-xs leading-5">
                <p className="text-gray-400">
                  سایت <b className="text-gray-700 dark:text-gray-200">{faNum(r.site)}</b> ← <b className="text-blue-600 text-sm">{faNum(r.target)}</b>
                </p>
                <p className={diff < 0 ? "text-red-600" : "text-emerald-600"}>
                  {diff > 0 ? "+" : "−"}
                  {faNum(Math.abs(diff))}
                </p>
              </div>
            </label>
          );
        })}
        {!data.rows.length && <Empty title="موجودی سایت با حسابداری یکی است" desc="هیچ محصولی اختلاف ندارد." />}
        {data.rows.length > 0 && !shown.length && <p className="px-4 py-8 text-center text-xs text-gray-400">ردیفی با این فیلتر نیست.</p>}
      </Card>

      {data.rows.length > 0 && !ro && (
        <Card className="p-3 md:p-4 sticky bottom-20 md:bottom-4 z-20 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>
              {faNum(picked.length)} از {faNum(data.rows.length)} ردیف انتخاب شده
              {zeroing > 0 && <span className="text-xs font-bold text-amber-600"> · {faNum(zeroing)} ردیف ناموجود می‌شود</span>}
              {data.marketplaces.length > 0 && <span className="text-xs text-gray-400"> · ارسال به {data.marketplaces.join("، ")}</span>}
            </span>
            <button onClick={run} disabled={busy || !picked.length || !internal || data.blockers.length > 0} className={btn.primary}>
              {busy ? "در حال یکسان‌سازی…" : "یکسان‌سازی موجودی سایت با حسابداری"}
            </button>
          </div>
          <ErrorText>{error}</ErrorText>
        </Card>
      )}
      {done && <p className="text-xs font-bold text-emerald-600">✓ {done}</p>}
      {data.rows.length === 0 && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
