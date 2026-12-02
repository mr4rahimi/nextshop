"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { repriceMessage, type RepriceResultLite } from "@/lib/integration/ui/reprice-message";

interface Cell {
  platformCode: string;
  target: number;
  current: number | null;
  jump: boolean;
  ruleName: string | null;
}
interface Row {
  mappingId: string;
  title: string;
  purchasePrice: number | null;
  lastSyncAt: string | null;
  cells: Cell[];
  jump: boolean;
  reasons: string[];
}
interface NoPurchase { mappingId: string; title: string; shopPrice: number | null; platforms: string[] }
interface Data {
  rows: Row[];
  noPurchase: NoPurchase[];
  syncOff: number;
  total: number;
  jumpPercent: number;
  platformNames: Record<string, string>;
}

const fa = (n: number) => n.toLocaleString("fa-IR");
const nameFor = (names: Record<string, string>, code: string) => (code === "shop" ? "سایت" : names[code] ?? code);

export default function PriceCheckClient() {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [jumpInput, setJumpInput] = useState("");

  const load = useCallback(async () => {
    setErr(null);
    try {
      const res = await fetch("/api/integration/pricing/mismatch", { cache: "no-store" });
      const d = await res.json() as Data & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "خطا");
      setData(d);
      setJumpInput(String(d.jumpPercent));
      setPicked(new Set());
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const normal = useMemo(() => data?.rows.filter((r) => !r.jump) ?? [], [data]);
  const jumps = useMemo(() => data?.rows.filter((r) => r.jump) ?? [], [data]);

  async function sync(ids: string[], confirmText: string) {
    if (!ids.length || !confirm(confirmText)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/integration/pricing/mismatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mappingIds: ids }),
      });
      const d = await res.json() as { reprice?: RepriceResultLite; error?: string };
      if (!res.ok) throw new Error(d.error ?? "خطا");
      setMsg(repriceMessage(d.reprice)?.text ?? "انجام شد");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveJump() {
    const v = Number(jumpInput);
    const res = await fetch("/api/integration/pricing/mismatch", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceJumpPercent: v }),
    });
    const d = await res.json() as { error?: string };
    setMsg(res.ok ? (v ? `ارسال خودکار قیمتی که بیش از ${fa(v)}٪ تغییر کند نگه داشته می‌شود` : "نگهبان جهش قیمت خاموش شد") : d.error ?? "خطا");
    if (res.ok) load();
  }

  if (err) return <p className="text-sm text-red-500">{err}</p>;
  if (!data) return <p className="text-sm text-gray-400">در حال مقایسه‌ی قیمت‌ها…</p>;

  const names = data.platformNames;
  const toggle = (id: string) => setPicked((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const table = (rows: Row[], selectable: boolean) => (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-white/[0.06] divide-y divide-gray-100 dark:divide-white/[0.04]">
      {rows.map((r) => (
        <div key={r.mappingId} className="px-4 py-3 flex gap-3 items-start">
          {selectable && (
            <input type="checkbox" className="mt-1 w-4 h-4 accent-amber-600" checked={picked.has(r.mappingId)} onChange={() => toggle(r.mappingId)} />
          )}
          <div className="flex-1 min-w-0">
            <p className="font-bold text-sm text-gray-900 dark:text-white truncate">{r.title}</p>
            <p className="text-[10px] text-gray-400 mt-0.5">
              قیمت خرید {r.purchasePrice != null ? fa(r.purchasePrice) : "—"} تومان
            </p>
            <div className="flex flex-wrap gap-2 mt-2">
              {r.cells.map((c) => {
                const off = c.current !== c.target;
                return (
                  <div key={c.platformCode} className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    !off ? "border-gray-100 dark:border-white/[0.06] text-gray-400"
                      : c.jump ? "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        : "border-red-200 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10 text-red-700 dark:text-red-300"}`}>
                    <b>{nameFor(names, c.platformCode)}</b>{" "}
                    {off
                      ? <>الان {c.current != null ? fa(c.current) : "نامعلوم"} ← باید {fa(c.target)}</>
                      : <>{fa(c.target)} ✓</>}
                  </div>
                );
              })}
            </div>
            {r.reasons.map((x) => <p key={x} className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">{x}</p>)}
          </div>
          <button
            disabled={busy}
            onClick={() => sync([r.mappingId], `قیمت «${r.title}» طبق قانون روی سایت و بازارگاه‌ها ارسال شود؟`)}
            className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/[0.08] text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/[0.06] disabled:opacity-50"
          >
            ارسال
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/[0.06] px-4 py-3 text-sm">
          <b className="text-gray-900 dark:text-white">{fa(data.rows.length)}</b>
          <span className="text-gray-500"> مغایرت از {fa(data.total)} محصول با قیمت خرید</span>
        </div>
        {normal.length > 0 && (
          <button
            disabled={busy}
            onClick={() => sync(normal.map((r) => r.mappingId), `قیمت ${fa(normal.length)} محصول طبق قوانین قیمت روی سایت و بازارگاه‌ها ارسال شود؟`)}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? "در حال انجام…" : `یکسان‌سازی ${fa(normal.length)} محصول`}
          </button>
        )}
        <button onClick={load} disabled={busy} className="px-3 py-2 rounded-xl border border-gray-200 dark:border-white/[0.08] text-xs font-bold text-gray-600 dark:text-gray-300">
          مقایسه‌ی دوباره
        </button>
        <label className="mr-auto flex items-center gap-2 text-xs text-gray-500">
          نگه‌داشتن جهش بیش از
          <input value={jumpInput} onChange={(e) => setJumpInput(e.target.value.replace(/[^\d]/g, ""))} dir="ltr"
            className="w-14 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.03] text-center text-gray-900 dark:text-white" />
          ٪
          <button onClick={saveJump} className="px-2 py-1 rounded-lg border border-gray-200 dark:border-white/[0.08] font-bold">ذخیره</button>
        </label>
      </div>

      {msg && <p className="text-xs text-emerald-700 dark:text-emerald-400 leading-6">{msg}</p>}

      {jumps.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-black text-sm text-amber-700 dark:text-amber-400">جهش قیمت — نیاز به تأیید ({fa(jumps.length)})</h2>
            <p className="text-[11px] text-gray-500">قیمت تازه بیش از {fa(data.jumpPercent)}٪ با قیمت فعلی فرق دارد و خودکار ارسال نشد. اول قیمت خرید را بررسی کنید.</p>
            {picked.size > 0 && (
              <button disabled={busy}
                onClick={() => sync([...picked], `قیمت ${fa(picked.size)} محصول انتخاب‌شده با وجود جهش ارسال شود؟`)}
                className="mr-auto px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold disabled:opacity-50">
                تأیید و ارسال {fa(picked.size)} محصول
              </button>
            )}
          </div>
          {table(jumps, true)}
        </section>
      )}

      {normal.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-black text-sm text-gray-900 dark:text-white">ارسال‌نشده ({fa(normal.length)})</h2>
          {table(normal, false)}
        </section>
      )}

      {data.rows.length === 0 && (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10 px-4 py-6 text-center text-sm text-emerald-700 dark:text-emerald-300">
          قیمت همه‌ی محصول‌های دارای قیمت خرید، روی سایت و بازارگاه‌ها با قوانین قیمت یکی است.
        </p>
      )}

      {data.noPurchase.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-black text-sm text-gray-900 dark:text-white">بی‌قیمت خرید ({fa(data.noPurchase.length)})</h2>
          <p className="text-[11px] text-gray-500 leading-5">
            قانون قیمت روی این‌ها اجرا نمی‌شود و هر پلتفرم قیمت خودش را دارد. در{" "}
            <Link href="/admin/integration/pricing" className="underline font-bold">قیمت خرید</Link>{" "}
            منبع را «دستی» کنید و قیمت خرید بنویسید، یا برایشان فاکتور خرید ثبت کنید.
          </p>
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-white/[0.06] divide-y divide-gray-100 dark:divide-white/[0.04]">
            {data.noPurchase.map((n) => (
              <div key={n.mappingId} className="px-4 py-2.5 flex items-center gap-3 text-xs">
                <span className="flex-1 truncate font-bold text-gray-800 dark:text-gray-200">{n.title}</span>
                <span className="text-gray-400">{n.platforms.map((p) => nameFor(names, p)).join("، ")}</span>
                <span className="text-gray-500">{n.shopPrice != null ? `سایت ${fa(n.shopPrice)}` : ""}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {data.syncOff > 0 && (
        <p className="text-[11px] text-gray-400">{fa(data.syncOff)} محصول «سینک قیمت» خاموش دارند و اینجا مقایسه نمی‌شوند.</p>
      )}
      <p className="text-[11px] text-gray-400 leading-5">
        قیمت فعلی بازارگاه از آخرین «دریافت محصولات» یا آخرین ارسال موفق است. ارسال به بازارگاه‌ها گروهی از صف می‌رود و تا چند دقیقه می‌رسد؛ نتیجه در{" "}
        <Link href="/admin/integration/logs" className="underline">گزارش عملیات</Link>.
      </p>
    </div>
  );
}
