/**
 * فاکتورها — docs/plans/accounting.md بخش ۵، ۶.۶ و ۱۰.
 *
 * تنها راه نوشتن `AccInvoice`. هر فاکتور صادرشده سه چیز هم‌زمان دارد:
 * ردیف‌ها و مبالغ (`calc.ts`)، حرکت کاردکس (`inventory/stock.ts`) و سند
 * دوطرفه (`buildInvoiceVoucher`). ویرایش فاکتور صادرشده هر سه را بازسازی
 * می‌کند و شماره می‌ماند (تصمیم ۱۱)؛ ابطال هر سه را خنثی می‌کند.
 *
 * پیش‌نویس شماره، سند و کاردکس ندارد. پیش‌فاکتور شماره دارد ولی نه سند و نه
 * کاردکس؛ «تبدیل» یک فاکتور فروش تازه می‌سازد.
 *
 * ⚠️ سند بهای تمام‌شده از روی حرکت‌های کاردکس ساخته می‌شود، نه از فاکتور. ثبت
 *    با تاریخ گذشته بهای خروج را عوض می‌کند و `registerCostRebuilder` پایین
 *    همین فایل سند فاکتورهای متأثر را بازسازی می‌کند (تله‌ی ۲ و ۱۶).
 */

import type { AccInvoice, AccInvoiceType, AccMoveType, AccSource, AccChannel, Prisma } from "@prisma/client";
import { AccError } from "../errors";
import { assertPostable, yearForDate } from "../ledger/fiscal-year";
import { postVoucher, rebuildVoucher, voidVoucher, type Actor, type LineInput } from "../ledger/post";
import { nextNumber } from "../ledger/sequence";
import { applyMoves, registerCostRebuilder, removeMoves, type MoveInput } from "../inventory/stock";
import { ensureDefaultWarehouse } from "../inventory/docs";
import { faNum, formatAmount } from "../money";
import { calcInvoice, CalcError, divRound, INVOICE_TYPE_LABELS, allocate, lineGross, lineQtyText } from "./calc";
import { ensureItems } from "../inventory/items";
import { poLineProgress } from "../purchases/progress";
import { ORDER_KINDS } from "../purchases/order-kind";
import { cleanSerialList, clearSerials, postSerials, type SerialEntry, type SerialMoveType } from "../inventory/serials";
import { diff, fmtAmount, logDoc, type DocChange } from "../doc-log";

type Tx = Prisma.TransactionClient;

export const INVOICE_SOURCE = "AccInvoice";

const VOUCHER_SOURCE: Record<AccInvoiceType, AccSource | null> = {
  SALES: "SALES_INVOICE",
  PURCHASE: "PURCHASE_INVOICE",
  SALES_RETURN: "SALES_RETURN",
  PURCHASE_RETURN: "PURCHASE_RETURN",
  PROFORMA: null,
};

const MOVE_TYPE: Record<AccInvoiceType, AccMoveType | null> = {
  SALES: "SALE",
  PURCHASE: "PURCHASE",
  SALES_RETURN: "SALE_RETURN",
  PURCHASE_RETURN: "PURCHASE_RETURN",
  PROFORMA: null,
};

/** برگشتی ← نوع فاکتور مرجعش */
const RETURN_OF: Partial<Record<AccInvoiceType, AccInvoiceType>> = {
  SALES_RETURN: "SALES",
  PURCHASE_RETURN: "PURCHASE",
};

const seqKey = (t: AccInvoiceType) => `invoice:${t}`;
const SALES_SIDE: AccInvoiceType[] = ["SALES", "SALES_RETURN", "PROFORMA"];

export interface InvoiceLineInput {
  productId?: string | null;
  title?: string | null;
  unit?: string | null;
  /** ردیف بسته‌ای (webhesab-parity.md بخش ۲۹): qty به واحد پایه، فی برای هر بسته؛ باید با بسته‌ی کالا یکی باشد */
  packSize?: number | null;
  qty: number;
  unitPrice: bigint;
  discount?: bigint;
  vatRateBp?: number;
  accountId?: string | null;
  refLineId?: string | null;
  orderItemId?: string | null;
  taxCode?: string | null;
  /** فاکتور خرید ← ردیف سفارش خرید (webhesab-parity.md بخش ۱۳) */
  poLineId?: string | null;
  /** کالای سریال‌دار — حداکثر به تعداد ردیف (webhesab-parity.md بخش ۱۴) */
  serials?: string[] | null;
  /** ردیف جزء یک ست — نام ست برای گروه‌بندی (docs/plans/bundles.md) */
  bundleTitle?: string | null;
}

export interface PartySnapshot {
  name?: string | null;
  nationalId?: string | null;
  economicCode?: string | null;
  postalCode?: string | null;
  address?: string | null;
  phone?: string | null;
}

export interface InvoiceInput {
  type: AccInvoiceType;
  date: Date;
  dueDate?: Date | null;
  validUntil?: Date | null;
  partyId: string;
  warehouseId?: string | null;
  pricesIncludeVat?: boolean;
  invoiceDiscount?: bigint;
  additions?: bigint;
  additionsTitle?: string | null;
  note?: string | null;
  /** برگشت از فروش: دلیل مرجوعی (webhesab-parity.md بخش ۳۴.۱) */
  returnReason?: string | null;
  refInvoiceId?: string | null;
  lines: InvoiceLineInput[];
  /** فقط مسیرهای خودکار */
  channel?: AccChannel;
  platformCode?: string | null;
  orderId?: string | null;
  sourceKey?: string | null;
  convertedFromId?: string | null;
  partySnapshot?: PartySnapshot;
}

export interface SaveOpts {
  /** پیش‌نویس را صادر کن (فاکتور صادرشده همیشه صادرشده می‌ماند) */
  issue?: boolean;
  /** `false` = موجودی سایت دست نمی‌خورد — فقط کانال‌هایی که خودشان کسر کرده‌اند (تله‌ی ۱۵) */
  shopStock?: boolean;
  /** فروش دستی بیش از سقف اعتبار شخص — کاربر هشدار را دیده و تأیید کرده (فاز ۱۰) */
  allowOverCredit?: boolean;
  /** فقط برآورد جمع صندوق (تراکنش برمی‌گردد) — سریال نه خواسته و نه ثبت می‌شود */
  skipSerials?: boolean;
}

/** تعداد برگشت‌شده‌ی هر ردیف مرجع در برگشتی‌های معتبر */
export async function returnedQty(tx: Tx, refLineIds: string[], excludeInvoiceId?: string | null): Promise<Map<string, number>> {
  if (!refLineIds.length) return new Map();
  const rows = await tx.accInvoiceLine.groupBy({
    by: ["refLineId"],
    where: {
      refLineId: { in: refLineIds },
      invoice: { status: { not: "VOID" }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
    },
    _sum: { qty: true },
  });
  return new Map(rows.map((r) => [r.refLineId!, r._sum.qty ?? 0]));
}

async function assertNoLiveReturns(tx: Tx, inv: AccInvoice, what: string) {
  const ret = await tx.accInvoice.findFirst({
    where: { refInvoiceId: inv.id, status: { not: "VOID" } },
    select: { type: true, number: true, status: true },
  });
  if (ret) {
    const label = INVOICE_TYPE_LABELS[ret.type];
    throw new AccError(`این فاکتور ${label}${ret.number ? ` شماره‌ی ${faNum(ret.number)}` : ""} دارد؛ تا آن برگشتی باطل نشود، این فاکتور ${what} نمی‌شود`, 409);
  }
}

async function validateServiceAccount(tx: Tx, accountId: string, salesSide: boolean, at: string) {
  const acc = await tx.accAccount.findUnique({ where: { id: accountId } });
  if (!acc) throw new AccError(`${at}: حساب پیدا نشد`);
  if (acc.level !== "SUBLEDGER" || !acc.isActive) throw new AccError(`${at}: «${acc.name}» حساب معین فعال نیست`);
  if (acc.detailKind !== "NONE") throw new AccError(`${at}: حساب «${acc.name}» تفصیلی می‌خواهد و برای ردیف خدمت مناسب نیست`);
  if (salesSide && acc.class !== "REVENUE") throw new AccError(`${at}: ردیف خدمت فروش فقط روی حساب درآمد می‌نشیند`);
  if (!salesSide && acc.class !== "EXPENSE" && acc.class !== "ASSET") throw new AccError(`${at}: ردیف خدمت خرید روی حساب هزینه یا دارایی می‌نشیند`);
}

/**
 * ساخت یا ویرایش فاکتور. `id = null` یعنی تازه. فاکتور صادرشده با ویرایش
 * دوباره صادر می‌شود (کاردکس و سند بازسازی، شماره ثابت).
 */
export async function saveInvoice(tx: Tx, id: string | null, input: InvoiceInput, opts: SaveOpts, actor: Actor): Promise<AccInvoice> {
  const current = id ? await tx.accInvoice.findUnique({ where: { id } }) : null;
  if (id && !current) throw new AccError("فاکتور پیدا نشد", 404);
  if (current) {
    if (current.status === "VOID") throw new AccError("فاکتور باطل‌شده ویرایش نمی‌شود");
    if (current.type !== input.type) throw new AccError("نوع فاکتور عوض نمی‌شود");
    if (current.type === "PROFORMA" && current.proformaState === "CONVERTED") {
      throw new AccError("این پیش‌فاکتور به فاکتور تبدیل شده و دیگر ویرایش نمی‌شود");
    }
    if (current.status === "ISSUED") {
      await assertNoLiveReturns(tx, current, "ویرایش");
      if (current.paidTotal > 0n) throw new AccError("برای این فاکتور دریافت یا پرداخت ثبت شده؛ اول آن را جدا کنید", 409);
      if (await tx.accInstallmentPlan.count({ where: { invoiceId: current.id } })) throw new AccError("این فاکتور برنامه‌ی اقساط دارد؛ اول برنامه را باطل کنید", 409);
      await assertPostable(tx, current.date);
    }
  }
  const before = current?.status === "ISSUED" ? await invoiceSnapshot(tx, current.id) : null;
  const type = input.type;
  const salesSide = SALES_SIDE.includes(type);
  const issue = !!opts.issue || current?.status === "ISSUED";

  // ── مرجع برگشتی ──
  const refType = RETURN_OF[type];
  const ref = refType && input.refInvoiceId
    ? await tx.accInvoice.findUnique({ where: { id: input.refInvoiceId }, include: { lines: true } })
    : null;
  if (input.refInvoiceId && !refType) throw new AccError("فقط برگشتی فاکتور مرجع دارد");
  if (refType && input.refInvoiceId) {
    if (!ref) throw new AccError("فاکتور مرجع پیدا نشد", 404);
    if (ref.type !== refType || ref.status !== "ISSUED") throw new AccError(`مرجع باید ${INVOICE_TYPE_LABELS[refType]} صادرشده باشد`);
  }
  const partyId = ref ? ref.partyId : input.partyId;

  const party = await tx.accParty.findUnique({ where: { id: partyId } });
  if (!party) throw new AccError("طرف حساب پیدا نشد", 404);
  if (!party.isActive) throw new AccError(`«${party.name}» غیرفعال است`);
  // خرید از مشتری (کالای دست‌دوم) یا فروش به عرضه‌کننده — webhesab-parity.md بخش ۳۸:
  // با صدور فاکتور، نقش طرف معامله به شخص اضافه می‌شود تا بعداً در همان فهرست پیدا شود.
  if (issue && type !== "PROFORMA") {
    const roleFlag = salesSide ? { isCustomer: true } : { isSupplier: true };
    if (salesSide ? !party.isCustomer : !party.isSupplier) await tx.accParty.update({ where: { id: party.id }, data: roleFlag });
  }

  const year = issue ? await assertPostable(tx, input.date) : await yearForDate(tx, input.date);
  if (!year) throw new AccError("برای این تاریخ سال مالی تعریف نشده است");

  const settings = await tx.accSettings.findUnique({ where: { id: "singleton" }, select: { vatEnabled: true, serialRequired: true } });
  const manual = (input.channel ?? current?.channel ?? "MANUAL") === "MANUAL";

  // ── ردیف‌ها ──
  if (!input.lines.length) throw new AccError("دست‌کم یک ردیف لازم است");
  const refLines = new Map((ref?.lines ?? []).map((l) => [l.id, l]));
  const already = ref ? await returnedQty(tx, [...refLines.keys()], id) : new Map<string, number>();
  const productIds = [...new Set(input.lines.map((l) => (l.refLineId ? refLines.get(l.refLineId)?.productId : l.productId)).filter((x): x is string => !!x))];
  await ensureItems(tx, productIds);
  const products = new Map(
    (await tx.accItem.findMany({ where: { id: { in: productIds } }, select: { id: true, title: true, hasSerial: true, unit: true, packUnit: true, packSize: true } })).map((p) => [p.id, p]),
  );

  // ── سفارش خرید/فروش ── هر ردیف حداکثر تا مانده‌ی ردیف سفارش (منهای فاکتورهای دیگر، پیش‌نویس هم)
  const poIds = [...new Set(input.lines.map((l) => l.poLineId).filter((x): x is string => !!x))];
  if (poIds.length && type !== "PURCHASE" && type !== "SALES") throw new AccError("فقط فاکتور خرید یا فروش به سفارش وصل می‌شود");
  const poLines = new Map(
    (await tx.accPurchaseOrderLine.findMany({ where: { id: { in: poIds } }, include: { order: { select: { id: true, kind: true, number: true, status: true, partyId: true } } } })).map((l) => [l.id, l]),
  );
  const poUsed = await poLineProgress(tx, poIds, id);
  const poOrderIds = new Set([...poLines.values()].map((l) => l.order.id));
  if (poOrderIds.size > 1) throw new AccError("ردیف‌های یک فاکتور فقط از یک سفارش می‌آیند");
  const poKind = (k: string) => ORDER_KINDS[k === "SALES" ? "SALES" : "PURCHASE"];
  // بسته‌ی ردیف‌های همین فاکتور — ویرایش فاکتور قدیمی بعد از عوض شدن بسته‌ی کالا نمی‌ایستد
  const prevPack = current
    ? new Set((await tx.accInvoiceLine.findMany({ where: { invoiceId: current.id, packSize: { not: null } }, select: { productId: true, packSize: true } })).map((l) => `${l.productId}|${l.packSize}`))
    : new Set<string>();
  const prevPo = current ? new Set((await tx.accInvoiceLine.findMany({ where: { invoiceId: current.id, poLineId: { not: null } }, select: { poLineId: true } })).map((l) => l.poLineId)) : new Set();

  const lines: (Required<Omit<InvoiceLineInput, "discount" | "vatRateBp" | "title" | "serials">> & { title: string; discount: bigint; vatRateBp: number; serials: string[] })[] = [];
  // ── شماره سریال ── فقط کالای سریال‌دار؛ فروش دستی و صندوق با `serialRequired` به تعداد ردیف
  const serialsOf = (l: InvoiceLineInput, productId: string | null, at: string, qty: number) => {
    const list = cleanSerialList(l.serials, `${at}: `);
    if (!productId) {
      if (list.length) throw new AccError(`${at}: ردیف خدمت شماره سریال ندارد`);
      return list;
    }
    const p = products.get(productId);
    if (list.length && !p?.hasSerial) throw new AccError(`${at}: «${p?.title ?? ""}» سریال‌دار نیست؛ در کارت کالا «سریال‌دار» را روشن کنید`);
    if (list.length > qty) throw new AccError(`${at}: ${faNum(list.length)} شماره سریال برای ${faNum(qty)} عدد زیاد است`);
    if (type === "SALES" && issue && manual && !opts.skipSerials && settings?.serialRequired && p?.hasSerial && list.length !== qty) {
      throw new AccError(`${at}: «${p.title}» سریال‌دار است؛ ${faNum(qty)} شماره سریال لازم است${list.length ? ` (${faNum(list.length)} وارد شده)` : ""}`);
    }
    return list;
  };
  for (const [i, l] of input.lines.entries()) {
    const at = `ردیف ${faNum(i + 1)}`;
    if (!Number.isInteger(l.qty) || l.qty <= 0) throw new AccError(`${at}: تعداد باید عدد صحیح مثبت باشد`);
    if (ref) {
      const rl = l.refLineId ? refLines.get(l.refLineId) : null;
      if (!rl) throw new AccError(`${at}: ردیف در فاکتور مرجع نیست`);
      const left = rl.qty - (already.get(rl.id) ?? 0) - lines.filter((x) => x.refLineId === rl.id).reduce((s, x) => s + x.qty, 0);
      if (l.qty > left) throw new AccError(`${at}: از «${rl.title}» فقط ${faNum(Math.max(0, left))} عدد قابل برگشت است`);
      // مبلغ برگشت همان مبلغ فروش/خرید اولیه است، به نسبت تعداد. ردیف بسته‌ای: بسته‌ی کامل
      // همان فی بسته را می‌گیرد؛ برگشت تکی فی هر عدد = فی بسته ÷ اندازه (گرد)
      const disc = rl.discount + rl.invoiceDiscountShare;
      const wholePacks = !!rl.packSize && l.qty % rl.packSize === 0;
      const unitItem = rl.productId ? products.get(rl.productId) : null;
      lines.push({
        productId: rl.productId,
        title: rl.title,
        unit: rl.packSize && !wholePacks ? unitItem?.unit ?? "عدد" : rl.unit,
        packSize: wholePacks ? rl.packSize : null,
        qty: l.qty,
        unitPrice: rl.packSize && !wholePacks ? divRound(rl.unitPrice, BigInt(rl.packSize)) : rl.unitPrice,
        discount: l.qty === rl.qty ? disc : divRound(disc * BigInt(l.qty), BigInt(rl.qty)),
        vatRateBp: rl.vatRateBp,
        accountId: rl.accountId,
        refLineId: rl.id,
        orderItemId: rl.orderItemId,
        taxCode: rl.taxCode,
        poLineId: null,
        serials: serialsOf(l, rl.productId, at, l.qty),
        bundleTitle: rl.bundleTitle,
      });
      continue;
    }
    if (l.poLineId) {
      const pl = poLines.get(l.poLineId);
      if (!pl) throw new AccError(`${at}: ردیف سفارش پیدا نشد`);
      const K = poKind(pl.order.kind);
      if (K.invoiceType !== type) throw new AccError(`${at}: ${K.title} فقط به ${K.invoiceLabel} وصل می‌شود`);
      // ردیفی که از قبل در همین فاکتور بود با بسته شدن سفارش بیرون نمی‌افتد (ویرایش فاکتور صادرشده)
      if (pl.order.status !== "OPEN" && !prevPo.has(pl.id)) throw new AccError(`${at}: ${K.title} ${faNum(pl.order.number)} باز نیست`);
      if (pl.order.partyId !== partyId) throw new AccError(`${at}: ${K.title} ${faNum(pl.order.number)} مال ${K.party} دیگری است`);
      if (l.productId && l.productId !== pl.productId) throw new AccError(`${at}: کالای ردیف با سفارش یکی نیست`);
      const u = poUsed.get(pl.id);
      const left = pl.qty - (u?.received ?? 0) - (u?.draft ?? 0) - lines.filter((x) => x.poLineId === pl.id).reduce((s, x) => s + x.qty, 0);
      if (l.qty > left) throw new AccError(`${at}: از «${pl.title}» در سفارش ${faNum(pl.order.number)} فقط ${faNum(Math.max(0, left))} عدد مانده؛ اضافه را در ردیف جدا (بی‌سفارش) بنویسید`);
    }
    const productId = l.productId || null;
    if (productId && !products.has(productId)) throw new AccError(`${at}: کالا پیدا نشد`);
    const title = l.title?.trim() || (productId ? products.get(productId)!.title : "");
    // ── بسته ── فقط کالایی که در کارتش بسته دارد (یا همین فاکتور قبلاً با همان بسته داشت)
    let packSize: number | null = null;
    let unit = l.unit?.trim() || null;
    if (l.packSize) {
      const p = productId ? products.get(productId) : null;
      if (!p) throw new AccError(`${at}: ردیف خدمت بسته ندارد`);
      if (p.packSize !== l.packSize && !prevPack.has(`${productId}|${l.packSize}`)) {
        throw new AccError(p.packSize ? `${at}: هر ${p.packUnit} از «${p.title}» ${faNum(p.packSize)} ${p.unit} است، نه ${faNum(l.packSize)}` : `${at}: «${p.title}» در کارت کالا بسته ندارد`);
      }
      if (l.qty % l.packSize) throw new AccError(`${at}: تعداد «${p.title}» باید ${p.packUnit ?? "بسته"}ی کامل باشد (مضرب ${faNum(l.packSize)})`);
      packSize = l.packSize;
      unit = (p.packSize === l.packSize ? p.packUnit : unit) || unit || "بسته";
    }
    if (!title) throw new AccError(`${at}: شرح ردیف خدمت را بنویسید`);
    let accountId = productId ? null : l.accountId || null;
    if (!productId) {
      if (!accountId && salesSide) {
        accountId = (await tx.accAccount.findUnique({ where: { systemKey: "SERVICE_REVENUE" }, select: { id: true } }))?.id ?? null;
      }
      if (!accountId) throw new AccError(`${at}: حساب ردیف «${title}» را انتخاب کنید`);
      await validateServiceAccount(tx, accountId, salesSide, at);
    }
    lines.push({
      productId,
      title,
      unit,
      packSize,
      qty: l.qty,
      unitPrice: l.unitPrice,
      discount: l.discount ?? 0n,
      vatRateBp: manual && !settings?.vatEnabled ? 0 : l.vatRateBp ?? 0,
      accountId,
      refLineId: null,
      orderItemId: l.orderItemId ?? null,
      taxCode: l.taxCode ?? null,
      poLineId: l.poLineId ?? null,
      serials: serialsOf(l, productId, at, l.qty),
      bundleTitle: l.bundleTitle ?? null,
    });
  }

  const pricesIncludeVat = ref ? ref.pricesIncludeVat : !!input.pricesIncludeVat;
  const invoiceDiscount = ref ? 0n : input.invoiceDiscount ?? 0n;
  const additions = input.additions ?? 0n;
  const hasProducts = lines.some((l) => l.productId);
  if (type === "PURCHASE" && additions > 0n && !hasProducts) throw new AccError("کرایه‌ی خرید روی بهای کالا پخش می‌شود؛ فاکتور بی‌کالا کرایه نمی‌گیرد");
  if (type === "PURCHASE_RETURN" && additions > 0n) throw new AccError("برگشت از خرید اضافات ندارد");
  if (ref && input.invoiceDiscount) throw new AccError("برگشتی تخفیف جدا نمی‌گیرد؛ تخفیف فاکتور مرجع به نسبت برمی‌گردد");

  let calc;
  try {
    calc = calcInvoice({ lines, invoiceDiscount, additions, pricesIncludeVat });
  } catch (e) {
    if (e instanceof CalcError) throw new AccError(e.message);
    throw e;
  }

  // ── سقف اعتبار (فاز ۱۰) — فقط فروش دستی؛ فاکتور خودکار سایت/بازارگاه هرگز نمی‌ایستد ──
  if (type === "SALES" && issue && manual && party.creditLimit !== null && !opts.allowOverCredit) {
    const bal = await tx.accVoucherLine.aggregate({
      where: { isVoid: false, partyId, account: { class: { in: ["ASSET", "LIABILITY"] } }, ...(current?.voucherId ? { voucherId: { not: current.voucherId } } : {}) },
      _sum: { debit: true, credit: true },
    });
    const after = (bal._sum.debit ?? 0n) - (bal._sum.credit ?? 0n) + calc.total;
    if (after > party.creditLimit) {
      throw new AccError(
        `OVER_CREDIT: با این فاکتور طلب از «${party.name}» به ${formatAmount(after)} تومان می‌رسد؛ سقف اعتبارش ${formatAmount(party.creditLimit)} است`,
        409,
      );
    }
  }

  // ── انبار ──
  let warehouseId: string | null = null;
  if (hasProducts && type !== "PROFORMA") {
    warehouseId = input.warehouseId || current?.warehouseId || (await ensureDefaultWarehouse(tx)).id;
    const wh = await tx.accWarehouse.findUnique({ where: { id: warehouseId } });
    if (!wh) throw new AccError("انبار پیدا نشد");
    if (!wh.isActive) throw new AccError(`انبار «${wh.name}» غیرفعال است`);
  }

  // ── شماره ──
  let number = current?.number ?? null;
  if (issue && (!number || current?.yearId !== year.id)) number = await nextNumber(tx, year.id, seqKey(type));

  const snap = input.partySnapshot ?? {};
  const pick = <K extends keyof PartySnapshot>(k: K, fallback: string | null) => (snap[k] !== undefined ? snap[k]?.trim() || null : fallback);
  const data = {
    type,
    yearId: year.id,
    number,
    date: input.date,
    dueDate: input.dueDate ?? null,
    validUntil: type === "PROFORMA" ? input.validUntil ?? null : null,
    status: issue ? ("ISSUED" as const) : ("DRAFT" as const),
    proformaState: type === "PROFORMA" ? current?.proformaState ?? "OPEN" : null,
    partyId,
    warehouseId,
    pricesIncludeVat,
    partyName: pick("name", party.name) ?? party.name,
    partyNationalId: pick("nationalId", party.nationalId),
    partyEconomicCode: pick("economicCode", party.economicCode),
    partyPostalCode: pick("postalCode", party.postalCode),
    partyAddress: pick("address", [party.city, party.address].filter(Boolean).join("، ") || null),
    partyPhone: pick("phone", party.mobile ?? party.phone),
    subtotal: calc.subtotal,
    lineDiscount: calc.lineDiscount,
    invoiceDiscount: calc.invoiceDiscount,
    additions: calc.additions,
    additionsTitle: calc.additions > 0n ? input.additionsTitle?.trim() || (salesSide ? "هزینه‌ی ارسال" : "کرایه‌ی حمل") : null,
    vatTotal: calc.vatTotal,
    total: calc.total,
    note: input.note?.trim() || null,
    returnReason: input.type === "SALES_RETURN" ? input.returnReason?.trim().slice(0, 200) || null : null,
    refInvoiceId: ref?.id ?? null,
    purchaseOrderId: [...poOrderIds][0] ?? null,
    ...(issue && !current?.issuedAt ? { issuedAt: new Date() } : {}),
  };

  let inv: AccInvoice;
  if (current) {
    if (current.status === "ISSUED" && MOVE_TYPE[type]) {
      // حرکت‌های قبلی پیش از پاک شدن ردیف‌ها برداشته می‌شوند
      await removeMoves(tx, INVOICE_SOURCE, current.id, actor, { shopStock: opts.shopStock });
    }
    inv = await tx.accInvoice.update({ where: { id: current.id }, data });
    await tx.accInvoiceLine.deleteMany({ where: { invoiceId: current.id } });
  } else {
    inv = await tx.accInvoice.create({
      data: {
        ...data,
        channel: input.channel ?? "MANUAL",
        platformCode: input.platformCode ?? null,
        orderId: input.orderId ?? null,
        sourceKey: input.sourceKey ?? null,
        convertedFromId: input.convertedFromId ?? null,
        createdById: actor.id ?? null,
        createdByName: actor.name,
      },
    });
  }
  await tx.accInvoiceLine.createMany({
    data: lines.map((l, i) => ({
      invoiceId: inv.id,
      seq: i + 1,
      productId: l.productId,
      title: l.title,
      unit: l.unit,
      packSize: l.packSize,
      qty: l.qty,
      unitPrice: l.unitPrice,
      discount: l.discount,
      invoiceDiscountShare: calc.lines[i].share,
      vatRateBp: l.vatRateBp,
      vatAmount: calc.lines[i].vatAmount,
      lineTotal: calc.lines[i].lineTotal,
      accountId: l.accountId,
      refLineId: l.refLineId,
      orderItemId: l.orderItemId,
      taxCode: l.taxCode,
      poLineId: l.poLineId,
      serials: l.serials,
      bundleTitle: l.bundleTitle,
    })),
  });

  if (issue && MOVE_TYPE[type]) {
    await applyMoves(tx, await invoiceMoves(tx, inv.id), actor, { shopStock: opts.shopStock });
    if (!opts.skipSerials) await postSerials(tx, { sourceType: INVOICE_SOURCE, sourceId: inv.id, date: inv.date }, await invoiceSerials(tx, inv.id), actor);
    await buildInvoiceVoucher(tx, inv.id, actor);
  }
  if (before) {
    const after = await invoiceSnapshot(tx, inv.id);
    const changes = [
      diff("تاریخ", before.date, after.date),
      diff("طرف حساب", before.party, after.party),
      diff("انبار", before.warehouse, after.warehouse),
      diff("ردیف‌ها", before.lines, after.lines),
      ...itemChanges(before.items, after.items),
      diff("تخفیف", before.discount, after.discount, fmtAmount),
      diff("مالیات", before.vat, after.vat, fmtAmount),
      diff("مبلغ کل", before.total, after.total, fmtAmount),
    ].filter((c): c is DocChange => !!c);
    const out = await tx.accInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    await logDoc(tx, {
      docType: "AccInvoice",
      docId: out.id,
      kind: out.type,
      number: out.number,
      docDate: out.date,
      partyName: out.partyName,
      action: "EDIT",
      totalBefore: before.total,
      totalAfter: out.total,
      changes: changes.length ? changes : [{ label: "ذخیره بدون تغییر در مبلغ و ردیف‌ها", before: "—", after: "—" }],
    }, actor);
    return out;
  }
  return tx.accInvoice.findUniqueOrThrow({ where: { id: inv.id } });
}

/** خلاصه‌ی خوانای فاکتور برای مقایسه‌ی پیش و پس از ویرایش (دفتر ویرایش‌ها) */
async function invoiceSnapshot(tx: Tx, id: string) {
  const inv = await tx.accInvoice.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { seq: "asc" } } } });
  const wh = inv.warehouseId ? await tx.accWarehouse.findUnique({ where: { id: inv.warehouseId }, select: { name: true } }) : null;
  const items = new Map<string, string>();
  for (const l of inv.lines) items.set(l.title, `${items.has(l.title) ? `${items.get(l.title)} + ` : ""}${l.packSize ? lineQtyText(l, faNum) : faNum(l.qty)} × ${formatAmount(l.unitPrice)}`);
  return {
    date: inv.date.toISOString().slice(0, 10),
    party: inv.partyName,
    warehouse: wh?.name ?? "—",
    lines: `${faNum(inv.lines.length)} ردیف، ${faNum(inv.lines.reduce((s, l) => s + l.qty, 0))} عدد`,
    items,
    discount: inv.lineDiscount + inv.invoiceDiscount,
    vat: inv.vatTotal,
    total: inv.total,
  };
}

/** ردیف‌هایی که تعداد یا فی‌شان عوض شد، اضافه یا حذف شدند — حداکثر ۱۰ تا */
function itemChanges(before: Map<string, string>, after: Map<string, string>): DocChange[] {
  const out: DocChange[] = [];
  for (const title of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(title) ?? "—";
    const b = after.get(title) ?? "—";
    if (a !== b) out.push({ label: title, before: a, after: b });
  }
  return out.length > 10 ? [...out.slice(0, 10), { label: `و ${faNum(out.length - 10)} ردیف دیگر`, before: "", after: "" }] : out;
}

/** گردش سریال‌های یک فاکتور صادرشده — برگشتی فقط سریال‌های ردیف مرجع (اگر داشت) */
async function invoiceSerials(tx: Tx, invoiceId: string): Promise<SerialEntry[]> {
  const inv = await tx.accInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: { orderBy: { seq: "asc" } } } });
  const type = MOVE_TYPE[inv.type] as SerialMoveType | null;
  const rows = inv.lines.filter((l) => l.productId && l.serials.length);
  if (!type || !rows.length) return [];
  const refIds = rows.map((l) => l.refLineId).filter((x): x is string => !!x);
  const refs = new Map(refIds.length ? (await tx.accInvoiceLine.findMany({ where: { id: { in: refIds } }, select: { id: true, serials: true } })).map((r) => [r.id, r.serials]) : []);
  return rows.map((l) => ({
    productId: l.productId!,
    warehouseId: inv.warehouseId!,
    type,
    serials: l.serials,
    sourceLineId: l.id,
    partyId: inv.partyId,
    label: `ردیف ${faNum(l.seq)}`,
    allowed: l.refLineId ? refs.get(l.refLineId) ?? null : null,
  }));
}

/** حرکت‌های کاردکس یک فاکتور صادرشده از روی ردیف‌های ذخیره‌شده */
export async function invoiceMoves(tx: Tx, invoiceId: string): Promise<MoveInput[]> {
  const inv = await tx.accInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: { orderBy: { seq: "asc" } } } });
  const moveType = MOVE_TYPE[inv.type];
  if (!moveType) return [];
  const products = inv.lines.filter((l) => l.productId);
  if (!products.length) return [];

  const base = { warehouseId: inv.warehouseId!, date: inv.date, type: moveType, sourceType: INVOICE_SOURCE, sourceId: inv.id };

  if (inv.type === "PURCHASE") {
    // بهای ورود = خالص ردیف + سهم کرایه به نسبت خالص؛ باقی تقسیم در سند روی «گرد کردن»
    const nets = products.map((l) => l.lineTotal - l.vatAmount);
    const freight = allocate(inv.additions, nets);
    return products.map((l, i) => ({
      ...base,
      productId: l.productId!,
      qty: l.qty,
      unitCost: (nets[i] + freight[i]) / BigInt(l.qty),
      sourceLineId: l.id,
    }));
  }

  if (inv.type === "SALES_RETURN") {
    // برگشت با همان بهای خروج اولیه (بخش ۵)؛ بی‌مرجع با میانگین فعلی
    const refIds = products.map((l) => l.refLineId).filter((x): x is string => !!x);
    const outMoves = refIds.length
      ? await tx.accStockMove.findMany({ where: { sourceType: INVOICE_SOURCE, sourceLineId: { in: refIds }, type: "SALE" } })
      : [];
    const byRef = new Map(outMoves.map((m) => [m.sourceLineId!, m.unitCost]));
    const costs = new Map(
      (await tx.accProductCost.findMany({ where: { productId: { in: products.map((l) => l.productId!) } } })).map((c) => [
        c.productId,
        c.avgCost > 0n ? c.avgCost : c.lastCost,
      ]),
    );
    return products.map((l) => ({
      ...base,
      productId: l.productId!,
      qty: l.qty,
      unitCost: (l.refLineId ? byRef.get(l.refLineId) : undefined) ?? costs.get(l.productId!) ?? 0n,
      sourceLineId: l.id,
    }));
  }

  return products.map((l) => ({ ...base, productId: l.productId!, qty: l.qty, sourceLineId: l.id }));
}

/** سند یک فاکتور صادرشده — از مبالغ ردیف‌ها و بهای واقعی حرکت‌های کاردکس */
export async function buildInvoiceVoucher(tx: Tx, invoiceId: string, actor: Actor): Promise<void> {
  const inv = await tx.accInvoice.findUnique({ where: { id: invoiceId }, include: { lines: { orderBy: { seq: "asc" } } } });
  const source = inv ? VOUCHER_SOURCE[inv.type] : null;
  if (!inv || inv.status !== "ISSUED" || !source) return;

  const moves = await tx.accStockMove.findMany({ where: { sourceType: INVOICE_SOURCE, sourceId: inv.id } });
  const kardex = moves.reduce((s, m) => s + m.totalCost, 0n);
  const party = inv.partyId;

  // جمع هر حساب — ردیف‌های هم‌حساب یکی می‌شوند تا سند خوانا بماند
  const rows = new Map<string, LineInput>();
  const put = (key: { accountKey?: string; accountId?: string }, side: "debit" | "credit", amount: bigint, description: string, partyId?: string) => {
    if (amount === 0n) return;
    if (amount < 0n) {
      side = side === "debit" ? "credit" : "debit";
      amount = -amount;
    }
    const k = `${key.accountKey ?? key.accountId}|${side}|${partyId ?? ""}`;
    const r = rows.get(k);
    if (r) r[side] = (r[side] ?? 0n) + amount;
    else rows.set(k, { ...key, partyId: partyId ?? null, [side]: amount, description });
  };

  const net = (l: (typeof inv.lines)[number]) => l.lineTotal - l.vatAmount;
  const productNet = inv.lines.filter((l) => l.productId).reduce((s, l) => s + net(l), 0n);

  switch (inv.type) {
    case "SALES": {
      put({ accountKey: "AR" }, "debit", inv.total, "فروش", party);
      put({ accountKey: "SALES_DISCOUNT" }, "debit", inv.lineDiscount + inv.invoiceDiscount, "تخفیف فروش");
      for (const l of inv.lines) {
        const gross = lineGross(l) - (inv.pricesIncludeVat ? l.vatAmount : 0n);
        put(l.productId ? { accountKey: "SALES" } : { accountId: l.accountId! }, "credit", gross, l.productId ? "فروش کالا" : l.title);
      }
      put({ accountKey: "SHIPPING_REVENUE" }, "credit", inv.additions, inv.additionsTitle ?? "درآمد ارسال");
      put({ accountKey: "VAT_SALES" }, "credit", inv.vatTotal, "مالیات بر ارزش افزوده");
      put({ accountKey: "COGS" }, "debit", kardex, "بهای تمام‌شده‌ی کالای فروش‌رفته");
      put({ accountKey: "INVENTORY" }, "credit", kardex, "خروج کالا");
      break;
    }
    case "SALES_RETURN": {
      put({ accountKey: "SALES_RETURN" }, "debit", productNet, "برگشت از فروش");
      for (const l of inv.lines) if (!l.productId) put({ accountId: l.accountId! }, "debit", net(l), l.title);
      put({ accountKey: "VAT_SALES" }, "debit", inv.vatTotal, "مالیات برگشت از فروش");
      put({ accountKey: "SHIPPING_REVENUE" }, "debit", inv.additions, inv.additionsTitle ?? "برگشت هزینه‌ی ارسال");
      put({ accountKey: "AR" }, "credit", inv.total, "برگشت از فروش", party);
      put({ accountKey: "INVENTORY" }, "debit", kardex, "ورود کالای برگشتی");
      put({ accountKey: "COGS" }, "credit", kardex, "برگشت بهای تمام‌شده");
      break;
    }
    case "PURCHASE": {
      put({ accountKey: "INVENTORY" }, "debit", kardex, "خرید کالا");
      // خرده‌ی تقسیم بهای کل ردیف بر تعداد — کاردکس بهای واحد صحیح نگه می‌دارد
      put({ accountKey: "ROUNDING" }, "debit", productNet + inv.additions - kardex, "گرد کردن بهای واحد");
      for (const l of inv.lines) if (!l.productId) put({ accountId: l.accountId! }, "debit", net(l), l.title);
      put({ accountKey: "VAT_PURCHASE" }, "debit", inv.vatTotal, "مالیات بر ارزش افزوده‌ی خرید");
      put({ accountKey: "AP" }, "credit", inv.total, "خرید", party);
      break;
    }
    case "PURCHASE_RETURN": {
      put({ accountKey: "AP" }, "debit", inv.total, "برگشت از خرید", party);
      put({ accountKey: "VAT_PURCHASE" }, "credit", inv.vatTotal, "مالیات برگشت از خرید");
      for (const l of inv.lines) if (!l.productId) put({ accountId: l.accountId! }, "credit", net(l), l.title);
      put({ accountKey: "INVENTORY" }, "credit", kardex, "خروج کالای برگشتی");
      // کالا با میانگین روز خارج می‌شود، تأمین‌کننده با قیمت خرید حساب می‌کند — اختلاف به بهای تمام‌شده
      put({ accountKey: "COGS" }, "credit", productNet - kardex, "اختلاف بهای برگشت از خرید");
      break;
    }
  }

  const lines = [...rows.values()];
  const label = INVOICE_TYPE_LABELS[inv.type];
  const input = { date: inv.date, description: `${label} ${faNum(inv.number ?? 0)} — ${inv.partyName}`, lines, actor };

  if (lines.length < 2) {
    if (inv.voucherId) {
      await voidVoucher(tx, inv.voucherId, "فاکتور مبلغی ندارد", actor, { fromSource: true });
      await tx.accInvoice.update({ where: { id: inv.id }, data: { voucherId: null } });
    }
    return;
  }
  const existing = inv.voucherId ? await tx.accVoucher.findUnique({ where: { id: inv.voucherId } }) : null;
  if (existing && existing.status === "POSTED") {
    const v = await rebuildVoucher(tx, existing.id, input);
    if (v.id !== existing.id) await tx.accInvoice.update({ where: { id: inv.id }, data: { voucherId: v.id } });
  } else {
    const v = await postVoucher(tx, { ...input, source, sourceId: inv.id });
    await tx.accInvoice.update({ where: { id: inv.id }, data: { voucherId: v.id } });
  }
}

registerCostRebuilder(INVOICE_SOURCE, (tx, id, actor) => buildInvoiceVoucher(tx, id, actor));

/** ابطال — کاردکس و سند خنثی می‌شوند؛ شماره می‌ماند (بی‌حفره) */
export async function voidInvoice(tx: Tx, id: string, reason: string, actor: Actor, opts: { shopStock?: boolean } = {}): Promise<AccInvoice> {
  const inv = await tx.accInvoice.findUnique({ where: { id } });
  if (!inv) throw new AccError("فاکتور پیدا نشد", 404);
  if (inv.status === "VOID") return inv;
  if (inv.status === "DRAFT") throw new AccError("پیش‌نویس ابطال نمی‌شود؛ حذفش کنید");
  if (!reason.trim()) throw new AccError("دلیل ابطال را بنویسید");
  if (inv.type === "PROFORMA" && inv.proformaState === "CONVERTED") {
    throw new AccError("این پیش‌فاکتور به فاکتور تبدیل شده؛ فاکتورش را باطل کنید");
  }
  await assertNoLiveReturns(tx, inv, "باطل");
  if (inv.paidTotal > 0n) throw new AccError("برای این فاکتور دریافت یا پرداخت ثبت شده؛ اول آن را جدا کنید", 409);
  if (await tx.accInstallmentPlan.count({ where: { invoiceId: inv.id } })) throw new AccError("این فاکتور برنامه‌ی اقساط دارد؛ اول برنامه را باطل کنید", 409);

  if (MOVE_TYPE[inv.type]) {
    await assertPostable(tx, inv.date);
    await removeMoves(tx, INVOICE_SOURCE, inv.id, actor, { shopStock: opts.shopStock });
    await clearSerials(tx, INVOICE_SOURCE, inv.id, actor);
    if (inv.voucherId) await voidVoucher(tx, inv.voucherId, `ابطال ${INVOICE_TYPE_LABELS[inv.type]}: ${reason.trim()}`, actor, { fromSource: true });
  }
  if (inv.convertedFromId) {
    await tx.accInvoice.update({ where: { id: inv.convertedFromId }, data: { proformaState: "OPEN" } });
  }
  await logDoc(tx, { docType: "AccInvoice", docId: inv.id, kind: inv.type, number: inv.number, docDate: inv.date, partyName: inv.partyName, action: "VOID", reason, totalBefore: inv.total }, actor);
  return tx.accInvoice.update({
    where: { id },
    data: { status: "VOID", voidReason: `${reason.trim()} — ${actor.name}` },
  });
}

export async function deleteDraft(tx: Tx, id: string): Promise<void> {
  const inv = await tx.accInvoice.findUnique({ where: { id } });
  if (!inv) throw new AccError("فاکتور پیدا نشد", 404);
  if (inv.status !== "DRAFT") throw new AccError("فقط پیش‌نویس حذف می‌شود؛ فاکتور صادرشده باطل می‌شود");
  await tx.accInvoice.delete({ where: { id } });
}

/** پیش‌فاکتور ← فاکتور فروش صادرشده با همان اقلام و مبالغ */
export async function convertProforma(tx: Tx, id: string, date: Date, actor: Actor, warehouseId?: string | null): Promise<AccInvoice> {
  const pf = await tx.accInvoice.findUnique({ where: { id }, include: { lines: { orderBy: { seq: "asc" } } } });
  if (!pf || pf.type !== "PROFORMA") throw new AccError("پیش‌فاکتور پیدا نشد", 404);
  if (pf.status !== "ISSUED") throw new AccError(pf.status === "VOID" ? "پیش‌فاکتور باطل شده است" : "اول پیش‌فاکتور را صادر کنید");
  if (pf.proformaState === "CONVERTED") throw new AccError("این پیش‌فاکتور قبلاً تبدیل شده است", 409);

  const inv = await saveInvoice(
    tx,
    null,
    {
      type: "SALES",
      date,
      partyId: pf.partyId,
      warehouseId,
      pricesIncludeVat: pf.pricesIncludeVat,
      invoiceDiscount: pf.invoiceDiscount,
      additions: pf.additions,
      additionsTitle: pf.additionsTitle,
      note: pf.note,
      convertedFromId: pf.id,
      partySnapshot: {
        name: pf.partyName,
        nationalId: pf.partyNationalId,
        economicCode: pf.partyEconomicCode,
        postalCode: pf.partyPostalCode,
        address: pf.partyAddress,
        phone: pf.partyPhone,
      },
      lines: pf.lines.map((l) => ({
        productId: l.productId,
        title: l.title,
        unit: l.unit,
        packSize: l.packSize,
        qty: l.qty,
        unitPrice: l.unitPrice,
        discount: l.discount,
        vatRateBp: l.vatRateBp,
        accountId: l.accountId,
        taxCode: l.taxCode,
        serials: l.serials,
      })),
    },
    { issue: true },
    actor,
  );
  await tx.accInvoice.update({ where: { id: pf.id }, data: { proformaState: "CONVERTED" } });
  return inv;
}
