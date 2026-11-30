"use client";

/**
 * «بازگشت به نصب آسان» شناور — وقتی کاربر از یک مرحله‌ی نصب آسان به صفحه‌ی
 * دیگری رفته، پایین همان صفحه می‌ماند تا راه برگشت را گم نکند.
 * و کارت «نصب آسان» در پیشخوان برای کسی که هنوز تمامش نکرده.
 * مستندات: docs/features/easy-setup.md
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, ChevronLeft, X } from "lucide-react";

export const RETURN_KEY = "easySetup.return";
const NUDGE_KEY = "easySetup.nudgeHidden";
const TTL = 6 * 3600_000;

export function SetupReturnPill({ pathname }: { pathname: string }) {
  const [ret, setRet] = useState<{ title: string } | null>(null);

  useEffect(() => {
    if (pathname.startsWith("/admin/setup")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage فقط بعد از mount
      setRet(null);
      return;
    }
    try {
      const v = JSON.parse(localStorage.getItem(RETURN_KEY) ?? "null") as { title?: string; at?: number } | null;
      setRet(v?.title && v.at && Date.now() - v.at < TTL ? { title: v.title } : null);
    } catch {
      setRet(null);
    }
  }, [pathname]);

  if (!ret) return null;
  return (
    <div className="adm-pop-in fixed bottom-5 left-5 z-[70] flex items-center gap-1 rounded-2xl bg-[image:var(--adm-grad)] p-1 pr-1 text-white shadow-[0_14px_34px_-10px_rgb(117_104_243/0.7)]">
      <Link href="/admin/setup" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-black transition hover:bg-white/15">
        <ArrowRight className="h-4 w-4" aria-hidden />
        <span>
          بازگشت به نصب آسان
          <span className="block max-w-[14rem] truncate text-[11px] font-bold text-white/80">{ret.title}</span>
        </span>
      </Link>
      <button
        onClick={() => { localStorage.removeItem(RETURN_KEY); setRet(null); }}
        aria-label="بستن"
        className="flex h-8 w-8 items-center justify-center rounded-xl transition hover:bg-white/15"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

interface Summary { fresh: boolean; doneCount: number; total: number; complete: boolean; dismissed: boolean; started: boolean }

/** کارت پیشخوان — فقط برای کسی که «تنظیمات پنل» دارد (API برای بقیه ۴۰۳ است) */
export function SetupNudge({ pathname }: { pathname: string }) {
  const [s, setS] = useState<Summary | null>(null);

  useEffect(() => {
    if (pathname !== "/admin" || sessionStorage.getItem(NUDGE_KEY)) return;
    let alive = true;
    fetch("/api/admin/setup?summary=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Summary | null) => alive && setS(d && !d.complete && !d.dismissed && (d.fresh || d.started) ? d : null))
      .catch(() => {});
    return () => { alive = false; };
  }, [pathname]);

  if (pathname !== "/admin" || !s) return null;
  const pct = s.total ? Math.round((s.doneCount / s.total) * 100) : 0;

  async function dismiss(forever: boolean) {
    setS(null);
    sessionStorage.setItem(NUDGE_KEY, "1");
    if (forever) {
      await fetch("/api/admin/setup", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dismissed: true }) }).catch(() => {});
    }
  }

  return (
    <div className="adm-pop-in mx-4 mt-4 flex flex-wrap items-center gap-4 overflow-hidden rounded-2xl border border-[var(--adm-border)] bg-[var(--adm-surface)] p-4 shadow-[var(--adm-shadow)] lg:mx-6">
      <img src="/panel-icons/fluent/rocket.webp" alt="" width={44} height={44} className="h-11 w-11" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-[var(--adm-text)]">
          {s.started ? "نصب آسان را ادامه دهید" : "به پنل خوش آمدید — از «نصب آسان» شروع کنید"}
        </p>
        <p className="mt-0.5 text-xs leading-6 text-[var(--adm-muted)]">
          {s.started
            ? `${s.doneCount.toLocaleString("fa-IR")} از ${s.total.toLocaleString("fa-IR")} مرحله انجام شده.`
            : "قدم‌به‌قدم و با راهنما: حسابداری، محصولات، پرداخت، ارسال و بازارگاه‌ها."}
        </p>
        <div className="mt-2 h-1.5 max-w-sm overflow-hidden rounded-full bg-[var(--adm-surface-2)]">
          <div className="h-full rounded-full bg-[image:var(--adm-grad)]" style={{ width: `${Math.max(pct, 3)}%` }} />
        </div>
      </div>
      <div className="flex items-center gap-1">
        <Link href="/admin/setup" className="inline-flex items-center gap-1 rounded-xl bg-[image:var(--adm-grad)] px-4 py-2 text-sm font-black text-white shadow-[var(--adm-glow)] transition hover:brightness-110">
          {s.started ? "ادامه" : "شروع"}
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </Link>
        <button onClick={() => void dismiss(true)} className="rounded-xl px-3 py-2 text-xs font-bold text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)]" title="نصب آسان از سایدبار همیشه در دسترس است">
          دیگر نشان نده
        </button>
        <button onClick={() => void dismiss(false)} aria-label="بستن" className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)]">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
