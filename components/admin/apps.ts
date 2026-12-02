/**
 * «اپ»های بخش‌های بزرگ پنل — کارتابل و حسابداری.
 *
 * هر بخشِ این دو ماژول یک کاشی مربعی (مثل آیکن اپلیکیشن) در صفحه‌ی خانه‌ی
 * ماژول و در پنجره‌ی «همه‌ی بخش‌ها» دارد. زیرمنوی کارتابل در سایدبار هم از
 * همین فهرست ساخته می‌شود، پس بخش تازه فقط اینجا اضافه می‌شود.
 *
 * مستندات: docs/features/admin-ui.md
 */

import {
  Activity, ArrowLeftRight, Banknote, Building2, Gift, Paperclip, ScanSearch, ScanText, Dna, HandCoins, CalendarClock, ChartColumn, ChartPie, ClipboardList, ClipboardCheck,
  ClockCheck, Coins, FileSpreadsheet, FileUp, FolderTree, House, Landmark, Link2, ListTodo, NotebookPen,
  Package, PenLine, PhoneCall, PhoneForwarded, Receipt, SearchCheck, Settings,
  ShieldCheck, ShoppingBag, StickyNote, TrendingUp, Truck, Users, Wallet, Warehouse, Zap,
  type LucideIcon,
  CalendarDays, Lock, QrCode, Blocks, MessagesSquare, PackagePlus, Map as MapIcon, Boxes, Tags, Percent, Plug, Bot, ListRestart, ScrollText, SlidersHorizontal, Compass, LayoutTemplate, Star, Type, ShoppingCart, BellRing, Calculator, PanelTop, Scale, Megaphone, Funnel, BadgePercent, PackageSearch, PiggyBank, HeartHandshake, UserRound, GitCompareArrows, Trophy,
  Undo2, TrendingDown, Hammer, Armchair,
  ThumbsUp, Repeat, BookCopy, NotebookTabs, ListOrdered,
} from "lucide-react";
import { INTEG_SECTIONS, type IntegSectionKey } from "@/lib/integration/core/sections";

/** رنگ کاشی — کلاس‌ها کامل نوشته شده‌اند تا Tailwind پیدایشان کند */
export type AppTone =
  | "blue" | "indigo" | "violet" | "fuchsia" | "rose" | "red" | "orange" | "amber"
  | "lime" | "emerald" | "teal" | "cyan" | "sky" | "slate";

export const TONE_TILE: Record<AppTone, string> = {
  blue: "from-blue-400 to-blue-600 shadow-blue-600/30",
  indigo: "from-indigo-400 to-indigo-600 shadow-indigo-600/30",
  violet: "from-violet-400 to-violet-600 shadow-violet-600/30",
  fuchsia: "from-fuchsia-400 to-fuchsia-600 shadow-fuchsia-600/30",
  rose: "from-rose-400 to-rose-600 shadow-rose-600/30",
  red: "from-red-400 to-red-600 shadow-red-600/30",
  orange: "from-orange-400 to-orange-600 shadow-orange-600/30",
  amber: "from-amber-400 to-amber-600 shadow-amber-600/30",
  lime: "from-lime-500 to-lime-700 shadow-lime-700/30",
  emerald: "from-emerald-400 to-emerald-600 shadow-emerald-600/30",
  teal: "from-teal-400 to-teal-600 shadow-teal-600/30",
  cyan: "from-cyan-400 to-cyan-600 shadow-cyan-600/30",
  sky: "from-sky-400 to-sky-600 shadow-sky-600/30",
  slate: "from-slate-400 to-slate-600 shadow-slate-600/30",
};

/** نسخه‌ی کم‌رنگ برای آیکن‌های کوچک (نوار بخش، دکمه‌ها) */
export const TONE_SOFT: Record<AppTone, string> = {
  blue: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  indigo: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  fuchsia: "bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  red: "bg-red-500/10 text-red-600 dark:text-red-400",
  orange: "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  lime: "bg-lime-500/10 text-lime-700 dark:text-lime-400",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  teal: "bg-teal-500/10 text-teal-600 dark:text-teal-400",
  cyan: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  slate: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
};

export interface AppItem {
  href: string;
  label: string;
  icon: LucideIcon;
  tone: AppTone;
  /** مجوزهای لازم — یکی کافی است. نبودنش یعنی خودِ صفحه مجوز را چک می‌کند */
  perm?: string[];
  /** برچسب کوچک کنار نام، مثل «حسابدار» */
  tag?: string;
  /** فقط وقتی مسیر دقیقاً برابر باشد فعال است */
  exact?: boolean;
  /**
   * نام فایل آیکن رنگی در `public/panel-icons` (بدون .svg). اگر باشد جای آیکن
   * lucide را می‌گیرد؛ `icon` و `tone` برای جاهای بی‌تصویر می‌مانند.
   */
  img?: string;
  /** دسته‌ی کاشی در خانه‌ی ماژول (فعلاً فقط ابزارها) — بی‌دسته یعنی دسته‌ی اول */
  group?: string;
}

// ── کارتابل — docs/features/staff-worklist.md ─────────────────────────────

export const WORKLIST_APPS: AppItem[] = [
  { href: "/admin/worklist", label: "کارهای من", icon: ListTodo, tone: "blue", exact: true, img: "wl-my-tasks" },
  { href: "/admin/worklist/calls", label: "تماس‌ها", icon: PhoneCall, tone: "emerald", img: "wl-calls" },
  { href: "/admin/club/members?owner=me", label: "مشتریان من", icon: Users, tone: "violet", img: "wl-customers" },
  { href: "/admin/worklist/phone-order", label: "ثبت سفارش تلفنی", icon: PhoneForwarded, tone: "orange", img: "wl-phone-order" },
  { href: "/admin/worklist/orders", label: "سفارش‌های من", icon: Package, tone: "amber", img: "wl-orders" },
  { href: "/admin/worklist/credit", label: "موعدهای پرداخت", icon: CalendarClock, tone: "rose", img: "wl-credit" },
  { href: "/admin/worklist/tasks", label: "همه‌ی کارها", icon: ClipboardList, tone: "sky", img: "wl-all-tasks" },
  { href: "/admin/worklist/seo", label: "کارهای سئو", icon: SearchCheck, tone: "teal", img: "wl-seo" },
  { href: "/admin/worklist/content", label: "کارهای محتوا", icon: PenLine, tone: "fuchsia", img: "wl-content" },
  { href: "/admin/worklist/links", label: "لینک‌سازی", icon: Link2, tone: "indigo", img: "wl-links" },
  { href: "/admin/worklist/analytics", label: "آمار بازدید", icon: Activity, tone: "cyan", img: "wl-analytics" },
  { href: "/admin/worklist/attendance", label: "حضور", icon: ClockCheck, tone: "cyan", img: "wl-attendance" },
  { href: "/admin/worklist/deals", label: "سود معاملات", icon: TrendingUp, tone: "lime", img: "wl-deals" },
  { href: "/admin/worklist/payouts", label: "پورسانت", icon: Coins, tone: "amber", img: "wl-payouts" },
  { href: "/admin/worklist/notes", label: "یادداشت‌های من", icon: StickyNote, tone: "orange", img: "wl-notes" },
  { href: "/admin/worklist/reports", label: "گزارش عملکرد تیم", icon: ChartColumn, tone: "blue", img: "wl-reports" },
  { href: "/admin/worklist/score", label: "امتیاز عملکرد", icon: Trophy, tone: "amber", perm: ["SCORE_VIEW_OWN", "SCORE_VIEW_ALL", "SCORE_SETTINGS_MANAGE"] },
  { href: "/admin/worklist/suppliers", label: "تأمین‌کننده‌ها", icon: Truck, tone: "slate", img: "wl-suppliers" },
  { href: "/admin/worklist/settings", label: "تنظیمات کارتابل", icon: Settings, tone: "slate", img: "wl-settings" },
  { href: "/admin/worklist/roles", label: "نقش‌ها و دسترسی‌ها", icon: ShieldCheck, tone: "red", img: "wl-roles" },
];

// ── حسابداری — docs/plans/accounting.md بخش ۱۳ ───────────────────────────

export const ACCOUNTING_APPS: AppItem[] = [
  { href: "/admin/accounting", label: "خانه", icon: House, tone: "blue", perm: ["ACC_VIEW", "ACC_SETTINGS"], exact: true, img: "acc-home" },
  { href: "/admin/accounting/sales", label: "فروش", icon: Receipt, tone: "emerald", perm: ["ACC_VIEW", "ACC_SALES"], img: "acc-sales" },
  { href: "/admin/accounting/sales/returns", label: "مرجوعی", icon: Undo2, tone: "rose", perm: ["ACC_SALES", "ACC_POS", "ACC_POS_MANAGE"] },
  { href: "/admin/accounting/sales/orders", label: "سفارش فروش", icon: ClipboardCheck, tone: "emerald", perm: ["ACC_VIEW", "ACC_SALES", "ACC_INVENTORY"] },
  { href: "/admin/accounting/invoices/recurring", label: "فاکتور مکرر", icon: Repeat, tone: "blue", perm: ["ACC_VIEW", "ACC_SALES", "ACC_PURCHASE"] },
  { href: "/admin/accounting/invoices/templates", label: "قالب فاکتور", icon: BookCopy, tone: "sky", perm: ["ACC_VIEW", "ACC_SALES", "ACC_PURCHASE"] },
  { href: "/admin/accounting/pos", label: "صندوق فروشگاه", icon: ShoppingCart, tone: "emerald", perm: ["ACC_POS", "ACC_POS_MANAGE", "ACC_SALES"], img: "quick-pos" },
  { href: "/admin/accounting/price-check", label: "چک کردن قیمت", icon: ScanSearch, tone: "sky", perm: ["ACC_PRICE_CHECK", "ACC_VIEW", "ACC_INVENTORY", "ACC_SALES", "ACC_POS", "ACC_POS_MANAGE"] },
  { href: "/admin/accounting/gift-cards", label: "بن کارت", icon: Gift, tone: "violet", perm: ["ACC_VIEW", "ACC_TREASURY", "ACC_POS_MANAGE"] },
  { href: "/admin/accounting/moadian", label: "سامانه‌ی مودیان", icon: FileUp, tone: "teal", perm: ["ACC_VIEW", "ACC_SALES"] },
  { href: "/admin/accounting/purchases", label: "خرید", icon: ShoppingBag, tone: "orange", perm: ["ACC_VIEW", "ACC_PURCHASE"], img: "acc-purchases" },
  { href: "/admin/accounting/purchases/orders", label: "سفارش خرید", icon: ClipboardList, tone: "orange", perm: ["ACC_VIEW", "ACC_PURCHASE", "ACC_INVENTORY"] },
  { href: "/admin/accounting/smart", label: "ثبت هوشمند", icon: ScanText, tone: "violet", perm: ["ACC_SMART", "ACC_APPROVE"] },
  { href: "/admin/accounting/money", label: "دریافت و پرداخت", icon: ArrowLeftRight, tone: "sky", perm: ["ACC_VIEW", "ACC_TREASURY"], img: "acc-money" },
  { href: "/admin/accounting/cheques", label: "چک‌ها", icon: Banknote, tone: "teal", perm: ["ACC_VIEW", "ACC_CHEQUE"], img: "acc-cheques" },
  { href: "/admin/accounting/cheques/books", label: "دسته‌چک‌ها", icon: NotebookTabs, tone: "violet", perm: ["ACC_VIEW", "ACC_CHEQUE", "ACC_TREASURY"] },
  { href: "/admin/accounting/expenses", label: "هزینه‌ها", icon: Wallet, tone: "rose", perm: ["ACC_VIEW", "ACC_EXPENSE"], img: "acc-expenses" },
  { href: "/admin/accounting/expenses?kind=INCOME", label: "درآمدها", icon: Coins, tone: "emerald", perm: ["ACC_VIEW", "ACC_TREASURY"], img: "acc-income" },
  { href: "/admin/accounting/installments", label: "اقساط", icon: CalendarClock, tone: "blue", perm: ["ACC_VIEW", "ACC_SALES", "ACC_PURCHASE"], img: "acc-installments" },
  { href: "/admin/accounting/installment-orgs", label: "اقساط سازمانی", icon: Building2, tone: "indigo", perm: ["ACC_VIEW", "ACC_SALES", "ACC_POS", "ACC_POS_MANAGE", "ACC_TREASURY", "ACC_SETTINGS"] },
  { href: "/admin/accounting/calendar", label: "تقویم سررسیدها", icon: CalendarDays, tone: "teal", perm: ["ACC_VIEW", "ACC_CHEQUE", "ACC_SALES", "ACC_PURCHASE"], img: "acc-calendar" },
  { href: "/admin/accounting/reports", label: "گزارش‌ها", icon: ChartPie, tone: "violet", perm: ["ACC_REPORTS"], img: "acc-reports" },
  { href: "/admin/accounting/reports/budget", label: "بودجه", icon: PiggyBank, tone: "lime", perm: ["ACC_REPORTS"] },
  { href: "/admin/accounting/parties", label: "اشخاص", icon: Users, tone: "indigo", perm: ["ACC_VIEW", "ACC_PARTY_MANAGE"], img: "acc-parties" },
  { href: "/admin/accounting/treasury", label: "صندوق و بانک", icon: Landmark, tone: "cyan", perm: ["ACC_VIEW", "ACC_SETTINGS"], img: "acc-treasury" },
  { href: "/admin/accounting/approvals", label: "در انتظار تأیید", icon: ThumbsUp, tone: "emerald", perm: ["ACC_APPROVE"] },
  { href: "/admin/accounting/loans", label: "وام و تسهیلات", icon: HandCoins, tone: "orange", perm: ["ACC_VIEW", "ACC_TREASURY"] },
  { href: "/admin/accounting/assets", label: "دارایی ثابت", icon: Armchair, tone: "indigo", perm: ["ACC_EXPENSE", "ACC_REPORTS", "ACC_SETTINGS"] },
  { href: "/admin/accounting/inventory", label: "کالا و انبار", icon: Warehouse, tone: "amber", perm: ["ACC_VIEW", "ACC_INVENTORY"], img: "acc-inventory" },
  { href: "/admin/accounting/inventory/passport", label: "شناسنامه‌ی کالا", icon: Dna, tone: "violet", perm: ["ACC_VIEW", "ACC_INVENTORY", "ACC_REPORTS"] },
  { href: "/admin/accounting/inventory/valuation", label: "ارزیابی موجودی", icon: TrendingDown, tone: "rose", perm: ["ACC_REPORTS", "ACC_INVENTORY", "ACC_SETTINGS"] },
  { href: "/admin/accounting/vouchers", label: "اسناد", icon: NotebookPen, tone: "fuchsia", perm: ["ACC_VOUCHER", "ACC_VIEW"], tag: "حسابدار", img: "acc-vouchers" },
  { href: "/admin/accounting/vouchers/renumber", label: "مرتب‌سازی شماره‌ی اسناد", icon: ListOrdered, tone: "slate", perm: ["ACC_SETTINGS", "ACC_VOUCHER", "ACC_VIEW"] },
  { href: "/admin/accounting/attachments", label: "پیوست مدارک", icon: Paperclip, tone: "slate", perm: ["ACC_VIEW"] },
  { href: "/admin/accounting/accounts", label: "سرفصل حساب‌ها", icon: FolderTree, tone: "lime", perm: ["ACC_VOUCHER", "ACC_SETTINGS"], tag: "حسابدار", img: "acc-accounts" },
  { href: "/admin/accounting/events", label: "رویدادهای مالی", icon: Zap, tone: "red", perm: ["ACC_VIEW", "ACC_SETTINGS"], img: "acc-events" },
  { href: "/admin/accounting/settings", label: "تنظیمات", icon: Settings, tone: "slate", perm: ["ACC_VIEW", "ACC_SETTINGS"], img: "acc-settings" },
  { href: "/admin/accounting/import", label: "ورود از اکسل", icon: FileSpreadsheet, tone: "emerald", perm: ["ACC_INVENTORY", "ACC_PARTY_MANAGE", "ACC_SETTINGS"] },
  { href: "/admin/accounting/settings?tab=years", label: "بستن سال مالی", icon: Lock, tone: "slate", perm: ["ACC_SETTINGS"], img: "acc-closing" },
];

// ── یکپارچه‌سازی — docs/integrations/settings-and-guide.md ─────────────────
// ترتیب و دسته از lib/integration/core/sections.ts؛ آیکن سه‌بعدی از پیشخوان
// (desktop/registry.ts) با همان مسیر.

const INTEG_ICONS: Record<IntegSectionKey, { icon: LucideIcon; tone: AppTone }> = {
  home: { icon: Blocks, tone: "teal" },
  orders: { icon: ShoppingBag, tone: "blue" },
  messages: { icon: MessagesSquare, tone: "rose" },
  listing: { icon: PackagePlus, tone: "orange" },
  createProducts: { icon: Hammer, tone: "orange" },
  mapping: { icon: MapIcon, tone: "emerald" },
  inventory: { icon: Boxes, tone: "amber" },
  pricing: { icon: Tags, tone: "lime" },
  bulkPrice: { icon: TrendingUp, tone: "amber" },
  priceRules: { icon: Calculator, tone: "violet" },
  priceCheck: { icon: Scale, tone: "amber" },
  discounts: { icon: Percent, tone: "red" },
  connections: { icon: Plug, tone: "cyan" },
  baleBot: { icon: Bot, tone: "sky" },
  queue: { icon: ListRestart, tone: "slate" },
  logs: { icon: ScrollText, tone: "slate" },
  settings: { icon: SlidersHorizontal, tone: "slate" },
  guide: { icon: Compass, tone: "indigo" },
};

export const INTEGRATION_APPS: (AppItem & { key: IntegSectionKey })[] = INTEG_SECTIONS.map((s) => ({
  key: s.key,
  href: s.href,
  label: s.label,
  icon: INTEG_ICONS[s.key].icon,
  tone: INTEG_ICONS[s.key].tone,
  exact: s.key === "home",
  group: s.group,
}));

// ── ابزارها — docs/features/tools.md ─────────────────────────────────────
// ابزار تازه = یک ردیف اینجا + صفحه‌ی خودش زیر /admin/tools. صفحه‌ی خانه‌ی
// ابزارها و زیرمنوی سایدبار هر دو از همین فهرست ساخته می‌شوند.

export const TOOLS_GROUP_MARKETING = "بازاریابی و فروش";
export const TOOLS_GROUP_BUSINESS = "مدیریت کسب‌وکار";

export const TOOLS_APPS: AppItem[] = [
  { href: "/admin/tools/qr", label: "کیوآر کد", icon: QrCode, tone: "violet", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/links", label: "لینک کوتاه", icon: Link2, tone: "blue", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/landings", label: "لندینگ‌ساز", icon: LayoutTemplate, tone: "emerald", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/reviews", label: "درخواست ثبت نظر", icon: Star, tone: "amber", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/text-counter", label: "کاراکترشمار", icon: Type, tone: "teal", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/cart-recovery", label: "سبد رهاشده", icon: ShoppingCart, tone: "rose", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/stock-alerts", label: "موجود شد خبرم کن", icon: BellRing, tone: "sky", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/popups", label: "پاپ‌آپ", icon: PanelTop, tone: "fuchsia", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"] },
  { href: "/admin/tools/price-calc", label: "ماشین‌حساب قیمت", icon: Calculator, tone: "indigo", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/break-even", label: "نقطه‌ی سربه‌سر", icon: Scale, tone: "orange", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/ad-roi", label: "ROI تبلیغات", icon: Megaphone, tone: "emerald", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/funnel", label: "قیف فروش", icon: Funnel, tone: "cyan", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/discount", label: "تخفیف و حراج", icon: BadgePercent, tone: "red", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/inflation", label: "قیمت با تورم", icon: TrendingUp, tone: "amber", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/free-shipping", label: "ارسال رایگان", icon: Truck, tone: "sky", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/installment", label: "فروش اقساطی", icon: CalendarClock, tone: "violet", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/ltv", label: "ارزش مشتری", icon: HeartHandshake, tone: "fuchsia", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/employee-cost", label: "هزینه‌ی کارمند", icon: UserRound, tone: "slate", perm: ["TOOLS_VIEW", "TOOLS_MANAGE"], group: TOOLS_GROUP_BUSINESS },
  // این سه داده‌ی انبار و فروش می‌خوانند: علاوه بر بخش ابزارها، دسترسی حسابداری (docs/plans/store-tools-3.md تصمیم ۲)
  { href: "/admin/tools/reorder", label: "نقطه‌ی سفارش", icon: PackageSearch, tone: "teal", perm: ["ACC_VIEW", "ACC_INVENTORY", "ACC_COST_VIEW"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/stock-capital", label: "سرمایه‌ی انبار", icon: PiggyBank, tone: "rose", perm: ["ACC_COST_VIEW"], group: TOOLS_GROUP_BUSINESS },
  { href: "/admin/tools/compare", label: "مقایسه‌ی محصولات", icon: GitCompareArrows, tone: "blue", perm: ["ACC_COST_VIEW"], group: TOOLS_GROUP_BUSINESS },
];

// ── تطبیق مسیر ────────────────────────────────────────────────────────────

const base = (href: string) => href.split("?")[0];

/**
 * فعال‌ترین اپ برای مسیر جاری — طولانی‌ترین پیشوند برنده است، وگرنه در
 * `/admin/worklist/calls` هم «کارهای من» و هم «تماس‌ها» فعال می‌شدند.
 */
export function activeApp(pathname: string, apps: AppItem[]): AppItem | null {
  let best: AppItem | null = null;
  for (const a of apps) {
    const p = base(a.href);
    const hit = a.exact ? pathname === p : pathname === p || pathname.startsWith(`${p}/`);
    if (hit && (!best || p.length > base(best.href).length)) best = a;
  }
  return best;
}
