/**
 * پیکربندی ناوبری پنل مدیریت — تنها منبع حقیقت برای سایدبار و نوار مسیر.
 *
 * قبلاً همه‌ی این‌ها داخل `app/admin/layout.tsx` بود و آن فایل هم پیکربندی بود
 * هم کامپوننت. برای افزودن یک آیتم منو فقط همین فایل عوض می‌شود.
 *
 * مستندات: docs/features/admin-sidebar.md
 */

import {
  ArrowDownUp, Blocks, Warehouse, BookOpen, BriefcaseBusiness, Calculator, ChartColumn, ChevronDown, ClipboardList,
  Crown, ExternalLink, FolderOpen, Image, LayoutDashboard, LayoutGrid, ListOrdered, LogOut, Menu,
  MessageCircle, MessageSquare, MessageSquareText, MessagesSquare, Package, Palette, PanelBottom, Plug,
  Rocket, ScrollText, SearchCheck, Settings, ShieldCheck, ShoppingCart, Store, Tag, Truck, Users, Wallet, Wrench,
  type LucideIcon,
} from "lucide-react";
import { ADMIN_MODULES } from "./modules";

/** یک زیرمنو. `target` فقط برای لینک‌های بیرونی مثل شماره‌گیر است. */
export interface NavChild {
  href: string;
  label: string;
  /** کلید `ICONS` یا یک ایموجی */
  icon?: string;
  target?: string;
}

export interface NavItem {
  href: string;
  label: string;
  /** کلید `ICONS` یا یک ایموجی */
  icon?: string;
  /** فقط وقتی مسیر دقیقاً برابر باشد فعال است — برای «/admin» لازم است */
  exact?: boolean;
  children?: NavChild[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * یک آیکن منو.
 *
 * `name` کلیدی از `ICONS` است (آیکن‌های lucide، هم‌خانواده‌ی کاشی‌های
 * کارتابل و حسابداری). اگر کلید نخورد — مثلاً ایموجی قدیمی — همان متن
 * نشان داده می‌شود تا جای آیکن خالی نماند.
 */
export function Icon({ name, className = "w-4 h-4" }: { name?: string; className?: string }) {
  const I = name ? ICONS[name as keyof typeof ICONS] : undefined;

  if (!I) {
    return (
      <span className={`${className} inline-flex items-center justify-center leading-none`} aria-hidden>
        {name || "•"}
      </span>
    );
  }

  return <I className={className} strokeWidth={1.9} aria-hidden />;
}

export const ICONS = {
  dashboard: LayoutDashboard,
  products: Package,
  categories: FolderOpen,
  brands: Tag,
  specs: ClipboardList,
  orders: ShoppingCart,
  users: Users,
  blog: BookOpen,
  settings: Settings,
  shipping: Truck,
  guaranty: ShieldCheck,
  widgets: LayoutGrid,
  media: Image,
  menu: Menu,
  footer: PanelBottom,
  chevron: ChevronDown,
  external: ExternalLink,
  logout: LogOut,
  wallet: Wallet,
  chat: MessageSquare,
  sms: MessageSquareText,
  appearance: Palette,
  "chat-settings": MessageCircle,
  changelog: Rocket,
  "chat-history": MessagesSquare,
  integration: Blocks,
  plug: Plug,
  mapping: ArrowDownUp,
  price: Calculator,
  queue: ListOrdered,
  reports: ChartColumn,
  logs: ScrollText,
  worklist: BriefcaseBusiness,
  accounting: Calculator,
  club: Crown,
  seo: SearchCheck,
  tools: Wrench,
  inventory: Warehouse,
  store: Store,
} satisfies Record<string, LucideIcon>;

/** آیکن منوی هر ماژول — کلید `ICONS` */
export const MODULE_ICON_KEY: Record<string, keyof typeof ICONS> = {
  home: "dashboard", store: "store", accounting: "accounting", integration: "integration",
  club: "club", worklist: "worklist", tools: "tools", system: "settings", setup: "settings",
};

/**
 * درخت منوی تخت — از ۲.۱۷۹.۰ از `ADMIN_MODULES` (`modules.ts`) ساخته می‌شود و
 * سایدبار مستقیم از ماژول‌ها می‌خواند. این شکل برای جستجوی سریع (Ctrl+K) و
 * فهرست صفحه‌های دستیار هوشمند می‌ماند: گروه = ماژول، آیتم = گروه ماژول.
 */
export const MENU_GROUPS: NavGroup[] = ADMIN_MODULES.map((m) => ({
  label: m.label,
  items: [
    { href: m.home, label: m.key === "home" ? "پیشخوان" : m.direct ? m.label : `پیشخوان ${m.short}`, icon: MODULE_ICON_KEY[m.key], exact: true },
    ...m.groups.map((g) => ({
      href: g.links[0]?.href ?? m.home,
      label: g.label,
      icon: MODULE_ICON_KEY[m.key],
      children: g.links.map((l) => ({ href: l.href, label: l.label, target: l.target })),
    })),
  ],
}));

/** برچسب‌های فارسی نوار مسیر. کلید نیامده، خودِ قطعه‌ی مسیر نشان داده می‌شود. */
export const BREADCRUMB_LABELS: Record<string, string> = {
  admin: "پیشخوان", store: "فروشگاه آنلاین", system: "تنظیمات و سیستم", products: "محصولات", categories: "دسته‌بندی‌ها",
  brands: "برندها", orders: "سفارشات", users: "کاربران",
  "spec-groups": "مشخصات", blog: "بلاگ", widgets: "ویجت‌ها",
  stories: "استوری‌ها", "hero-slides": "اسلایدر", shipping: "ارسال",
  "site-settings": "تنظیمات", footer: "فوتر", menu: "منو",
  reports: "گزارش عملکرد", create: "جدید", comments: "نظرات",
  media: "کتابخانه رسانه", guaranty: "گارانتی", requests: "درخواست‌ها",
  wallet: "کیف پول", appearance: "ظاهر سایت", "chat-settings": "تنظیمات چت", "ai-settings": "تنظیمات هوش مصنوعی",
  changelog: "نسخه برنامه", plan: "بسته‌ی من", "chat-history": "تاریخچه چت",
  "callback-requests": "درخواست‌های تماس", integration: "یکپارچه‌سازی",
  connections: "اتصالات", mapping: "نگاشت محصولات",
  "product-suggestions": "قرار دادن محصول", guide: "راهنمای نگاشت", "price-rules": "قوانین قیمت",
  queue: "صف عملیات", logs: "لاگ‌ها", worklist: "کارتابل",
  content: "کارهای محتوا", links: "لینک‌سازی", analytics: "آمار بازدید",
  calls: "تماس‌ها", tasks: "همه‌ی کارها", attendance: "حضور",
  settings: "تنظیمات", roles: "نقش‌ها و دسترسی‌ها", club: "باشگاه مشتریان",
  members: "اعضا", tiers: "سطوح عضویت", coupons: "کدهای تخفیف",
  templates: "قالب‌های پیامک", campaigns: "کمپین‌ها", "sms-log": "گزارش ارسال",
  sms: "پیامک", send: "ارسال پیامک", patterns: "پترن‌ها",
  phonebook: "دفترچه تلفن", inbox: "پیام‌های دریافتی", advanced: "امکانات ویژه",
  seo: "سئو", redirects: "ریدایرکت‌ها", "not-found": "گزارش ۴۰۴",
  "landing-pages": "صفحات فرود", pages: "برگه‌ها", admins: "مدیریت ادمین‌ها",
  "attribute-groups": "گروه ویژگی‌ها", "bulk-price": "ویرایش گروهی قیمت",
  "bulk-stock": "ویرایش گروهی موجودی", "ai-text": "متن گروهی با هوش مصنوعی", "bulk-edit": "ویرایش گروهی",
  login: "ورود",
  // ابزارها — docs/features/tools.md
  tools: "ابزارها", qr: "کیوآر کد", landings: "لندینگ‌ساز",
  "tools/links": "لینک کوتاه", "tools/reviews": "درخواست ثبت نظر",
  "text-counter": "کاراکترشمار",
  // حسابداری — docs/plans/accounting.md
  accounting: "حسابداری", parties: "اشخاص", treasury: "صندوق و بانک",
  vouchers: "اسناد", accounts: "سرفصل حساب‌ها", opening: "اول دوره",
  events: "رویدادهای مالی", setup: "راه‌اندازی", new: "تازه",
  sales: "فروش", purchases: "خرید", money: "دریافت و پرداخت", cheques: "چک‌ها", expenses: "هزینه‌ها", pl: "سود و زیان", balance: "ترازنامه", trial: "تراز آزمایشی", aging: "سنی بدهی", profit: "سود کالا و کانال", vat: "ارزش افزوده", invoices: "فاکتورها", edit: "ویرایش", print: "چاپ",
  inventory: "کالا و انبار", warehouses: "انبارها", transfers: "حواله‌ها", counts: "انبارگردانی",
  installments: "اقساط", calendar: "تقویم سررسیدها", pos: "صندوق فروشگاه", "pos/quick": "فروش سریع ساده", "pos/shifts": "شیفت‌ها", "pos/register": "صندوق", "price-check": "چک کردن قیمت", income: "درآمد", years: "سال مالی", batch: "صدور گروهی",
  trend: "روند ماهانه", "reports/parties": "حساب اشخاص",
  // کلید «پدر/بخش» بر کلید تک‌بخشی مقدم است — همان نام بخش در جای دیگر معنای دیگری دارد
  "accounting/reports": "گزارش‌ها", "reports/treasury": "گردش صندوق و بانک",
  "reports/inventory": "ارزش موجودی کالا", "reports/expenses": "گزارش هزینه‌ها",
  "purchases/orders": "سفارش خرید", "sales/orders": "سفارش فروش",
};
