/**
 * سقف تخفیف صندوقدار و رمز تأیید مدیر صندوق — docs/plans/webhesab-parity.md بخش ۳۴.۸.
 *
 * تخفیف دستی = جمع تخفیف ردیف‌ها + تخفیف فاکتوری که صندوقدار زد (کد تخفیف، تخفیف سطح کارت و گرد کردن نه).
 * پایه = Σ تعداد × قیمت ردیف‌های فروش. بیش از `AccSettings.posDiscountCapBp` و صندوقدار بی `ACC_POS_MANAGE`
 * ← خطای `DISCOUNT_CAP: …` (رابط پنجره‌ی رمز را باز می‌کند) یا با رمز درست، نام مدیر روی رسید می‌نشیند.
 *
 * رمز: هر کاربر با `ACC_POS_MANAGE` رمز ۴ تا ۸ رقمی خودش را در «صندوق فروشگاه» می‌گذارد (ورودها پیامکی‌اند و
 * رمز عبور ندارند). در پنجره‌ی صندوق مدیر نامش را انتخاب می‌کند و رمز خودش را می‌زند — رمزها لازم نیست یکتا باشند و
 * هیچ پیامی رمز کس دیگری را لو نمی‌دهد. مدیری که دیگر مجوز ندارد پذیرفته نمی‌شود.
 */

import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, staffAccessOf, type StaffAccess } from "@/lib/permissions";
import { AccError } from "../errors";
import { faNum, toLatinDigits } from "../money";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const cleanPin = (pin: unknown) => toLatinDigits(String(pin ?? "")).replace(/\s/g, "");

/** همان پیش‌شرطی که خطای سقف را می‌سازد — برای آزمون و رابط */
export function discountOverCap(lines: { qty: number; unitPrice: bigint; discount?: bigint }[], invoiceDiscount: bigint, capBp: number) {
  const base = lines.reduce((s, l) => s + BigInt(l.qty) * l.unitPrice, 0n);
  const manual = lines.reduce((s, l) => s + (l.discount ?? 0n), 0n) + invoiceDiscount;
  const pctX100 = base > 0n ? Number((manual * 10000n) / base) : 0;
  return { base, manual, pctX100, over: capBp > 0 && base > 0n && manual * 10000n > base * BigInt(capBp) };
}

async function findApprover(db: Db, userId: string, pin: string): Promise<{ userId: string; name: string } | null> {
  const a = userId ? await db.accPosApprover.findUnique({ where: { userId } }) : null;
  if (!a || !(await bcrypt.compare(pin, a.pinHash))) return null;
  const access = await staffAccessOf(a.userId);
  return access && can(access, "ACC_POS_MANAGE") ? { userId: a.userId, name: access.name } : null;
}

/** مدیرانی که رمز تأیید دارند — فهرست پنجره‌ی صندوق */
export async function approverList(db: Db) {
  const all = await db.accPosApprover.findMany({ orderBy: { name: "asc" }, select: { userId: true, name: true } });
  return all;
}

/**
 * داخل `createTicket`: نام مدیری که تأیید کرد، یا null وقتی لازم نبود. `quote` (برآورد) هیچ‌وقت خطا نمی‌دهد.
 */
export async function checkDiscountCap(
  tx: Tx,
  lines: { qty: number; unitPrice: bigint; discount?: bigint }[],
  invoiceDiscount: bigint,
  opts: { manage: boolean; quote?: boolean; approval?: { userId?: string | null; pin?: string | null } | null },
): Promise<string | null> {
  if (opts.manage || opts.quote || !lines.length) return null;
  const s = await tx.accSettings.findUnique({ where: { id: "singleton" }, select: { posDiscountCapBp: true } });
  const cap = s?.posDiscountCapBp ?? 0;
  const r = discountOverCap(lines, invoiceDiscount, cap);
  if (!r.over) return null;
  const pct = `${faNum((r.pctX100 / 100).toFixed(r.pctX100 % 100 ? 1 : 0))}٪`;
  const pin = cleanPin(opts.approval?.pin);
  if (!pin) throw new AccError(`DISCOUNT_CAP: تخفیف ${pct} از سقف ${faNum(cap / 100)}٪ صندوقدار بیشتر است؛ مدیر صندوق رمز تأیید را بزند`, 403);
  const who = await findApprover(tx, String(opts.approval?.userId ?? ""), pin);
  if (!who) throw new AccError("DISCOUNT_CAP: رمز تأیید مدیر درست نیست", 403);
  return who.name;
}

export async function approverStatus(db: Db, access: StaffAccess) {
  const [mine, cap] = await Promise.all([
    db.accPosApprover.findUnique({ where: { userId: access.userId }, select: { updatedAt: true } }),
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { posDiscountCapBp: true } }),
  ]);
  return { hasPin: !!mine, updatedAt: mine?.updatedAt ?? null, capBp: cap?.posDiscountCapBp ?? 0, canSet: can(access, "ACC_POS_MANAGE") };
}

export async function setApproverPin(tx: Tx, access: StaffAccess, pinRaw: unknown) {
  if (!can(access, "ACC_POS_MANAGE")) throw new AccError("رمز تأیید فقط برای مدیر صندوق است", 403);
  const pin = cleanPin(pinRaw);
  if (!pin) {
    await tx.accPosApprover.deleteMany({ where: { userId: access.userId } });
    return;
  }
  if (!/^\d{4,8}$/.test(pin)) throw new AccError("رمز تأیید ۴ تا ۸ رقم است");
  if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) throw new AccError("رمز ساده است (تکراری یا پشت‌سرهم)؛ رمز دیگری بگذارید");
  const pinHash = await bcrypt.hash(pin, 10);
  await tx.accPosApprover.upsert({ where: { userId: access.userId }, create: { userId: access.userId, name: access.name, pinHash }, update: { name: access.name, pinHash } });
}
