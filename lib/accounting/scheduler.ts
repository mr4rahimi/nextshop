/**
 * زمان‌بند حسابداری — هر ده دقیقه، فقط در حالت داخلی.
 *
 * جدا از worker یکپارچه‌سازی و زمان‌بند کارتابل است: هر دو گیت خودشان را
 * دارند و خاموش بودنشان نباید یادآوری چک را خاموش کند. یادآوری قسط (فاز ۱۰) هم اینجاست.
 */

import { getAccMode } from "./settings";
import { runChequeReminders, runInstallmentReminders } from "./cash/reminders";
import { runAutoRecurring } from "./invoices/recurring";

let started = false;
const TICK_MS = 10 * 60_000;
const BOOT_DELAY_MS = 30_000;

async function tick() {
  try {
    if ((await getAccMode()) !== "INTERNAL") return;
    const r = await runChequeReminders();
    if (r.notified + r.tasks > 0) console.log(`[acc-cheque] یادآوری سررسید: ${r.notified} اعلان، ${r.tasks} کار پیگیری`);
    const i = await runInstallmentReminders();
    if (i.notified > 0) console.log(`[acc-installment] یادآوری سررسید قسط: ${i.notified} اعلان`);
    // فاکتور مکرر خودکار (webhesab-parity.md بخش ۳۵)
    const f = await runAutoRecurring();
    if (f.invoices + f.failed > 0) console.log(`[acc-recurring] فاکتور مکرر: ${f.invoices} فاکتور، ${f.failed} ناموفق`);
  } catch (e) {
    console.error("[acc-scheduler] چرخه ناموفق:", e);
  }
}

export function startAccountingScheduler(): void {
  if (started || typeof window !== "undefined") return;
  started = true;
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), TICK_MS);
  }, BOOT_DELAY_MS);
}
