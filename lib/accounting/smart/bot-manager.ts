/**
 * تأیید مدیر از داخل ربات بله — docs/plans/smart-entry.md «تأیید مدیر در ربات».
 *
 * مدیر (مجوز `ACC_APPROVE`) با لینک امضاشده‌ای که پنل می‌دهد (`?start=m_…`) چت بله‌اش را وصل می‌کند. مدرکی که
 * منتظر تأیید مدیر شد (AWAITING) یا از ربات رسید و خوانده شد، با عکس صفحه‌ی اول، خلاصه، هشدارها و نشانه‌ی بانکی
 * و دکمه‌های «تأیید و ثبت» / «رد» برایش می‌رود.
 *
 * ⚠️ دکمه‌ی تأیید همان `approveDoc` / `submitDoc` پنل را با دسترسی همان مدیر صدا می‌زند: همان کنترل‌ها (قرمز ← نه)،
 *    همان منع «تأیید درخواست خود»، همان انتقال وضعیت شرطی (دو کلیک یا دو مدیر ← یک ثبت).
 * ⚠️ هیچ چیز خودکار تأیید نمی‌شود؛ نشانه‌ی بانکی فقط در متن پیام است (تصمیم کاربر ۱۴۰۵/۰۹/۱۵).
 * ⚠️ هیچ تابعی اینجا throw نمی‌کند (وب‌هوک).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, staffAccessOf, type StaffAccess } from "@/lib/permissions";
import { apiConfigFor, loadBaleConfig, sendBaleMessage, type BaleConfig } from "@/lib/club/channels/bale";
import { callBotApi, sendBotPhoto, type BotUser } from "@/lib/club/channels/botapi";
import { SITE_URL } from "@/lib/seo";
import { faNum, formatAmount } from "../money";
import { SMART_KIND_LABELS, SMART_STATUS_LABELS, type SmartKind, type SmartStatus } from "./draft";
import { readPage, type PageRef } from "./files";
import { normalizeSmartSettings, type BotManager, type SmartSettings } from "./settings";

const LINK_TTL_MS = 24 * 3_600_000;
/** دلیل «رد» را مدیر در پیام بعدی می‌نویسد */
const REASON_TTL_MS = 10 * 60_000;

// ── تنظیمات ──────────────────────────────────────────────────────────────

async function loadSettings(): Promise<SmartSettings> {
  const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { smartEntry: true } });
  return normalizeSmartSettings(acc?.smartEntry);
}

async function saveManagers(list: BotManager[]) {
  const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { smartEntry: true } });
  const cur = (acc?.smartEntry && typeof acc.smartEntry === "object" ? acc.smartEntry : {}) as Record<string, unknown>;
  await prisma.accSettings.upsert({
    where: { id: "singleton" },
    update: { smartEntry: { ...cur, botManagers: list } as unknown as Prisma.InputJsonValue },
    create: { id: "singleton", smartEntry: { botManagers: list } as unknown as Prisma.InputJsonValue },
  });
}

// ── لینک اتصال ───────────────────────────────────────────────────────────

const sign = (cfg: BaleConfig, payload: string) => createHmac("sha256", `${cfg.token}|${cfg.webhookSecret ?? ""}|smart-manager`).update(payload).digest("base64url").slice(0, 16);

/** `m_<userId>_<exp36>_<sig>` — بی‌ذخیره، با کلید ربات امضا؛ ۲۴ ساعت اعتبار */
export function managerStartCode(cfg: BaleConfig, userId: string): string {
  const exp = Math.floor((Date.now() + LINK_TTL_MS) / 1000).toString(36);
  return `m_${userId}_${exp}_${sign(cfg, `${userId}.${exp}`)}`;
}

function verifyCode(cfg: BaleConfig, code: string): string | null {
  const m = code.match(/^m_([a-z0-9]{10,40})_([a-z0-9]{1,10})_([A-Za-z0-9_-]{16})$/);
  if (!m) return null;
  const [, userId, exp, sig] = m;
  if (parseInt(exp, 36) * 1000 < Date.now()) return null;
  const want = Buffer.from(sign(cfg, `${userId}.${exp}`));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? userId : null;
}

export async function managerLink(userId: string): Promise<{ link: string | null; error: string | null }> {
  const cfg = await loadBaleConfig();
  if (!cfg) return { link: null, error: "ربات بله وصل نیست؛ از «یکپارچه‌سازی ← ربات بله» توکن را ثبت کنید" };
  let username = cfg.username;
  if (!username) username = (await callBotApi<BotUser>(apiConfigFor(cfg), "getMe").catch(() => null))?.username ?? null;
  if (!username) return { link: null, error: "نام کاربری ربات معلوم نیست؛ در «یکپارچه‌سازی ← ربات بله» بنویسید" };
  return { link: `https://ble.ir/${username}?start=${managerStartCode(cfg, userId)}`, error: null };
}

/** `/start m_…` — `true` = مال اتصال مدیر بود (پاسخ داده شد) */
export async function handleManagerStart(cfg: BaleConfig, chatId: number, text: string): Promise<boolean> {
  const code = text.replace(/^\/start\s+/, "").trim();
  if (!code.startsWith("m_")) return false;
  try {
    const userId = verifyCode(cfg, code);
    if (!userId) {
      await reply(cfg, chatId, "این لینک اتصال نامعتبر یا منقضی است؛ از پنل («تنظیمات حسابداری ← ثبت هوشمند») لینک تازه بگیرید.");
      return true;
    }
    const access = await staffAccessOf(userId);
    if (!access || !can(access, "ACC_APPROVE")) {
      await reply(cfg, chatId, "این حساب مجوز «تأیید نفر دوم» را ندارد.");
      return true;
    }
    const s = await loadSettings();
    const list = s.botManagers.filter((m) => m.userId !== userId && m.chatId !== String(chatId));
    list.push({ userId, chatId: String(chatId), name: access.name, at: new Date().toISOString() });
    await saveManagers(list);
    await reply(cfg, chatId, `${access.name} عزیز، اتصال شما برای تأیید مدرک‌های ثبت هوشمند برقرار شد ✅\nهر مدرکی که منتظر تأیید مدیر شود، با عکس و دکمه‌ی تأیید همین‌جا می‌آید.`);
    return true;
  } catch (e) {
    console.error("[smart-bot] manager start:", e);
    return true;
  }
}

async function managerOf(chatId: number): Promise<{ m: BotManager; access: StaffAccess } | null> {
  const s = await loadSettings();
  const m = s.botManagers.find((x) => x.chatId === String(chatId));
  if (!m) return null;
  const access = await staffAccessOf(m.userId);
  if (!access || !can(access, "ACC_APPROVE")) return null;
  return { m, access };
}

const reply = (cfg: BaleConfig, chatId: number | string, text: string, extra?: Record<string, unknown>) => sendBaleMessage(cfg, chatId, text, extra).catch(() => {});

// ── اعلان ────────────────────────────────────────────────────────────────

/**
 * خلاصه و دکمه‌ها برای مدیرهای وصل‌شده. `awaiting` = حسابدار تأیید کرد و منتظر مدیر است؛ `ready` = مدرک ربات
 * خوانده شد (مدرک ربات همیشه مدیر می‌خواهد، پس مدیر می‌تواند همین‌جا تأیید کند).
 */
export async function notifyManagers(docId: string, why: "awaiting" | "ready"): Promise<number> {
  try {
    const s = await loadSettings();
    if (!s.botManagers.length) return 0;
    const cfg = await loadBaleConfig();
    if (!cfg) return 0;
    const { smartDocView } = await import("./service");
    const doc = await prisma.accSmartDoc.findUnique({ where: { id: docId }, select: { id: true, number: true, status: true, submittedById: true, pages: true, log: true } });
    if (!doc || (doc.status !== "AWAITING" && doc.status !== "READY")) return 0;
    const pages = Array.isArray(doc.pages) ? (doc.pages as unknown as PageRef[]) : [];
    const photo = pages[0] ? await readPage(pages[0].path).catch(() => null) : null;
    let sent = 0;
    for (const m of s.botManagers) {
      const access = await staffAccessOf(m.userId);
      if (!access || !can(access, "ACC_APPROVE")) continue;
      // کسی که خودش درخواست داده، تأییدکننده‌اش نیست
      if (doc.status === "AWAITING" && doc.submittedById && doc.submittedById === m.userId) continue;
      const v = await smartDocView(docId, access).catch(() => null);
      if (!v) continue;
      const { text, markup } = summary(v);
      try {
        if (photo) await sendBotPhoto(apiConfigFor(cfg), m.chatId, photo, text, markup);
        else await sendBaleMessage(cfg, m.chatId, text, { reply_markup: markup });
        sent++;
      } catch (e) {
        console.warn("[smart-bot] notify manager:", (e as Error).message);
      }
    }
    if (sent) {
      const log = Array.isArray(doc.log) ? (doc.log as unknown[]) : [];
      await prisma.accSmartDoc.update({
        where: { id: docId },
        data: { log: [...log, { at: new Date().toISOString(), by: "سیستم", action: "اعلان در ربات بله", detail: `${why === "awaiting" ? "منتظر تأیید مدیر" : "مدرک ربات خوانده شد"}، ${faNum(sent)} مدیر` }] as Prisma.InputJsonValue },
      });
    }
    return sent;
  } catch (e) {
    console.error("[smart-bot] notify managers:", e);
    return 0;
  }
}

type View = Awaited<ReturnType<typeof import("./service").smartDocView>>;

function partyOf(v: View): string | null {
  const d = v.draft as { partyName?: string | null; orgName?: string | null } | null;
  return d?.partyName ?? d?.orgName ?? null;
}

function summary(v: View) {
  const d = v.doc;
  const kind = d.kind ? SMART_KIND_LABELS[d.kind as SmartKind] : "مدرک";
  const red = v.flags.filter((f) => f.level === "red");
  const amber = v.flags.filter((f) => f.level === "amber");
  const bankOk = v.flags.find((f) => f.field === "bank" && f.level === "green");
  const lines = [
    `📄 مدرک ${faNum(d.number)} — ${kind}`,
    d.source === "BALE" ? `فرستنده: ${[d.senderName, d.senderPhone ?? "بی شماره"].filter(Boolean).join("، ")} (ربات)` : `آپلود: ${d.createdByName}`,
    partyOf(v) ? `طرف حساب: ${partyOf(v)}` : "",
    d.total ? `مبلغ: ${formatAmount(String(d.total))} تومان` : "",
    d.submittedByName ? `تأیید حسابدار: ${d.submittedByName}` : "",
    `وضعیت: ${SMART_STATUS_LABELS[d.status as SmartStatus]}`,
    "",
    ...(bankOk ? [`✅ ${bankOk.msg}`] : []),
    ...red.slice(0, 4).map((f) => `⛔ ${f.msg}`),
    ...amber.slice(0, 5).map((f) => `⚠️ ${f.msg}`),
    red.length ? "\nموارد قرمز باید در پنل درست شوند؛ تأیید از اینجا بسته است." : "",
  ].filter((x, i, a) => x !== "" || (i > 0 && a[i - 1] !== ""));
  const open = { text: "🔗 باز کردن در پنل", url: `${SITE_URL}/admin/accounting/smart/${d.id}` };
  const canAct = !red.length && (d.status === "AWAITING" || d.status === "READY") && (v.can.approve || (d.status === "READY" && v.can.post));
  const rows: unknown[][] = [];
  if (canAct) rows.push([{ text: "✅ تأیید و ثبت", callback_data: `sa:${d.id}` }, { text: d.status === "AWAITING" ? "↩️ برگرداندن" : "🗑 رد مدرک", callback_data: `sr:${d.id}` }]);
  rows.push([open]);
  return { text: lines.join("\n").trim(), markup: { inline_keyboard: rows } };
}

// ── دکمه‌ها ──────────────────────────────────────────────────────────────

const holder = globalThis as unknown as { __smartReasons?: Map<string, { docId: string; at: number; msgId?: number }> };
const reasons = holder.__smartReasons ?? (holder.__smartReasons = new Map());

async function clearButtons(cfg: BaleConfig, chatId: number, messageId?: number) {
  if (!messageId) return;
  await callBotApi(apiConfigFor(cfg), "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
}

/** `sa:<id>` تأیید و ثبت، `sr:<id>` رد/برگرداندن (دلیل در پیام بعدی). `true` = مال تأیید مدیر بود */
export async function handleManagerCallback(cfg: BaleConfig, chatId: number, data: string, messageId?: number): Promise<boolean> {
  const m = data.match(/^s([ar]):([a-z0-9]{10,40})$/);
  if (!m) return false;
  try {
    const who = await managerOf(chatId);
    if (!who) {
      await reply(cfg, chatId, "این چت به عنوان مدیر وصل نیست یا مجوز تأیید ندارد.");
      return true;
    }
    const id = m[2];
    const doc = await prisma.accSmartDoc.findUnique({ where: { id }, select: { number: true, status: true } });
    if (!doc) {
      await reply(cfg, chatId, "مدرک پیدا نشد.");
      return true;
    }
    if (doc.status !== "AWAITING" && doc.status !== "READY") {
      await clearButtons(cfg, chatId, messageId);
      await reply(cfg, chatId, `مدرک ${faNum(doc.number)} دیگر منتظر تأیید نیست (${SMART_STATUS_LABELS[doc.status as SmartStatus]}).`);
      return true;
    }
    if (m[1] === "r") {
      reasons.set(String(chatId), { docId: id, at: Date.now(), msgId: messageId });
      await reply(cfg, chatId, `دلیل ${doc.status === "AWAITING" ? "برگرداندن" : "رد"} مدرک ${faNum(doc.number)} را بنویسید (یا «-» بی دلیل).`);
      return true;
    }
    const svc = await import("./service");
    const actor = { id: who.access.userId, name: who.access.name };
    const r = doc.status === "AWAITING" ? await svc.approveDoc(id, who.access, actor) : await svc.submitDoc(id, null, who.access, actor);
    await clearButtons(cfg, chatId, messageId);
    if (r.status === "POSTED") {
      await reply(cfg, chatId, `✅ مدرک ${faNum(doc.number)} ثبت شد: ${r.label ?? ""}`.trim(), r.resultId ? { reply_markup: { inline_keyboard: [[{ text: "🔗 دیدن سند", url: `${SITE_URL}/admin/accounting/smart/${id}` }]] } } : undefined);
    } else {
      await reply(cfg, chatId, `مدرک ${faNum(doc.number)} منتظر تأیید مدیر دیگری است.`);
    }
    return true;
  } catch (e) {
    await reply(cfg, chatId, `ثبت نشد: ${(e as Error).message ?? "خطای ناشناخته"}`);
    return true;
  }
}

/** متن مدیری که دکمه‌ی «رد» زده بود = دلیل. `true` = مصرف شد */
export async function handleManagerText(cfg: BaleConfig, chatId: number, text: string): Promise<boolean> {
  const p = reasons.get(String(chatId));
  if (!p) return false;
  reasons.delete(String(chatId));
  if (Date.now() - p.at > REASON_TTL_MS) return false;
  try {
    const who = await managerOf(chatId);
    if (!who) return false;
    const svc = await import("./service");
    const actor = { id: who.access.userId, name: who.access.name };
    const note = text.trim() === "-" ? "" : text.trim().slice(0, 300);
    const doc = await prisma.accSmartDoc.findUnique({ where: { id: p.docId }, select: { number: true, status: true } });
    if (!doc) return true;
    if (doc.status === "AWAITING") {
      await svc.returnDoc(p.docId, note || "برگشت از ربات بله", who.access, actor);
      await reply(cfg, chatId, `↩️ مدرک ${faNum(doc.number)} به حسابدار برگشت.`);
    } else if (doc.status === "READY") {
      await svc.discardDoc(p.docId, note || null, actor);
      await reply(cfg, chatId, `🗑 مدرک ${faNum(doc.number)} رد شد${note ? "" : ""}.`);
    } else {
      await reply(cfg, chatId, `مدرک ${faNum(doc.number)} دیگر منتظر تأیید نیست.`);
    }
    await clearButtons(cfg, chatId, p.msgId);
    return true;
  } catch (e) {
    await reply(cfg, chatId, `انجام نشد: ${(e as Error).message ?? "خطای ناشناخته"}`);
    return true;
  }
}
