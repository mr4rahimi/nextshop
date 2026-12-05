/**
 * تنظیمات ثبت هوشمند — docs/plans/smart-entry.md تصمیم‌های ۲، ۳، ۶ و ۷.
 *
 * روی `AccSettings.smartEntry` (Json). سیاست تأیید همیشه دست‌کم یک تأیید انسانی دارد:
 *   ACCOUNTANT  تأیید حسابدار (بازبین) همان‌جا ثبت می‌کند
 *   MANAGER     همیشه تأیید مدیر (`ACC_APPROVE`) هم لازم است
 *   THRESHOLD   تا سقف مبلغ تأیید حسابدار، بالاتر تأیید مدیر
 * کسی که خودش `ACC_APPROVE` دارد با تأیید خودش ثبت می‌کند (همان الگوی approvals.ts).
 *
 * ⚠️ این فایل Prisma ایمپورت نمی‌کند؛ فرم تنظیمات در مرورگر هم از آن می‌خواند.
 */

export type SmartApproval = "ACCOUNTANT" | "MANAGER" | "THRESHOLD";

export interface SmartSettings {
  approval: SmartApproval;
  /** سقف مبلغ (تومان، رشته‌ی رقمی) برای حالت THRESHOLD */
  threshold: string;
  /** خاموش = مدرک به سرویس هوش مصنوعی فرستاده نمی‌شود؛ پیش‌نویس خالی و پر کردن دستی */
  aiEnabled: boolean;
  /** مدل تصویری GapGPT برای خواندن مدرک */
  model: string;
  /**
   * خواندن دوم با مدل دیگر و مقایسه: هر جا دو مدل فرق داشتند (رقم، کد، فروشنده، شماره) زرد می‌شود.
   * هزینه‌ی مدل دوم (پیش‌فرض Gemini Flash) حدود یک‌ششم Sonnet است. docs/plans/smart-entry.md «خواندن دوگانه».
   */
  crossCheck: boolean;
  /** مدل خواندن دوم؛ اگر با مدل اصلی یکی بود، مدل دیگری از فهرست برداشته می‌شود */
  crossModel: string;
  /** اختلاف قیمت با آخرین خرید بیش از این درصد ← هشدار زرد */
  priceAlertPct: number;
  /** دریافت مدرک از ربات بله (فروشنده فاکتور، مشتری رسید می‌فرستد) */
  botEnabled: boolean;
  /** مدرک ربات همیشه تأیید مدیر می‌خواهد (هر سیاستی که بالا انتخاب شده) */
  botManager: boolean;
  /** پس از ثبت یا کنار گذاشتن، به فرستنده در ربات خبر داده شود */
  botNotify: boolean;
  /** سقف مدرک هر فرستنده در شبانه‌روز (جلوی هرزنامه) */
  botDailyLimit: number;
  /**
   * رسید واریز و چک دریافتی (از هر جا) همیشه تأیید مدیر می‌خواهد — رسید جعلی با همان مبلغ ممکن است؛
   * دیدن واریز در صورت‌حساب بانک فقط نشانه است و هرگز جای تأیید مدیر را نمی‌گیرد. (تصمیم کاربر ۱۴۰۵/۰۹/۱۵)
   */
  receiptManager: boolean;
  /**
   * مدیرهایی که در ربات بله وصل شده‌اند (لینک امضاشده از پنل): مدرک منتظر تأیید با عکس و دکمه‌ی «تأیید و ثبت»
   * برایشان می‌رود. ⚠️ فقط از مسیر اتصال/قطع عوض می‌شود، نه از فرم تنظیمات.
   */
  botManagers: BotManager[];
}

export interface BotManager {
  userId: string;
  chatId: string;
  name: string;
  at: string;
}

/** نوع‌هایی که «پول آمد» را با یک عکس ادعا می‌کنند */
export const INCOMING_KINDS = ["RECEIPT", "CHEQUE"] as const;

export const SMART_APPROVAL_LABELS: Record<SmartApproval, string> = {
  ACCOUNTANT: "تأیید حسابدار کافی است (همان‌جا ثبت شود)",
  MANAGER: "همیشه تأیید مدیر هم لازم است",
  THRESHOLD: "تا سقف مبلغ تأیید حسابدار، بالاتر تأیید مدیر",
};

/** مدل‌هایی که برای خواندن رقم‌های مدرک آزموده شده‌اند (بخش ۷ سند) */
export const SMART_MODELS: { value: string; label: string; price: [number, number] }[] = [
  { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 — دقیق‌ترین در خواندن رقم (پیشنهادی)", price: [3, 15] },
  { value: "gemini-3.8-flash", label: "Gemini 3.8 Flash — دقیق و ارزان‌تر", price: [0.5, 3] },
  { value: "gpt-4.1", label: "GPT-4.1 — رقم‌های ریز را گاهی اشتباه می‌خواند", price: [2, 8] },
];

export const DEFAULT_SMART_SETTINGS: SmartSettings = {
  approval: "ACCOUNTANT",
  threshold: "0",
  aiEnabled: true,
  model: "claude-sonnet-5-5",
  crossCheck: true,
  crossModel: "gemini-3.8-flash",
  priceAlertPct: 20,
  botEnabled: false,
  botManager: true,
  botNotify: true,
  botDailyLimit: 30,
  receiptManager: true,
  botManagers: [],
};

export function normalizeSmartSettings(raw: unknown): SmartSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof SmartSettings, unknown>>;
  const approval = (["ACCOUNTANT", "MANAGER", "THRESHOLD"] as const).includes(r.approval as SmartApproval)
    ? (r.approval as SmartApproval)
    : DEFAULT_SMART_SETTINGS.approval;
  const threshold = typeof r.threshold === "string" && /^\d{1,15}$/.test(r.threshold) ? r.threshold : DEFAULT_SMART_SETTINGS.threshold;
  const model = typeof r.model === "string" && r.model.trim() ? r.model.trim().slice(0, 80) : DEFAULT_SMART_SETTINGS.model;
  const pct = Number(r.priceAlertPct);
  const lim = Number(r.botDailyLimit);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  return {
    approval,
    threshold,
    aiEnabled: typeof r.aiEnabled === "boolean" ? r.aiEnabled : DEFAULT_SMART_SETTINGS.aiEnabled,
    model,
    crossCheck: bool(r.crossCheck, DEFAULT_SMART_SETTINGS.crossCheck),
    crossModel: typeof r.crossModel === "string" && r.crossModel.trim() ? r.crossModel.trim().slice(0, 80) : DEFAULT_SMART_SETTINGS.crossModel,
    priceAlertPct: Number.isInteger(pct) && pct >= 1 && pct <= 500 ? pct : DEFAULT_SMART_SETTINGS.priceAlertPct,
    botEnabled: bool(r.botEnabled, DEFAULT_SMART_SETTINGS.botEnabled),
    botManager: bool(r.botManager, DEFAULT_SMART_SETTINGS.botManager),
    botNotify: bool(r.botNotify, DEFAULT_SMART_SETTINGS.botNotify),
    botDailyLimit: Number.isInteger(lim) && lim >= 1 && lim <= 500 ? lim : DEFAULT_SMART_SETTINGS.botDailyLimit,
    receiptManager: bool(r.receiptManager, DEFAULT_SMART_SETTINGS.receiptManager),
    botManagers: (Array.isArray(r.botManagers) ? r.botManagers : [])
      .filter((m): m is BotManager => !!m && typeof m === "object" && typeof (m as BotManager).userId === "string" && typeof (m as BotManager).chatId === "string")
      .map((m) => ({ userId: m.userId, chatId: m.chatId, name: typeof m.name === "string" ? m.name.slice(0, 100) : "", at: typeof m.at === "string" ? m.at : "" }))
      .slice(0, 20),
  };
}

/** آیا ثبت این مبلغ بعد از تأیید حسابدار هنوز تأیید مدیر می‌خواهد؟ (مدرک ربات با `botManager` همیشه) */
export function needsManager(s: SmartSettings, amount: bigint, source?: string | null, kind?: string | null): boolean {
  if (source === "BALE" && s.botManager) return true;
  if (s.receiptManager && kind && (INCOMING_KINDS as readonly string[]).includes(kind)) return true;
  if (s.approval === "ACCOUNTANT") return false;
  if (s.approval === "MANAGER") return true;
  return amount > BigInt(s.threshold || "0");
}

/** مدل خواندن دوم — همیشه غیر از مدل اصلی */
export function crossModelOf(s: Pick<SmartSettings, "model" | "crossModel">): string {
  if (s.crossModel !== s.model) return s.crossModel;
  return SMART_MODELS.find((m) => m.value !== s.model)?.value ?? "gemini-3.8-flash";
}

/** نام کوتاه مدل برای پیام‌ها («Claude Sonnet 5.5») */
export function modelShortName(model: string): string {
  const m = SMART_MODELS.find((x) => x.value === model);
  return m ? m.label.split(" — ")[0] : model;
}

export function smartCostUsd(model: string, inT: number, outT: number): number {
  const p = SMART_MODELS.find((m) => m.value === model)?.price ?? [3, 15];
  return (inT * p[0] + outT * p[1]) / 1_000_000;
}
