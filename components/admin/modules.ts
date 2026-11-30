/**
 * ماژول‌های پنل — تنها منبع حقیقت برای سایدبار و پیشخوان هر ماژول (از ۲.۱۷۹.۰).
 *
 * سه سطح: ماژول (ریل سایدبار) ← گروه (عنوان تاشونده در پنل منو و بخش در پیشخوان
 * ماژول) ← بخش (لینک). آیکن سه‌بعدی هر بخش از پیشخوان (`desktop/registry.ts`) با
 * همان مسیر خوانده می‌شود؛ نبودش ← آیکن گروه.
 *
 * ⚠️ یک مسیر را در دو ماژول نگذارید: ردیف فعال و ماژول فعال با طولانی‌ترین مسیر
 *    منطبق در کل منو پیدا می‌شود. (مسیر با کوئری مثل `?owner=me` فقط وقتی
 *    برنده است که هم‌مسیر بی‌کوئری‌اش نباشد.)
 * ⚠️ صفحه‌ی تازه = یک ردیف اینجا + اگر در پیشخوان هم هست، `desktop/registry.ts`.
 *
 * مستندات: docs/features/admin-sidebar.md
 */

import {
  Blocks, BookOpen, BriefcaseBusiness, Calculator, ChartColumn, ClipboardList, Cog, Crown, FileText, HandCoins, LayoutDashboard,
  LayoutTemplate, Megaphone, MessageSquare, MessageSquareText, NotebookPen, Package, Palette, Plug, Receipt, SearchCheck, Settings,
  Rocket, ShoppingBag, ShoppingCart, SlidersHorizontal, Store, Tags, Users, UsersRound, Warehouse, Wrench, type LucideIcon,
} from "lucide-react";
import { INTEG_GROUPS, INTEG_SECTIONS } from "@/lib/integration/core/sections";
import { TOOLS_APPS, TOOLS_GROUP_BUSINESS, type AppTone } from "./apps";

export interface ModuleLink {
  href: string;
  label: string;
  /** فقط وقتی مسیر دقیقاً برابر باشد فعال است */
  exact?: boolean;
  /** لینک بیرونی (شماره‌گیر) — در تطبیق مسیر شمرده نمی‌شود */
  target?: "_blank";
  keywords?: string;
}

export interface ModuleGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  links: ModuleLink[];
}

export interface AdminModule {
  key: string;
  label: string;
  /** نام کوتاه زیر آیکن ریل */
  short: string;
  desc: string;
  icon: LucideIcon;
  tone: AppTone;
  /** پیشخوان ماژول */
  home: string;
  groups: ModuleGroup[];
  /** پایین ریل (تنظیمات) */
  bottom?: boolean;
  /** بی منو — کلیک ریل مستقیم به `home` می‌رود (نصب آسان) */
  direct?: boolean;
}

const integGroupIcon: Record<string, LucideIcon> = { daily: ShoppingBag, products: Package, price: Tags, setup: Plug };

const TOOLS_ELSEWHERE = new Set(["/admin/tools/cart-recovery", "/admin/tools/reorder", "/admin/tools/stock-capital"]);

export const ADMIN_MODULES: AdminModule[] = [
  {
    key: "home", label: "پیشخوان", short: "پیشخوان", desc: "نمای کلی فروش و همه‌ی بخش‌ها",
    icon: LayoutDashboard, tone: "indigo", home: "/admin", groups: [],
  },
  {
    key: "store", label: "فروشگاه آنلاین", short: "فروشگاه", desc: "سفارش، محصول، صفحه‌ی اصلی، مجله، نظرات و سئوی سایت",
    icon: Store, tone: "blue", home: "/admin/store",
    groups: [
      {
        key: "orders", label: "سفارش‌ها و ارسال", icon: ShoppingCart,
        links: [
          { href: "/admin/orders", label: "سفارش‌ها" },
          { href: "/admin/worklist/phone-order", label: "سفارش تلفنی" },
          { href: "/admin/shipping", label: "ارسال و پرداخت" },
          { href: "/admin/wallet", label: "کیف پول مشتری" },
          { href: "/admin/callback-requests", label: "درخواست تماس" },
          { href: "/admin/tools/cart-recovery", label: "سبد رهاشده" },
          { href: "/admin/guaranty", label: "گارانتی‌ها" },
          { href: "/admin/guaranty/requests", label: "درخواست گارانتی" },
        ],
      },
      {
        key: "products", label: "محصولات و کاتالوگ", icon: Package,
        links: [
          { href: "/admin/products", label: "فهرست محصولات" },
          { href: "/admin/products/create", label: "محصول جدید" },
          { href: "/admin/categories", label: "دسته‌بندی‌ها" },
          { href: "/admin/brands", label: "برندها" },
          { href: "/admin/spec-groups", label: "گروه مشخصات" },
          { href: "/admin/attribute-groups", label: "گروه ویژگی‌ها" },
          { href: "/admin/products/bulk-price", label: "قیمت گروهی" },
          { href: "/admin/products/bulk-stock", label: "موجودی گروهی" },
          { href: "/admin/products/bulk-edit", label: "ویرایش گروهی" },
          { href: "/admin/products/ai-text", label: "متن با هوش مصنوعی" },
          { href: "/admin/media", label: "کتابخانه رسانه" },
        ],
      },
      {
        key: "home", label: "صفحه‌ی اصلی و ظاهر", icon: Palette,
        links: [
          { href: "/admin/widgets", label: "صفحه‌ی اصلی", keywords: "ویجت" },
          { href: "/admin/hero-slides", label: "اسلایدر" },
          { href: "/admin/stories", label: "استوری‌ها" },
          { href: "/admin/menu", label: "منوی هدر" },
          { href: "/admin/footer", label: "فوتر" },
          { href: "/admin/pages", label: "برگه‌ها" },
          { href: "/admin/appearance", label: "ظاهر سایت", keywords: "رنگ قالب تم" },
        ],
      },
      {
        key: "blog", label: "مجله", icon: BookOpen,
        links: [
          { href: "/admin/blog", label: "مطالب", keywords: "بلاگ مقاله" },
          { href: "/admin/blog/create", label: "مطلب جدید" },
          { href: "/admin/blog/categories", label: "دسته‌ی مطالب" },
        ],
      },
      {
        key: "feedback", label: "نظرات و گفتگو", icon: MessageSquare,
        links: [
          { href: "/admin/comments", label: "نظرات فروشگاه" },
          { href: "/admin/comments?tab=blog", label: "نظرات مقالات" },
          { href: "/admin/chat-history", label: "تاریخچه چت" },
          { href: "/admin/chat-settings", label: "تنظیمات چت" },
        ],
      },
      {
        key: "seo", label: "سئو", icon: SearchCheck,
        links: [
          { href: "/admin/seo/redirects", label: "ریدایرکت‌ها" },
          { href: "/admin/seo/not-found", label: "گزارش ۴۰۴" },
          { href: "/admin/landing-pages", label: "صفحات فرود" },
        ],
      },
    ],
  },
  {
    key: "accounting", label: "حسابداری و انبار", short: "حسابداری", desc: "فروش و صندوق، خرید، دریافت و پرداخت، انبار، اسناد و گزارش‌ها",
    icon: Calculator, tone: "emerald", home: "/admin/accounting",
    groups: [
      {
        key: "sales", label: "فروش و صندوق", icon: Receipt,
        links: [
          { href: "/admin/accounting/pos", label: "صندوق فروشگاه", keywords: "pos" },
          { href: "/admin/accounting/sales", label: "فاکتور فروش" },
          { href: "/admin/accounting/invoices/new", label: "فاکتور تازه" },
          { href: "/admin/accounting/sales/returns", label: "مرجوعی" },
          { href: "/admin/accounting/sales/orders", label: "سفارش فروش" },
          { href: "/admin/accounting/invoices/recurring", label: "فاکتور مکرر" },
          { href: "/admin/accounting/invoices/templates", label: "قالب فاکتور" },
          { href: "/admin/accounting/price-check", label: "چک کردن قیمت" },
          { href: "/admin/accounting/gift-cards", label: "بن کارت" },
          { href: "/admin/accounting/moadian", label: "سامانه‌ی مودیان" },
        ],
      },
      {
        key: "purchases", label: "خرید", icon: ShoppingBag,
        links: [
          { href: "/admin/accounting/purchases", label: "فاکتور خرید" },
          { href: "/admin/accounting/purchases/orders", label: "سفارش خرید" },
        ],
      },
      {
        key: "treasury", label: "دریافت و پرداخت", icon: HandCoins,
        links: [
          { href: "/admin/accounting/money", label: "دریافت و پرداخت" },
          { href: "/admin/accounting/money/batch", label: "دریافت گروهی" },
          { href: "/admin/accounting/cheques", label: "چک‌ها" },
          { href: "/admin/accounting/cheques/books", label: "دسته‌چک‌ها" },
          { href: "/admin/accounting/treasury", label: "صندوق و بانک" },
          { href: "/admin/accounting/treasury/reconcile", label: "تطبیق بانک" },
          { href: "/admin/accounting/treasury/pos-clearing", label: "تطبیق کارتخوان" },
          { href: "/admin/accounting/expenses", label: "هزینه‌ها" },
          { href: "/admin/accounting/expenses?kind=INCOME", label: "درآمدها" },
          { href: "/admin/accounting/installments", label: "اقساط" },
          { href: "/admin/accounting/installment-orgs", label: "اقساط سازمانی" },
          { href: "/admin/accounting/loans", label: "وام و تسهیلات" },
          { href: "/admin/accounting/calendar", label: "تقویم سررسیدها" },
        ],
      },
      {
        key: "inventory", label: "کالا و انبار", icon: Warehouse,
        links: [
          { href: "/admin/accounting/inventory", label: "کالا و انبار" },
          { href: "/admin/accounting/inventory/quick", label: "ورود سریع کالا" },
          { href: "/admin/accounting/inventory/passport", label: "شناسنامه‌ی کالا" },
          { href: "/admin/accounting/inventory/specs", label: "مشخصات و قالب‌ها" },
          { href: "/admin/accounting/inventory/warehouses", label: "انبارها" },
          { href: "/admin/accounting/inventory/transfers", label: "حواله‌ها" },
          { href: "/admin/accounting/inventory/adjustments", label: "ورود و خروج دستی" },
          { href: "/admin/accounting/inventory/counts", label: "انبارگردانی" },
          { href: "/admin/accounting/inventory/places", label: "مکان کالا" },
          { href: "/admin/accounting/inventory/serials", label: "شماره سریال" },
          { href: "/admin/accounting/inventory/groups", label: "گروه کالا" },
          { href: "/admin/accounting/inventory/coding", label: "کدگذاری" },
          { href: "/admin/accounting/inventory/relabel", label: "برچسب بارکد" },
          { href: "/admin/accounting/inventory/to-product", label: "ساخت محصول از کالا" },
          { href: "/admin/accounting/inventory/prices", label: "قیمت فروشگاه" },
          { href: "/admin/accounting/inventory/online-prices", label: "قیمت فروش آنلاین" },
          { href: "/admin/accounting/inventory/opening", label: "موجودی اول دوره" },
          { href: "/admin/accounting/inventory/shop-sync", label: "یکسان‌سازی موجودی سایت", keywords: "موجودی سایت حسابداری کاردکس اختلاف بازارگاه باسلام هم‌ترازی" },
          { href: "/admin/accounting/inventory/valuation", label: "ارزیابی موجودی" },
          { href: "/admin/tools/reorder", label: "نقطه‌ی سفارش" },
          { href: "/admin/tools/stock-capital", label: "سرمایه‌ی انبار" },
        ],
      },
      {
        key: "parties", label: "اشخاص", icon: UsersRound,
        links: [
          { href: "/admin/accounting/parties", label: "اشخاص", keywords: "مشتری تأمین کننده طرف حساب" },
          { href: "/admin/accounting/parties/duplicates", label: "اشخاص تکراری" },
        ],
      },
      {
        key: "ledger", label: "اسناد و دفاتر", icon: NotebookPen,
        links: [
          { href: "/admin/accounting/vouchers", label: "اسناد" },
          { href: "/admin/accounting/vouchers/templates", label: "ورودی سریع" },
          { href: "/admin/accounting/vouchers/renumber", label: "مرتب‌سازی شماره‌ی اسناد" },
          { href: "/admin/accounting/approvals", label: "در انتظار تأیید" },
          { href: "/admin/accounting/attachments", label: "پیوست مدارک" },
          { href: "/admin/accounting/accounts", label: "سرفصل حساب‌ها" },
          { href: "/admin/accounting/assets", label: "دارایی ثابت" },
          { href: "/admin/accounting/events", label: "رویدادهای مالی" },
        ],
      },
      {
        key: "reports", label: "گزارش‌ها", icon: ChartColumn,
        links: [
          { href: "/admin/accounting/reports", label: "همه‌ی گزارش‌ها", exact: true },
          { href: "/admin/accounting/reports/pl", label: "سود و زیان" },
          { href: "/admin/accounting/reports/balance", label: "ترازنامه" },
          { href: "/admin/accounting/reports/cashflow", label: "جریان وجوه نقد" },
          { href: "/admin/accounting/reports/trial", label: "تراز آزمایشی" },
          { href: "/admin/accounting/reports/sales", label: "تحلیل فروش کالا" },
          { href: "/admin/accounting/reports/purchases", label: "تحلیل خرید کالا" },
          { href: "/admin/accounting/reports/movers", label: "راکد و پرفروش" },
          { href: "/admin/accounting/reports/profit", label: "سود کالا و کانال" },
          { href: "/admin/accounting/reports/trend", label: "روند ماهانه" },
          { href: "/admin/accounting/reports/parties", label: "حساب اشخاص" },
          { href: "/admin/accounting/reports/aging", label: "سنی بدهی" },
          { href: "/admin/accounting/reports/treasury", label: "گردش صندوق و بانک" },
          { href: "/admin/accounting/reports/inventory", label: "ارزش موجودی" },
          { href: "/admin/accounting/reports/expenses", label: "گزارش هزینه‌ها" },
          { href: "/admin/accounting/reports/returns", label: "گزارش مرجوعی‌ها" },
          { href: "/admin/accounting/reports/vat", label: "ارزش افزوده" },
          { href: "/admin/accounting/reports/budget", label: "بودجه" },
          { href: "/admin/accounting/reports/health", label: "سلامت دفتر" },
          { href: "/admin/accounting/reports/doc-log", label: "باطل و ویرایش‌شده" },
        ],
      },
      {
        key: "settings", label: "تنظیمات حسابداری", icon: SlidersHorizontal,
        links: [
          { href: "/admin/accounting/settings", label: "تنظیمات" },
          { href: "/admin/accounting/import", label: "ورود از اکسل" },
          { href: "/admin/accounting/settings?tab=years", label: "بستن سال مالی" },
        ],
      },
    ],
  },
  {
    key: "integration", label: "یکپارچه‌سازی", short: "اتصال", desc: "بازارگاه‌ها، نگاشت محصولات، قیمت، موجودی و سفارش بازارگاه",
    icon: Blocks, tone: "teal", home: "/admin/integration",
    // از lib/integration/core/sections.ts — بخش خاموش‌شده در تنظیمات یکپارچه‌سازی پنهان می‌شود
    groups: INTEG_GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      icon: integGroupIcon[g.key] ?? Plug,
      links: INTEG_SECTIONS.filter((s) => s.group === g.key && s.key !== "home").map((s) => ({ href: s.href, label: s.label })),
    })),
  },
  {
    key: "club", label: "باشگاه مشتریان", short: "باشگاه", desc: "مشتریان، عضویت و سطح، کد تخفیف، کمپین و پیامک",
    icon: Crown, tone: "rose", home: "/admin/club",
    groups: [
      {
        key: "members", label: "مشتریان و عضویت", icon: Users,
        links: [
          { href: "/admin/users", label: "کاربران سایت" },
          { href: "/admin/club/members", label: "اعضای باشگاه" },
          { href: "/admin/club/tiers", label: "سطوح عضویت" },
          { href: "/admin/club/cards", label: "کارت اشتراک" },
          { href: "/admin/club/qr", label: "QR عضویت" },
          { href: "/admin/club/legacy", label: "انتقال مشتریان" },
        ],
      },
      {
        key: "campaigns", label: "تخفیف و کمپین", icon: Megaphone,
        links: [
          { href: "/admin/club/coupons", label: "کدهای تخفیف" },
          { href: "/admin/club/campaigns", label: "کمپین‌ها" },
          { href: "/admin/club/templates", label: "قالب پیامک" },
          { href: "/admin/club/sms-log", label: "گزارش ارسال باشگاه" },
        ],
      },
      {
        key: "sms", label: "پیامک", icon: MessageSquareText,
        links: [
          { href: "/admin/sms", label: "داشبورد پیامک", exact: true },
          { href: "/admin/sms/send", label: "ارسال پیامک" },
          { href: "/admin/sms/patterns", label: "پترن‌ها" },
          { href: "/admin/sms/phonebook", label: "دفترچه تلفن" },
          { href: "/admin/sms/reports", label: "گزارش ارسال پیامک" },
          { href: "/admin/sms/inbox", label: "پیام‌های دریافتی" },
          { href: "/admin/sms/wallet", label: "خرید اعتبار" },
          { href: "/admin/sms/advanced", label: "امکانات ویژه" },
        ],
      },
      {
        key: "setup", label: "ربات و تنظیمات", icon: Settings,
        links: [
          { href: "/admin/club/bale", label: "ربات بله باشگاه" },
          { href: "/admin/club/settings", label: "تنظیمات باشگاه" },
          { href: "/seller/register", label: "ورود به شماره‌گیر", target: "_blank" },
        ],
      },
    ],
  },
  {
    key: "worklist", label: "کارتابل و تیم", short: "کارتابل", desc: "کارهای من، تماس، کار تیمی، حضور، پورسانت و نقش‌ها",
    icon: BriefcaseBusiness, tone: "violet", home: "/admin/worklist",
    groups: [
      {
        key: "mine", label: "کارهای من", icon: ClipboardList,
        links: [
          { href: "/admin/worklist", label: "کارهای من", exact: true },
          { href: "/admin/worklist/calls", label: "تماس‌ها" },
          { href: "/admin/club/members?owner=me", label: "مشتریان من" },
          { href: "/admin/worklist/orders", label: "سفارش‌های من" },
          { href: "/admin/worklist/credit", label: "موعدهای پرداخت" },
          { href: "/admin/worklist/notes", label: "یادداشت‌های من" },
        ],
      },
      {
        key: "tasks", label: "کار تیمی", icon: FileText,
        links: [
          { href: "/admin/worklist/tasks", label: "همه‌ی کارها" },
          { href: "/admin/worklist/seo", label: "کارهای سئو" },
          { href: "/admin/worklist/content", label: "کارهای محتوا" },
          { href: "/admin/worklist/links", label: "لینک‌سازی" },
          { href: "/admin/worklist/analytics", label: "آمار بازدید" },
        ],
      },
      {
        key: "team", label: "تیم و عملکرد", icon: Users,
        links: [
          { href: "/admin/worklist/attendance", label: "حضور" },
          { href: "/admin/worklist/deals", label: "سود معاملات" },
          { href: "/admin/worklist/payouts", label: "پورسانت" },
          { href: "/admin/worklist/score", label: "امتیاز عملکرد" },
          { href: "/admin/worklist/reports", label: "گزارش عملکرد تیم" },
          { href: "/admin/reports", label: "گزارش عملکرد ادمین‌ها" },
          { href: "/admin/worklist/suppliers", label: "تأمین‌کننده‌ها" },
        ],
      },
      {
        key: "settings", label: "تنظیمات کارتابل", icon: Settings,
        links: [
          { href: "/admin/worklist/settings", label: "تنظیمات کارتابل" },
          { href: "/admin/worklist/roles", label: "نقش‌ها و دسترسی‌ها" },
        ],
      },
    ],
  },
  {
    key: "tools", label: "ابزارها", short: "ابزارها", desc: "ابزارهای بازاریابی و ماشین‌حساب‌های مدیریت کسب‌وکار",
    icon: Wrench, tone: "amber", home: "/admin/tools",
    groups: [
      {
        key: "marketing", label: "بازاریابی و فروش", icon: LayoutTemplate,
        links: TOOLS_APPS.filter((a) => !a.group && !TOOLS_ELSEWHERE.has(a.href)).map((a) => ({ href: a.href, label: a.label })),
      },
      {
        key: "business", label: TOOLS_GROUP_BUSINESS, icon: Calculator,
        links: TOOLS_APPS.filter((a) => a.group === TOOLS_GROUP_BUSINESS && !TOOLS_ELSEWHERE.has(a.href)).map((a) => ({ href: a.href, label: a.label })),
      },
    ],
  },
  {
    key: "setup", label: "نصب آسان", short: "نصب آسان", desc: "راه‌اندازی مرحله‌به‌مرحله با راهنما: حسابداری، محصول، پرداخت، بازارگاه و…",
    icon: Rocket, tone: "fuchsia", home: "/admin/setup", groups: [], bottom: true, direct: true,
  },
  {
    key: "system", label: "تنظیمات و سیستم", short: "تنظیمات", desc: "تنظیمات سایت، ادمین‌ها، هوش مصنوعی و بسته",
    icon: Cog, tone: "slate", home: "/admin/system", bottom: true,
    groups: [
      {
        key: "general", label: "تنظیمات", icon: Settings,
        links: [
          { href: "/admin/site-settings", label: "تنظیمات سایت" },
          { href: "/admin/admins", label: "مدیریت ادمین‌ها" },
          { href: "/admin/ai-settings", label: "هوش مصنوعی" },
        ],
      },
      {
        key: "about", label: "بسته و نسخه", icon: Package,
        links: [
          { href: "/admin/plan", label: "بسته‌ی من" },
          { href: "/admin/changelog", label: "نسخه برنامه" },
        ],
      },
    ],
  },
];

// ── تطبیق مسیر ────────────────────────────────────────────────────────────

export const basePath = (href: string) => href.split("?")[0];

function hit(pathname: string, l: { href: string; exact?: boolean }) {
  const p = basePath(l.href);
  return l.exact ? pathname === p : pathname === p || pathname.startsWith(`${p}/`);
}

/**
 * لینک فعال در کل ماژول‌ها — طولانی‌ترین مسیر. در تساوی، لینکی که کوئری‌اش با
 * آدرس می‌خواند؛ بعد لینک بی‌کوئری.
 */
export function activeLink(pathname: string, search: string, modules: AdminModule[]): { module: AdminModule; href: string } | null {
  const params = new URLSearchParams(search);
  let best: { module: AdminModule; href: string; len: number; score: number } | null = null;
  const consider = (m: AdminModule, l: ModuleLink | { href: string; exact?: boolean }) => {
    if ("target" in l && l.target) return;
    if (!hit(pathname, l)) return;
    const [, q] = l.href.split("?");
    let score = 1;
    if (q) {
      const want = new URLSearchParams(q);
      score = [...want.entries()].every(([k, v]) => params.get(k) === v) ? 2 : 0;
    }
    const len = basePath(l.href).length;
    if (!best || len > best.len || (len === best.len && score > best.score)) best = { module: m, href: l.href, len, score };
  };
  for (const m of modules) {
    // پیشخوان ماژول پیشوند هم هست تا صفحه‌ی بی‌لینک (فاکتور ۱۲۳) ماژولش را روشن نگه دارد
    consider(m, { href: m.home, exact: m.home === "/admin" });
    for (const g of m.groups) for (const l of g.links) consider(m, l);
  }
  const b = best as { module: AdminModule; href: string } | null;
  return b ? { module: b.module, href: b.href } : null;
}

/** همه‌ی لینک‌ها — جستجو */
export function allLinks(modules: AdminModule[]) {
  return modules.flatMap((m) => m.groups.flatMap((g) => g.links.map((l) => ({ module: m, group: g, link: l }))));
}

/**
 * فقط لینک‌هایی که کاربر باز می‌کند. گروه و ماژول خالی حذف می‌شود؛ پیشخوانِ
 * ماژولی که باز نمی‌شود اولین لینک مجاز آن می‌شود.
 */
export function filterModules(modules: AdminModule[], open: (href: string) => boolean): AdminModule[] {
  return modules
    .map((m) => {
      const groups = m.groups
        .map((g) => ({ ...g, links: g.links.filter((l) => l.target || open(l.href)) }))
        .filter((g) => g.links.some((l) => !l.target));
      if (m.key === "home" || m.direct) return open(m.home) ? m : null;
      if (!groups.length) return null;
      const first = groups[0].links.find((l) => !l.target)!.href;
      return { ...m, groups, home: open(m.home) ? m.home : first };
    })
    .filter((m): m is AdminModule => !!m);
}
