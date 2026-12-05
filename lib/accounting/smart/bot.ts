/**
 * دریافت مدرک از ربات بله — docs/plans/smart-entry.md «ربات بله».
 *
 * فروشنده فاکتور، مشتری رسید واریز یا عکس چک را در همان ربات باشگاه (یک توکن، یک وب‌هوک) می‌فرستد؛
 * مدرک با `source = BALE` در صف ثبت هوشمند می‌نشیند و همان چرخه‌ی خواندن ← بازبینی ← تأیید را می‌رود.
 *
 * - فرستنده با شماره‌ی موبایل شناخته می‌شود (دکمه‌ی «ارسال شماره» یا عضویت قبلی باشگاه)؛ شماره به تطبیق
 *   طرف حساب کمک می‌کند (`senderHint`) ولی عضویت باشگاه نمی‌سازد.
 * - عکس‌های یک آلبوم (`media_group_id`) یک مدرک‌اند؛ خواندن چند ثانیه صبر می‌کند تا همه برسند.
 * - PDF را مرورگر صف ثبت هوشمند به عکس صفحه تبدیل می‌کند (`needsPages`) — سرور ابزار رسم PDF ندارد.
 *
 * ⚠️ هیچ تابعی اینجا throw نمی‌کند (وب‌هوک بله). ⚠️ مدرک ربات از بیرون آمده: با `botManager` همیشه تأیید
 *    مدیر می‌خواهد و رسید و چکش هشدار «پول را در حساب ببینید» دارد.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiConfigFor, sendBaleMessage, type BaleConfig } from "@/lib/club/channels/bale";
import { contactKeyboard, downloadBotFile, type BotMessage } from "@/lib/club/channels/botapi";
import { normalizePhone } from "@/lib/club/phone";
import { addAttachment } from "../attachments";
import type { Actor } from "../ledger/post";
import { faNum } from "../money";
import { lowResPages } from "./cross";
import { isImageName, isPdfName, isSheetName, MAX_PAGES, savePage, sha256, sheetText, type PageRef } from "./files";
import type { Extracted } from "./read";
import { normalizeSmartSettings, type SmartSettings } from "./settings";

const MAX_BYTES = 10 * 1024 * 1024;
/** صبر پیش از خواندن آلبوم تا همه‌ی عکس‌ها برسند */
const ALBUM_WAIT_MS = 8_000;

async function settings(): Promise<SmartSettings> {
  const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { smartEntry: true } });
  return normalizeSmartSettings(acc?.smartEntry);
}

export async function smartBotEnabled(): Promise<boolean> {
  return (await settings()).botEnabled;
}

/** شماره‌ی فرستنده: از مدرک‌های قبلی همین چت یا عضویت باشگاه در همین ربات */
async function knownPhone(chatId: string): Promise<string | null> {
  const prev = await prisma.accSmartDoc.findFirst({ where: { senderChatId: chatId, senderPhone: { not: null } }, orderBy: { createdAt: "desc" }, select: { senderPhone: true } });
  if (prev?.senderPhone) return prev.senderPhone;
  const id = await prisma.clubChannelIdentity.findUnique({ where: { channel_externalId: { channel: "BALE", externalId: chatId } }, select: { profileId: true } });
  if (!id) return null;
  const p = await prisma.clubProfile.findUnique({ where: { id: id.profileId }, select: { user: { select: { phone: true } } } });
  return p?.user.phone ?? null;
}

function senderName(msg: BotMessage): string | null {
  const n = [msg.from?.first_name ?? msg.chat.first_name, msg.from?.last_name ?? msg.chat.last_name].filter(Boolean).join(" ").trim();
  return n.slice(0, 120) || null;
}

/** فایل پیام: بزرگ‌ترین اندازه‌ی عکس یا سند (عکس، PDF، اکسل) */
function fileOf(msg: BotMessage): { fileId: string; name: string; size: number | null; mime: string } | null {
  if (msg.photo?.length) {
    const p = [...msg.photo].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return { fileId: p.file_id, name: `bale-${msg.message_id}.jpg`, size: p.file_size ?? null, mime: "image/jpeg" };
  }
  if (msg.document) {
    const d = msg.document;
    let name = (d.file_name ?? "").trim() || `bale-${msg.message_id}`;
    if (!/\.\w{2,5}$/.test(name)) {
      const ext = d.mime_type === "application/pdf" ? "pdf" : d.mime_type?.startsWith("image/") ? d.mime_type.split("/")[1] : "";
      if (ext) name = `${name}.${ext}`;
    }
    return { fileId: d.file_id, name, size: d.file_size ?? null, mime: d.mime_type ?? "application/octet-stream" };
  }
  return null;
}

export const hasBotFile = (msg: BotMessage) => !!(msg.photo?.length || msg.document);

const reply = (cfg: BaleConfig, chatId: number, text: string, extra?: Record<string, unknown>) => sendBaleMessage(cfg, chatId, text, extra).catch(() => {});

export const BOT_LOW_RES_TIP = "از نزدیک‌تر و فقط از جدول عکس بگیرید، یا عکس را «به‌صورت فایل» (سند) بفرستید تا فشرده نشود";

export const BOT_DOC_HELP =
  "📄 ارسال فاکتور یا رسید\n\nعکس یا فایل PDF فاکتور، رسید واریز، عکس چک یا قبض را همین‌جا بفرستید (هر مدرک یک پیام؛ صفحه‌های یک فاکتور را با هم به صورت آلبوم بفرستید).\nاگر توضیحی دارید زیر عکس بنویسید.\nبرای خواندن دقیق‌تر، عکس فاکتور را «به‌صورت فایل» بفرستید یا از نزدیک فقط از جدول عکس بگیرید.\n\nپس از بررسی و ثبت، همین‌جا خبرتان می‌کنیم.";

/**
 * پیام عکس/فایل. `true` = رسیدگی شد (پاسخ داده شد)؛ `false` = ثبت هوشمند ربات خاموش است.
 */
export async function handleSmartBotFile(cfg: BaleConfig, msg: BotMessage): Promise<boolean> {
  const chatId = msg.chat.id;
  const chat = String(chatId);
  try {
    const s = await settings();
    if (!s.botEnabled) return false;
    const f = fileOf(msg);
    if (!f) return false;
    if (!isImageName(f.name) && !isPdfName(f.name) && !isSheetName(f.name)) {
      await reply(cfg, chatId, "فقط عکس، PDF یا اکسل (xlsx/csv) پذیرفته می‌شود.");
      return true;
    }
    if (f.size && f.size > MAX_BYTES) {
      await reply(cfg, chatId, "حجم فایل بیش از ۱۰ مگابایت است؛ فایل کوچک‌تری بفرستید.");
      return true;
    }
    const since = new Date(Date.now() - 86_400_000);
    const today = await prisma.accSmartDoc.count({ where: { senderChatId: chat, createdAt: { gte: since } } });
    if (today >= s.botDailyLimit) {
      await reply(cfg, chatId, "امروز بیش از حد مجاز مدرک فرستاده‌اید؛ لطفاً فردا ادامه دهید یا با ما تماس بگیرید.");
      return true;
    }

    const bytes = await downloadBotFile(apiConfigFor(cfg), f.fileId, MAX_BYTES).catch(() => null);
    if (!bytes) {
      await reply(cfg, chatId, "فایل دریافت نشد؛ لطفاً دوباره بفرستید.");
      return true;
    }
    const phone = await knownPhone(chat);
    const name = senderName(msg);
    const actor: Actor = { id: null, name: `ربات بله${name ? ` — ${name}` : ""}` };
    const caption = msg.caption?.trim().slice(0, 500) || null;
    const file = { name: f.name, size: bytes.length, type: f.mime, bytes };

    const out = await prisma.$transaction(async (tx) => {
      // عکس بعدی همان آلبوم ← صفحه‌ی تازه‌ی همان مدرک (قفل تا دو وب‌هوک همزمان دو مدرک نسازند)
      if (msg.media_group_id) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`smart-album:${msg.media_group_id}`}))`;
        const same = await tx.accSmartDoc.findFirst({ where: { mediaGroup: msg.media_group_id, senderChatId: chat }, select: { id: true, number: true, status: true, pages: true, note: true } });
        if (same && same.status === "QUEUED" && isImageName(f.name)) {
          const pages = (Array.isArray(same.pages) ? (same.pages as unknown as PageRef[]) : []);
          if (pages.length >= MAX_PAGES) return { id: same.id, number: same.number, fresh: false, pdf: false, lowRes: false };
          await addAttachment(tx, "AccSmartDoc", same.id, file, null, actor);
          const page = await savePage(same.id, pages.length, bytes);
          await tx.accSmartDoc.update({
            where: { id: same.id },
            data: { pages: [...pages, page] as unknown as Prisma.InputJsonValue, ...(caption && !same.note ? { note: caption } : {}) },
          });
          return { id: same.id, number: same.number, fresh: false, pdf: false, lowRes: false };
        }
      }
      const pdf = isPdfName(f.name);
      const doc = await tx.accSmartDoc.create({
        data: {
          title: (caption || `${name ?? "ربات بله"} — ${f.name}`).slice(0, 200),
          note: caption,
          fileHash: sha256(bytes),
          sourceText: isSheetName(f.name) ? sheetText(f.name, bytes).slice(0, 60_000) : null,
          source: "BALE",
          senderChatId: chat,
          senderPhone: phone,
          senderName: name,
          mediaGroup: msg.media_group_id ?? null,
          needsPages: pdf,
          createdByName: actor.name,
          log: [{ at: new Date().toISOString(), by: actor.name, action: "دریافت از ربات بله", detail: [f.name, phone].filter(Boolean).join("، ") }],
        },
      });
      await addAttachment(tx, "AccSmartDoc", doc.id, file, null, actor);
      let lowRes = false;
      if (isImageName(f.name)) {
        const page = await savePage(doc.id, 0, bytes);
        lowRes = lowResPages([page]).length > 0;
        await tx.accSmartDoc.update({ where: { id: doc.id }, data: { pages: [page] as unknown as Prisma.InputJsonValue } });
      }
      return { id: doc.id, number: doc.number, fresh: true, pdf, lowRes };
    }, { timeout: 60_000 });

    if (!out.pdf) {
      // ⚠️ ایمپورت پویا: service ← bot-notify، و bot ← service؛ چرخه‌ی ایستا نسازیم
      const { enqueueRead } = await import("./service");
      if (msg.media_group_id) setTimeout(() => void enqueueRead(out.id), ALBUM_WAIT_MS);
      else void enqueueRead(out.id);
    }
    if (out.fresh) {
      const lines = [`✅ مدرک شما با شماره‌ی پیگیری ${faNum(out.number)} دریافت شد.`, "پس از بررسی ثبت می‌شود و همین‌جا خبرتان می‌کنیم."];
      // عکسِ «عکس» در پیام‌رسان فشرده می‌شود (۱۲۸۰ پیکسل) و رقم‌های ریز جدول خوانا نمی‌ماند
      if (out.lowRes) lines.push("", `⚠️ عکس کم‌کیفیت رسید و ممکن است رقم‌هایش درست خوانده نشود. اگر می‌شود همین مدرک را دوباره بفرستید: ${BOT_LOW_RES_TIP}.`);
      if (!phone) {
        lines.push("", "برای اینکه بدانیم این مدرک از طرف کیست، لطفاً شماره‌ی موبایلتان را با دکمه‌ی پایین بفرستید.");
        await reply(cfg, chatId, lines.join("\n"), { reply_markup: contactKeyboard("ارسال شماره موبایل") });
      } else {
        await reply(cfg, chatId, lines.join("\n"));
      }
    }
    return true;
  } catch (e) {
    console.error("[smart-bot] file:", e);
    await reply(cfg, chatId, "مدرک ثبت نشد؛ لطفاً چند دقیقه‌ی دیگر دوباره بفرستید.");
    return true;
  }
}

/**
 * شماره‌ای که فرستنده‌ی مدرک داد. `true` = مال ثبت هوشمند بود (فرستنده مدرک بی‌شماره دارد) و
 * عضویت باشگاه ساخته نشد؛ `false` = جریان عادی باشگاه.
 */
export async function handleSmartBotContact(cfg: BaleConfig, chatId: number, contact: { phone_number: string; user_id?: number }): Promise<boolean> {
  const chat = String(chatId);
  try {
    const pending = await prisma.accSmartDoc.findMany({ where: { senderChatId: chat, senderPhone: null, source: "BALE" }, select: { id: true, status: true, kind: true, partyId: true } });
    if (!pending.length) return false;
    if (contact.user_id && contact.user_id !== chatId) {
      await reply(cfg, chatId, "لطفاً شماره‌ی خودتان را با دکمه‌ی «ارسال شماره موبایل» بفرستید، نه مخاطب دیگری.");
      return true;
    }
    const phone = normalizePhone(contact.phone_number);
    if (!phone) {
      await reply(cfg, chatId, "شماره‌ی دریافتی معتبر نبود. دوباره تلاش کنید.");
      return true;
    }
    await prisma.accSmartDoc.updateMany({ where: { senderChatId: chat, senderPhone: null }, data: { senderPhone: phone } });
    // مدرک‌هایی که پیش از شماره خوانده شده و طرف حسابشان پیدا نشد: با شماره دوباره ساخته شوند
    const { changeKind } = await import("./service");
    for (const d of pending) {
      if (d.status === "READY" && !d.partyId && d.kind && d.kind !== "OTHER") {
        await changeKind(d.id, d.kind as never, { id: null, name: "ربات بله" }).catch(() => {});
      }
    }
    await reply(cfg, chatId, "سپاس؛ شماره‌ی شما ثبت شد ✅\nمدرک بعدی را هر وقت خواستید همین‌جا بفرستید.", { reply_markup: { remove_keyboard: true } });
    return true;
  } catch (e) {
    console.error("[smart-bot] contact:", e);
    return false;
  }
}

/**
 * شماره‌ی فرستنده‌ی ربات به خروجی مدل افزوده می‌شود تا همان تطبیق عادی (تلفن فروشنده، موبایل واریزکننده)
 * طرف حساب را پیدا کند. روی کاغذ چیزی عوض نمی‌شود؛ فقط کمک تطبیق است.
 */
export function withSenderHint(x: Extracted | null, kind: string, phone: string | null): Extracted | null {
  if (!x || !phone) return x;
  const y: Extracted = { ...x, seller: { ...x.seller } };
  if (kind === "PURCHASE_INVOICE" || kind === "EXPENSE") y.seller.phone = [x.seller.phone, phone].filter(Boolean).join(" ");
  if ((kind === "RECEIPT" || kind === "CHEQUE") && x.receipt && !x.receipt.payerMobile) y.receipt = { ...x.receipt, payerMobile: phone };
  if ((kind === "RECEIPT" || kind === "CHEQUE") && !x.receipt) {
    y.receipt = { payerName: null, payerCard: null, payerMobile: phone, destCard: null, destAccount: null, bankName: null, time: null, method: null, payeeName: null };
  }
  return y;
}
