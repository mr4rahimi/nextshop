/**
 * خبر دادن به فرستنده‌ی مدرک در ربات بله — docs/plans/smart-entry.md «ربات بله».
 * جدا از `bot.ts` تا `service.ts` بی وابستگی چرخشی صدایش بزند. هرگز throw نمی‌کند: ثبت سند نباید
 * به خاطر پیام ربات بشکند.
 */

import { prisma } from "@/lib/prisma";
import { loadBaleConfig, sendBaleMessage } from "@/lib/club/channels/bale";
import { faNum, formatAmount } from "../money";
import { normalizeSmartSettings } from "./settings";

export async function notifyBotSender(docId: string, what: "posted" | "discarded"): Promise<void> {
  try {
    const doc = await prisma.accSmartDoc.findUnique({ where: { id: docId }, select: { number: true, source: true, senderChatId: true, total: true, rejectNote: true, kind: true } });
    if (!doc || doc.source !== "BALE" || !doc.senderChatId) return;
    const acc = await prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { smartEntry: true } });
    if (!normalizeSmartSettings(acc?.smartEntry).botNotify) return;
    const cfg = await loadBaleConfig();
    if (!cfg) return;
    const amount = doc.total ? ` به مبلغ ${formatAmount(doc.total)} تومان` : "";
    const text =
      what === "posted"
        ? `✅ مدرک شماره‌ی ${faNum(doc.number)}${amount} بررسی و ثبت شد. سپاس.`
        : `مدرک شماره‌ی ${faNum(doc.number)} ثبت نشد.${doc.rejectNote ? `\nدلیل: ${doc.rejectNote}` : ""}\nاگر فکر می‌کنید اشتباهی شده، با ما تماس بگیرید.`;
    await sendBaleMessage(cfg, doc.senderChatId, text);
  } catch (e) {
    console.warn("[smart-bot] notify:", (e as Error).message);
  }
}
