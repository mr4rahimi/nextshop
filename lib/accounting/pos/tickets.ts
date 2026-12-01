/**
 * رسید صندوق: فروش، مرجوعی یا تعویض — docs/plans/inventory-items.md بخش ۱۳.
 *
 * هر رسید در یک تراکنش:
 *   مرجوعی ← فاکتور «برگشت از فروش» (با رسید: همان ردیف‌ها و همان مبلغ فاکتور مرجع)
 *   فروش   ← فاکتور فروش صادرشده
 *   پول    ← «دریافت» تخصیص‌یافته به فاکتور فروش، و سند «پس دادن» (منبع `POS`):
 *            بدهکار طلب از شخص، بستانکار صندوق نقد/کارتخوان همین پیشخوان
 *
 * تعویض (مرجوعی + خرید): بخش مشترک (`internal = min(فروش، مرجوعی)`) از صندوق نقد
 * می‌گذرد — در دریافت به‌عنوان نقد می‌آید و در سند پس دادن بیرون می‌رود؛ خالصش صفر
 * است و هر دو فاکتور تسویه می‌مانند. مشتری فقط مابه‌التفاوت را می‌دهد یا می‌گیرد.
 *
 * ⚠️ مبالغ رسید (`cash`، `card`، `credit`) نگاه مشتری است: + یعنی داد، − یعنی گرفت.
 * ⚠️ ابطال رسید نداریم؛ اشتباه با مرجوعی جبران می‌شود. فاکتوری که از صفحه‌ی فاکتور
 *    باطل شود، رسیدش در گزارش صندوق می‌ماند (تله‌ی بخش ۱۳).
 */

import { checkDiscountCap } from "./discount-cap";
import type { AccInvoice, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "../errors";
import { assertPostable } from "../ledger/fiscal-year";
import { postVoucher, type Actor, type LineInput } from "../ledger/post";
import { nextNumber } from "../ledger/sequence";
import { INVOICE_SOURCE, saveInvoice, returnedQty, type InvoiceLineInput } from "../invoices/service";
import { calcInvoice, CalcError, divRound } from "../invoices/calc";
import { createMoneyDoc, type MoneyItemInput } from "../cash/docs";
import { walkInParty } from "../parties";
import { TREASURY_ACCOUNT_KEY } from "../treasury";
import { todayKey } from "../dates";
import { faNum, formatAmount } from "../money";
import { posItems } from "./setup";
import { posClubOf } from "./club";
import { addPoints, availableFrom, creditSettings, expiryFrom, ledgerState, lockProfile } from "@/lib/club/credit";
import { chargeBase, earnPoints, pointsToToman, proportional, tomanToPoints } from "@/lib/club/credit-calc";
import { validatePosCoupon } from "@/lib/club/coupons";
import { restoreGifts, spendGifts } from "../gift-cards";
import { createContract, prepareOrgSale } from "../org-installments";
import { contractOpen, reduceContract } from "../org-adjust";
import { CLUB_KEY, clubLiabilityOn, ensureClubAccount, postClubLiability } from "../club-liability";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export const TICKET_BARCODE_PREFIX = "POS";

export interface TicketInput {
  terminalId: string;
  sellerId?: string | null;
  partyId?: string | null;
  sale: { productId: string; qty: number; unitPrice: bigint; discount: bigint; serials?: string[] }[];
  invoiceDiscount: bigint;
  /** مرجوعی — با رسید: `invoiceId` + `refLineId`ها؛ بی‌رسید (مدیر): `productId`ها */
  ret: { invoiceId: string | null; lines: { refLineId?: string | null; productId?: string | null; qty: number; serials?: string[] }[]; reason?: string | null } | null;
  /**
   * مبلغ‌های مثبت در جهت مابه‌التفاوت: مشتری می‌دهد، یا (مرجوعی بیشتر) پس می‌گیرد.
   * `cash: "rest"` = باقیِ بعد از کارت — صندوق مبلغ دقیق مرجوعی را پیش از ثبت نمی‌داند
   * (سهم تخفیف هر ردیف گرد می‌شود)، پس رابط همیشه همین را می‌فرستد مگر نسیه باشد.
   */
  pay: {
    cash: bigint | "rest";
    card: bigint;
    /** کارتخوانی که کشیده شد؛ خالی = پیش‌فرض صندوق */
    cardTreasuryId?: string | null;
    /** کارت به کارت مشتری (فقط دریافت) */
    transfer?: bigint;
    transferTreasuryId?: string | null;
    /** شماره‌ی پیگیری یا چهار رقم آخر کارت */
    transferRef?: string | null;
    /** اقساط سازمانی (docs/plans/org-installments.md): سهم اقساطی و سازمان */
    org?: { orgId: string; amount: bigint; months?: number | null; employeeCode?: string | null; letterNo?: string | null; pending?: boolean } | null;
  };
  tendered?: bigint | null;
  overrideCredit?: boolean;
  /** تومانی که از اعتبار کارت اشتراک خرج می‌شود (فقط وقتی مشتری چیزی می‌دهد) */
  clubSpend?: bigint;
  /** کد تخفیف (webhesab-parity.md بخش ۲۶) — مبلغش را فقط سرور حساب می‌کند */
  couponCode?: string | null;
  /** بن کارت‌های فروشگاه و مبلغ خرج از هر کدام (بخش ۲۷) */
  gifts?: { number: string; amount: bigint }[];
  /** تخفیف بالای سقف صندوقدار: مدیر صندوق و رمز تأییدش (بخش ۳۴.۸) */
  discountApproval?: { userId?: string | null; pin?: string | null } | null;
}

export interface TicketPerms {
  /** تغییر قیمت، مرجوعی بی‌رسید */
  manage: boolean;
  /** فقط برآورد (`quoteTicket`) — سریال‌ها هنوز انتخاب نشده‌اند */
  quote?: boolean;
}

export async function createTicket(tx: Tx, input: TicketInput, perms: TicketPerms, actor: Actor) {
  const terminal = await tx.accPosTerminal.findUnique({ where: { id: input.terminalId } });
  if (!terminal || !terminal.isActive) throw new AccError("صندوق پیدا نشد یا غیرفعال است", 404);
  const shift = await tx.accPosShift.findFirst({ where: { terminalId: terminal.id, status: "OPEN" } });
  if (!shift) throw new AccError("این صندوق باز نیست؛ اول «باز کردن صندوق» را بزنید", 409);

  // ── فروشنده — وقتی فروشنده تعریف شده، انتخابش لازم است ──
  let seller: { id: string; name: string } | null = null;
  if (input.sellerId) {
    seller = await tx.accPosSeller.findFirst({ where: { id: input.sellerId, isActive: true }, select: { id: true, name: true } });
    if (!seller) throw new AccError("فروشنده پیدا نشد یا غیرفعال است");
  } else if (await tx.accPosSeller.count({ where: { isActive: true } })) {
    throw new AccError("فروشنده را انتخاب کنید");
  }

  const date = todayKey();
  const year = await assertPostable(tx, date);
  const settings = await tx.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true, vatRateBp: true } });
  if (!input.sale.length && !input.ret?.lines.length) throw new AccError("سبد خالی است");

  // ── قیمت‌ها از سرور ──
  const ids = [...input.sale.map((l) => l.productId), ...(input.ret?.lines.map((l) => l.productId).filter((x): x is string => !!x) ?? [])];
  const items = await posItems(ids, terminal.warehouseId, tx);
  const vatOf = new Map(
    (await tx.accProductCost.findMany({ where: { productId: { in: ids } }, select: { productId: true, vatRateBp: true } })).map((c) => [c.productId, c.vatRateBp]),
  );
  const vat = (id: string) => (settings?.vatEnabled ? vatOf.get(id) ?? settings.vatRateBp : 0);

  const saleLines: InvoiceLineInput[] = input.sale.map((l, i) => {
    const at = `ردیف ${faNum(i + 1)}`;
    const it = items.get(l.productId);
    if (!it) throw new AccError(`${at}: کالا پیدا نشد`);
    if (!Number.isInteger(l.qty) || l.qty <= 0 || l.qty > 10_000) throw new AccError(`${at}: تعداد نامعتبر است`);
    if (l.unitPrice <= 0n) throw new AccError(`${at}: «${it.title}» قیمت ندارد؛ قیمت را بنویسید`);
    if (!perms.manage && it.price > 0n && l.unitPrice !== it.price) throw new AccError(`${at}: تغییر قیمت «${it.title}» مجوز مدیر صندوق می‌خواهد؛ به‌جایش تخفیف بدهید`);
    if (l.discount < 0n) throw new AccError(`${at}: تخفیف منفی نمی‌شود`);
    return { productId: l.productId, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, vatRateBp: vat(l.productId), serials: l.serials ?? [] };
  });

  // ── مرجوعی ──
  let ref: (AccInvoice & { lines: { id: string; qty: number }[] }) | null = null;
  let retLines: InvoiceLineInput[] = [];
  if (input.ret?.lines.length) {
    if (input.ret.invoiceId) {
      ref = await tx.accInvoice.findUnique({ where: { id: input.ret.invoiceId }, include: { lines: { select: { id: true, qty: true } } } });
      if (!ref || ref.type !== "SALES" || ref.status !== "ISSUED") throw new AccError("رسید یا فاکتور فروش مرجوعی پیدا نشد");
      retLines = input.ret.lines.map((l, i) => {
        if (!l.refLineId) throw new AccError(`مرجوعی ردیف ${faNum(i + 1)}: ردیف رسید را انتخاب کنید`);
        return { refLineId: l.refLineId, qty: l.qty, unitPrice: 0n, serials: l.serials ?? [] }; // مبلغ از ردیف مرجع می‌آید
      });
    } else {
      if (!perms.manage) throw new AccError("مرجوعی بی‌رسید مجوز مدیر صندوق می‌خواهد");
      retLines = input.ret.lines.map((l, i) => {
        const it = l.productId ? items.get(l.productId) : null;
        if (!it) throw new AccError(`مرجوعی ردیف ${faNum(i + 1)}: کالا پیدا نشد`);
        if (it.price <= 0n) throw new AccError(`مرجوعی «${it.title}»: کالا قیمت ندارد`);
        return { productId: it.id, qty: l.qty, unitPrice: it.price, vatRateBp: vat(it.id), serials: l.serials ?? [] };
      });
    }
  }

  // ── طرف حساب: مرجوعی با رسید همیشه به نام خریدار همان رسید ──
  const party = ref
    ? await tx.accParty.findUniqueOrThrow({ where: { id: ref.partyId } })
    : input.partyId
      ? await tx.accParty.findUnique({ where: { id: input.partyId } })
      : await walkInParty(tx);
  if (!party) throw new AccError("مشتری پیدا نشد");
  const walkIn = party.platformCode === "walk-in";

  // ── کارت اشتراک (بخش ۲۳ هم‌ترازی) ──
  const cs = await creditSettings(tx);
  const club = cs.posEnabled && !walkIn ? await posClubOf(tx, party) : null;
  if (club) await lockProfile(tx, club.profileId);
  const clubSpend = input.clubSpend ?? 0n;
  if (clubSpend < 0n) throw new AccError("مبلغ کارت اشتراک منفی نمی‌شود");
  if (clubSpend > 0n && !club) throw new AccError("این مشتری کارت اشتراک فعال ندارد");

  // ── گرد کردن جمع فروش به پایین — اختلاف تخفیف فاکتور می‌شود ──
  let invoiceDiscount = input.invoiceDiscount;
  if (invoiceDiscount < 0n) throw new AccError("تخفیف منفی نمی‌شود");
  const preTotal = (disc: bigint) => {
    try {
      return calcInvoice({ lines: saleLines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, vatRateBp: l.vatRateBp })), invoiceDiscount: disc, additions: 0n, pricesIncludeVat: true }).total;
    } catch (e) {
      if (e instanceof CalcError) throw new AccError(e.message);
      throw e;
    }
  };

  // ── سقف تخفیف دستی صندوقدار (بخش ۳۴.۸) — پیش از کد تخفیف و تخفیف سطح ──
  const discountApprovedByName = await checkDiscountCap(tx, saleLines, invoiceDiscount, { manage: perms.manage, quote: perms.quote, approval: input.discountApproval });

  // ── کد تخفیف: روی جمع بعد از تخفیف‌های صندوقدار، پیش از تخفیف سطح و گرد کردن ──
  let coupon: { id: string; code: string; userId: string | null } | null = null;
  let couponDiscount = 0n;
  const couponCode = input.couponCode?.trim();
  if (couponCode) {
    if (!saleLines.length) throw new AccError("کد تخفیف فقط روی خرید می‌نشیند، نه مرجوعی");
    const userId = walkIn ? null : (party.userId ?? (party.mobile ? (await tx.user.findUnique({ where: { phone: party.mobile }, select: { id: true } }))?.id : null) ?? null);
    // قفل ردیف کد — دو رسید هم‌زمان سقف استفاده را نشکنند
    await tx.$executeRaw`SELECT 1 FROM "Coupon" WHERE "code" = ${couponCode.toUpperCase()} FOR UPDATE`;
    const v = await validatePosCoupon(tx, { code: couponCode, userId, itemsTotal: preTotal(invoiceDiscount) });
    if (!v.ok || !v.coupon) throw new AccError(`کد تخفیف: ${v.error}`);
    coupon = { id: v.coupon.id, code: v.coupon.code, userId };
    couponDiscount = v.discount;
    invoiceDiscount += couponDiscount;
  }

  // تخفیف مستقیم سطح کارت — روی جمع بعد از تخفیف‌های صندوقدار، پیش از گرد کردن
  let memberDiscount = 0n;
  if (saleLines.length && club?.tier?.posDiscountBp) {
    try {
      const pre = calcInvoice({ lines: saleLines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, vatRateBp: l.vatRateBp })), invoiceDiscount, additions: 0n, pricesIncludeVat: true });
      memberDiscount = (pre.total * BigInt(club.tier.posDiscountBp)) / 10_000n;
      invoiceDiscount += memberDiscount;
    } catch (e) {
      if (e instanceof CalcError) throw new AccError(e.message);
      throw e;
    }
  }
  if (saleLines.length && terminal.roundTo > 0) {
    try {
      const pre = calcInvoice({ lines: saleLines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, vatRateBp: l.vatRateBp })), invoiceDiscount, additions: 0n, pricesIncludeVat: true });
      invoiceDiscount += pre.total % BigInt(terminal.roundTo);
    } catch (e) {
      if (e instanceof CalcError) throw new AccError(e.message);
      throw e;
    }
  }

  const number = await nextNumber(tx, year.id, "pos:ticket");
  const note = `${terminal.name} — رسید ${faNum(number)}${seller ? ` — فروشنده: ${seller.name}` : ""}`;

  const retInv = retLines.length
    ? await saveInvoice(
        tx,
        null,
        { type: "SALES_RETURN", date, partyId: party.id, warehouseId: terminal.warehouseId, refInvoiceId: ref?.id ?? null, pricesIncludeVat: true, note, returnReason: input.ret?.reason ?? null, lines: retLines },
        { issue: true, skipSerials: perms.quote },
        actor,
      )
    : null;
  const saleInv = saleLines.length
    ? await saveInvoice(
        tx,
        null,
        { type: "SALES", date, partyId: party.id, warehouseId: terminal.warehouseId, invoiceDiscount, pricesIncludeVat: true, note, lines: saleLines },
        { issue: true, allowOverCredit: !!input.overrideCredit, skipSerials: perms.quote },
        actor,
      )
    : null;

  const S = saleInv?.total ?? 0n;
  const R = retInv?.total ?? 0n;

  // ── مرجوعی رسیدی که با کارت پرداخت/شارژ شده بود: سهم کارت به کارت برمی‌گردد (نه نقد)
  //    و شارژ همان سهم پس گرفته می‌شود. تجمعی، تا برگشت کامل دقیقاً همه را برگرداند.
  const orig = ref ? await tx.accPosTicket.findFirst({ where: { saleInvoiceId: ref.id } }) : null;
  // اقساط سازمانی (docs/plans/org-installments.md بخش ۸): مرجوعیِ خرید اقساطی اول از مانده‌ی قسط‌ها کم می‌شود
  // (مشتری پول نقد نمی‌گیرد، سازمان کمتر کسر می‌کند)؛ فقط بیشتر از مانده‌ی باز، پس داده می‌شود.
  const orgOpen: { id: string; gross: bigint }[] = [];
  if (R > 0n && ref) {
    const ocs = await tx.accOrgContract.findMany({ where: { invoiceId: ref.id, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { id: true } });
    for (const oc of ocs) {
      const o = await contractOpen(tx, oc.id);
      if (o.openGross > 0n) orgOpen.push({ id: oc.id, gross: o.openGross });
    }
  }
  let restore = 0n;
  let reversePts = 0;
  if (orig?.clubProfileId && R > 0n && (orig.clubSpent > 0n || orig.clubEarned > 0)) {
    const prior = await tx.accPosTicket.aggregate({ where: { refTicketId: orig.id, voidedAt: null }, _sum: { returnTotal: true, clubRestored: true, clubReversed: true } });
    const cum = (prior._sum.returnTotal ?? 0n) + R;
    const r = proportional(orig.clubSpent, cum, orig.saleTotal) - (prior._sum.clubRestored ?? 0n);
    restore = r > R ? R : r > 0n ? r : 0n;
    const v = Number(proportional(BigInt(orig.clubEarned), cum, orig.saleTotal)) - (prior._sum.clubReversed ?? 0);
    reversePts = v > 0 ? v : 0;
    if (orig.clubProfileId !== club?.profileId) await lockProfile(tx, orig.clubProfileId);
  }
  const restorePts = tomanToPoints(restore, cs.rate);

  // ── بن کارت: سهم پرداخت‌شده با بن به همان بن‌ها برمی‌گردد (نه نقد) — مثل کارت اشتراک، تجمعی ──
  let giftBack = 0n;
  if (orig && orig.giftSpent > 0n && R > 0n) {
    const prior = await tx.accPosTicket.aggregate({ where: { refTicketId: orig.id, voidedAt: null }, _sum: { returnTotal: true, giftRestored: true } });
    const cum = (prior._sum.returnTotal ?? 0n) + R;
    const g = proportional(orig.giftSpent, cum, orig.saleTotal) - (prior._sum.giftRestored ?? 0n);
    const room = R - restore;
    giftBack = g > room ? room : g > 0n ? g : 0n;
  }

  let orgBack = 0n;
  {
    let room = R - restore - giftBack;
    for (const o of orgOpen) {
      const take = o.gross < room ? o.gross : room;
      orgBack += take;
      room -= take;
    }
  }

  const net = S - (R - restore - giftBack - orgBack);
  const due = net >= 0n ? net : -net;
  const k = input.pay.card;
  const x = input.pay.transfer ?? 0n;
  if (x < 0n) throw new AccError("مبلغ کارت به کارت منفی نمی‌شود");
  const o = input.pay.org?.amount ?? 0n;
  if (o < 0n) throw new AccError("مبلغ اقساطی منفی نمی‌شود");
  if (o > 0n && (net <= 0n || !saleLines.length)) throw new AccError("اقساط سازمانی فقط برای خرید است");
  if (o > 0n && walkIn) throw new AccError("برای خرید اقساطی مشتری (کارمند معرفی‌شده) را انتخاب کنید");
  const orgPrep = o > 0n ? await prepareOrgSale(tx, party.id, { orgId: input.pay.org!.orgId, amount: o, months: input.pay.org!.months ?? null, employeeCode: input.pay.org!.employeeCode, letterNo: input.pay.org!.letterNo, pending: !!input.pay.org!.pending }, date) : null;
  if (x > 0n && net <= 0n) throw new AccError("کارت به کارت فقط برای دریافت از مشتری است؛ پس دادن را نقد یا به کارت بزنید");
  const u = net > 0n ? clubSpend : 0n;
  if (clubSpend > 0n && net <= 0n) throw new AccError("با کارت اشتراک فقط مبلغ قابل پرداخت را می‌شود داد");
  let spendPts = 0;
  if (u > 0n && club) {
    const st = await ledgerState(tx, club.profileId, cs);
    const bal = st.balance + (orig?.clubProfileId === club.profileId ? restorePts - reversePts : 0);
    const avail = pointsToToman(bal, cs.rate);
    if (u > avail) throw new AccError(`اعتبار کارت اشتراک ${formatAmount(avail)} تومان است`);
    if (u > due) throw new AccError(`مبلغ کارت اشتراک از مبلغ قابل پرداخت (${formatAmount(due)}) بیشتر است`);
    spendPts = Math.min(tomanToPoints(u, cs.rate), bal);
  }
  const gifts = (input.gifts ?? []).filter((x) => x.amount !== 0n);
  if (gifts.some((x) => x.amount < 0n)) throw new AccError("مبلغ بن منفی نمی‌شود");
  const gSum = gifts.reduce((s, x) => s + x.amount, 0n);
  if (gSum > 0n && net <= 0n) throw new AccError("با بن کارت فقط مبلغ قابل پرداخت را می‌شود داد");
  if (gSum + u + x + o > due) {
    const what = [o > 0n && "اقساط", x > 0n && "کارت به کارت", gSum > 0n && "بن", u > 0n && "کارت اشتراک"].filter(Boolean).join(" و ");
    throw new AccError(`مبلغ ${what} از مبلغ قابل پرداخت (${formatAmount(due)}) بیشتر است`);
  }
  const c = input.pay.cash === "rest" ? (due > k + u + gSum + x + o ? due - k - u - gSum - x - o : 0n) : input.pay.cash;
  if (c < 0n || k < 0n) throw new AccError("مبلغ منفی نمی‌شود");
  if (k > 0n && !terminal.cardTreasuryId) throw new AccError("این صندوق کارتخوان ندارد");
  // کارتخوان: پیش‌فرض یا یکی از کارتخوان‌های دیگر همین صندوق
  const readers = [terminal.cardTreasuryId, ...terminal.moreCardTreasuryIds].filter((id): id is string => !!id);
  const cardTr = k > 0n ? (input.pay.cardTreasuryId || terminal.cardTreasuryId) : null;
  if (cardTr && !readers.includes(cardTr)) throw new AccError("این کارتخوان برای این صندوق تعریف نشده");
  let transferTr: string | null = null;
  if (x > 0n) {
    transferTr = input.pay.transferTreasuryId || terminal.transferTreasuryIds[0] || null;
    if (!transferTr || !terminal.transferTreasuryIds.includes(transferTr)) throw new AccError("برای این صندوق حساب «کارت به کارت» تعریف نشده؛ در تعریف صندوق انتخابش کنید");
  }
  const transferRef = x > 0n ? (input.pay.transferRef ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim().slice(0, 40) || null : null;
  const moved = c + k + u + gSum + x + o;
  if (moved > due) {
    throw new AccError(
      net >= 0n
        ? `دریافتی (${formatAmount(moved)}) از مبلغ قابل پرداخت (${formatAmount(due)}) بیشتر است؛ باقی پول را پس بدهید و مبلغ نقد را درست کنید`
        : `برگشت به کارت/نقد (${formatAmount(moved)}) از طلب مشتری (${formatAmount(due)}) بیشتر است`,
    );
  }
  const unsettled = due - moved;
  if (unsettled > 0n && walkIn) {
    throw new AccError(net >= 0n ? `${formatAmount(unsettled)} تومان دریافت نشده؛ برای نسیه مشتری را انتخاب کنید` : `${formatAmount(unsettled)} تومان پس داده نشده؛ همه را پس بدهید یا مشتری را انتخاب کنید`);
  }

  const kind = S > 0n && R > 0n ? "EXCHANGE" : R > 0n ? "RETURN" : "SALE";
  // ── کش‌بک کارت (بخش ۳۴.۲): درصد سطح از مبلغ خرید، یا با «از سود ناخالص» از فروش خالص − بهای تمام‌شده ──
  let earned = 0;
  if (club && S > 0n && saleInv) {
    let base = S;
    if (cs.onProfit && club.tier?.cardChargeBp != null) {
      const moves = await tx.accStockMove.findMany({ where: { sourceType: INVOICE_SOURCE, sourceId: saleInv.id }, select: { totalCost: true } });
      const cost = moves.reduce((sum, m) => sum + (m.totalCost < 0n ? -m.totalCost : m.totalCost), 0n);
      base = chargeBase({ amount: S, netSale: saleInv.total - saleInv.vatTotal - saleInv.additions, cost }, true, club.tier);
    }
    earned = earnPoints(base, { perToman: cs.perToman, redeemRate: cs.rate }, club.tier);
  }

  const ticket = await tx.accPosTicket.create({
    data: {
      discountApprovedByName,
      number,
      yearId: year.id,
      kind,
      terminalId: terminal.id,
      shiftId: shift.id,
      sellerId: seller?.id ?? null,
      sellerName: seller?.name ?? null,
      cashierId: actor.id ?? null,
      cashierName: actor.name,
      partyId: party.id,
      partyName: party.name,
      saleInvoiceId: saleInv?.id ?? null,
      returnInvoiceId: retInv?.id ?? null,
      saleTotal: S,
      returnTotal: R,
      saleQty: saleLines.reduce((s, l) => s + l.qty, 0),
      returnQty: retLines.reduce((s, l) => s + l.qty, 0),
      discount: (saleInv ? saleInv.lineDiscount + saleInv.invoiceDiscount : 0n),
      cash: net >= 0n ? c : -c,
      card: net >= 0n ? k : -k,
      cardTreasuryId: cardTr,
      transfer: x,
      transferTreasuryId: transferTr,
      transferRef,
      orgInstallment: o,
      orgId: orgPrep?.org.id ?? null,
      credit: net >= 0n ? unsettled : -unsettled,
      tendered: net > 0n && c > 0n && input.tendered && input.tendered > c ? input.tendered : null,
      change: net > 0n && c > 0n && input.tendered && input.tendered > c ? input.tendered - c : 0n,
      clubProfileId: club?.profileId ?? orig?.clubProfileId ?? null,
      clubSpent: u,
      clubEarned: earned,
      clubRestored: restore,
      giftSpent: gSum,
      giftRestored: giftBack,
      orgRestored: orgBack,
      clubReversed: reversePts,
      refTicketId: orig?.id ?? null,
      couponId: coupon?.id ?? null,
      couponCode: coupon?.code ?? null,
      couponDiscount,
    },
  });

  // ── بن کارت: خرج (و سوخت باقی یک‌بارمصرف) ← برگشت سهم بن مرجوعی ──
  const giftTag = `${terminal.name} — رسید ${faNum(number)}`;
  if (gSum > 0n) await spendGifts(tx, gifts, { ticketId: ticket.id, saleTotal: S, note: giftTag }, actor);
  if (giftBack > 0n && orig) {
    const put = await restoreGifts(tx, orig.id, giftBack, ticket.id, giftTag, actor);
    if (put !== giftBack) throw new AccError("برگشت به بن کارت کامل نشد؛ بن‌های رسید اصلی را بررسی کنید");
  }

  if (coupon) {
    await tx.couponRedemption.create({ data: { couponId: coupon.id, userId: coupon.userId, posTicketId: ticket.id, discount: couponDiscount } });
    await tx.coupon.update({ where: { id: coupon.id }, data: { usedCount: { increment: 1 } } });
  }

  // ── دفتر اعتبار: برگشت سهم کارت ← کسر شارژ مرجوعی ← خرج ← شارژ این خرید ──
  const now = new Date();
  const expiresAt = expiryFrom(cs, now);
  const tag = `${terminal.name} — رسید ${faNum(number)}`;
  if (orig?.clubProfileId && restorePts) {
    await addPoints(tx, { profileId: orig.clubProfileId, amount: restorePts, reason: "ADJUST", refType: "pos_return_credit", refId: ticket.id, note: tag, expiresAt, createdAt: now });
  }
  if (orig?.clubProfileId && reversePts) {
    await addPoints(tx, { profileId: orig.clubProfileId, amount: -reversePts, reason: "ADJUST", refType: "pos_return_earn", refId: ticket.id, note: tag, createdAt: new Date(now.getTime() + 1) });
  }
  if (club && spendPts) {
    await addPoints(tx, { profileId: club.profileId, amount: -spendPts, reason: "REDEEM", refType: "pos", refId: ticket.id, note: tag, createdAt: new Date(now.getTime() + 2) });
  }
  if (club && ticket.clubEarned) {
    // بعد از خرج — کش‌بک همین خرید فقط از خرید بعدی و بعد از مهلت تنظیمات (پیش‌فرض ۲۴ ساعت) خرج می‌شود
    await addPoints(tx, { profileId: club.profileId, amount: ticket.clubEarned, reason: "PURCHASE", refType: "pos", refId: ticket.id, note: tag, expiresAt, availableAt: availableFrom(cs, now), createdAt: new Date(now.getTime() + 3) });
  }

  // ── پول ──
  const Rcash = R - restore - giftBack - orgBack;
  const internal = S < Rcash ? S : Rcash;
  let receiptDocId: string | null = null;
  let refundVoucherId: string | null = null;
  const cashIn = saleInv ? internal + (net >= 0n ? c : 0n) : 0n;
  const cardIn = saleInv && net >= 0n ? k : 0n;
  const clubIn = saleInv ? u : 0n;
  const giftIn = saleInv ? gSum : 0n;
  const transferIn = saleInv ? x : 0n;
  const orgIn = saleInv ? o : 0n;
  if (saleInv && cashIn + cardIn + clubIn + giftIn + transferIn + orgIn > 0n) {
    const items: MoneyItemInput[] = [];
    if (cashIn > 0n) items.push({ method: "CASH", treasuryId: terminal.cashTreasuryId, amount: cashIn });
    if (cardIn > 0n) items.push({ method: "POS", treasuryId: cardTr, amount: cardIn });
    if (transferIn > 0n) items.push({ method: "CARD_TRANSFER", treasuryId: transferTr, amount: transferIn, trackingCode: transferRef });
    if (orgIn > 0n && orgPrep) items.push(orgPrep.item);
    if (clubIn > 0n) items.push({ method: "CLUB_CREDIT", amount: clubIn });
    if (giftIn > 0n) items.push({ method: "STORE_GIFT", amount: giftIn, trackingCode: gifts.map((x) => x.number.toUpperCase()).join("، ").slice(0, 190) });
    const doc = await createMoneyDoc(
      tx,
      {
        kind: "RECEIPT",
        date,
        partyId: party.id,
        description: `${note} — فاکتور فروش ${faNum(saleInv.number ?? 0)}`,
        items,
        allocations: [{ invoiceId: saleInv.id, amount: cashIn + cardIn + clubIn + giftIn + transferIn + orgIn }],
      },
      actor,
    );
    receiptDocId = doc.id;
    if (orgIn > 0n && orgPrep) await createContract(tx, orgPrep, { partyId: party.id, moneyDocId: doc.id, invoiceId: saleInv.id, posTicketId: ticket.id }, actor);
  }
  const cashOut = retInv ? internal + (net < 0n ? c : 0n) : 0n;
  const cardOut = retInv && net < 0n ? k : 0n;
  // سهم اقساط: قسط‌های قرارداد کم و ردیف‌های سندش (بد مشتری / بس سازمان و کارمزد) در همین سند پس دادن
  const orgLines: LineInput[] = [];
  if (retInv && orgBack > 0n) {
    let left = orgBack;
    for (const o of orgOpen) {
      if (left <= 0n) break;
      const take = o.gross < left ? o.gross : left;
      const r = await reduceContract(tx, { contractId: o.id, kind: "RETURN", gross: take, reason: `مرجوعی ${note} — برگشت از فروش ${faNum(retInv.number ?? 0)}`, posTicketId: ticket.id, date }, actor);
      orgLines.push(...r.lines);
      left -= r.gross;
    }
    if (left > 0n) throw new AccError("کاهش اقساط مرجوعی کامل نشد؛ دوباره تلاش کنید");
  }
  // قرارداد اقساط شخصی (طلب از اول روی مشتری) ردیف سند ندارد؛ فاکتور برگشت خودش حساب مشتری را کم کرده
  const orgSelf = orgBack - orgLines.reduce((s, l) => s + (l.debit ?? 0n), 0n);
  if (retInv && cashOut + cardOut + restore + giftBack + orgBack - orgSelf > 0n) {
    const trs = await tx.accTreasury.findMany({ where: { id: { in: [terminal.cashTreasuryId, cardTr].filter((v): v is string => !!v) } } });
    const keyOf = (id: string) => TREASURY_ACCOUNT_KEY[trs.find((t) => t.id === id)!.kind];
    const lines: LineInput[] = cashOut + cardOut + restore + giftBack > 0n ? [{ accountKey: "AR", partyId: party.id, debit: cashOut + cardOut + restore + giftBack, description: "پس دادن مرجوعی" }] : [];
    lines.push(...orgLines);
    if (restore > 0n) {
      // تعهد روشن (بخش ۳۴.۲): سهم کارت به بدهی «اعتبار باشگاه» برمی‌گردد؛ وگرنه برگشت تخفیف
      const liab = await clubLiabilityOn(tx);
      if (liab) await ensureClubAccount(tx);
      lines.push({ accountKey: liab ? CLUB_KEY : "SALES_DISCOUNT", credit: restore, description: "برگشت به کارت اشتراک" });
    }
    if (giftBack > 0n) lines.push({ accountKey: "GIFT_LIABILITY", credit: giftBack, description: "برگشت به بن کارت" });
    if (cashOut > 0n) lines.push({ accountKey: keyOf(terminal.cashTreasuryId), treasuryId: terminal.cashTreasuryId, credit: cashOut, description: internal > 0n && saleInv ? "تعویض و پس دادن نقد" : "پس دادن نقد" });
    if (cardOut > 0n) lines.push({ accountKey: keyOf(cardTr!), treasuryId: cardTr, credit: cardOut, description: "برگشت به کارت" });
    const v = await postVoucher(tx, {
      date,
      description: `${note} — برگشت از فروش ${faNum(retInv.number ?? 0)}`,
      source: "POS",
      sourceId: ticket.id,
      lines,
      actor,
    });
    refundVoucherId = v.id;
  }
  if (receiptDocId || refundVoucherId) {
    await tx.accPosTicket.update({ where: { id: ticket.id }, data: { receiptDocId, refundVoucherId } });
  }
  // کش‌بک و کسرهای همین رسید ← سند تعهد اعتبار باشگاه (خاموش بودن تعهد ← هیچ)
  const touched = [club?.profileId, orig?.clubProfileId].filter((x): x is string => !!x);
  if (touched.length && !perms.quote) await postClubLiability(tx, actor, { profileIds: [...new Set(touched)] });
  return { ...ticket, receiptDocId, refundVoucherId, saleNumber: saleInv?.number ?? null, returnNumber: retInv?.number ?? null };
}

/**
 * رسید یا فاکتور فروش برای مرجوعی: `POS12` یا «۱۲» = رسید صندوق (اول سال جاری)،
 * وگرنه شماره‌ی فاکتور فروش. خروجی: ردیف‌ها با تعداد قابل برگشت و مبلغ هر عدد.
 */
export async function findReturnable(raw: string, db: Db = prisma) {
  const t = raw.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim().toUpperCase();
  const isTicket = t.startsWith(TICKET_BARCODE_PREFIX);
  const n = Number(isTicket ? t.slice(TICKET_BARCODE_PREFIX.length) : t);
  if (!Number.isInteger(n) || n <= 0) throw new AccError("شماره‌ی رسید یا فاکتور را بنویسید یا بارکد رسید را اسکن کنید");
  const settings = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { currentYearId: true, returnWindowDays: true } });
  // شماره‌ی رسید هر سال از ۱ شروع می‌شود — اول سال جاری، بعد تازه‌ترین
  const ticket =
    (settings?.currentYearId ? await db.accPosTicket.findFirst({ where: { number: n, yearId: settings.currentYearId, saleInvoiceId: { not: null } } }) : null) ??
    (await db.accPosTicket.findFirst({ where: { number: n, saleInvoiceId: { not: null } }, orderBy: { createdAt: "desc" } }));
  const inv = ticket?.saleInvoiceId
    ? await db.accInvoice.findUnique({ where: { id: ticket.saleInvoiceId }, include: { lines: { orderBy: { seq: "asc" } } } })
    : isTicket
      ? null
      : await db.accInvoice.findFirst({ where: { type: "SALES", number: n, status: "ISSUED" }, orderBy: { date: "desc" }, include: { lines: { orderBy: { seq: "asc" } } } });
  if (!inv) throw new AccError(isTicket ? `رسید ${faNum(n)} پیدا نشد` : `رسید یا فاکتور فروش ${faNum(n)} پیدا نشد`, 404);
  if (inv.status !== "ISSUED") throw new AccError("این فاکتور باطل شده است", 409);
  const [r] = await returnableOf(db, [inv], new Map(ticket ? [[inv.id, ticket.number]] : []));
  return { ...r, at: ticket?.createdAt ?? inv.date, total: inv.total, windowDays: settings?.returnWindowDays ?? 0 };
}

type InvWithLines = AccInvoice & { lines: Prisma.AccInvoiceLineGetPayload<object>[] };

/**
 * فاکتورهای فروش ← شکل «قابل برگشت» صندوق (تعداد مانده و سریال‌های برنگشته‌ی هر ردیف،
 * مبلغ هر عدد = سهم فروش). `tickets`: شماره‌ی رسید صندوق هر فاکتور.
 */
export async function returnableOf(db: Db, invs: InvWithLines[], tickets: Map<string, number>) {
  const lineIds = invs.flatMap((i) => i.lines.map((l) => l.id));
  const back = await returnedQty(db as Tx, lineIds);
  // سریال‌هایی که هنوز برنگشته‌اند — صندوق از همین‌ها انتخاب می‌کند
  const backSerials = new Set(
    (await db.accInvoiceLine.findMany({ where: { refLineId: { in: lineIds }, invoice: { status: { not: "VOID" } } }, select: { serials: true } })).flatMap((l) => l.serials),
  );
  const walk = new Set(
    (await db.accParty.findMany({ where: { id: { in: [...new Set(invs.map((i) => i.partyId))] }, platformCode: "walk-in" }, select: { id: true } })).map((p) => p.id),
  );
  return invs.map((inv) => ({
    invoiceId: inv.id,
    invoiceNumber: inv.number,
    ticketNumber: tickets.get(inv.id) ?? null,
    date: inv.date,
    partyId: inv.partyId,
    partyName: inv.partyName,
    walkIn: walk.has(inv.partyId),
    lines: inv.lines
      .filter((l) => l.productId)
      .map((l) => ({
        refLineId: l.id,
        productId: l.productId!,
        title: l.title,
        qty: l.qty,
        left: l.qty - (back.get(l.id) ?? 0),
        serials: l.serials.filter((s) => !backSerials.has(s)),
        /** مبلغ برگشت هر عدد — همان سهم فروش (تخفیف ردیف و فاکتور کم شده) */
        each: divRound(l.lineTotal, BigInt(l.qty)),
      })),
  }));
}

/** رسید برای چاپ و نمایش */
export async function ticketView(id: string, db: Db = prisma) {
  const t = await db.accPosTicket.findUnique({ where: { id }, include: { terminal: true } });
  if (!t) throw new AccError("رسید پیدا نشد", 404);
  const invs = await db.accInvoice.findMany({
    where: { id: { in: [t.saleInvoiceId, t.returnInvoiceId].filter((x): x is string => !!x) } },
    include: { lines: { orderBy: { seq: "asc" } } },
  });
  const sale = invs.find((i) => i.id === t.saleInvoiceId) ?? null;
  const ret = invs.find((i) => i.id === t.returnInvoiceId) ?? null;
  const [store, acc] = await Promise.all([
    db.storeSettings.findUnique({ where: { id: "singleton" }, select: { storeName: true, sitePhone: true, siteAddress: true } }),
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { sellerName: true, sellerPhone: true, sellerAddress: true, invoiceFooterNote: true } }),
  ]);
  const line = (l: (typeof invs)[number]["lines"][number]) => ({
    title: l.title,
    qty: l.qty,
    unitPrice: l.unitPrice,
    discount: l.discount,
    lineTotal: l.lineTotal,
    serials: l.serials,
  });
  return {
    ticket: t,
    terminal: {
      name: t.terminal.name,
      title: t.terminal.receiptTitle,
      header: t.terminal.receiptHeader,
      footer: t.terminal.receiptFooter,
      qr: t.terminal.receiptQr,
      qrCaption: t.terminal.receiptQrCaption,
      showStaff: t.terminal.receiptShowStaff,
      paperMm: t.terminal.paperMm,
    },
    store: {
      name: store?.storeName ?? acc?.sellerName ?? null,
      phone: acc?.sellerPhone ?? store?.sitePhone ?? null,
      address: acc?.sellerAddress ?? store?.siteAddress ?? null,
      footer: acc?.invoiceFooterNote ?? null,
    },
    sale: sale ? { number: sale.number, subtotal: sale.subtotal, discount: sale.lineDiscount + sale.invoiceDiscount, vat: sale.vatTotal, total: sale.total, lines: sale.lines.map(line) } : null,
    ret: ret ? { number: ret.number, total: ret.total, lines: ret.lines.map(line) } : null,
    barcode: `${TICKET_BARCODE_PREFIX}${t.number}`,
    club: t.clubProfileId ? await ticketClub(db, t) : null,
    // نام کارتخوان و حساب کارت به کارت — روی رسید
    pay: await (async () => {
      const ids = [t.cardTreasuryId, t.transferTreasuryId].filter((x): x is string => !!x);
      const trs = ids.length ? await db.accTreasury.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const nm = (id: string | null) => trs.find((x) => x.id === id)?.name ?? null;
      return { reader: nm(t.cardTreasuryId), transferTo: nm(t.transferTreasuryId) };
    })(),
    // اقساط سازمانی: نام سازمان، تعداد و مبلغ قسط، سررسید اول
    org:
      t.orgInstallment > 0n
        ? await (async () => {
            const c = await db.accOrgContract.findFirst({ where: { posTicketId: t.id }, include: { org: { select: { name: true } }, items: { orderBy: { seq: "asc" }, take: 1 } } });
            return c ? { name: c.org.name, number: c.number, months: c.months, monthly: c.items[0]?.amount ?? 0n, firstDue: c.firstDue, commission: c.commission, status: c.status } : null;
          })()
        : null,
  };
}

/** خط کارت اشتراک رسید: خرج، شارژ، برگشت و مانده‌ی فعلی */
async function ticketClub(db: Db, t: { clubProfileId: string | null; clubSpent: bigint; clubEarned: number; clubRestored: bigint; clubReversed: number }) {
  const cs = await creditSettings(db);
  const st = await ledgerState(db, t.clubProfileId!, cs);
  const card = await db.clubCard.findFirst({ where: { profileId: t.clubProfileId!, isActive: true }, orderBy: { issuedAt: "desc" }, select: { number: true } });
  return {
    card: card ? `…${card.number.slice(-4)}` : null,
    spent: t.clubSpent,
    earned: pointsToToman(t.clubEarned, cs.rate),
    restored: t.clubRestored,
    reversed: pointsToToman(t.clubReversed, cs.rate),
    balance: pointsToToman(st.balance, cs.rate),
  };
}

class QuoteDone extends Error {
  constructor(public readonly totals: { saleTotal: bigint; returnTotal: bigint; net: bigint; discount: bigint; clubRestored: bigint; clubEarned: number; couponDiscount: bigint; giftRestored: bigint; orgRestored: bigint }) {
    super("quote");
  }
}

/**
 * پیش‌نمایش دقیق جمع‌ها (مبلغ مرجوعی، گرد کردن) — همان `createTicket` در تراکنشی که
 * برگردانده می‌شود؛ پس هیچ شماره، سند یا حرکتی نمی‌ماند. پرداخت «همه‌اش باقی» فرض می‌شود.
 */
export async function quoteTicket(input: TicketInput, perms: TicketPerms, actor: Actor) {
  try {
    await prisma.$transaction(
      async (tx) => {
        const t = await createTicket(tx, { ...input, pay: { cash: "rest", card: 0n }, clubSpend: 0n, gifts: [], partyId: input.partyId, overrideCredit: true }, { ...perms, quote: true }, actor);
        throw new QuoteDone({ saleTotal: t.saleTotal, returnTotal: t.returnTotal, net: t.saleTotal - t.returnTotal + t.clubRestored + t.giftRestored + t.orgRestored, discount: t.discount, clubRestored: t.clubRestored, clubEarned: t.clubEarned, couponDiscount: t.couponDiscount, giftRestored: t.giftRestored, orgRestored: t.orgRestored });
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    if (e instanceof QuoteDone) return e.totals;
    throw e;
  }
  throw new Error("unreachable");
}
