"use client";

/**
 * سایدبار پنل مدیریت — از ۲.۱۷۹.۰ دو ستونه، به سبک نرم‌افزارهای سازمانی:
 *
 * | ستون | چه دارد |
 * |------|---------|
 * | ریل (باریک، همیشه پیدا) | آیکن هر ماژول با نام کوتاه: پیشخوان، فروشگاه، حسابداری، اتصال، باشگاه، کارتابل، ابزارها؛ تنظیمات پایین |
 * | پنل منو | پیشخوان همان ماژول، گروه‌های تاشونده (سطح ۲) و بخش‌ها (سطح ۳)، جستجو در کل پنل |
 *
 * کلیک روی آیکن ریل منوی آن ماژول را در پنل نشان می‌دهد؛ کلیک دوباره پیشخوان
 * ماژول را باز می‌کند. با رفتن به هر صفحه، پنل خودش ماژول همان صفحه را نشان
 * می‌دهد و گروهش باز می‌شود.
 *
 * | حالت | کِی | رفتار |
 * |------|-----|-------|
 * | باز | دسکتاپ، پیش‌فرض | ریل + پنل |
 * | جمع | Ctrl+B یا دکمه‌ی پایین ریل | فقط ریل؛ هاور روی ماژول ← پنل شناور با همه‌ی گروه‌ها |
 * | کشویی | زیر `lg` | ریل + پنل از راست؛ با انتخاب هر لینک بسته می‌شود |
 *
 * ⚠️ جمع‌بودن با کلاس روی `<html>` است نه state (BOOT_SCRIPT پیش از اولین
 *    رنگ‌آمیزی) تا بعد از رفرش پرش نکند.
 * ⚠️ پنل شناور با `createPortal` روی `body` است تا لبه‌ی سایدبار نبُردش.
 * ⚠️ فیلتر دسترسی فقط ظاهر است؛ مرز واقعی proxy.ts است.
 *
 * درخت ماژول‌ها: components/admin/modules.ts — مستندات: docs/features/admin-sidebar.md
 */

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronLeft, LayoutGrid, LogOut, PanelRightClose, PanelRightOpen, Pin, Search, X, Zap } from "lucide-react";
import { Icon, type NavChild, type NavGroup, type NavItem } from "./nav";
import { ADMIN_MODULES, activeLink, allLinks, basePath, filterModules, type AdminModule, type ModuleGroup } from "./modules";
import { canOpenPath, type GateAccess } from "@/lib/admin-sections";
import { pathAllowedByPlan, type PanelFeatures } from "@/lib/plan/features";
import { initialOf, useAdminMe } from "./useAdminMe";
import { useQuickAccess } from "./quickAccess";
import { fluentIconFor } from "./quickAccess";

const STORAGE_KEY = "admin:sidebar";
const OPEN_KEY = "admin:nav-groups";
const COLLAPSED_CLASS = "admin-nav-collapsed";

/** پیش از اولین رنگ‌آمیزی اجرا می‌شود تا سایدبار جمع، جمع رندر شود. */
const BOOT_SCRIPT =
  `(function(){try{if(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})==="collapsed")` +
  `{document.documentElement.classList.add(${JSON.stringify(COLLAPSED_CLASS)})}}catch(e){}})()`;

// ── برای جستجوی سریع (CommandPalette) و سازگاری ───────────────────────────────

function matches(pathname: string, href: string): boolean {
  const p = basePath(href);
  return pathname === p || pathname.startsWith(`${p}/`);
}

/** ردیف فعال در درخت تخت — طولانی‌ترین مسیر منطبق */
export function activeHrefIn(pathname: string, groups: NavGroup[]): string | null {
  let best: string | null = null;
  const consider = (href: string, exact?: boolean) => {
    const p = basePath(href);
    const hit = exact ? pathname === p : matches(pathname, p);
    if (hit && (best === null || p.length > best.length)) best = p;
  };
  for (const g of groups) {
    for (const item of g.items) {
      consider(item.href, item.exact);
      for (const c of item.children ?? []) if (!c.target) consider(c.href);
    }
  }
  return best;
}

/** ی/ي و ک/ك و اعراب را یکسان می‌کند تا جستجو به شکل تایپ حساس نباشد */
export function normalize(s: string): string {
  return s
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ً-ْ‌]/g, "")
    .trim()
    .toLowerCase();
}

function opener(access: GateAccess | null, plan: PanelFeatures = "*", hidden: string[] = []) {
  const off = new Set(hidden);
  return (href: string) => {
    const path = basePath(href);
    if (off.has(href)) return false;
    return (!access || access.isUnrestricted || canOpenPath(path, access)) && pathAllowedByPlan(path, plan);
  };
}

/** درخت تخت با فیلتر دسترسی — جستجوی سریع از این می‌خواند */
export function filterByAccess(groups: NavGroup[], access: GateAccess | null, plan: PanelFeatures = "*", hidden: string[] = []): NavGroup[] {
  if ((!access || access.isUnrestricted) && plan === "*" && !hidden.length) return groups;
  const open = opener(access, plan, hidden);
  return groups
    .map((g) => ({
      ...g,
      items: g.items.reduce<NavItem[]>((acc, item) => {
        const kids: NavChild[] = (item.children ?? []).filter((c) => !c.target && open(c.href));
        if (item.children?.length) {
          if (kids.length) acc.push({ ...item, href: open(item.href) ? item.href : kids[0].href, children: kids });
        } else if (open(item.href)) {
          acc.push(item);
        }
        return acc;
      }, []),
    }))
    .filter((g) => g.items.length > 0);
}

// ── آیکن سه‌بعدی یا خطی یک بخش ────────────────────────────────────────────────

function LinkIcon({ href, fallback: F, size = 18 }: { href: string; fallback: ModuleGroup["icon"]; size?: number }) {
  const fx = fluentIconFor(href);
  if (fx) {
    // eslint-disable-next-line @next/next/no-img-element -- آیکن ثابت محلی
    return <img src={fx} alt="" width={size} height={size} style={{ width: size, height: size }} className="flex-shrink-0" draggable={false} />;
  }
  return <F className="flex-shrink-0 opacity-70" style={{ width: size - 2, height: size - 2 }} aria-hidden />;
}

// ── پنل شناور حالت جمع ────────────────────────────────────────────────────────

interface FlyoutState {
  module: AdminModule;
  top: number;
  right: number;
}

function Flyout({ state, activeHref, onHold, onRelease, onNavigate }: {
  state: FlyoutState;
  activeHref: string | null;
  onHold: () => void;
  onRelease: () => void;
  onNavigate: () => void;
}) {
  const m = state.module;
  const count = m.groups.reduce((n, g) => n + g.links.length, 0);
  const wide = count > 18;
  return createPortal(
    <div
      dir="rtl"
      onMouseEnter={onHold}
      onMouseLeave={onRelease}
      style={{ top: state.top, right: state.right }}
      className={`admin-nav-flyout fixed z-[80] max-h-[82vh] overflow-y-auto rounded-2xl border border-[var(--nav-line)] [background:var(--nav-bg)] p-2 shadow-[var(--nav-flyout-shadow)] ${wide ? "w-[34rem]" : "w-64"}`}
    >
      <Link href={m.home} onClick={onNavigate} className="mb-1 flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-black text-[var(--nav-text-strong)] hover:bg-[var(--nav-hover)]">
        <LayoutGrid className="h-4 w-4 text-[var(--nav-muted)]" aria-hidden />
        {m.key === "home" ? "پیشخوان" : `پیشخوان ${m.short}`}
      </Link>
      <div className={wide ? "columns-2 gap-2" : ""}>
        {m.groups.map((g) => (
          <div key={g.key} className="mb-1.5 break-inside-avoid">
            <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-black text-[var(--nav-muted)]">{g.label}</p>
            {g.links.map((l) => {
              const active = !l.target && l.href === activeHref;
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  target={l.target}
                  onClick={onNavigate}
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${active ? "bg-[var(--nav-active)] text-[var(--nav-text-strong)]" : "text-[var(--nav-text)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"}`}
                >
                  <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${active ? "bg-gradient-to-br from-[#9a8cff] to-[#f06aa0]" : "bg-[var(--nav-muted)]"}`} />
                  <span className="truncate">{l.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}

// ── یک گروه تاشونده در پنل ───────────────────────────────────────────────────

function GroupBlock({ group, open, onToggle, activeHref, onNavigate }: {
  group: ModuleGroup;
  open: boolean;
  onToggle: () => void;
  activeHref: string | null;
  onNavigate: () => void;
}) {
  const G = group.icon;
  const has = group.links.some((l) => l.href === activeHref);
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`group flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-bold transition-colors ${
          has ? "text-[var(--nav-text-strong)]" : "text-[var(--nav-text)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
        }`}
      >
        <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${has ? "nav-chip-active text-white" : "bg-[var(--nav-field)] text-[var(--nav-text)] group-hover:text-[var(--nav-text-strong)]"}`}>
          <G className="h-[15px] w-[15px]" strokeWidth={2} aria-hidden />
        </span>
        <span className="flex-1 truncate text-right">{group.label}</span>
        <span className="text-[10px] font-bold text-[var(--nav-muted)] tabular-nums">{group.links.length.toLocaleString("fa-IR")}</span>
        <ChevronDown className={`h-3.5 w-3.5 flex-shrink-0 text-[var(--nav-muted)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`} inert={!open}>
        <div className="overflow-hidden">
          <ul className="mb-1.5 mr-[23px] mt-0.5 space-y-px border-r border-[var(--nav-line)] pr-2">
            {group.links.map((l) => {
              const active = !l.target && l.href === activeHref;
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    target={l.target}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex h-8 items-center gap-2 rounded-lg px-2.5 text-[12.5px] font-bold transition-colors ${
                      active ? "bg-[var(--nav-active)] text-[var(--nav-text-strong)]" : "text-[var(--nav-text)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
                    }`}
                  >
                    {active && <span aria-hidden className="absolute -right-[9px] top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-gradient-to-b from-[#9a8cff] to-[#f06aa0]" />}
                    <LinkIcon href={l.href} fallback={group.icon} size={17} />
                    <span className="truncate">{l.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </li>
  );
}

// ── دسترسی سریع (در پنل پیشخوان) ─────────────────────────────────────────────

function QuickNav({ activeHref, onNavigate, allowed }: { activeHref: string | null; onNavigate: () => void; allowed: (href: string) => boolean }) {
  const me = useAdminMe();
  const { items } = useQuickAccess(me?.userId, allowed, 6);
  if (!me || items.length === 0) return null;
  return (
    <div className="mb-3">
      <p className="flex h-7 items-center gap-1.5 px-2.5 text-[10.5px] font-black text-[var(--nav-muted)]">
        <Zap className="h-3 w-3 text-[#f5b552]" aria-hidden />
        دسترسی سریع
      </p>
      <ul className="space-y-px">
        {items.map((a) => (
          <li key={a.href}>
            <Link
              href={a.href}
              onClick={onNavigate}
              className={`flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-[12.5px] font-bold transition-colors ${
                basePath(a.href) === activeHref ? "bg-[var(--nav-active)] text-[var(--nav-text-strong)]" : "text-[var(--nav-text)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- آیکن ثابت محلی */}
              <img src={a.icon} alt="" width={20} height={20} className="h-5 w-5" draggable={false} />
              <span className="flex-1 truncate">{a.label}</span>
              {a.pinned && <Pin className="h-3 w-3 text-[var(--nav-muted)]" aria-label="سنجاق‌شده" />}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── سایدبار ───────────────────────────────────────────────────────────────────

function readOpen(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export default function AdminSidebar({ mobileOpen, onClose, storeName }: { mobileOpen: boolean; onClose: () => void; storeName?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const asideRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [flyout, setFlyout] = useState<FlyoutState | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const me = useAdminMe();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- هم‌گام با کلاس BOOT_SCRIPT و localStorage
    setCollapsed(document.documentElement.classList.contains(COLLAPSED_CLASS));
    setOpenGroups(readOpen());
  }, []);

  // کوئری آدرس برای لینک‌های هم‌مسیر (درآمدها، نظرات مقالات، افزایش قیمت گروهی)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- آدرس بیرون از React
    setSearch(window.location.search);
    const onPop = () => setSearch(window.location.search);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [pathname]);

  const allowed = useMemo(
    () => opener(me ? { isUnrestricted: me.isUnrestricted, permissions: me.permissions } : null, me?.plan?.features, me?.integHidden),
    [me],
  );
  const modules = useMemo(() => filterModules(ADMIN_MODULES, allowed), [allowed]);
  const active = useMemo(() => activeLink(pathname, search, modules), [pathname, search, modules]);
  const activeHref = active?.href ?? null;

  // با هر جابه‌جایی، پنل ماژول همان صفحه را نشان می‌دهد و پنل شناور بسته می‌شود
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- پنل دنبال مسیر است
    setView(null);
    setFlyout(null);
  }, [pathname]);

  const shown = modules.find((m) => m.key === (view ?? active?.module.key ?? "home")) ?? modules[0];

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle(COLLAPSED_CLASS, next);
      try {
        localStorage.setItem(STORAGE_KEY, next ? "collapsed" : "expanded");
      } catch {}
      return next;
    });
    setFlyout(null);
    setQuery("");
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === "KeyB" && window.innerWidth >= 1024) {
        e.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);

  useEffect(() => {
    asideRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [mobileOpen, onClose]);

  const holdFlyout = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);
  const releaseFlyout = useCallback(() => {
    holdFlyout();
    setFlyout((cur) => {
      if (cur) closeTimer.current = setTimeout(() => setFlyout(null), 160);
      return cur;
    });
  }, [holdFlyout]);
  const openFlyout = useCallback(
    (el: HTMLElement, m: AdminModule) => {
      if (!collapsed || !asideRef.current || window.innerWidth < 1024 || m.direct) return;
      holdFlyout();
      const row = el.getBoundingClientRect();
      const aside = asideRef.current.getBoundingClientRect();
      const links = m.groups.reduce((n, g) => n + g.links.length, 0);
      const est = Math.min(window.innerHeight * 0.82, 60 + (links > 18 ? links / 2 : links) * 30 + m.groups.length * 28);
      const top = Math.max(12, Math.min(row.top - 6, window.innerHeight - est - 16));
      setFlyout({ module: m, top, right: window.innerWidth - aside.left + 8 });
    },
    [collapsed, holdFlyout],
  );
  useEffect(() => () => holdFlyout(), [holdFlyout]);

  const handleNavigate = useCallback(() => {
    onClose();
    setFlyout(null);
    setQuery("");
  }, [onClose]);

  function pickModule(m: AdminModule) {
    // در حالت جمع یا وقتی همین ماژول در پنل است ← پیشخوان ماژول
    if (collapsed && window.innerWidth >= 1024) {
      router.push(m.home);
      setFlyout(null);
      return;
    }
    if (m.direct) {
      router.push(m.home);
      setFlyout(null);
      return;
    }
    if (shown?.key === m.key || m.key === "home") {
      router.push(m.home);
      if (m.key === "home") setView("home");
      return;
    }
    setView(m.key);
    setQuery("");
  }

  const groupKey = (m: AdminModule, g: ModuleGroup) => `${m.key}:${g.key}`;
  const isOpen = (m: AdminModule, g: ModuleGroup) => {
    const k = groupKey(m, g);
    if (k in openGroups) return openGroups[k];
    return g.links.some((l) => l.href === activeHref);
  };
  const toggleGroup = (m: AdminModule, g: ModuleGroup) => {
    setOpenGroups((cur) => {
      const k = groupKey(m, g);
      const next = { ...cur, [k]: !isOpen(m, g) };
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  // گروه صفحه‌ی جاری همیشه باز می‌شود، حتی اگر کاربر قبلاً بسته بودش
  useEffect(() => {
    if (!active) return;
    const g = active.module.groups.find((x) => x.links.some((l) => l.href === active.href));
    if (!g) return;
    const k = `${active.module.key}:${g.key}`;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- باز شدن گروه دنبال مسیر است
    setOpenGroups((cur) => (cur[k] === false ? { ...cur, [k]: true } : cur));
  }, [active]);

  const results = useMemo(() => {
    const q = normalize(query);
    if (!q) return null;
    const words = q.split(/\s+/);
    return allLinks(modules).filter(({ module, group, link }) => {
      const hay = normalize(`${link.label} ${group.label} ${module.label} ${link.keywords ?? ""}`);
      return words.every((w) => hay.includes(w));
    }).slice(0, 60);
  }, [query, modules]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    window.location.href = "/admin/login";
  }

  const top = modules.filter((m) => !m.bottom);
  const bottom = modules.filter((m) => m.bottom);

  const railButton = (m: AdminModule) => {
    const isActive = active?.module.key === m.key;
    const isShown = shown?.key === m.key;
    return (
      <li key={m.key}>
        <button
          type="button"
          onClick={() => pickModule(m)}
          onMouseEnter={(e) => openFlyout(e.currentTarget, m)}
          onMouseLeave={releaseFlyout}
          onFocus={(e) => openFlyout(e.currentTarget, m)}
          onBlur={releaseFlyout}
          aria-label={m.label}
          aria-current={isActive ? "true" : undefined}
          title={collapsed ? undefined : m.label}
          className={`rail-btn group relative flex w-full flex-col items-center gap-1 rounded-xl py-1.5 transition-colors ${
            isShown ? "text-[var(--nav-text-strong)]" : "text-[var(--nav-text)] hover:text-[var(--nav-text-strong)]"
          }`}
        >
          {isActive && <span aria-hidden className="absolute -right-2 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-l-full bg-gradient-to-b from-[#9a8cff] to-[#f06aa0]" />}
          <span
            className={`flex h-10 w-10 items-center justify-center rounded-[12px] transition-all duration-200 ${
              isActive ? "nav-chip-active text-white" : isShown ? "bg-[var(--nav-shown)]" : "group-hover:bg-[var(--nav-hover)]"
            }`}
          >
            <m.icon className="h-[19px] w-[19px]" strokeWidth={1.9} aria-hidden />
          </span>
          <span className="w-full truncate px-0.5 text-center text-[10px] font-bold leading-4">{m.short}</span>
        </button>
      </li>
    );
  };

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />

      <div
        onClick={onClose}
        aria-hidden
        className={`fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />

      <aside
        ref={asideRef}
        aria-label="منوی پنل"
        className={`admin-nav fixed right-0 top-0 z-50 flex h-full overflow-hidden border-l border-[var(--adm-border)] lg:relative lg:z-auto ${
          mobileOpen ? "translate-x-0 shadow-2xl" : "translate-x-full lg:translate-x-0"
        }`}
      >
        {/* ── ریل ماژول‌ها ── */}
        <div className="nav-rail flex w-[4.5rem] flex-shrink-0 flex-col items-stretch">
          <div className="flex h-16 flex-shrink-0 items-center justify-center">
            <Link
              href="/admin"
              onClick={handleNavigate}
              className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[image:var(--adm-grad)] shadow-lg shadow-fuchsia-500/25 ring-1 ring-inset ring-white/25"
              aria-label="پیشخوان"
              title={storeName || "پنل مدیریت"}
            >
              <Icon name="widgets" className="h-[19px] w-[19px] text-white" />
            </Link>
          </div>
          <nav className="admin-nav-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2" aria-label="ماژول‌ها">
            <ul className="space-y-1">{top.map(railButton)}</ul>
          </nav>
          <div className="flex-shrink-0 space-y-1 border-t border-[var(--nav-line)] px-2 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2">
            <ul>{bottom.map(railButton)}</ul>
            <button
              type="button"
              onClick={toggleCollapsed}
              title={collapsed ? "باز کردن منو (Ctrl+B)" : "جمع کردن منو (Ctrl+B)"}
              aria-label={collapsed ? "باز کردن منو" : "جمع کردن منو"}
              className="hidden h-9 w-full items-center justify-center rounded-xl text-[var(--nav-muted)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)] lg:flex"
            >
              {collapsed ? <PanelRightOpen className="h-[18px] w-[18px]" aria-hidden /> : <PanelRightClose className="h-[18px] w-[18px]" aria-hidden />}
            </button>
            <span
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-[image:var(--adm-grad)] text-[13px] font-black text-white ring-2 ring-white/10"
              title={me?.name ?? undefined}
            >
              {initialOf(me?.name)}
            </span>
          </div>
        </div>

        {/* ── پنل منوی ماژول ── */}
        <div className="nav-panel flex min-w-0 flex-1 flex-col">
          <div className="flex h-16 flex-shrink-0 items-center gap-2 px-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-black text-[var(--nav-text-strong)]">{results ? "جستجو در پنل" : shown?.label ?? "پنل مدیریت"}</p>
              <p className="truncate text-[11px] font-bold text-[var(--nav-muted)]">{results ? `${results.length.toLocaleString("fa-IR")} نتیجه` : storeName || "مدیریت فروشگاه"}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن منو"
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-[var(--nav-muted)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)] lg:hidden"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>

          <div className="flex-shrink-0 px-3 pb-2">
            <div className="relative h-10">
              <span className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[var(--nav-muted)]">
                <Search className="h-4 w-4" aria-hidden />
              </span>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                type="search"
                name="admin-nav-search"
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                placeholder="جستجو در همه‌ی بخش‌ها…"
                aria-label="جستجو در منو"
                className="h-full w-full appearance-none rounded-xl border border-[var(--nav-line)] bg-[var(--nav-field)] pl-8 pr-10 text-[13px] font-bold text-[var(--nav-text-strong)] transition-[border-color,background-color,box-shadow] placeholder:font-medium placeholder:text-[var(--nav-muted)] focus:border-[#9a8cff]/60 focus:bg-[var(--nav-active)] focus:outline-none focus:ring-4 focus:ring-[#9a8cff]/15 [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  aria-label="پاک کردن جستجو"
                  className="absolute inset-y-0 left-0 flex w-8 items-center justify-center text-[var(--nav-muted)] hover:text-[var(--nav-text-strong)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </div>
          </div>

          <nav className="admin-nav-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-4 pt-1">
            {results ? (
              results.length === 0 ? (
                <p className="px-2 py-8 text-center text-xs font-bold text-[var(--nav-muted)]">چیزی پیدا نشد</p>
              ) : (
                <ul className="space-y-px">
                  {results.map(({ module, group, link }) => (
                    <li key={module.key + link.href}>
                      <Link
                        href={link.href}
                        target={link.target}
                        onClick={handleNavigate}
                        className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[var(--nav-text)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
                      >
                        <LinkIcon href={link.href} fallback={group.icon} size={20} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-bold">{link.label}</span>
                          <span className="block truncate text-[10.5px] text-[var(--nav-muted)]">
                            {module.short} › {group.label}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            ) : shown?.key === "home" || shown?.direct ? (
              <>
                <QuickNav activeHref={activeHref} onNavigate={handleNavigate} allowed={allowed} />
                <p className="flex h-7 items-center px-2.5 text-[10.5px] font-black text-[var(--nav-muted)]">ماژول‌ها</p>
                <ul className="space-y-px">
                  {modules.filter((m) => m.key !== "home").map((m) => (
                    <li key={m.key}>
                      <button
                        type="button"
                        onClick={() => setView(m.key)}
                        className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-right text-[var(--nav-text)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
                      >
                        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[10px] bg-[var(--nav-field)]">
                          <m.icon className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-bold">{m.label}</span>
                          <span className="block truncate text-[10.5px] text-[var(--nav-muted)]">{m.desc}</span>
                        </span>
                        <ChevronLeft className="h-3.5 w-3.5 flex-shrink-0 text-[var(--nav-muted)]" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : shown ? (
              <>
                <Link
                  href={shown.home}
                  onClick={handleNavigate}
                  aria-current={pathname === basePath(shown.home) ? "page" : undefined}
                  className={`mb-1.5 flex h-10 items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-black transition-colors ${
                    pathname === basePath(shown.home) ? "bg-[var(--nav-active)] text-[var(--nav-text-strong)]" : "text-[var(--nav-text-strong)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-text-strong)]"
                  }`}
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--nav-field)]">
                    <LayoutGrid className="h-[15px] w-[15px]" aria-hidden />
                  </span>
                  پیشخوان {shown.short}
                </Link>
                <ul className="space-y-0.5">
                  {shown.groups.map((g) => (
                    <GroupBlock
                      key={g.key}
                      group={g}
                      open={isOpen(shown, g)}
                      onToggle={() => toggleGroup(shown, g)}
                      activeHref={activeHref}
                      onNavigate={handleNavigate}
                    />
                  ))}
                </ul>
              </>
            ) : null}
          </nav>

          <div className="flex-shrink-0 border-t border-[var(--nav-line)] p-2.5 pb-[max(0.6rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--nav-field)] p-1.5 pr-2.5 ring-1 ring-inset ring-[var(--nav-line)]">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-black text-[var(--nav-text-strong)]">{me?.name || "مدیر"}</p>
                <p className="truncate text-[10.5px] font-bold text-[var(--nav-muted)]">{me?.roleTitle || (me?.isUnrestricted ? "دسترسی کامل" : " ")}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                title="خروج از حساب"
                aria-label="خروج از حساب"
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-[var(--nav-muted)] transition-colors hover:bg-red-500/15 hover:text-red-300 disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {flyout && <Flyout state={flyout} activeHref={activeHref} onHold={holdFlyout} onRelease={releaseFlyout} onNavigate={handleNavigate} />}

      <style>{`
        .admin-nav {
          background: var(--nav-bg);
          box-shadow: inset 1px 0 0 var(--nav-line);
          width: min(21rem, 92vw);
          transition: width .24s cubic-bezier(.4,0,.2,1), transform .3s cubic-bezier(.32,.72,0,1);
        }
        @media (min-width: 1024px) { .admin-nav { width: 19.5rem; } }
        .nav-rail { background: var(--nav-rail); border-left: 1px solid var(--nav-line); }
        .nav-panel { transition: opacity .16s ease; }
        .nav-chip-active {
          background: var(--adm-grad);
          box-shadow: 0 8px 18px -8px rgb(236 91 149 / 0.55), inset 0 1px 0 rgb(255 255 255 / 0.25);
        }
        .admin-nav-flyout { animation: adminNavFlyIn .14s ease-out; }
        @keyframes adminNavFlyIn {
          from { opacity: 0; transform: translateX(6px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        /* حالت جمع فقط روی دسکتاپ: فقط ریل می‌ماند؛ ریل جابه‌جا نمی‌شود */
        @media (min-width: 1024px) {
          html.${COLLAPSED_CLASS} .admin-nav { width: 4.5rem; }
          html.${COLLAPSED_CLASS} .admin-nav .nav-panel { opacity: 0; pointer-events: none; }
          html.${COLLAPSED_CLASS} .admin-nav .nav-rail { border-left-color: transparent; }
        }
        @media (prefers-reduced-motion: reduce) {
          .admin-nav, .admin-nav-flyout, .nav-panel { transition: none; animation: none; }
        }
      `}</style>
    </>
  );
}
