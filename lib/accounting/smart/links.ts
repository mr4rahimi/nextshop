/**
 * آدرس صفحه‌ی سند نهایی هر مدرک ثبت هوشمند — صف، صفحه‌ی بازبینی و پیام ربات همه از همین می‌سازند
 * تا کاربر برای پیدا کردن فاکتور، دریافت یا تطبیقی که ساخته شد نگردد. بی Prisma.
 */

export const RESULT_TYPE_LABELS: Record<string, string> = {
  AccInvoice: "فاکتور خرید",
  AccMoneyDoc: "سند دریافت/پرداخت",
  AccBankRecon: "تطبیق بانکی",
};

export function resultHref(type: string | null | undefined, id: string | null | undefined): string | null {
  if (!type || !id) return null;
  if (type === "AccInvoice") return `/admin/accounting/invoices/${id}`;
  if (type === "AccMoneyDoc") return `/admin/accounting/money/${id}`;
  if (type === "AccBankRecon") return `/admin/accounting/treasury/reconcile/${id}`;
  return null;
}

export const partyHref = (id: string) => `/admin/accounting/parties/${id}`;
export const chequeHref = (id: string) => `/admin/accounting/cheques/${id}`;
export const orgHref = (id: string) => `/admin/accounting/installment-orgs/${id}`;
export const smartDocHref = (id: string) => `/admin/accounting/smart/${id}`;
