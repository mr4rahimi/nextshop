/**
 * کلاینت مشترک Bot API
 *
 * بله عمداً کلون Bot API تلگرام است: همان متدها، همان شکل پاسخ
 * (`{ok, result}`)، همان مسیر `/bot<TOKEN>/<METHOD>`. پس یک کلاینت برای هر دو
 * کافی است و افزودن تلگرام فقط یک `apiBase` دیگر می‌خواهد.
 *
 * ⚠️ این فایل هیچ چیزی از دیتابیس یا `ClubChannel` نمی‌داند — فقط HTTP.
 *    منطق کانال در `bale.ts` است.
 */

export interface BotApiConfig {
  /** مثل `https://tapi.bale.ai` — بدون اسلش پایانی */
  apiBase: string;
  token: string;
  /** مسیر میانی برای API کسب‌وکاری بله: `business` */
  pathPrefix?: string;
  timeoutMs?: number;
}

export class BotApiError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NO_TOKEN"
      | "UNAUTHORIZED"
      | "BLOCKED"      // کاربر ربات را بلاک کرده یا چت را پاک کرده
      | "RATE_LIMIT"
      | "VALIDATION"
      | "UNREACHABLE"
      | "BAD_RESPONSE",
    readonly retryAfter?: number
  ) {
    super(message);
    this.name = "BotApiError";
  }
}

const DEFAULT_TIMEOUT = 15_000;

/**
 * فراخوانی یک متد
 *
 * ⚠️ خطای «کاربر ربات را بلاک کرده» از خطای شبکه جدا می‌شود. اولی یعنی آن
 *    شناسه دیگر معتبر نیست و باید `isActive:false` شود؛ دومی یعنی دوباره
 *    تلاش کن. یکی کردنشان یا شناسه‌های سالم را می‌سوزاند یا لیست را پر از
 *    شناسه‌های مرده نگه می‌دارد.
 */
export async function callBotApi<T = unknown>(
  cfg: BotApiConfig,
  method: string,
  params?: Record<string, unknown>
): Promise<T> {
  if (!cfg.token) throw new BotApiError("توکن ربات ثبت نشده است", "NO_TOKEN");

  const prefix = cfg.pathPrefix ? `/${cfg.pathPrefix}` : "";
  const url = `${cfg.apiBase}${prefix}/bot${cfg.token}/${method}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? DEFAULT_TIMEOUT);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params ?? {}),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    throw new BotApiError(
      aborted ? "پاسخی از سرور ربات نرسید (timeout)" : "اتصال به سرور ربات برقرار نشد",
      "UNREACHABLE"
    );
  } finally {
    clearTimeout(timer);
  }

  let body: { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
  try {
    body = await res.json();
  } catch {
    throw new BotApiError(`پاسخ ربات قابل خواندن نبود (HTTP ${res.status})`, "BAD_RESPONSE");
  }

  if (body?.ok && body.result !== undefined) return body.result;
  if (body?.ok) return undefined as T;

  const desc = body?.description ?? `HTTP ${res.status}`;

  if (res.status === 401) throw new BotApiError("توکن ربات پذیرفته نشد", "UNAUTHORIZED");
  if (res.status === 429) {
    throw new BotApiError("سقف نرخ ارسال پر شد", "RATE_LIMIT", body?.parameters?.retry_after);
  }
  if (res.status === 403 || /blocked|deactivated|kicked|chat not found/i.test(desc)) {
    throw new BotApiError("کاربر از ربات خارج شده است", "BLOCKED");
  }
  if (res.status === 400) throw new BotApiError(desc, "VALIDATION");

  throw new BotApiError(desc, "BAD_RESPONSE");
}

/** فرستادن عکس با بایت‌هایش (multipart) — عکس مدرک پشت احراز هویت پنل است و آدرس عمومی ندارد */
export async function sendBotPhoto(cfg: BotApiConfig, chatId: string | number, photo: Buffer, caption: string, replyMarkup?: unknown): Promise<void> {
  const prefix = cfg.pathPrefix ? `/${cfg.pathPrefix}` : "";
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption.slice(0, 1000));
  if (replyMarkup) form.append("reply_markup", JSON.stringify(replyMarkup));
  form.append("photo", new Blob([new Uint8Array(photo)], { type: "image/jpeg" }), "doc.jpg");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${cfg.apiBase}${prefix}/bot${cfg.token}/sendPhoto`, { method: "POST", body: form, signal: controller.signal, cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!body.ok) throw new BotApiError(body.description ?? `HTTP ${res.status}`, res.status === 403 ? "BLOCKED" : "BAD_RESPONSE");
  } catch (err) {
    if (err instanceof BotApiError) throw err;
    throw new BotApiError("ارسال عکس به ربات ناموفق بود", "UNREACHABLE");
  } finally {
    clearTimeout(timer);
  }
}

// ─── انواع مشترک ───────────────────────────────────────────────────

export interface BotUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface BotContact {
  phone_number: string;
  first_name: string;
  last_name?: string;
  user_id?: number;
}

export interface BotMessage {
  message_id: number;
  from?: BotUser;
  chat: { id: number; type: string; username?: string; first_name?: string; last_name?: string };
  date: number;
  text?: string;
  contact?: BotContact;
  /** عکس: چند اندازه، بزرگ‌ترین آخر */
  photo?: BotPhotoSize[];
  document?: BotDocument;
  caption?: string;
  /** چند عکسی که با هم (آلبوم) فرستاده شده‌اند یک شناسه دارند */
  media_group_id?: string;
}

export interface BotPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface BotDocument {
  file_id: string;
  file_unique_id?: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

/**
 * دریافت فایلی که کاربر به ربات فرستاده: `getFile` ← `/file/bot<TOKEN>/<file_path>` (قرارداد تلگرام؛ بله همان را دارد).
 * ⚠️ سقف حجم پیش از دانلود (`file_size`) و پس از آن هر دو سنجیده شود؛ بله همیشه `file_size` نمی‌دهد.
 */
export async function downloadBotFile(cfg: BotApiConfig, fileId: string, maxBytes: number): Promise<Buffer> {
  const f = await callBotApi<{ file_id: string; file_path?: string; file_size?: number }>(cfg, "getFile", { file_id: fileId });
  if (f.file_size && f.file_size > maxBytes) throw new BotApiError("فایل بزرگ است", "VALIDATION");
  const prefix = cfg.pathPrefix ? `/${cfg.pathPrefix}` : "";
  const url = `${cfg.apiBase}/file${prefix}/bot${cfg.token}/${f.file_path ?? fileId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new BotApiError(`دریافت فایل ناموفق (HTTP ${res.status})`, "BAD_RESPONSE");
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new BotApiError("فایل بزرگ است", "VALIDATION");
    return buf;
  } catch (err) {
    if (err instanceof BotApiError) throw err;
    throw new BotApiError("دریافت فایل از ربات ناموفق بود", "UNREACHABLE");
  } finally {
    clearTimeout(timer);
  }
}

export interface BotUpdate {
  update_id: number;
  message?: BotMessage;
  callback_query?: { id: string; from: BotUser; data?: string; message?: BotMessage };
}

/** صفحه‌کلید «ارسال شماره تلفن» — تنها راه وصل کردن عضو ربات به پروفایل باشگاه */
export function contactKeyboard(label: string) {
  return {
    keyboard: [[{ text: label, request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}
