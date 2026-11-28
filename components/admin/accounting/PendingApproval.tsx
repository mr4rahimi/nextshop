"use client";

/** نوار «درخواست منتظر تأیید نفر دوم» بالای سند، فاکتور یا دریافت/پرداخت — webhesab-parity.md بخش ۳۴.۸ */

import Link from "next/link";
import { Clock } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum } from "@/lib/accounting/money";

const LABEL: Record<string, string> = {
  VOID_VOUCHER: "ابطال",
  REVERSE_VOUCHER: "سند معکوس",
  VOID_INVOICE: "ابطال",
  VOID_MONEY: "ابطال",
};

export interface PendingInfo {
  id: string;
  number: number;
  kind: string;
  requestedByName: string;
  requestedAt: string;
  reason: string | null;
}

export default function PendingApproval({ p, sent }: { p?: PendingInfo | null; sent?: number | null }) {
  if (!p && !sent) return null;
  return (
    <Link
      href="/admin/accounting/approvals"
      className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 print:hidden"
    >
      <Clock className="h-5 w-5 shrink-0" aria-hidden />
      <span className="leading-7">
        {p ? (
          <>
            درخواست {LABEL[p.kind] ?? "تغییر"} ({faNum(p.number)}) از {p.requestedByName} — {formatJalali(new Date(p.requestedAt))} — منتظر تأیید نفر دوم است
            {p.reason && <span className="block text-xs opacity-80">دلیل: {p.reason}</span>}
          </>
        ) : (
          <>درخواست {faNum(sent!)} برای تأیید نفر دوم فرستاده شد؛ تا تأیید نشود اجرا نمی‌شود.</>
        )}
      </span>
    </Link>
  );
}
