"use client";

/**
 * ترکیب (ست) در ویرایش محصول — docs/plans/bundles.md.
 * ست کالای حسابداری تازه نمی‌سازد: فروشش از موجودی هر جزء کم می‌شود و در فاکتور
 * هر جزء ردیف خودش را دارد. قیمت و موجودی ست از اجزا حساب می‌شود.
 */

import { useEffect, useMemo, useState } from "react";
import HelpButton from "@/components/admin/worklist/HelpButton";

type Mode = "PERCENT" | "AMOUNT" | "FIXED";
interface Part {
  productId: string;
  variantId: string | null;
  qty: number;
  title: string;
  image: string | null;
  unitPrice: string;
  stock: number;
  isActive: boolean;
  trackStock?: boolean;
}
interface Data {
  product: { id: string; title: string; isBundle: boolean; stock: number; price: string; salePrice: string | null };
  settings: { priceMode: Mode; discountPercent: number; discountAmount: string; fixedPrice: string | null; roundTo: number; stockCap: number | null; reserve: number };
  items: Part[];
  usedIn: { id: string; title: string }[];
  hasVariants: boolean;
}

const inp =
  "w-full px-2.5 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary-500";
const fa = (n: number | string | bigint) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
const money = (n: bigint | number) => fa(Number(n).toLocaleString("en"));
const digits = (v: string) => v.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[^\d]/g, "");

export default function BundleSection({ productId, onBundleChange }: { productId: string; onBundleChange?: (on: boolean) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [on, setOn] = useState(false);
  const [items, setItems] = useState<Part[]>([]);
  const [mode, setMode] = useState<Mode>("PERCENT");
  const [pct, setPct] = useState("0");
  const [amount, setAmount] = useState("0");
  const [fixed, setFixed] = useState("");
  const [roundTo, setRoundTo] = useState("1000");
  const [cap, setCap] = useState("");
  const [reserve, setReserve] = useState("0");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Part[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function apply(d: Data) {
    setData(d);
    setOn(d.product.isBundle);
    onBundleChange?.(d.product.isBundle);
    setItems(d.items);
    setMode(d.settings.priceMode);
    setPct(String(d.settings.discountPercent));
    setAmount(d.settings.discountAmount);
    setFixed(d.settings.fixedPrice ?? "");
    setRoundTo(String(d.settings.roundTo));
    setCap(d.settings.stockCap === null ? "" : String(d.settings.stockCap));
    setReserve(String(d.settings.reserve));
  }

  useEffect(() => {
    fetch(`/api/admin/products/${productId}/bundle`)
      .then((r) => r.json())
      .then((d) => d.product && apply(d))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  useEffect(() => {
    if (!q.trim()) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      fetch(`/api/admin/products/${productId}/bundle?q=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((d) => setHits((d.results ?? []).map((h: Omit<Part, "qty">) => ({ ...h, qty: 1 }))))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q, productId]);

  // پیش‌نمایش — همان فرمول تریگر shop_bundle_before
  const preview = useMemo(() => {
    const sum = items.reduce((s, i) => s + BigInt(i.unitPrice || "0") * BigInt(i.qty || 0), 0n);
    const r = Number(reserve) || 0;
    const stocks = items.map((i) => (i.isActive ? Math.floor(Math.max(0, i.stock - r) / Math.max(1, i.qty)) : 0));
    let stock = stocks.length ? Math.min(...stocks) : 0;
    if (cap !== "") stock = Math.min(stock, Number(cap) || 0);
    let price: bigint;
    if (mode === "PERCENT") {
      const bp = BigInt(Math.round((Number(pct) || 0) * 100));
      price = (sum * (10000n - bp)) / 10000n;
      const rt = BigInt(Number(roundTo) || 0);
      if (rt > 0n && price < sum) price = (price / rt) * rt;
    } else if (mode === "AMOUNT") price = sum - BigInt(amount || "0");
    else price = fixed ? BigInt(fixed) : sum;
    if (price < 0n) price = 0n;
    if (price > sum) price = sum;
    const bottleneck = stocks.length ? items[stocks.indexOf(Math.min(...stocks))] : null;
    return { sum, price, stock, saving: sum - price, bottleneck };
  }, [items, mode, pct, amount, fixed, roundTo, cap, reserve]);

  function add(h: Part) {
    setItems((xs) => {
      const i = xs.findIndex((x) => x.productId === h.productId && x.variantId === h.variantId);
      if (i >= 0) return xs.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x));
      return [...xs, { ...h, qty: 1 }];
    });
    setQ("");
    setHits([]);
  }

  async function save(nextOn = on) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(`/api/admin/products/${productId}/bundle`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isBundle: nextOn,
          priceMode: mode,
          discountPercent: pct,
          discountAmount: amount,
          fixedPrice: fixed,
          roundTo,
          stockCap: cap,
          reserve,
          items: items.map((i) => ({ productId: i.productId, variantId: i.variantId, qty: i.qty })),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "ذخیره نشد");
      apply(d);
      setMsg({ ok: true, text: d.note || (nextOn ? "ست ذخیره شد؛ قیمت و موجودی از اجزا حساب شد" : "ست خاموش شد") });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "خطا" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;
  const blocked = data.hasVariants ? "این محصول تنوع دارد و نمی‌تواند ست باشد." : data.usedIn.length ? `این محصول جزء ست «${data.usedIn.map((u) => u.title).join("»، «")}» است و خودش نمی‌تواند ست باشد.` : null;

  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/[0.06] rounded-2xl p-5 space-y-5">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <p className="text-sm font-black text-gray-900 dark:text-white">🧩 ترکیب (ست)</p>
            <HelpButton topic="bundles" />
          </div>
          <p className="text-[11px] text-gray-400 mt-1 leading-5">
            این محصول را ترکیبی از کالاهای موجود کنید (مثلاً ست ۴ تکه‌ی شیرآلات). در حسابداری کالای تازه ساخته نمی‌شود: با فروش هر ست از موجودی هر جزء کم می‌شود و در فاکتور هر جزء ردیف خودش را دارد. قیمت و موجودی ست خودکار از اجزا حساب می‌شود.
          </p>
        </div>
        {!blocked && (
          <button
            type="button"
            onClick={() => {
              if (on && data.product.isBundle) {
                if (confirm("ست خاموش شود؟ اجزا پاک می‌شوند و قیمت و موجودی این محصول دوباره دستی می‌شود.")) void save(false);
                return;
              }
              setOn(!on);
            }}
            className={`w-10 h-6 shrink-0 rounded-full transition-colors relative ${on ? "bg-blue-600" : "bg-gray-200 dark:bg-white/10"}`}
            aria-label="ست"
          >
            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${on ? "translate-x-5" : "translate-x-1"}`} />
          </button>
        )}
      </div>

      {blocked && !data.product.isBundle && <p className="text-[11px] text-gray-400">{blocked}</p>}

      {on && (
        <>
          {/* اجزا */}
          <div className="space-y-2">
            <p className="text-xs font-black text-gray-700 dark:text-gray-300">اجزای ست</p>
            {items.map((it, i) => (
              <div key={`${it.productId}|${it.variantId ?? ""}`} className={`flex items-center gap-2 rounded-xl border border-gray-100 dark:border-white/5 p-2 ${it.isActive ? "" : "opacity-60"}`}>
                {it.image ? <img src={it.image} alt="" className="w-9 h-9 rounded-lg object-cover" /> : <div className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-white/5" />}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold truncate">{it.title}</p>
                  <p className="text-[10px] text-gray-400">
                    {money(BigInt(it.unitPrice || "0"))} تومان · موجودی {fa(it.stock)}
                    {!it.isActive && " · غیرفعال"}
                  </p>
                </div>
                <label className="flex items-center gap-1 text-[11px] text-gray-500">
                  تعداد
                  <input
                    value={fa(it.qty)}
                    onChange={(e) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(digits(e.target.value)) || 1) } : x)))}
                    className={`${inp} w-14 text-center`}
                    inputMode="numeric"
                  />
                </label>
                <button type="button" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))} className="text-[11px] text-rose-500 px-1">
                  حذف
                </button>
              </div>
            ))}
            <div className="relative">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="+ افزودن جزء: نام یا کد محصول" className={inp} />
              {hits.length > 0 && (
                <div className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 shadow-xl">
                  {hits.map((h) => (
                    <button key={`${h.productId}|${h.variantId ?? ""}`} type="button" onClick={() => add(h)} className="flex w-full items-center gap-2 text-right px-2.5 py-1.5 text-[11px] hover:bg-gray-50 dark:hover:bg-white/5">
                      <span className="flex-1 truncate">{h.title}</span>
                      <span className="text-gray-400 shrink-0">
                        {money(BigInt(h.unitPrice || "0"))} · موجودی {fa(h.stock)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[10px] text-gray-400">برای محصول رنگ/سایزدار، تنوع مشخص را انتخاب کنید. ست داخل ست مجاز نیست.</p>
          </div>

          {/* قیمت */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-gray-700 dark:text-gray-300">قیمت ست</label>
              <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} className={inp}>
                <option value="PERCENT">جمع اجزا منهای درصد</option>
                <option value="AMOUNT">جمع اجزا منهای مبلغ</option>
                <option value="FIXED">قیمت ثابت</option>
              </select>
            </div>
            {mode === "PERCENT" && (
              <>
                <div className="space-y-1.5">
                  <label className="block text-xs font-black text-gray-700 dark:text-gray-300">درصد تخفیف ست</label>
                  <input value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d.]/g, ""))} className={inp} dir="ltr" inputMode="decimal" />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-black text-gray-700 dark:text-gray-300">گرد کردن به پایین (تومان)</label>
                  <select value={roundTo} onChange={(e) => setRoundTo(e.target.value)} className={inp}>
                    <option value="0">بدون گرد کردن</option>
                    <option value="1000">۱٬۰۰۰</option>
                    <option value="10000">۱۰٬۰۰۰</option>
                    <option value="100000">۱۰۰٬۰۰۰</option>
                  </select>
                </div>
              </>
            )}
            {mode === "AMOUNT" && (
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-gray-700 dark:text-gray-300">مبلغ تخفیف (تومان)</label>
                <input value={amount} onChange={(e) => setAmount(digits(e.target.value))} className={inp} dir="ltr" inputMode="numeric" />
              </div>
            )}
            {mode === "FIXED" && (
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-gray-700 dark:text-gray-300">قیمت ثابت ست (تومان)</label>
                <input value={fixed} onChange={(e) => setFixed(digits(e.target.value))} className={inp} dir="ltr" inputMode="numeric" />
              </div>
            )}
          </div>

          {/* موجودی */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-gray-700 dark:text-gray-300">سقف موجودی نمایشی (اختیاری)</label>
              <input value={cap} onChange={(e) => setCap(digits(e.target.value))} placeholder="بی‌سقف" className={inp} dir="ltr" inputMode="numeric" />
              <p className="text-[10px] text-gray-400">ست حداکثر همین تعداد موجود نشان داده می‌شود.</p>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-gray-700 dark:text-gray-300">حاشیه‌ی اطمینان از هر جزء</label>
              <input value={reserve} onChange={(e) => setReserve(digits(e.target.value))} className={inp} dir="ltr" inputMode="numeric" />
              <p className="text-[10px] text-gray-400">این تعداد از هر جزء برای فروش تکی کنار می‌ماند؛ وقتی جزئی به آن رسید ست ناموجود می‌شود.</p>
            </div>
          </div>

          {/* پیش‌نمایش */}
          {items.length > 0 && (
            <div className="rounded-xl bg-blue-50 dark:bg-blue-500/10 px-4 py-3 text-xs leading-6 text-blue-900 dark:text-blue-200">
              <p>
                جمع قیمت جداگانه: <b>{money(preview.sum)}</b> تومان ← قیمت ست: <b>{money(preview.price)}</b> تومان
                {preview.saving > 0n && <> (صرفه‌جویی مشتری {money(preview.saving)} تومان)</>}
              </p>
              <p>
                موجودی قابل فروش ست: <b>{fa(preview.stock)}</b>
                {preview.bottleneck && <> — محدودکننده: {preview.bottleneck.title}</>}
              </p>
              {mode === "FIXED" && fixed && BigInt(fixed) > preview.sum && <p className="text-amber-700 dark:text-amber-300">قیمت ثابت از جمع اجزا بیشتر است؛ ست با جمع اجزا فروخته می‌شود.</p>}
            </div>
          )}

          <div className="flex items-center gap-3">
            <button type="button" disabled={busy} onClick={() => save(true)} className="px-5 py-2 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-black disabled:opacity-50">
              {busy ? "در حال ذخیره…" : "ذخیره‌ی ست"}
            </button>
            {msg && <p className={`text-[11px] font-bold ${msg.ok ? "text-emerald-600" : "text-rose-600"}`}>{msg.text}</p>}
          </div>
        </>
      )}
      {!on && msg && <p className={`text-[11px] font-bold ${msg.ok ? "text-emerald-600" : "text-rose-600"}`}>{msg.text}</p>}
    </div>
  );
}
