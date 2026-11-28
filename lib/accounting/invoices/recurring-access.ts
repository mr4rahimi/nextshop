/** کدام نوع قالب/فاکتور مکرر را کاربر می‌بیند و می‌نویسد — webhesab-parity.md بخش ۳۵ */
import type { AccInvoiceType } from "@prisma/client";
import { can, type StaffAccess } from "@/lib/permissions";
import { AccError } from "../errors";
import { TEMPLATE_TYPES } from "./recurring";

export const RECUR_VIEW = ["ACC_VIEW", "ACC_SALES", "ACC_PURCHASE"];

export function writableTypes(a: StaffAccess): AccInvoiceType[] {
  return TEMPLATE_TYPES.filter((t) => can(a, t === "PURCHASE" ? "ACC_PURCHASE" : "ACC_SALES"));
}

export function visibleTypes(a: StaffAccess): AccInvoiceType[] {
  return can(a, "ACC_VIEW") ? TEMPLATE_TYPES : writableTypes(a);
}

export function assertWrite(a: StaffAccess, t: AccInvoiceType) {
  if (!writableTypes(a).includes(t)) throw new AccError("به ثبت این نوع فاکتور دسترسی ندارید", 403);
}
