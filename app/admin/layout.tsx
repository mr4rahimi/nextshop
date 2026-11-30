"use client";

/**
 * اسکلت پنل مدیریت — سایدبار، نوار بالا و ظرف محتوا.
 *
 * درخت منو اینجا نیست؛ در `components/admin/nav.tsx` است. خودِ سایدبار هم
 * `components/admin/AdminSidebar.tsx` است. این فایل فقط چیدمان می‌کند.
 * رنگ سطح‌ها و حرکت‌ها در `app/styles/admin.css` زیر کلاس `admin-shell` است.
 *
 * مستندات: docs/features/admin-sidebar.md و docs/features/admin-ui.md
 */

import "@/app/styles/admin.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronLeft, ExternalLink, Menu, Moon, Search, Sun, X } from "lucide-react";
import { ThemeProvider, useTheme } from "@/components/layout/ThemeProvider";
import AdminSidebar from "@/components/admin/AdminSidebar";
import CommandPalette from "@/components/admin/CommandPalette";
import { BREADCRUMB_LABELS } from "@/components/admin/nav";
import { initialOf, useAdminMe } from "@/components/admin/useAdminMe";
import WorklistNotifier from "@/components/admin/worklist/WorklistNotifier";
import HeartbeatPing from "@/components/admin/worklist/HeartbeatPing";
import OnlineOrderSound from "@/components/admin/orders/OnlineOrderSound";
import AssistantButton from "@/components/admin/assistant/AssistantButton";
import DemoShell from "@/components/admin/DemoShell";
import { useRecordVisit } from "@/components/admin/quickAccess";
import { SetupNudge, SetupReturnPill } from "@/components/admin/setup/SetupReturnPill";

/**
 * پیام «به این بخش دسترسی ندارید» وقتی proxy صفحه‌ی بسته را به کارتابل برگرداند.
 * بدون این، کارمند فکر می‌کند لینک خراب است.
 */
function DeniedBanner({ pathname }: { pathname: string }) {
  const [denied, setDenied] = useState<string | null>(null);
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("denied");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- پارامتر آدرس فقط بعد از mount در دسترس است
    setDenied(d);
  }, [pathname]);
  if (!denied) return null;
  return (
    <div className="adm-pop-in mx-4 mt-4 lg:mx-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300 flex items-center justify-between gap-3">
      <span>به بخش «{denied}» دسترسی ندارید. اگر لازم دارید، از مدیر بخواهید در نقش شما باز کند.</span>
      <button
        onClick={() => setDenied(null)}
        aria-label="بستن"
        className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-amber-500/15"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * هشدار تمدید بسته‌ی گردانوس (lib/plan/license.ts) — ۷ روز مانده، در مهلت، یا
 * بعد از مهلت. بدون لایسنس (سایت‌های فعلی) هیچ‌وقت دیده نمی‌شود.
 */
function PlanBanner({ pathname }: { pathname: string }) {
  const plan = useAdminMe()?.plan;
  if (!plan || pathname === "/admin/plan") return null;
  const fa = (n: number) => n.toLocaleString("fa-IR");
  let text: string | null = null;
  let danger = false;
  if (plan.status === "active" && plan.daysLeft !== null && plan.daysLeft <= 7) {
    text = `بسته‌ی ${plan.name ?? ""} ${fa(plan.daysLeft)} روز دیگر تمدید می‌خواهد.`;
  } else if (plan.status === "grace") {
    text = `بسته‌ی شما منقضی شده؛ ${fa(plan.graceLeft ?? 0)} روز تا محدود شدن پنل مانده. فروشگاه باز می‌ماند.`;
  } else if (plan.status === "expired" || plan.status === "invalid") {
    text = "پنل به بخش‌های پایه محدود شده. فروشگاه باز است و داده‌ای پاک نشده؛ برای بازگشت همه‌ی بخش‌ها بسته را تمدید کنید.";
    danger = true;
  }
  if (!text) return null;
  return (
    <Link
      href="/admin/plan"
      className={`mx-4 mt-4 lg:mx-6 block rounded-2xl border px-4 py-3 text-xs font-bold ${
        danger
          ? "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
          : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300"
      }`}
    >
      {text} <span className="underline">بسته‌ی من</span>
    </Link>
  );
}

const ICON_BTN =
  "flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-[var(--adm-muted)] transition-colors hover:bg-[var(--adm-hover)] hover:text-[var(--adm-accent)]";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // با هر جابه‌جایی کشوی موبایل بسته می‌شود، حتی وقتی مقصد از داخل خود صفحه
  // انتخاب شده باشد نه از منو.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- بستن کشو با تغییر مسیر
    setSidebarOpen(false);
  }, [pathname]);

  // Ctrl+K (یا ⌘K) — جستجوی سریع صفحه‌ها از هر جای پنل
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // صفحه‌ی ورود هیچ‌کدام از عناصر پنل را نباید ببیند — نه سایدبار، نه هدر.
  // کاربر ناشناس با /admin به همین‌جا ریدایرکت می‌شود (proxy.ts) و باید فقط
  // فرم ورود را ببیند، نه اسکلت پنل را در پس‌زمینه.
  if (pathname === "/admin/login") {
    // فقط پالت پنل (admin.css)، بی‌قاب
    return <div className="admin-shell min-h-dvh">{children}</div>;
  }

  // صفحه‌های چاپ (فاکتور حسابداری) بی‌قاب‌اند — فقط برگه روی کاغذ می‌آید
  if (pathname?.startsWith("/admin/accounting/") && pathname.endsWith("/print")) {
    return <>{children}</>;
  }

  // صفحه‌ی صندوق فروشگاه و کیوسک قیمت تمام‌صفحه‌اند — نه سایدبار، نه هدر (فقط تم و رنگ‌های پنل)
  if (pathname?.startsWith("/admin/accounting/pos/register/") || pathname === "/admin/accounting/price-check") {
    return (
      <ThemeProvider>
        <div className="admin-shell" dir="rtl">
          {children}
        </div>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <div className="admin-shell flex h-dvh overflow-hidden" dir="rtl">

        <AdminSidebar mobileOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">

          <header className="relative z-30 flex h-16 flex-shrink-0 items-center justify-between gap-3 border-b border-[var(--adm-border)] bg-[var(--adm-chrome)] px-3 backdrop-blur-xl sm:px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button onClick={() => setSidebarOpen(true)} aria-label="باز کردن منو" className={`${ICON_BTN} lg:hidden`}>
                <Menu className="h-5 w-5" aria-hidden />
              </button>
              <Breadcrumb />
            </div>

            <div className="flex flex-shrink-0 items-center gap-1 sm:gap-1.5">
              {/* جعبه‌ی جستجوی سریع — در موبایل فقط آیکن */}
              <button
                onClick={() => setPaletteOpen(true)}
                className="hidden h-10 w-56 items-center gap-2 rounded-2xl border border-[var(--adm-border)] bg-[var(--adm-surface)] px-3.5 text-right text-[13px] font-medium text-[var(--adm-muted)] shadow-[var(--adm-shadow)] transition-colors hover:border-[var(--adm-border-strong)] md:flex xl:w-80"
              >
                <Search className="h-4 w-4 flex-shrink-0" aria-hidden />
                <span className="flex-1 truncate">جستجوی سریع…</span>
                <kbd className="rounded-md border border-[var(--adm-border-strong)] px-1.5 font-sans text-[10px] font-bold" dir="ltr">
                  Ctrl K
                </kbd>
              </button>
              <button onClick={() => setPaletteOpen(true)} aria-label="جستجوی سریع" className={`${ICON_BTN} md:hidden`}>
                <Search className="h-[18px] w-[18px]" aria-hidden />
              </button>

              {/* راهنمای هوشمند — docs/plans/admin-assistant.md؛ خاموش باشد چیزی رندر نمی‌کند */}
              <AssistantButton className={ICON_BTN} />
              <OnlineOrderSound />
              <ThemeToggle />
              <Link href="/" target="_blank" aria-label="مشاهده سایت" title="مشاهده سایت" className={`${ICON_BTN} hidden sm:flex`}>
                <ExternalLink className="h-[18px] w-[18px]" aria-hidden />
              </Link>
              <HeaderAvatar />
            </div>
          </header>

          <main className="adm-main flex-1 overflow-y-auto">
            {/* دموی عمومی — docs/plans/demo.md؛ بیرون از دمو چیزی رندر نمی‌کند */}
            <DemoShell />
            <PlanBanner pathname={pathname} />
            <DeniedBanner pathname={pathname} />
            <SetupNudge pathname={pathname} />
            {children}
            <SetupReturnPill pathname={pathname} />
          </main>
        </div>

        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

        {/* پاپ‌آپ ارجاع فوری و نشان کارتابل — در همه‌ی صفحات ادمین زنده است.
            بدون دسترسی یا بدون داده، هیچ‌چیز رندر نمی‌کند. */}
        <WorklistNotifier />
        <HeartbeatPing />
        <VisitRecorder />
      </div>
    </ThemeProvider>
  );
}

/** هر جابه‌جایی به یک بخش = یک بازدید برای «دسترسی سریع» (components/admin/quickAccess.ts) */
function VisitRecorder() {
  useRecordVisit(useAdminMe()?.userId);
  return null;
}

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button
      onClick={toggle}
      aria-label={theme === "dark" ? "حالت روشن" : "حالت تیره"}
      title={theme === "dark" ? "حالت روشن" : "حالت تیره"}
      className={ICON_BTN}
    >
      {theme === "dark" ? <Sun className="h-[18px] w-[18px]" aria-hidden /> : <Moon className="h-[18px] w-[18px]" aria-hidden />}
    </button>
  );
}

function HeaderAvatar() {
  const me = useAdminMe();
  return (
    <div
      className="mr-1 flex h-9 w-9 items-center justify-center rounded-full bg-[image:var(--adm-grad)] text-[13px] font-black text-white shadow-[var(--adm-glow)] ring-2 ring-[var(--adm-surface)]"
      title={me?.name ? `${me.name}${me.roleTitle ? ` — ${me.roleTitle}` : ""}` : undefined}
    >
      {initialOf(me?.name)}
    </div>
  );
}

function Breadcrumb() {
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean);
  const label = (i: number) =>
    BREADCRUMB_LABELS[`${parts[i - 1]}/${parts[i]}`] ??
    BREADCRUMB_LABELS[parts[i]] ??
    (/^c[a-z0-9]{20,}$/.test(parts[i]) ? "جزئیات" : parts[i]);

  return (
    <nav aria-label="مسیر صفحه" className="flex min-w-0 items-center gap-1 overflow-hidden text-[13px] font-bold">
      {parts.map((_, i) => {
        const last = i === parts.length - 1;
        return (
          <span key={i} className={`items-center gap-1 ${last ? "flex min-w-0" : "hidden flex-shrink-0 sm:flex"}`}>
            {i > 0 && (
              <ChevronLeft className={`h-3.5 w-3.5 flex-shrink-0 text-gray-300 dark:text-gray-600 ${last ? "hidden sm:block" : ""}`} aria-hidden />
            )}
            <span
              aria-current={last ? "page" : undefined}
              className={`truncate ${last ? "text-[15px] font-black text-[var(--adm-text)]" : "text-[var(--adm-muted)]"}`}
            >
              {label(i)}
            </span>
          </span>
        );
      })}
    </nav>
  );
}
