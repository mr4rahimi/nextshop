"use client";

/**
 * صفحه‌ی صندوق (پیشخوان) — docs/plans/inventory-items.md بخش ۱۳.
 *
 * تمام‌صفحه و بی‌قاب پنل. کادر اسکن همیشه فعال است: بارکد، کد تازه، کد قبلی یا نام.
 * کد قبلیِ چندرنگ/چندسایز پنجره‌ی رنگ × سایز باز می‌کند؛ بارکد رسید (`POS12`) مرجوعی.
 *
 * میانبرها: F2 اسکن · F3 فروشنده · F4 تخفیف · F6 مشتری · F7 سبد معلق · F8 مرجوعی ·
 * F9 پرداخت نقد · F10 پرداخت کارتی · ↑↓ ردیف · + − تعداد · عدد* تعداد · Delete حذف ردیف · Esc
 *
 * ⚠️ پنجره‌ی رسید پیش از `await` باز می‌شود (تله‌ی ۴۱ حسابداری).
 * ⚠️ مبلغ دقیق مرجوعی را فقط سرور می‌داند (سهم تخفیف گرد می‌شود) — با مرجوعی، جمع از
 *    `?quote=1` می‌آید و پرداخت نقد همیشه «باقی» فرستاده می‌شود.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight, ArrowRight, Banknote, Building2, FileText, NotebookPen, ClipboardList, CreditCard, IdCard, Lock, Minus, PauseCircle, Percent, Plus, Printer, RotateCcw, ScanLine, ShoppingBag, Trash2, User, UserRound, X,
} from "lucide-react";
import { calcInvoice } from "@/lib/accounting/invoices/calc";
import { parseAmountInput } from "@/lib/accounting/money";
import { couponAmount } from "@/lib/club/coupon-calc";
import HelpButton from "@/components/admin/worklist/HelpButton";
import type { PartyOption } from "../PartyPicker";
import CustomerSheet from "./CustomerSheet";
import { api } from "../ui";
import ModelPicker from "./ModelPicker";
import PaySheet, { type PayOrg, type PayResult } from "./PaySheet";
import ReturnSheet, { type Returnable } from "./ReturnSheet";
import { CloseShift, OpenShift } from "./ShiftPanels";
import { B, Kbd, TICKET_KIND, abs, beep, faNum, formatAmount, local, timeFa, type ModelPick, type PosGift, type PosItem, type PosMember, type ScanResult, type ShiftSummary } from "./shared";

interface Boot {
  terminal: {
    id: string;
    name: string;
    roundTo: number;
    receiptTitle?: string | null;
    receiptHeader?: string | null;
    receiptFooter?: string | null;
    receiptQr?: string | null;
    receiptQrCaption?: string | null;
    receiptShowStaff?: boolean;
    paperMm?: number;
    isActive: boolean;
    warehouseName: string;
    cash: { id: string; name: string } | null;
    card: { id: string; name: string } | null;
    readers?: { id: string; name: string }[];
    transfers?: { id: string; name: string; bankName: string | null; cardNo: string | null }[];
  };
  shift: ShiftSummary | null;
  sellers: { id: string; code: number; name: string }[];
  cashBook: string;
  store?: { name: string | null; phone: string | null };
  orgs?: PayOrg[];
  lastKeptFloat: string | null;
  cashier: string;
  serialRequired: boolean;
  /** کارت اشتراک در صندوق روشن است */
  clubCards: boolean;
  /** صدور کارت در صندوق: سطح پیش‌فرض و (فقط مدیر صندوق) همه‌ی سطح‌ها */
  clubIssue: { defaultTier: IssueTier | null; tiers: IssueTier[] } | null;
  can: { manage: boolean };
}

interface IssueTier {
  id: string;
  title: string;
  color: string | null;
  cardChargeBp: number | null;
  posDiscountBp: number;
}

interface Line {
  key: string;
  productId: string;
  code: string;
  title: string;
  image: string | null;
  qty: number;
  unitPrice: string;
  basePrice: string;
  discount: string;
  stock: number;
  hasSerial: boolean;
  /** شماره سریال هر عدد (کالای سریال‌دار) */
  serials: string[];
}
interface RetLine {
  key: string;
  refLineId: string | null;
  productId: string;
  title: string;
  qty: number;
  max: number;
  each: string;
  /** سریال‌های قابل برگشت ردیف رسید؛ خالی = بی‌سریال */
  serialChoices: string[];
  serials: string[];
}
interface RetState {
  /** null = بی‌رسید (مدیر) */
  src: Returnable | null;
  lines: RetLine[];
  /** دلیل مرجوعی (webhesab-parity.md بخش ۳۴.۱) */
  reason?: string;
}
interface Held {
  at: string;
  lines: Line[];
  ret: RetState | null;
  party: PartyOption | null;
  discount: string;
  coupon?: PosCoupon | null;
}
/** کد تخفیف پذیرفته‌شده (webhesab-parity.md بخش ۲۶) — مبلغ را صندوق با هر تغییر سبد دوباره حساب می‌کند */
interface PosCoupon {
  code: string;
  title: string | null;
  type: "PERCENT" | "FIXED" | "FREE_SHIP";
  value: string;
  maxDiscount: string;
  minOrderTotal: string;
}
type Modal = null | "seller" | "party" | "card" | "swipe" | "pay" | "return" | "model" | "list" | "discount" | "held" | "close" | "tickets" | "serial";

let keySeq = 0;
const newKey = () => `k${++keySeq}`;

export default function PosRegister({ terminalId }: { terminalId: string }) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [party, setParty] = useState<PartyOption | null>(null);
  /** کارت اشتراک مشتری رسید (بخش ۲۳ هم‌ترازی) */
  const [member, setMember] = useState<PosMember | null>(null);
  /** شماره‌ی کارت خامِ کشیده‌شده برای پنجره‌ی صدور */
  const [cardDraft, setCardDraft] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [ret, setRet] = useState<RetState | null>(null);
  const [blind, setBlind] = useState(false);
  const [discount, setDiscount] = useState("");
  const [coupon, setCoupon] = useState<PosCoupon | null>(null);
  /** بن کارت‌های اسکن‌شده برای پرداخت (بخش ۲۷) — به ترتیب اسکن خرج می‌شوند */
  const [gifts, setGifts] = useState<PosGift[]>([]);
  const [sel, setSel] = useState(0);
  const [modal, setModal] = useState<Modal>(null);
  const [payStart, setPayStart] = useState<"cash" | "card" | "transfer" | "credit" | "org">("cash");
  const [pick, setPick] = useState<ModelPick | null>(null);
  const [list, setList] = useState<PosItem[]>([]);
  const [returnCode, setReturnCode] = useState<string | undefined>();
  const [q, setQ] = useState("");
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [quote, setQuote] = useState<{ saleTotal: string; returnTotal: string; net: string; clubRestored?: string; giftRestored?: string; orgRestored?: string } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  /** تخفیف بالای سقف صندوقدار — پنجره‌ی رمز مدیر (بخش ۳۴.۸) */
  const [capAsk, setCapAsk] = useState<{ msg: string; p: PayResult; override: boolean } | null>(null);
  const [last, setLast] = useState<{ id: string; number: number; net: bigint; change: bigint; kind: string } | null>(null);
  const [printOn, setPrintOn] = useState(true);
  const [held, setHeld] = useState<Held[]>([]);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  /** ردیف سبد که پنجره‌ی سریالش باز است */
  const [serialKey, setSerialKey] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const b = await api<Boot>(`/api/admin/accounting/pos/terminals/${terminalId}`);
      setBoot(b);
      setSellerId((cur) => {
        const saved = cur ?? local.get<string | null>(`pos:seller:${terminalId}`, null);
        return b.sellers.some((s) => s.id === saved) ? saved : null;
      });
    } catch (e) {
      setBootError(e instanceof Error ? e.message : "بارگذاری نشد");
    }
  }, [terminalId]);

  useEffect(() => {
    load();
    setHeld(local.get<Held[]>(`pos:held:${terminalId}`, []));
    setPrintOn(local.get<boolean>("pos:print", true));
  }, [load, terminalId]);

  const flash = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    if (tone === "err") beep(false);
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), tone === "err" ? 4000 : 2200);
  }, []);

  const focusScan = useCallback(() => window.setTimeout(() => scanRef.current?.focus(), 30), []);
  useEffect(() => {
    if (!modal) focusScan();
  }, [modal, focusScan]);

  // فروشنده لازم و انتخاب نشده ← پنجره‌ی فروشنده
  useEffect(() => {
    if (boot?.shift && boot.sellers.length && !sellerId && !modal) setModal("seller");
  }, [boot, sellerId, modal]);

  const seller = boot?.sellers.find((s) => s.id === sellerId) ?? null;
  const roundTo = BigInt(boot?.terminal.roundTo ?? 0);

  // مشتری رسید: با مرجوعی رسیددار همان خریدار رسید است
  const ticketPartyId = ret?.src ? (ret.src.walkIn ? null : ret.src.partyId) : party?.id ?? null;
  useEffect(() => {
    if (!boot?.clubCards || !ticketPartyId) {
      setMember(null);
      return;
    }
    let live = true;
    api<{ member: PosMember | null }>(`/api/admin/accounting/pos/member?partyId=${ticketPartyId}`)
      .then((r) => live && setMember(r.member))
      .catch(() => live && setMember(null));
    return () => {
      live = false;
    };
  }, [boot?.clubCards, ticketPartyId]);
  const memberBp = member && member.partyId === ticketPartyId ? BigInt(member.tier?.discountBp ?? 0) : 0n;

  // ── جمع‌ها ──
  const sale = useMemo(() => {
    if (!lines.length) return { subtotal: 0n, discount: 0n, lineDisc: 0n, invDisc: 0n, total: 0n, rounding: 0n, member: 0n, coupon: 0n, belowMin: false, pre: 0n, valid: true };
    try {
      const c = calcInvoice({
        lines: lines.map((l) => ({ qty: l.qty, unitPrice: B(l.unitPrice), discount: B(l.discount), vatRateBp: 0 })),
        invoiceDiscount: B(discount),
        additions: 0n,
        pricesIncludeVat: true,
      });
      // همان ترتیب سرور: کد تخفیف ← تخفیف سطح کارت ← گرد کردن
      const belowMin = !!coupon && c.total < B(coupon.minOrderTotal);
      const cd = coupon && !belowMin ? couponAmount({ type: coupon.type, value: B(coupon.value), maxDiscount: B(coupon.maxDiscount) }, c.total) : 0n;
      const md = ((c.total - cd) * memberBp) / 10_000n;
      const rounding = roundTo > 0n ? (c.total - cd - md) % roundTo : 0n;
      return {
        subtotal: c.subtotal,
        discount: c.lineDiscount + c.invoiceDiscount + cd + md + rounding,
        lineDisc: c.lineDiscount,
        invDisc: c.invoiceDiscount,
        total: c.total - cd - md - rounding,
        rounding,
        member: md,
        coupon: cd,
        belowMin,
        pre: c.total,
        valid: true,
      };
    } catch {
      return { subtotal: 0n, discount: 0n, lineDisc: 0n, invDisc: 0n, total: 0n, rounding: 0n, member: 0n, coupon: 0n, belowMin: false, pre: 0n, valid: false };
    }
  }, [lines, discount, roundTo, memberBp, coupon]);
  const retApprox = useMemo(() => (ret?.lines ?? []).reduce((s, l) => s + B(l.each) * BigInt(l.qty), 0n), [ret]);
  const hasRet = !!ret?.lines.length;
  const saleTotal = hasRet && quote ? B(quote.saleTotal) : sale.total;
  const retTotal = hasRet && quote ? B(quote.returnTotal) : retApprox;
  const clubRestored = hasRet && quote?.clubRestored ? B(quote.clubRestored) : 0n;
  const giftRestored = hasRet && quote?.giftRestored ? B(quote.giftRestored) : 0n;
  const orgRestored = hasRet && quote?.orgRestored ? B(quote.orgRestored) : 0n;
  const net = hasRet && quote ? B(quote.net) : saleTotal - retTotal;
  // سهم هر بن: به ترتیب اسکن، تا مبلغ قابل پرداخت؛ بنی که حداقل خریدش نرسیده صفر
  const giftUses = useMemo(() => {
    let left = net > 0n ? net : 0n;
    return gifts.map((g) => {
      const blocked = B(g.minInvoice) > 0n && saleTotal < B(g.minInvoice);
      const use = blocked ? 0n : B(g.balance) < left ? B(g.balance) : left;
      left -= use;
      return { ...g, use, blocked };
    });
  }, [gifts, net, saleTotal]);
  const giftTotal = giftUses.reduce((s, g) => s + g.use, 0n);
  const exact = !hasRet || !!quote;
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);

  const ticketBody = useCallback(
    () => ({
      terminalId,
      sellerId,
      partyId: ret?.src ? (ret.src.walkIn ? null : ret.src.partyId) : party?.id ?? null,
      invoiceDiscount: discount || "0",
      couponCode: coupon?.code ?? null,
      sale: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice || "0", discount: l.discount || "0", serials: l.serials })),
      ret: ret?.lines.length ? { invoiceId: ret.src?.invoiceId ?? null, reason: ret.reason || null, lines: ret.lines.map((l) => ({ refLineId: l.refLineId, productId: l.productId, qty: l.qty, serials: l.serials })) } : null,
    }),
    [terminalId, sellerId, party, discount, lines, ret, coupon],
  );

  // پیش‌نمایش دقیق وقتی مرجوعی در سبد است
  useEffect(() => {
    if (!hasRet || !boot?.shift) {
      setQuote(null);
      return;
    }
    setQuote(null);
    setQuoting(true);
    const h = window.setTimeout(() => {
      api<{ quote: { saleTotal: string; returnTotal: string; net: string; clubRestored: string } }>(`/api/admin/accounting/pos/tickets?quote=1`, { method: "POST", json: { ...ticketBody(), pay: { cash: "rest", card: "0" } } })
        .then((r) => setQuote(r.quote))
        .catch((e) => flash(e.message, "err"))
        .finally(() => setQuoting(false));
    }, 350);
    return () => window.clearTimeout(h);
  }, [hasRet, ticketBody, boot?.shift, flash]);

  // ── سبد ──
  function addItem(it: PosItem, serial?: string) {
    setLast(null);
    if (serial && lines.some((l) => l.serials.includes(serial))) return flash(`سریال ${serial} در سبد هست`, "err");
    if (blind) {
      if (B(it.price) <= 0n) return flash(`«${it.title}» قیمت ندارد`, "err");
      setRet((r) => {
        const base = r && !r.src ? r : { src: null, lines: [] as RetLine[] };
        const hit = base.lines.find((l) => l.productId === it.id);
        return {
          src: null,
          lines: hit
            ? base.lines.map((l) => (l === hit ? { ...l, qty: l.qty + 1 } : l))
            : [...base.lines, { key: newKey(), refLineId: null, productId: it.id, title: it.title, qty: 1, max: 9999, each: it.price, serialChoices: [], serials: [] }],
        };
      });
      beep();
      return;
    }
    setLines((x) => {
      const i = x.findIndex((l) => l.productId === it.id && l.unitPrice === (B(it.price) > 0n ? it.price : l.unitPrice));
      if (i >= 0) {
        setSel(i);
        // ردیف سریال‌دار: هر اسکن سریال یک عدد؛ اگر عددی بی‌سریال مانده، سریال به همان می‌نشیند
        return x.map((l, k) =>
          k === i ? (serial ? { ...l, qty: l.serials.length < l.qty ? l.qty : l.qty + 1, serials: [...l.serials, serial] } : { ...l, qty: l.qty + 1 }) : l,
        );
      }
      setSel(x.length);
      return [
        ...x,
        {
          key: newKey(),
          productId: it.id,
          code: it.code,
          title: it.title,
          image: it.image,
          qty: 1,
          unitPrice: B(it.price) > 0n ? it.price : "",
          basePrice: it.price,
          discount: "",
          stock: it.stock,
          hasSerial: it.hasSerial,
          serials: serial ? [serial] : [],
        },
      ];
    });
    beep();
    if (B(it.price) <= 0n) flash(`«${it.title}» قیمت ندارد — قیمت را بنویسید`, "err");
    else if (it.hasSerial && !serial) flash(`«${it.title}» سریال‌دار است — سریالش را اسکن کنید`);
  }

  function setQty(i: number, n: number) {
    setLines((x) => (n <= 0 ? x.filter((_, k) => k !== i) : x.map((l, k) => (k === i ? { ...l, qty: n, serials: l.serials.slice(0, n) } : l))));
    if (n <= 0) setSel((s) => Math.max(0, Math.min(s, lines.length - 2)));
  }

  function clearCart() {
    setLines([]);
    setRet(null);
    setBlind(false);
    setDiscount("");
    setCoupon(null);
    setGifts([]);
    setParty(null);
    setMember(null);
    setSel(0);
    setQuote(null);
  }

  /** کد تخفیف: از کادر اسکن (وقتی کالایی نبود) یا پنجره‌ی تخفیف. `quiet` = پیام «پیدا نشد» اسکن */
  async function applyCoupon(raw: string, quiet = false): Promise<boolean> {
    const code = raw.trim();
    if (!code) return false;
    const pid = ret?.src ? (ret.src.walkIn ? "" : ret.src.partyId) : party?.id ?? "";
    try {
      const r = await api<{ ok: boolean; error?: string; code?: string; coupon?: PosCoupon; belowMin?: boolean }>(
        `/api/admin/accounting/pos/coupon?code=${encodeURIComponent(code)}&partyId=${pid}&total=${sale.pre}`,
      );
      if (!r.ok || !r.coupon) {
        flash(quiet && r.code === "NOT_FOUND" ? `«${code}» پیدا نشد` : (r.error ?? "کد پذیرفته نشد"), "err");
        return false;
      }
      setCoupon(r.coupon);
      beep();
      const c = r.coupon;
      flash(
        r.belowMin
          ? `کد ${c.code} ثبت شد، ولی از خرید ${formatAmount(B(c.minOrderTotal))} تومان به بالا اعمال می‌شود`
          : `کد ${c.code}: ${c.type === "PERCENT" ? `${faNum(c.value)}٪` : `${formatAmount(B(c.value))} تومان`} تخفیف`,
      );
      return true;
    } catch (e) {
      flash(e instanceof Error ? e.message : "کد بررسی نشد", "err");
      return false;
    }
  }

  async function scan(raw: string) {
    const code = raw.trim();
    if (!code || scanning) return;
    setScanning(true);
    try {
      const r = await api<ScanResult>(`/api/admin/accounting/pos/scan?terminalId=${terminalId}&q=${encodeURIComponent(code)}`);
      setQ("");
      if (r.kind === "member") {
        if (ret?.src) flash("مرجوعی رسیددار به نام خریدار همان رسید است", "err");
        else {
          setParty({ id: r.member.partyId, code: 0, name: r.member.partyName, mobile: r.member.mobile });
          setMember(r.member);
          beep();
          flash(`کارت ${r.member.name} — اعتبار ${formatAmount(B(r.member.credit))} تومان`);
        }
      } else if (r.kind === "newCard") {
        if (ret?.src) flash("مرجوعی رسیددار به نام خریدار همان رسید است", "err");
        else {
          setCardDraft(r.number);
          setModal("card");
        }
      } else if (r.kind === "gift") {
        if (gifts.some((g) => g.number === r.gift.number)) flash(`بن ${r.gift.number} قبلاً اسکن شده`, "err");
        else {
          setGifts((g) => [...g, r.gift]);
          beep();
          flash(`بن ${r.gift.number} — مانده ${formatAmount(B(r.gift.balance))} تومان${r.gift.singleUse ? " (یک‌بارمصرف)" : ""}`);
        }
      } else if (r.kind === "item") addItem(r.item, r.serial);
      else if (r.kind === "model") {
        if (r.pick.items.length === 1 && !boot?.can.manage) addItem(r.pick.items[0]);
        else {
          setPick(r.pick);
          setModal("model");
        }
      } else if (r.kind === "ticket") {
        setReturnCode(r.code);
        setModal("return");
      } else if (!r.items.length) {
        // کالایی نبود ← شاید کد تخفیف (کارت تخفیف چاپی) است
        if (/^[A-Za-z0-9_-]{3,40}$/.test(code)) await applyCoupon(code, true);
        else flash(`«${code}» پیدا نشد`, "err");
      }
      else if (r.items.length === 1) addItem(r.items[0]);
      else {
        setList(r.items);
        setModal("list");
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : "پیدا نشد", "err");
    } finally {
      setScanning(false);
    }
  }

  // ── سبد معلق (فقط همین دستگاه) ──
  function hold() {
    if (!lines.length && !ret?.lines.length) return setModal("held");
    const next = [...held, { at: new Date().toISOString(), lines, ret, party, discount, coupon }];
    setHeld(next);
    local.set(`pos:held:${terminalId}`, next);
    clearCart();
    flash("سبد کنار گذاشته شد — F7 برای برگرداندن");
  }
  function unhold(i: number) {
    const h = held[i];
    if (lines.length || ret?.lines.length) hold();
    const next = held.filter((_, k) => k !== i);
    setHeld(next);
    local.set(`pos:held:${terminalId}`, next);
    // سبدهای کنارگذاشته‌ی پیش از سریال این فیلدها را ندارند
    setLines(h.lines.map((l) => ({ ...l, hasSerial: !!l.hasSerial, serials: l.serials ?? [] })));
    setRet(h.ret ? { ...h.ret, lines: h.ret.lines.map((l) => ({ ...l, serialChoices: l.serialChoices ?? [], serials: l.serials ?? [] })) } : null);
    setParty(h.party);
    setDiscount(h.discount);
    setCoupon(h.coupon ?? null);
    setModal(null);
  }

  // ── ثبت ──
  async function submit(p: PayResult, override = false, approval: { userId: string; pin: string } | null = null) {
    if (busy) return;
    setBusy(true);
    setPayError(null);
    const win = printOn ? window.open("about:blank", "_blank") : null;
    try {
      const r = await api<{ ticket: { id: string; number: number; saleTotal: string; returnTotal: string; change: string; kind: string } }>("/api/admin/accounting/pos/tickets", {
        method: "POST",
        json: { ...ticketBody(), gifts: giftUses.filter((g) => g.use > 0n).map((g) => ({ number: g.number, amount: g.use.toString() })), pay: {
          cash: p.cash === null ? "rest" : p.cash.toString(),
          card: p.card.toString(),
          cardTreasuryId: p.cardTreasuryId,
          transfer: p.transfer.toString(),
          transferTreasuryId: p.transferTreasuryId,
          transferRef: p.transferRef,
          org: p.org ? { orgId: p.org.orgId, amount: p.org.amount.toString(), months: p.org.months, employeeCode: p.org.employeeCode, letterNo: p.org.letterNo, pending: !!p.org.pending } : null,
        }, clubSpend: p.club.toString(), tendered: p.tendered?.toString() ?? null, overrideCredit: override, discountApproval: approval },
      });
      const t = r.ticket;
      if (win) win.location.href = `/admin/accounting/pos/tickets/${t.id}/print?auto=1`;
      setCapAsk(null);
      setLast({ id: t.id, number: t.number, net: B(t.saleTotal) - B(t.returnTotal), change: B(t.change), kind: t.kind });
      beep();
      clearCart();
      setModal(null);
      setBusy(false);
      load();
    } catch (e) {
      win?.close();
      setBusy(false);
      const msg = e instanceof Error ? e.message : "ثبت نشد";
      if (msg.startsWith("OVER_CREDIT: ")) {
        if (window.confirm(`${msg.slice(13)}.\n\nبا این حال ثبت شود؟`)) return submit(p, true, approval);
        setPayError(msg.slice(13));
      } else if (msg.startsWith("DISCOUNT_CAP: ")) {
        setCapAsk({ msg: msg.slice(14), p, override });
        setPayError(msg.slice(14));
      } else setPayError(msg);
      beep(false);
    }
  }

  /** پیش‌فاکتور: سبد فعلی بی ثبت چاپ می‌شود تا مشتری پیش از پرداخت ببیند */
  function printPreBill() {
    if (!boot) return;
    if (!lines.length && !ret?.lines.length) return flash("سبد خالی است", "err");
    const mine = member && member.partyId === ticketPartyId && member.card && !hasRet ? member : null;
    const payable = net - giftTotal;
    const use = mine && payable > 0n ? (B(mine.credit) < payable ? B(mine.credit) : payable) : 0n;
    const discounts = [
      { label: "تخفیف ردیف‌ها", amount: sale.lineDisc },
      { label: "تخفیف فاکتور", amount: sale.invDisc },
      { label: coupon ? `کد ${coupon.code}` : "کد تخفیف", amount: sale.coupon },
      { label: "تخفیف کارت اشتراک", amount: sale.member },
      { label: "گرد کردن", amount: sale.rounding },
      { label: "بن کارت", amount: giftTotal },
    ]
      .filter((x) => x.amount > 0n)
      .map((x) => ({ label: x.label, amount: x.amount.toString() }));
    local.set(`pos:prebill:${terminalId}`, {
      at: new Date().toISOString(),
      terminal: {
        name: boot.terminal.name,
        title: boot.terminal.receiptTitle ?? null,
        header: boot.terminal.receiptHeader ?? null,
        footer: boot.terminal.receiptFooter ?? null,
        qr: boot.terminal.receiptQr ?? null,
        qrCaption: boot.terminal.receiptQrCaption ?? null,
        showStaff: !!boot.terminal.receiptShowStaff,
        paperMm: boot.terminal.paperMm ?? 80,
      },
      store: boot.store ?? { name: null, phone: null },
      seller: seller?.name ?? null,
      cashier: boot.cashier,
      party: ret?.src ? (ret.src.walkIn ? null : ret.src.partyName) : party?.name ?? null,
      lines: lines.map((l) => ({ title: l.title, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount || "0", lineTotal: (B(l.unitPrice) * BigInt(l.qty) - B(l.discount)).toString(), serials: l.serials })),
      ret: (ret?.lines ?? []).map((l) => ({ title: l.title, qty: l.qty, unitPrice: l.each, discount: "0", lineTotal: (B(l.each) * BigInt(l.qty)).toString() })),
      subtotal: sale.subtotal.toString(),
      discounts,
      retTotal: retTotal.toString(),
      net: payable.toString(),
      club: mine ? { credit: mine.credit, use: use.toString(), charge: ((saleTotal * BigInt(mine.tier?.chargeBp ?? 0)) / 10_000n).toString() } : null,
    });
    window.open(`/admin/accounting/pos/prebill/${terminalId}/print?auto=1`, "_blank");
  }

  /** ثبت بدهکار: بی مشتری اول پنجره‌ی مشتری، بعد پرداخت با «همه نسیه» */
  const creditAfterParty = useRef<false | "credit" | "org">(false);
  function needParty(mode: "credit" | "org") {
    if (ret?.src?.walkIn || (!ret?.src && !party)) {
      creditAfterParty.current = mode;
      flash(mode === "credit" ? "برای ثبت بدهکار اول مشتری را انتخاب یا ثبت کنید" : "برای اقساط سازمانی اول مشتری (کارمند معرفی‌شده) را انتخاب یا ثبت کنید");
      setModal("party");
      return true;
    }
    return false;
  }
  function openCredit() {
    if (!needParty("credit")) openPay("credit");
  }
  function openOrg() {
    if (!needParty("org")) openPay("org");
  }

  function openPay(start: "cash" | "card" | "transfer" | "credit" | "org") {
    if (!lines.length && !ret?.lines.length) return flash("سبد خالی است", "err");
    if (!sale.valid) return flash("تخفیف یا قیمت یک ردیف درست نیست", "err");
    if (lines.some((l) => B(l.unitPrice) <= 0n)) return flash("یک کالا قیمت ندارد", "err");
    const noSerial = boot?.serialRequired ? lines.find((l) => l.hasSerial && l.serials.length < l.qty) : null;
    if (noSerial) {
      flash(`سریال «${noSerial.title}» را وارد کنید`, "err");
      setSerialKey(noSerial.key);
      return setModal("serial");
    }
    const retNoSerial = ret?.lines.find((l) => l.serialChoices.length && l.serials.length !== Math.min(l.qty, l.serialChoices.length));
    if (retNoSerial) return flash(`سریال‌های برگشتی «${retNoSerial.title}» را انتخاب کنید`, "err");
    if (boot?.sellers.length && !sellerId) return setModal("seller");
    setPayStart(start);
    setPayError(null);
    setModal("pay");
  }

  // ── کیبورد ──
  const stateRef = useRef({ modal, lines, sel, q, blind });
  stateRef.current = { modal, lines, sel, q, blind };
  const actions = useRef({ openPay, openCredit, openOrg, hold, setQty, clearCart });
  actions.current = { openPay, openCredit, openOrg, hold, setQty, clearCart };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (s.modal) return;
      const fk: Record<string, () => void> = {
        F2: () => scanRef.current?.focus(),
        F3: () => setModal("seller"),
        F4: () => setModal("discount"),
        F6: () => setModal("party"),
        F7: () => actions.current.hold(),
        F8: () => {
          setReturnCode(undefined);
          setModal("return");
        },
        F9: () => actions.current.openPay("cash"),
        F10: () => actions.current.openPay("card"),
      };
      if (fk[e.key]) {
        e.preventDefault();
        fk[e.key]();
        return;
      }
      const empty = !s.q;
      const cur = s.lines[s.sel];
      if (e.key === "Escape") {
        if (s.blind) setBlind(false);
        else if (s.lines.length && window.confirm("سبد خالی شود؟")) actions.current.clearCart();
      } else if (e.key === "ArrowDown" && empty) {
        e.preventDefault();
        setSel((x) => Math.min(s.lines.length - 1, x + 1));
      } else if (e.key === "ArrowUp" && empty) {
        e.preventDefault();
        setSel((x) => Math.max(0, x - 1));
      } else if ((e.key === "+" || e.key === "-") && empty && cur) {
        e.preventDefault();
        actions.current.setQty(s.sel, cur.qty + (e.key === "+" ? 1 : -1));
      } else if (e.key === "*" && cur && /^\d+$/.test(parseAmountInput(s.q))) {
        e.preventDefault();
        actions.current.setQty(s.sel, Math.min(10_000, Number(parseAmountInput(s.q))));
        setQ("");
      } else if (e.key === "Delete" && empty && cur) {
        e.preventDefault();
        actions.current.setQty(s.sel, 0);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ── باز کردن صندوق ──
  async function openShift(float: bigint) {
    setOpenBusy(true);
    setOpenError(null);
    try {
      await api("/api/admin/accounting/pos/shifts", { method: "POST", json: { terminalId, openingFloat: float.toString() } });
      await load();
    } catch (e) {
      setOpenError(e instanceof Error ? e.message : "باز نشد");
    } finally {
      setOpenBusy(false);
    }
  }

  if (bootError) return <Center>{bootError}</Center>;
  if (!boot) return <Center>در حال آماده‌سازی صندوق…</Center>;

  const header = (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b border-[var(--adm-border)] bg-[var(--adm-chrome)] px-3 backdrop-blur-xl sm:px-4">
      <Link href="/admin/accounting/pos" className="flex h-10 w-10 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5" aria-label="بازگشت">
        <ArrowRight className="h-5 w-5" aria-hidden />
      </Link>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 truncate text-base font-black text-gray-900 dark:text-white">
          {boot.terminal.name} <HelpButton topic="accountingPosRegister" size="sm" />
        </p>
        <p className="truncate text-[11px] font-bold text-gray-400">
          {boot.shift ? `شیفت ${faNum(boot.shift.shift.number)} · از ${timeFa(boot.shift.shift.openedAt)} · ${boot.terminal.warehouseName}` : "بسته"}
        </p>
      </div>
      {boot.shift && (
        <>
          <div className="mx-2 hidden h-8 w-px bg-[var(--adm-border)] md:block" />
          {boot.sellers.length > 0 && (
            <button onClick={() => setModal("seller")} className={`flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-black transition ${seller ? "bg-violet-500/10 text-violet-700 dark:text-violet-300" : "bg-amber-500/15 text-amber-700"}`}>
              <UserRound className="h-4 w-4" aria-hidden />
              <span className="max-w-[9rem] truncate">{seller ? seller.name : "فروشنده؟"}</span>
              <Kbd>F3</Kbd>
            </button>
          )}
          <button onClick={() => !ret?.src && setModal("party")} className="flex h-10 items-center gap-2 rounded-xl bg-gray-100 px-3 text-sm font-bold text-gray-700 dark:bg-white/5 dark:text-gray-200">
            <User className="h-4 w-4" aria-hidden />
            <span className="min-w-0 text-right leading-tight">
              <span className="block max-w-[11rem] truncate">{ret?.src ? ret.src.partyName : party?.name ?? "مشتری حضوری"}</span>
              {!ret?.src && party?.mobile && (
                <span className="block text-[10px] font-bold text-gray-400" dir="ltr">
                  {faNum(party.mobile)}
                </span>
              )}
            </span>
            <Kbd>F6</Kbd>
          </button>
          {member && member.partyId === ticketPartyId && (
            <span
              title={member.nextExpiry ? `انقضای نزدیک: ${formatAmount(B(member.nextExpiry.credit))} تومان تا ${new Date(member.nextExpiry.at).toLocaleDateString("fa-IR")}` : undefined}
              className="flex h-10 items-center gap-2 rounded-xl bg-amber-500/10 px-3 text-xs font-black text-amber-700 dark:text-amber-300"
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: member.tier?.color ?? "#d4af37" }} />
              {member.tier?.title ?? "کارت اشتراک"}
              <span className="tabular-nums">اعتبار {formatAmount(B(member.credit))}</span>
              {member.pending && B(member.pending.credit) > 0n && <span className="tabular-nums text-[11px] opacity-70">+ {formatAmount(B(member.pending.credit))} در انتظار</span>}
            </span>
          )}
          {boot.clubCards && !ret?.src && !(member && member.partyId === ticketPartyId && member.card) && (
            <button
              onClick={() => setModal("swipe")}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-dashed border-amber-500/50 px-3 text-xs font-black text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
            >
              <IdCard className="h-4 w-4" aria-hidden />
              کارت اشتراک
            </button>
          )}
          <div className="mr-auto flex items-center gap-1">
            <HeadBtn icon={RotateCcw} label="مرجوعی" k="F8" onClick={() => { setReturnCode(undefined); setModal("return"); }} tone="rose" />
            <HeadBtn icon={PauseCircle} label={held.length ? `معلق (${faNum(held.length)})` : "معلق"} k="F7" onClick={hold} />
            <HeadBtn icon={ClipboardList} label="رسیدها" onClick={() => setModal("tickets")} />
            <HeadBtn icon={Lock} label="بستن صندوق" onClick={() => setModal("close")} />
          </div>
        </>
      )}
    </header>
  );

  if (!boot.shift) {
    return (
      <div className="flex h-dvh flex-col bg-[var(--adm-bg)] text-gray-900 dark:text-gray-100">
        {header}
        <OpenShift terminalName={boot.terminal.name} suggested={B(boot.lastKeptFloat ?? boot.cashBook)} onOpen={openShift} busy={openBusy} error={openError} />
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-[var(--adm-bg)] text-gray-900 dark:text-gray-100">
      {header}
      <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_400px]">
        {/* ── سبد ── */}
        <main className="flex min-h-0 flex-col gap-3 p-3 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              scan(q);
            }}
            className="relative"
          >
            <ScanLine className={`pointer-events-none absolute right-4 top-1/2 h-6 w-6 -translate-y-1/2 ${blind ? "text-rose-500" : "text-emerald-500"}`} aria-hidden />
            <input
              ref={scanRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
              autoComplete="off"
              placeholder={blind ? "مرجوعی بی‌رسید: کالای برگشتی را اسکن کنید (Esc پایان)" : "بارکد را اسکن کنید، یا کد و نام کالا را بنویسید"}
              className={`w-full rounded-2xl border-2 bg-[var(--adm-surface)] py-4 pl-28 pr-14 text-lg font-bold shadow-[var(--adm-shadow)] outline-none transition placeholder:text-gray-400 ${blind ? "border-rose-300 focus:border-rose-500" : "border-transparent focus:border-emerald-500"}`}
            />
            <span className="pointer-events-none absolute left-4 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[11px] text-gray-400">
              {scanning ? "…" : <><Kbd>F2</Kbd> <Kbd>Enter</Kbd></>}
            </span>
          </form>

          {last && (
            <div className="adm-fade-in flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-500/20 dark:bg-emerald-500/10">
              <p className="flex-1 text-sm font-black text-emerald-700 dark:text-emerald-300">
                ✓ {TICKET_KIND[last.kind]} — رسید {faNum(last.number)} — {formatAmount(abs(last.net))} تومان{last.net < 0n ? " پس داده شد" : ""}
              </p>
              {last.change > 0n && <p className="rounded-xl bg-amber-100 px-3 py-1.5 text-lg font-black text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">باقی پول: {formatAmount(last.change)}</p>}
              <a href={`/admin/accounting/pos/tickets/${last.id}/print?auto=1`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-bold text-gray-700 dark:bg-white/10 dark:text-gray-200">
                <Printer className="h-3.5 w-3.5" aria-hidden /> چاپ دوباره
              </a>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto rounded-3xl border border-[var(--adm-border)] bg-[var(--adm-surface)] shadow-[var(--adm-shadow)]">
            {!lines.length && !ret?.lines.length ? (
              <div className="flex h-full flex-col items-center justify-center p-10 text-center text-gray-400">
                <ShoppingBag className="mb-3 h-14 w-14 opacity-30" aria-hidden />
                <p className="text-base font-black">سبد خالی است</p>
                <p className="mt-1 text-xs">بارکد کالا یا برچسب قبلی را اسکن کنید.</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--adm-border)]">
                {lines.map((l, i) => {
                  const lt = B(l.unitPrice) * BigInt(l.qty) - B(l.discount);
                  const short = l.qty > l.stock;
                  const priceEditable = !!boot.can.manage || B(l.basePrice) <= 0n;
                  return (
                    <div key={l.key} onClick={() => setSel(i)} className={`flex items-center gap-3 px-3 py-3 transition sm:px-4 ${sel === i ? "bg-emerald-500/[0.07]" : ""}`}>
                      <span className={`h-10 w-1 shrink-0 rounded-full ${sel === i ? "bg-emerald-500" : "bg-transparent"}`} />
                      {l.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={l.image} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                      ) : (
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-[10px] font-black text-gray-400 dark:bg-white/5">{l.code.slice(-4)}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-black text-gray-900 dark:text-white">{l.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold text-gray-400">
                          <span className="tabular-nums">{l.code}</span>
                          {priceEditable ? (
                            <input
                              value={l.unitPrice ? formatAmount(l.unitPrice) : ""}
                              onChange={(e) => setLines((x) => x.map((y, k) => (k === i ? { ...y, unitPrice: parseAmountInput(e.target.value) } : y)))}
                              onKeyDown={(e) => e.key === "Enter" && focusScan()}
                              placeholder="قیمت"
                              className="w-28 rounded-lg border border-gray-200 bg-white px-2 py-0.5 text-left text-xs font-black tabular-nums text-gray-800 outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-white/5 dark:text-gray-100"
                              dir="ltr"
                            />
                          ) : (
                            <span className="tabular-nums">{formatAmount(l.unitPrice)}</span>
                          )}
                          {B(l.discount) > 0n && <span className="rounded-md bg-rose-500/10 px-1.5 text-rose-600">تخفیف {formatAmount(l.discount)}</span>}
                          {short && <span className="rounded-md bg-amber-500/10 px-1.5 text-amber-600">موجودی {faNum(l.stock)}</span>}
                          {l.hasSerial && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSerialKey(l.key);
                                setModal("serial");
                              }}
                              className={`rounded-md px-1.5 ${l.serials.length < l.qty ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300"}`}
                            >
                              🔢 {l.serials.length ? <span dir="ltr">{l.serials.join("، ")}</span> : "سریال"} ({faNum(l.serials.length)}/{faNum(l.qty)})
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button onClick={(e) => { e.stopPropagation(); setQty(i, l.qty - 1); }} className="flex h-11 w-11 items-center justify-center rounded-xl bg-gray-100 active:scale-95 dark:bg-white/5" aria-label="یکی کم">
                          {l.qty === 1 ? <Trash2 className="h-4 w-4 text-red-500" aria-hidden /> : <Minus className="h-4 w-4" aria-hidden />}
                        </button>
                        <span className="w-9 text-center text-lg font-black tabular-nums">{faNum(l.qty)}</span>
                        <button onClick={(e) => { e.stopPropagation(); setQty(i, l.qty + 1); }} className="flex h-11 w-11 items-center justify-center rounded-xl bg-gray-100 active:scale-95 dark:bg-white/5" aria-label="یکی بیشتر">
                          <Plus className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                      <span className="hidden w-32 shrink-0 text-left text-base font-black tabular-nums sm:block">{formatAmount(lt)}</span>
                    </div>
                  );
                })}
                {ret?.lines.map((l) => (
                  <div key={l.key} className="flex items-center gap-3 bg-rose-500/[0.06] px-3 py-3 sm:px-4">
                    <span className="h-10 w-1 shrink-0 rounded-full bg-rose-500" />
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600">
                      <RotateCcw className="h-5 w-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-black text-rose-700 dark:text-rose-300">مرجوعی: {l.title}</p>
                      <p className="text-[11px] font-bold text-rose-500/80">
                        {ret.src ? `رسید ${faNum(ret.src.ticketNumber ?? ret.src.invoiceNumber ?? 0)}` : "بی‌رسید — قیمت امروز"} · هر عدد {formatAmount(l.each)}
                      </p>
                      {l.serialChoices.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] font-bold">
                          <span className="text-rose-500/80">سریال برگشتی:</span>
                          {l.serialChoices.map((s) => {
                            const on = l.serials.includes(s);
                            return (
                              <button
                                key={s}
                                dir="ltr"
                                onClick={() =>
                                  setRet((r) =>
                                    r
                                      ? { ...r, lines: r.lines.map((x) => (x.key !== l.key ? x : { ...x, serials: on ? x.serials.filter((y) => y !== s) : x.serials.length < x.qty ? [...x.serials, s] : x.serials })) }
                                      : r,
                                  )
                                }
                                className={`rounded-md px-1.5 py-0.5 ${on ? "bg-rose-600 text-white" : "bg-rose-500/10 text-rose-600"}`}
                              >
                                {s}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => setRet((r) => (r ? { ...r, lines: r.lines.flatMap((x) => (x.key === l.key ? (x.qty > 1 ? [{ ...x, qty: x.qty - 1, serials: x.serials.slice(0, x.qty - 1) }] : []) : [x])) } : r))}
                        className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600"
                        aria-label="کم"
                      >
                        {l.qty === 1 ? <Trash2 className="h-4 w-4" aria-hidden /> : <Minus className="h-4 w-4" aria-hidden />}
                      </button>
                      <span className="w-9 text-center text-lg font-black tabular-nums text-rose-700 dark:text-rose-300">{faNum(l.qty)}</span>
                      <button
                        onClick={() => setRet((r) => (r ? { ...r, lines: r.lines.map((x) => (x.key === l.key ? { ...x, qty: Math.min(x.max, x.qty + 1) } : x)) } : r))}
                        className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600"
                        aria-label="زیاد"
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                    <span className="hidden w-32 shrink-0 text-left text-base font-black tabular-nums text-rose-600 sm:block">−{formatAmount(B(l.each) * BigInt(l.qty))}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400 lg:flex">
            <span><Kbd>↑</Kbd><Kbd>↓</Kbd> ردیف</span>
            <span><Kbd>+</Kbd><Kbd>−</Kbd> تعداد</span>
            <span>عدد <Kbd>*</Kbd> تعداد دقیق</span>
            <span><Kbd>Delete</Kbd> حذف</span>
            <span><Kbd>F4</Kbd> تخفیف</span>
            <span><Kbd>Esc</Kbd> خالی کردن</span>
          </p>
        </main>

        {/* ── جمع و پرداخت ── */}
        <aside className="flex flex-col gap-3 border-t border-[var(--adm-border)] p-3 sm:p-4 lg:border-r lg:border-t-0">
          <div className="rounded-3xl border border-[var(--adm-border)] bg-[var(--adm-surface)] p-4 shadow-[var(--adm-shadow)]">
            <div className="flex justify-between text-sm font-bold text-gray-500">
              <span>{faNum(itemCount)} کالا</span>
              <span className="tabular-nums">{formatAmount(sale.subtotal)}</span>
            </div>
            {sale.lineDisc > 0n && (
              <div className="mt-1 flex justify-between text-sm font-bold text-rose-600">
                <span>تخفیف ردیف‌ها</span>
                <span className="tabular-nums">−{formatAmount(sale.lineDisc)}</span>
              </div>
            )}
            {sale.invDisc > 0n && (
              <div className="mt-1 flex items-center justify-between gap-2 text-sm font-bold text-rose-600">
                <span>
                  تخفیف فاکتور
                  {sale.subtotal - sale.lineDisc > 0n && (
                    <span className="mr-1 text-xs opacity-80">({faNum(Math.round(Number((sale.invDisc * 1000n) / (sale.subtotal - sale.lineDisc)) / 10))}٪)</span>
                  )}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="tabular-nums">−{formatAmount(sale.invDisc)}</span>
                  <button onClick={() => setDiscount("")} className="rounded-full p-0.5 hover:bg-rose-100 dark:hover:bg-rose-500/10" aria-label="برداشتن تخفیف فاکتور" title="برداشتن تخفیف فاکتور">
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              </div>
            )}
            {sale.member > 0n && (
              <div className="mt-1 flex justify-between text-sm font-bold text-amber-700 dark:text-amber-300">
                <span>تخفیف کارت اشتراک</span>
                <span className="tabular-nums">−{formatAmount(sale.member)}</span>
              </div>
            )}
            {sale.rounding > 0n && (
              <div className="mt-1 flex justify-between text-xs font-bold text-gray-500">
                <span>گرد کردن</span>
                <span className="tabular-nums">−{formatAmount(sale.rounding)}</span>
              </div>
            )}
            {coupon && (
              <div className={`mt-1 flex items-center justify-between gap-2 text-xs font-bold ${sale.belowMin ? "text-amber-700 dark:text-amber-300" : "text-rose-600"}`}>
                <span className="min-w-0 truncate">
                  کد <span dir="ltr">{coupon.code}</span>
                  {sale.belowMin ? ` — از ${formatAmount(B(coupon.minOrderTotal))} تومان به بالا` : coupon.title ? ` — ${coupon.title}` : ""}
                </span>
                <span className="flex items-center gap-1.5">
                  {!sale.belowMin && <span className="tabular-nums">−{formatAmount(sale.coupon)}</span>}
                  <button onClick={() => setCoupon(null)} className="rounded-full p-0.5 hover:bg-rose-100 dark:hover:bg-rose-500/10" aria-label="برداشتن کد تخفیف" title="برداشتن کد">
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              </div>
            )}
            {hasRet && (
              <div className="mt-1 flex justify-between text-sm font-bold text-rose-600">
                <span>مرجوعی {quoting && "…"}</span>
                <span className="tabular-nums">
                  −{!exact && "≈"}
                  {formatAmount(retTotal)}
                </span>
              </div>
            )}
            {clubRestored > 0n && (
              <div className="mt-1 flex justify-between text-xs font-bold text-amber-700 dark:text-amber-300">
                <span>از مرجوعی، برگشت به کارت اشتراک</span>
                <span className="tabular-nums">{formatAmount(clubRestored)}</span>
              </div>
            )}
            {giftRestored > 0n && (
              <div className="mt-1 flex justify-between text-xs font-bold text-violet-700 dark:text-violet-300">
                <span>از مرجوعی، برگشت به بن کارت</span>
                <span className="tabular-nums">{formatAmount(giftRestored)}</span>
              </div>
            )}
            {orgRestored > 0n && (
              <div className="mt-1 flex justify-between text-xs font-bold text-indigo-700 dark:text-indigo-300">
                <span>از مرجوعی، کم از اقساط سازمانی (نقد پس داده نمی‌شود)</span>
                <span className="tabular-nums">{formatAmount(orgRestored)}</span>
              </div>
            )}
            {giftUses.map((g) => (
              <div key={g.number} className="mt-1 flex items-center justify-between gap-2 text-xs font-bold text-violet-700 dark:text-violet-300">
                <span className="min-w-0 truncate">
                  بن <span dir="ltr">{g.number}</span>
                  {g.blocked ? ` — از خرید ${formatAmount(B(g.minInvoice))} به بالا` : ` — مانده ${formatAmount(B(g.balance) - g.use)}${g.singleUse && B(g.balance) > g.use ? " می‌سوزد" : ""}`}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="tabular-nums">−{formatAmount(g.use)}</span>
                  <button onClick={() => setGifts((x) => x.filter((y) => y.number !== g.number))} className="rounded-full p-0.5 hover:bg-violet-100 dark:hover:bg-violet-500/10" aria-label="برداشتن بن" title="برداشتن بن">
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              </div>
            ))}
            <button
              onClick={() => setModal("discount")}
              disabled={!lines.length}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-rose-300 py-2.5 text-sm font-black text-rose-600 transition hover:bg-rose-50 disabled:opacity-40 dark:border-rose-500/30 dark:hover:bg-rose-500/10"
            >
              <Percent className="h-4 w-4" aria-hidden /> تخفیف فاکتور / کد تخفیف <Kbd>F4</Kbd>
            </button>
            <div className="mt-3 border-t border-[var(--adm-border)] pt-3">
              <p className="text-xs font-bold text-gray-500">{net < 0n ? "پس دادن به مشتری" : "قابل پرداخت"}</p>
              <p className={`mt-0.5 text-[2.6rem] font-black leading-tight tabular-nums tracking-tight ${net < 0n ? "text-rose-600" : "text-gray-900 dark:text-white"}`}>
                {!exact && <span className="text-2xl text-gray-400">≈ </span>}
                {formatAmount(abs(net))}
              </p>
            </div>
          </div>

          {member && member.partyId === ticketPartyId && member.card && !hasRet && saleTotal > 0n && (
            <div className="rounded-3xl border border-amber-300/60 bg-gradient-to-l from-amber-50 to-yellow-50 p-4 dark:border-amber-500/20 dark:from-amber-500/10 dark:to-amber-500/5">
              <p className="flex items-center gap-1.5 text-xs font-black text-amber-800 dark:text-amber-200">
                <IdCard className="h-4 w-4" aria-hidden /> کارت اشتراک {member.name}
                {member.tier && <span className="opacity-70">· {member.tier.title}</span>}
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-[10px] font-bold text-amber-800/70 dark:text-amber-200/70">اعتبار فعلی</p>
                  <p className="text-sm font-black tabular-nums text-amber-900 dark:text-amber-100">{formatAmount(B(member.credit))}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-amber-800/70 dark:text-amber-200/70">کم می‌شود</p>
                  <p className="text-sm font-black tabular-nums text-rose-600">−{formatAmount(B(member.credit) < net - giftTotal ? B(member.credit) : net - giftTotal > 0n ? net - giftTotal : 0n)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-amber-800/70 dark:text-amber-200/70">شارژ این خرید</p>
                  <p className="text-sm font-black tabular-nums text-emerald-600">+{formatAmount(((saleTotal * BigInt(member.tier?.chargeBp ?? 0)) / 10_000n))}</p>
                </div>
              </div>
              <p className="mt-1.5 text-[10px] font-bold text-amber-800/70 dark:text-amber-200/70">اعتبار خودکار از مبلغ کم می‌شود؛ در پنجره‌ی پرداخت می‌شود برش داشت. شارژ از خرید بعدی قابل استفاده است.</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => openPay("cash")}
              className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-gradient-to-br from-emerald-500 to-emerald-700 py-5 text-white shadow-lg shadow-emerald-600/25 transition active:scale-[0.98]"
            >
              <Banknote className="h-7 w-7" aria-hidden />
              <span className="text-base font-black">{net < 0n ? "پس دادن" : "نقد / ترکیبی"}</span>
              <span className="opacity-80"><Kbd>F9</Kbd></span>
            </button>
            <button
              onClick={() => openPay("card")}
              disabled={!boot.terminal.card}
              className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-gradient-to-br from-blue-500 to-blue-700 py-5 text-white shadow-lg shadow-blue-600/25 transition active:scale-[0.98] disabled:opacity-40"
            >
              <CreditCard className="h-7 w-7" aria-hidden />
              <span className="text-base font-black">کارتخوان</span>
              <span className="opacity-80"><Kbd>F10</Kbd></span>
            </button>
            {(boot.orgs?.length ?? 0) > 0 && net > 0n && (
              <button
                onClick={openOrg}
                className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 py-3 text-white shadow-lg shadow-indigo-600/25 transition active:scale-[0.98]"
              >
                <Building2 className="h-5 w-5" aria-hidden />
                <span className="text-sm font-black">اقساط سازمانی</span>
              </button>
            )}
            {(boot.terminal.transfers?.length ?? 0) > 0 && net > 0n && (
              <button
                onClick={() => openPay("transfer")}
                className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-violet-500 to-violet-700 py-3 text-white shadow-lg shadow-violet-600/25 transition active:scale-[0.98]"
              >
                <ArrowLeftRight className="h-5 w-5" aria-hidden />
                <span className="text-sm font-black">کارت به کارت</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={printPreBill}
              disabled={!lines.length && !hasRet}
              className="flex items-center justify-center gap-1.5 rounded-2xl border-2 border-gray-200 py-2.5 text-xs font-black text-gray-700 transition hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/5"
            >
              <FileText className="h-4 w-4" aria-hidden /> چاپ پیش‌فاکتور
            </button>
            <button
              onClick={openCredit}
              disabled={(!lines.length && !hasRet) || net <= 0n}
              className="flex items-center justify-center gap-1.5 rounded-2xl border-2 border-orange-300 py-2.5 text-xs font-black text-orange-700 transition hover:bg-orange-50 disabled:opacity-40 dark:border-orange-500/30 dark:text-orange-300 dark:hover:bg-orange-500/10"
            >
              <NotebookPen className="h-4 w-4" aria-hidden /> ثبت بدهکار (نسیه)
            </button>
          </div>

          <label className="flex items-center gap-2 px-1 text-xs font-bold text-gray-500">
            <input
              type="checkbox"
              checked={printOn}
              onChange={(e) => {
                setPrintOn(e.target.checked);
                local.set("pos:print", e.target.checked);
              }}
              className="h-4 w-4 accent-emerald-600"
            />
            چاپ خودکار رسید
          </label>
          {(lines.length > 0 || hasRet) && (
            <button onClick={() => window.confirm("سبد خالی شود؟") && clearCart()} className="inline-flex items-center justify-center gap-1 rounded-2xl py-2 text-xs font-bold text-gray-400 hover:text-red-600">
              <X className="h-3.5 w-3.5" aria-hidden /> خالی کردن سبد <Kbd>Esc</Kbd>
            </button>
          )}
          <p className="mt-auto hidden text-center text-[11px] text-gray-400 lg:block">صندوقدار: {boot.cashier}</p>
        </aside>
      </div>

      {toast && (
        <div className={`adm-fade-in fixed bottom-6 left-1/2 z-[80] -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-black text-white shadow-2xl ${toast.tone === "err" ? "bg-red-600" : "bg-gray-900"}`}>{toast.text}</div>
      )}

      {/* ── پنجره‌ها ── */}
      {modal === "seller" && (
        <SellerPicker
          sellers={boot.sellers}
          current={sellerId}
          onPick={(id) => {
            setSellerId(id);
            local.set(`pos:seller:${terminalId}`, id);
            setModal(null);
          }}
          onClose={() => (sellerId || !boot.sellers.length ? setModal(null) : undefined)}
        />
      )}
      {modal === "party" && (
        <CustomerSheet
          party={party}
          clubCards={!!boot.clubIssue}
          onPick={(p) => {
            setParty(p);
            if (!p) setMember(null);
          }}
          onMember={(m) => setMember(m)}
          onIssueCard={() => {
            creditAfterParty.current = false;
            setCardDraft("");
            setModal("card");
          }}
          onClose={() => {
            setModal(null);
            const mode = creditAfterParty.current;
            if (mode) {
              creditAfterParty.current = false;
              // party با setParty همین لحظه تازه شده؛ یک دور بعد
              setTimeout(() => (mode === "credit" ? actions.current.openCredit() : actions.current.openOrg()), 0);
            }
          }}
        />
      )}
      {modal === "swipe" && (
        <SwipeSheet
          onCode={(c) => {
            setModal(null);
            void scan(c);
          }}
          onIssue={() => {
            setCardDraft("");
            setModal("card");
          }}
          canIssue={!!boot.clubIssue}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "card" && boot.clubIssue && (
        <IssueCardSheet
          terminalId={terminalId}
          number={cardDraft}
          party={party}
          member={member && member.partyId === ticketPartyId ? member : null}
          opts={boot.clubIssue}
          manage={boot.can.manage}
          onClose={() => setModal(null)}
          onDone={(m) => {
            setParty({ id: m.partyId, code: 0, name: m.partyName, mobile: m.mobile });
            setMember(m);
            setModal(null);
            beep();
            flash(`${m.replaced ? "کارت تازه جایگزین شد" : "کارت صادر شد"} — ${m.name}${m.tier ? ` · ${m.tier.title}` : ""}`);
          }}
        />
      )}
      {modal === "model" && pick && (
        <ModelPicker
          pick={pick}
          terminalId={terminalId}
          canCreate={boot.can.manage}
          onPick={(it) => {
            addItem(it);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "serial" && serialKey && (() => {
        const line = lines.find((l) => l.key === serialKey);
        if (!line) return null;
        return (
          <SerialSheet
            terminalId={terminalId}
            line={line}
            taken={lines.filter((l) => l.key !== line.key).flatMap((l) => l.serials)}
            onSave={(serials) => {
              setLines((x) => x.map((l) => (l.key === line.key ? { ...l, serials, qty: Math.max(l.qty, serials.length) } : l)));
              setModal(null);
            }}
            onClose={() => setModal(null)}
          />
        );
      })()}
      {modal === "list" && <ListPicker items={list} onPick={(it) => { addItem(it); setModal(null); }} onClose={() => setModal(null)} />}
      {modal === "return" && (
        <ReturnSheet
          initialCode={returnCode}
          party={party && !returnCode ? { id: party.id, name: party.name } : null}
          canBlind={boot.can.manage}
          onClose={() => setModal(null)}
          onBlind={() => {
            setBlind(true);
            setRet((r) => (r && !r.src ? r : { src: null, lines: [] }));
            setModal(null);
            flash("مرجوعی بی‌رسید: کالاهای برگشتی را اسکن کنید");
          }}
          onAdd={(src, picks, reason) => {
            setBlind(false);
            setRet({
              src,
              reason,
              lines: picks.map((p) => {
                const l = src.lines.find((x) => x.refLineId === p.refLineId)!;
                // همه‌ی سریال‌های مانده برمی‌گردند ← خودکار؛ وگرنه صندوقدار انتخاب می‌کند
                const serials = l.serials.length && l.serials.length <= p.qty ? l.serials : [];
                return { key: newKey(), refLineId: l.refLineId, productId: l.productId, title: l.title, qty: p.qty, max: l.left, each: l.each, serialChoices: l.serials, serials };
              }),
            });
            if (!src.walkIn) setParty({ id: src.partyId, code: 0, name: src.partyName, mobile: null });
            setModal(null);
          }}
        />
      )}
      {modal === "pay" && (
        <PaySheet
          net={net - giftTotal}
          giftPaid={giftTotal}
          exact={exact}
          hasCard={!!boot.terminal.card}
          readers={boot.terminal.readers ?? []}
          transfers={boot.terminal.transfers ?? []}
          orgs={boot.orgs ?? []}
          partyId={ticketPartyId}
          terminalId={terminalId}
          canCredit={ret?.src ? !ret.src.walkIn : !!party}
          clubCredit={member && member.partyId === ticketPartyId && B(member.credit) > 0n ? B(member.credit) : null}
          start={payStart}
          busy={busy || (hasRet && !quote)}
          error={payError}
          onSubmit={(p) => submit(p)}
          onClose={() => setModal(null)}
        />
      )}
      {capAsk && (
        <ManagerApproval
          message={capAsk.msg}
          busy={busy}
          onConfirm={(a) => submit(capAsk.p, capAsk.override, a)}
          onClose={() => setCapAsk(null)}
        />
      )}
      {modal === "discount" && (
        <DiscountSheet
          line={lines[sel] ?? null}
          subtotal={sale.subtotal - sale.lineDisc}
          invoiceDiscount={discount}
          onLine={(v) => setLines((x) => x.map((l, k) => (k === sel ? { ...l, discount: v } : l)))}
          onInvoice={setDiscount}
          coupon={coupon?.code ?? null}
          onCoupon={(c) => applyCoupon(c)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "held" && (
        <Overlay title="سبدهای معلق" onClose={() => setModal(null)}>
          {!held.length ? (
            <p className="py-6 text-center text-sm text-gray-400">سبد معلقی نیست. با F7 سبد جاری کنار گذاشته می‌شود.</p>
          ) : (
            <div className="space-y-2">
              {held.map((h, i) => (
                <button key={h.at} onClick={() => unhold(i)} className="flex w-full items-center gap-3 rounded-2xl border border-gray-200 p-3 text-right hover:border-emerald-400 dark:border-white/10">
                  <span className="text-sm font-black tabular-nums text-gray-500">{timeFa(h.at)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">{h.lines.map((l) => l.title).join("، ") || "مرجوعی"}</span>
                  <span className="text-xs font-bold text-gray-400">{faNum(h.lines.reduce((s, l) => s + l.qty, 0))} کالا</span>
                </button>
              ))}
            </div>
          )}
        </Overlay>
      )}
      {modal === "tickets" && <TicketsSheet shiftId={boot.shift.shift.id} manage={boot.can.manage} onClose={() => setModal(null)} onChanged={load} />}
      {modal === "close" && (
        <Overlay title="بستن صندوق" wide onClose={() => setModal(null)}>
          <CloseShift
            shiftId={boot.shift.shift.id}
            onCancel={() => setModal(null)}
            onClosed={(id) => {
              window.open(`/admin/accounting/pos/shifts/${id}/print?auto=1`, "_blank");
              setModal(null);
              clearCart();
              load();
            }}
          />
        </Overlay>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex h-dvh items-center justify-center bg-[var(--adm-bg)] p-6 text-sm font-bold text-gray-500">{children}</div>;
}

function HeadBtn({ icon: I, label, k, onClick, tone }: { icon: typeof Lock; label: string; k?: string; onClick: () => void; tone?: "rose" }) {
  return (
    <button
      onClick={onClick}
      className={`flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition hover:bg-gray-100 dark:hover:bg-white/5 ${tone === "rose" ? "text-rose-600" : "text-gray-600 dark:text-gray-300"}`}
    >
      <I className="h-4 w-4" aria-hidden />
      <span className="hidden xl:inline">{label}</span>
      {k && <span className="hidden xl:inline"><Kbd>{k}</Kbd></span>}
    </button>
  );
}

function Overlay({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3" role="dialog" aria-modal="true">
      <div className="adm-fade-in absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={onClose} />
      <div className={`adm-sheet-in relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-gray-900 ${wide ? "max-w-4xl" : "max-w-lg"}`}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4 dark:border-white/5">
          <h3 className="text-lg font-black text-gray-900 dark:text-white">{title}</h3>
          <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-white/5" aria-label="بستن">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

/** فروشنده: دکمه‌ی بزرگ برای لمس، یا کد + Enter */
function SellerPicker({ sellers, current, onPick, onClose }: { sellers: Boot["sellers"]; current: string | null; onPick: (id: string) => void; onClose: () => void }) {
  const [code, setCode] = useState("");
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (/^[0-9۰-۹]$/.test(e.key)) {
        const d = "۰۱۲۳۴۵۶۷۸۹".indexOf(e.key);
        setCode((c) => (c + (d >= 0 ? String(d) : e.key)).slice(-2));
      }
      else if (e.key === "Backspace") setCode((c) => c.slice(0, -1));
      else if (e.key === "Enter") {
        const s = sellers.find((x) => x.code === Number(code));
        if (s) onPick(s.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [code, sellers, onPick, onClose]);
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center p-3" role="dialog" aria-modal="true">
      <div className="adm-fade-in absolute inset-0 bg-slate-950/60 backdrop-blur-md" onClick={onClose} />
      <div className="adm-sheet-in relative w-full max-w-3xl rounded-3xl bg-white p-6 shadow-2xl dark:bg-gray-900">
        <h3 className="text-center text-xl font-black text-gray-900 dark:text-white">فروشنده کیست؟</h3>
        <p className="mt-1 text-center text-xs text-gray-400">روی نام بزنید یا کد را بنویسید و Enter {code && <b className="text-violet-600">— کد {faNum(Number(code))}</b>}</p>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {sellers.map((s) => (
            <button
              key={s.id}
              onClick={() => onPick(s.id)}
              className={`flex flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 py-5 transition active:scale-95 ${
                s.id === current || String(s.code) === code ? "border-violet-500 bg-violet-50 dark:bg-violet-500/10" : "border-gray-200 hover:border-violet-300 dark:border-white/10"
              }`}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-400 to-violet-600 text-lg font-black text-white">{s.name.slice(0, 1)}</span>
              <span className="text-sm font-black text-gray-900 dark:text-white">{s.name}</span>
              <span className="text-[11px] font-bold text-gray-400">کد {faNum(s.code)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function ListPicker({ items, onPick, onClose }: { items: PosItem[]; onPick: (it: PosItem) => void; onClose: () => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") setI((x) => Math.min(items.length - 1, x + 1));
      else if (e.key === "ArrowUp") setI((x) => Math.max(0, x - 1));
      else if (e.key === "Enter") onPick(items[i]);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [i, items, onPick]);
  return (
    <Overlay title="کدام کالا؟" onClose={onClose}>
      <div className="space-y-1.5">
        {items.map((it, k) => (
          <button
            key={it.id}
            onClick={() => onPick(it)}
            onMouseEnter={() => setI(k)}
            className={`flex w-full items-center gap-3 rounded-2xl border-2 p-3 text-right transition ${k === i ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-transparent"}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-black">{it.title}</span>
              <span className="text-[11px] font-bold text-gray-400">
                {it.code} · موجودی {faNum(it.stock)}
              </span>
            </span>
            <span className="text-sm font-black tabular-nums">{formatAmount(it.price)}</span>
          </button>
        ))}
      </div>
    </Overlay>
  );
}

function DiscountSheet({
  line,
  subtotal,
  invoiceDiscount,
  onLine,
  onInvoice,
  coupon,
  onCoupon,
  onClose,
}: {
  line: Line | null;
  subtotal: bigint;
  invoiceDiscount: string;
  onLine: (v: string) => void;
  onInvoice: (v: string) => void;
  coupon: string | null;
  onCoupon: (code: string) => Promise<boolean>;
  onClose: () => void;
}) {
  // پیش‌فرض «کل فاکتور»؛ تخفیف یک ردیف با انتخاب دکمه‌ی ردیف
  const [target, setTarget] = useState<"line" | "invoice" | "coupon">("invoice");
  const [code, setCode] = useState(coupon ?? "");
  const [mode, setMode] = useState<"pct" | "amount">("pct");
  const [v, setV] = useState("");
  const base = target === "line" && line ? B(line.unitPrice) * BigInt(line.qty) : subtotal;
  const amount = mode === "pct" ? (base * BigInt(Math.min(100, Number(v) || 0) * 100)) / 10_000n : B(parseAmountInput(v));
  function apply() {
    const s = amount > 0n ? amount.toString() : "";
    if (target === "line") onLine(s);
    else onInvoice(s);
    onClose();
  }
  return (
    <Overlay title="تخفیف" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          <button disabled={!line} onClick={() => setTarget("line")} className={`truncate rounded-2xl border-2 px-3 py-3 text-sm font-black disabled:opacity-40 ${target === "line" ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-gray-200 dark:border-white/10"}`}>
            {line ? `ردیف: ${line.title}` : "ردیفی انتخاب نشده"}
          </button>
          <button onClick={() => setTarget("invoice")} className={`rounded-2xl border-2 px-3 py-3 text-sm font-black ${target === "invoice" ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-gray-200 dark:border-white/10"}`}>
            کل فاکتور
          </button>
          <button onClick={() => setTarget("coupon")} className={`rounded-2xl border-2 px-3 py-3 text-sm font-black ${target === "coupon" ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-gray-200 dark:border-white/10"}`}>
            کد تخفیف
          </button>
        </div>
        {target === "coupon" ? (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await onCoupon(code)) onClose();
            }}
          >
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="کد یا بارکد کارت تخفیف"
              className="w-full rounded-2xl border-2 border-gray-200 bg-white px-4 py-3 text-left text-2xl font-black tracking-wider outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-white/5"
              dir="ltr"
            />
            <p className="text-xs text-gray-500">کدهای تخفیفی که در «باشگاه ← کدهای تخفیف» تیک «در صندوق فروشگاه» دارند. کارت تخفیف چاپی را می‌شود مستقیم در کادر اسکن هم زد.</p>
            <button type="submit" disabled={!code.trim()} className="w-full rounded-2xl bg-emerald-600 py-3 text-sm font-black text-white disabled:opacity-40">
              اعمال کد
            </button>
          </form>
        ) : (
          <>
        <div className="flex gap-2">
          {(["pct", "amount"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`flex-1 rounded-xl py-2 text-xs font-black ${mode === m ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900" : "bg-gray-100 text-gray-500 dark:bg-white/5"}`}>
              {m === "pct" ? "درصد" : "مبلغ (تومان)"}
            </button>
          ))}
        </div>
        <input
          autoFocus
          inputMode="numeric"
          value={mode === "amount" && v ? formatAmount(parseAmountInput(v)) : v}
          onChange={(e) => setV(mode === "pct" ? e.target.value.replace(/[^\d.۰-۹]/g, "").replace(/[۰-۹]/g, (x) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x))) : parseAmountInput(e.target.value))}
          onKeyDown={(e) => e.key === "Enter" && apply()}
          placeholder={mode === "pct" ? "مثلاً ۱۰" : "مبلغ تخفیف"}
          className="w-full rounded-2xl border-2 border-gray-200 bg-white px-4 py-3 text-left text-2xl font-black tabular-nums outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-white/5"
          dir="ltr"
        />
        {mode === "pct" && <div className="flex gap-1.5">{[5, 10, 15, 20, 30].map((p) => <button key={p} onClick={() => setV(String(p))} className="flex-1 rounded-xl bg-gray-100 py-2 text-xs font-black dark:bg-white/5">{faNum(p)}٪</button>)}</div>}
        <p className="text-sm font-bold text-gray-500">
          تخفیف: <span className="text-lg font-black text-rose-600 tabular-nums">{formatAmount(amount)}</span> تومان
          {target === "invoice" && B(invoiceDiscount) > 0n && <span className="mr-2 text-xs">(فعلی {formatAmount(invoiceDiscount)})</span>}
        </p>
        <div className="flex gap-2">
          <button onClick={apply} className="flex-1 rounded-2xl bg-emerald-600 py-3 text-sm font-black text-white">
            اعمال
          </button>
          <button
            onClick={() => {
              if (target === "line") onLine("");
              else onInvoice("");
              onClose();
            }}
            className="rounded-2xl bg-gray-100 px-4 py-3 text-sm font-bold text-gray-600 dark:bg-white/5 dark:text-gray-300"
          >
            بدون تخفیف
          </button>
        </div>
          </>
        )}
      </div>
    </Overlay>
  );
}

/** کشیدن کارت اشتراک: کارتخوان مغناطیسی/بارکد شماره را می‌نویسد و Enter می‌زند */
function SwipeSheet({ onCode, onIssue, canIssue, onClose }: { onCode: (code: string) => void; onIssue: () => void; canIssue: boolean; onClose: () => void }) {
  const [v, setV] = useState("");
  return (
    <Overlay title="کارت اشتراک" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) onCode(v.trim());
        }}
      >
        <div className="flex flex-col items-center gap-2 py-2 text-center">
          <IdCard className="h-12 w-12 text-amber-500" aria-hidden />
          <p className="text-base font-black text-gray-800 dark:text-gray-100">کارت مشتری را بکشید</p>
          <p className="text-xs text-gray-500">مشتری، اعتبار و تخفیف کارت خودکار روی همین فاکتور می‌نشیند.</p>
        </div>
        <input
          autoFocus
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="یا شماره‌ی کارت را بنویسید و Enter بزنید"
          className="w-full rounded-2xl border-2 border-amber-300 bg-white px-4 py-3 text-center text-xl font-black tracking-wider outline-none focus:border-amber-500 dark:border-amber-500/30 dark:bg-white/5"
          dir="ltr"
          autoComplete="off"
        />
        <button type="submit" disabled={!v.trim()} className="w-full rounded-2xl bg-amber-500 py-3 text-sm font-black text-white disabled:opacity-40">
          خواندن کارت
        </button>
        {canIssue && (
          <button type="button" onClick={onIssue} className="w-full text-xs font-bold text-amber-700 dark:text-amber-300">
            مشتری کارت ندارد؟ صدور کارت تازه
          </button>
        )}
      </form>
    </Overlay>
  );
}

interface TicketRow {
  id: string;
  number: number;
  kind: string;
  createdAt: string;
  sellerName: string | null;
  partyName: string;
  saleTotal: string;
  returnTotal: string;
  voidedAt: string | null;
  voidReason: string | null;
  voidRequestedAt: string | null;
  voidRequestReason: string | null;
  voidRejectNote: string | null;
}

/** رسیدهای شیفت + ابطال: مدیر مستقیم، صندوقدار با درخواست (docs/plans/inventory-items.md بخش ۱۳.۳) */
function TicketsSheet({ shiftId, manage, onClose, onChanged }: { shiftId: string; manage: boolean; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<TicketRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const load = useCallback(() => {
    api<{ tickets: TicketRow[] }>(`/api/admin/accounting/pos/tickets?shiftId=${shiftId}`)
      .then((d) => setRows(d.tickets))
      .catch(() => setRows([]));
  }, [shiftId]);
  useEffect(() => {
    load();
  }, [load]);
  async function act(t: TicketRow, action: "void" | "request" | "reject") {
    const reason =
      action === "reject"
        ? window.prompt(`چرا درخواست ابطال رسید ${faNum(t.number)} رد می‌شود؟ (اختیاری)`, "") ?? null
        : window.prompt(
            action === "void"
              ? `ابطال کامل رسید ${faNum(t.number)}: فاکتور، دریافت/پس دادن، موجودی، کارت اشتراک، بن و کد تخفیف برمی‌گردد. پول نقد یا کارت را به مشتری پس بدهید.\n\nدلیل ابطال؟`
              : `ابطال رسید ${faNum(t.number)} با تأیید مدیر صندوق است.\n\nدلیل درخواست؟`,
            t.voidRequestReason ?? "",
          );
    if (reason === null || (action !== "reject" && !reason.trim())) return;
    setBusy(t.id);
    setMsg(null);
    try {
      await api(`/api/admin/accounting/pos/tickets/${t.id}`, { method: "POST", json: { action, reason } });
      setMsg({ tone: "ok", text: action === "void" ? `رسید ${faNum(t.number)} باطل شد` : action === "request" ? `درخواست ابطال رسید ${faNum(t.number)} برای مدیر فرستاده شد` : "درخواست رد شد" });
      load();
      onChanged();
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "انجام نشد" });
    } finally {
      setBusy(null);
    }
  }
  return (
    <Overlay title="رسیدهای این شیفت" onClose={onClose} wide>
      {msg && <p className={`mb-3 rounded-xl px-3 py-2 text-xs font-bold ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10" : "bg-red-50 text-red-600 dark:bg-red-500/10"}`}>{msg.text}</p>}
      {!rows ? (
        <p className="text-sm text-gray-400">…</p>
      ) : !rows.length ? (
        <p className="py-6 text-center text-sm text-gray-400">هنوز رسیدی ثبت نشده</p>
      ) : (
        <div className="divide-y divide-gray-100 dark:divide-white/5">
          {rows.map((t) => {
            const n = B(t.saleTotal) - B(t.returnTotal);
            return (
              <div key={t.id} className={`flex flex-wrap items-center gap-3 py-2.5 ${t.voidedAt ? "opacity-60" : ""}`}>
                <span className="w-12 text-sm font-black tabular-nums">{faNum(t.number)}</span>
                <span className="min-w-0 flex-1 text-xs">
                  <span className="font-black">{TICKET_KIND[t.kind]}</span>
                  <span className="text-gray-400"> · {timeFa(t.createdAt)} · {t.sellerName ?? "—"} · {t.partyName}</span>
                  {t.voidedAt && <span className="block font-bold text-red-600">باطل شده — {t.voidReason}</span>}
                  {!t.voidedAt && t.voidRequestedAt && <span className="block font-bold text-amber-600">منتظر تأیید ابطال — {t.voidRequestReason}</span>}
                  {!t.voidedAt && !t.voidRequestedAt && t.voidRejectNote && <span className="block text-gray-400">درخواست ابطال رد شد: {t.voidRejectNote}</span>}
                </span>
                <span className={`text-sm font-black tabular-nums ${t.voidedAt ? "line-through" : n < 0n ? "text-rose-600" : ""}`}>{formatAmount(n)}</span>
                {!t.voidedAt &&
                  (manage ? (
                    <span className="flex gap-1">
                      <button disabled={busy === t.id} onClick={() => act(t, "void")} className="rounded-lg bg-red-50 px-2 py-1 text-[11px] font-black text-red-600 disabled:opacity-40 dark:bg-red-500/10">
                        {t.voidRequestedAt ? "تأیید ابطال" : "ابطال"}
                      </button>
                      {t.voidRequestedAt && (
                        <button disabled={busy === t.id} onClick={() => act(t, "reject")} className="rounded-lg bg-gray-100 px-2 py-1 text-[11px] font-bold text-gray-600 disabled:opacity-40 dark:bg-white/5 dark:text-gray-300">
                          رد
                        </button>
                      )}
                    </span>
                  ) : (
                    !t.voidRequestedAt && (
                      <button disabled={busy === t.id} onClick={() => act(t, "request")} className="rounded-lg bg-red-50 px-2 py-1 text-[11px] font-bold text-red-600 disabled:opacity-40 dark:bg-red-500/10">
                        درخواست ابطال
                      </button>
                    )
                  ))}
                <a href={`/admin/accounting/pos/tickets/${t.id}/print?auto=1`} target="_blank" rel="noreferrer" className="rounded-lg p-1.5 text-gray-400 hover:text-gray-900 dark:hover:text-white" aria-label="چاپ">
                  <Printer className="h-4 w-4" aria-hidden />
                </a>
              </div>
            );
          })}
        </div>
      )}
    </Overlay>
  );
}

/** سریال‌های یک ردیف: انتخاب از سریال‌های در انبار همین صندوق یا اسکن/تایپ سریال تازه */
function SerialSheet({ terminalId, line, taken, onSave, onClose }: { terminalId: string; line: Line; taken: string[]; onSave: (s: string[]) => void; onClose: () => void }) {
  const [list, setList] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string[]>(line.serials);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api<{ serials: string[] }>(`/api/admin/accounting/pos/serials?terminalId=${terminalId}&itemId=${line.productId}`)
      .then((d) => setList(d.serials))
      .catch((e) => setError(e.message));
    window.setTimeout(() => ref.current?.focus(), 50);
  }, [terminalId, line.productId]);
  const norm = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim().toUpperCase();
  function add(raw: string) {
    const s = norm(raw);
    if (!s) return;
    setQ("");
    if (taken.includes(s)) return setError(`سریال ${s} در ردیف دیگری از سبد است`);
    if (picked.includes(s)) return setError(`سریال ${s} انتخاب شده`);
    setError(null);
    setPicked((p) => [...p, s]);
  }
  const free = (list ?? []).filter((s) => !taken.includes(s));
  return (
    <Overlay title={`سریال — ${line.title}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-xs font-bold text-gray-500">
          {faNum(picked.length)} از {faNum(line.qty)} عدد · سریال را اسکن کنید یا از فهرست انتخاب کنید (سریال تازه از موجودی بی‌سریال کم می‌شود).
        </p>
        <div className="flex gap-2">
          <input
            ref={ref}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(q);
              }
            }}
            placeholder="اسکن سریال"
            dir="ltr"
            className="flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2.5 font-mono text-base outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-white/5"
          />
          <button onClick={() => add(q)} className="rounded-xl bg-emerald-600 px-4 text-sm font-black text-white">
            افزودن
          </button>
        </div>
        {picked.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {picked.map((s) => (
              <button key={s} onClick={() => setPicked((p) => p.filter((x) => x !== s))} className="rounded-lg bg-emerald-600 px-2 py-1 font-mono text-xs font-bold text-white" dir="ltr">
                {s} ×
              </button>
            ))}
          </div>
        )}
        <div className="max-h-56 overflow-y-auto rounded-xl border border-[var(--adm-border)] p-2">
          {list === null ? (
            <p className="p-2 text-xs text-gray-400">…</p>
          ) : !free.length ? (
            <p className="p-2 text-xs text-gray-400">سریال ثبت‌شده‌ای از این کالا در انبار این صندوق نیست.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {free.map((s) => {
                const on = picked.includes(s);
                return (
                  <button
                    key={s}
                    dir="ltr"
                    onClick={() => (on ? setPicked((p) => p.filter((x) => x !== s)) : add(s))}
                    className={`rounded-lg px-2 py-1 font-mono text-xs font-bold ${on ? "bg-emerald-600 text-white" : "bg-gray-100 text-gray-700 dark:bg-white/5 dark:text-gray-200"}`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {error && <p className="text-xs font-bold text-red-600">{error}</p>}
        <button onClick={() => onSave(picked)} className="w-full rounded-xl bg-emerald-600 py-3 text-base font-black text-white">
          تأیید ({faNum(picked.length)})
        </button>
      </div>
    </Overlay>
  );
}

/**
 * صدور کارت اشتراک در صندوق — webhesab-parity.md بخش ۲۳.
 * کارت خامِ کشیده‌شده یا دکمه‌ی «صدور کارت». مشتریِ انتخاب‌شده پیش‌فرض است؛ صندوقدار با سطح
 * پیش‌فرض صادر می‌کند و فقط مدیر صندوق سطح را انتخاب می‌کند. کارت قبلی عضو جایگزین می‌شود.
 */
function IssueCardSheet({
  terminalId,
  number,
  party,
  member,
  opts,
  manage,
  onClose,
  onDone,
}: {
  terminalId: string;
  number: string;
  party: PartyOption | null;
  member: PosMember | null;
  opts: NonNullable<Boot["clubIssue"]>;
  manage: boolean;
  onClose: () => void;
  onDone: (m: PosMember & { replaced: boolean; isNewUser: boolean }) => void;
}) {
  const [f, setF] = useState({
    number,
    mobile: member?.mobile ?? party?.mobile ?? "",
    name: party ? party.name : "",
    tierId: (member?.card ? member.tier?.id : opts.defaultTier?.id) ?? member?.tier?.id ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const numRef = useRef<HTMLInputElement>(null);
  const mobRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    (number ? mobRef : numRef).current?.focus();
  }, [number]);
  const fromParty = !!party;
  const tier = opts.defaultTier;

  async function save() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ member: PosMember & { replaced: boolean; isNewUser: boolean } }>("/api/admin/accounting/pos/member", {
        method: "POST",
        json: { terminalId, number: f.number, mobile: f.mobile, name: f.name, partyId: party?.id ?? null, tierId: manage ? f.tierId : null },
      });
      onDone(r.member);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  const input = "h-12 w-full rounded-2xl border border-gray-200 bg-white px-4 text-base font-bold outline-none focus:border-amber-500 dark:border-white/10 dark:bg-white/5";
  return (
    <Overlay title={member?.card ? "تعویض کارت اشتراک" : "صدور کارت اشتراک"} onClose={onClose}>
      <div className="space-y-3">
        {err && <p className="rounded-2xl bg-red-50 p-3 text-sm font-bold text-red-700 dark:bg-red-500/10 dark:text-red-300">{err}</p>}
        <label className="block space-y-1">
          <span className="text-xs font-black text-gray-500">شماره‌ی کارت</span>
          <input
            ref={numRef}
            dir="ltr"
            value={f.number}
            onChange={(e) => setF({ ...f, number: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                mobRef.current?.focus();
              }
            }}
            placeholder="کارت را روی کارت‌خوان بکشید"
            className={`${input} tabular-nums`}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-black text-gray-500">موبایل مشتری</span>
          <input
            ref={mobRef}
            dir="ltr"
            inputMode="tel"
            value={f.mobile}
            onChange={(e) => setF({ ...f, mobile: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
            placeholder="09…"
            className={`${input} tabular-nums`}
          />
          <span className="block text-[11px] font-bold leading-5 text-gray-400">اعتبار کارت با همین شماره در کیف پول حساب کاربری مشتری دیده می‌شود.</span>
        </label>
        {!fromParty && (
          <label className="block space-y-1">
            <span className="text-xs font-black text-gray-500">نام مشتری</span>
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="اگر مشتری از قبل هست نامش عوض نمی‌شود" className={input} />
          </label>
        )}
        {manage && opts.tiers.length > 0 ? (
          <label className="block space-y-1">
            <span className="text-xs font-black text-gray-500">سطح</span>
            <select value={f.tierId} onChange={(e) => setF({ ...f, tierId: e.target.value })} className={input}>
              <option value="">{member?.tier ? `بدون تغییر (${member.tier.title})` : "بی سطح"}</option>
              {opts.tiers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                  {t.cardChargeBp != null ? ` — شارژ ${faNum(t.cardChargeBp / 100)}٪` : ""}
                  {t.posDiscountBp ? ` — تخفیف ${faNum(t.posDiscountBp / 100)}٪` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="rounded-2xl bg-amber-50 p-3 text-xs font-bold leading-6 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
            {member?.card
              ? `سطح مشتری${member.tier ? ` (${member.tier.title})` : ""} عوض نمی‌شود.`
              : tier
                ? `سطح کارت: ${tier.title}${tier.cardChargeBp != null ? ` — از هر خرید ${faNum(tier.cardChargeBp / 100)}٪ شارژ` : ""}${tier.posDiscountBp ? ` — ${faNum(tier.posDiscountBp / 100)}٪ تخفیف` : ""}`
                : "سطح پیش‌فرض کارت تعیین نشده؛ شارژ با قاعده‌ی عمومی امتیاز باشگاه است."}
          </p>
        )}
        {member?.card && <p className="text-[11px] font-bold leading-6 text-gray-500">کارت فعلی ({member.card.number.slice(-4)}…) غیرفعال و این کارت جایگزینش می‌شود؛ اعتبار عوض نمی‌شود.</p>}
        <button
          onClick={() => void save()}
          disabled={busy || !f.mobile.trim()}
          className="h-12 w-full rounded-2xl bg-amber-500 text-base font-black text-white transition hover:bg-amber-600 disabled:opacity-50"
        >
          {busy ? "در حال ثبت…" : member?.card ? "تعویض کارت" : "صدور کارت"}
        </button>
      </div>
    </Overlay>
  );
}

/** رمز تأیید مدیر صندوق برای تخفیف بالای سقف (بخش ۳۴.۸) — مدیر نامش را انتخاب می‌کند و رمز خودش را می‌زند */
function ManagerApproval({ message, busy, onConfirm, onClose }: { message: string; busy: boolean; onConfirm: (a: { userId: string; pin: string }) => void; onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; name: string }[] | null>(null);
  const [userId, setUserId] = useState("");
  const [pin, setPin] = useState("");
  useEffect(() => {
    api<{ approvers: { userId: string; name: string }[] }>("/api/admin/accounting/pos/approver")
      .then((d) => {
        setList(d.approvers);
        if (d.approvers.length === 1) setUserId(d.approvers[0].userId);
      })
      .catch(() => setList([]));
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-3" role="dialog" aria-modal="true">
      <div className="adm-fade-in absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={onClose} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (userId && pin) onConfirm({ userId, pin });
        }}
        className="adm-sheet-in relative w-full max-w-sm space-y-4 rounded-3xl bg-white p-5 shadow-2xl dark:bg-gray-900"
      >
        <p className="text-base font-black">تأیید مدیر صندوق</p>
        <p className="text-sm leading-7 text-amber-700 dark:text-amber-300">{message}</p>
        {list && !list.length ? (
          <p className="text-xs leading-6 text-gray-500">هنوز هیچ مدیر صندوقی رمز تأیید نگذاشته. مدیر در «صندوق فروشگاه ← رمز تأیید من» رمز بگذارد، یا تخفیف را کم کنید.</p>
        ) : (
          <>
            <label className="block space-y-1">
              <span className="text-xs font-black text-gray-500">مدیر</span>
              <select value={userId} onChange={(e) => setUserId(e.target.value)} className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm dark:border-white/10 dark:bg-white/5">
                <option value="">انتخاب کنید</option>
                {list?.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-black text-gray-500">رمز تأیید</span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/[^0-9۰-۹]/g, "").slice(0, 8))}
                dir="ltr"
                className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-center text-lg tracking-[0.4em] dark:border-white/10 dark:bg-white/5"
              />
            </label>
          </>
        )}
        <div className="flex gap-2">
          <button type="submit" disabled={busy || !userId || !pin} className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">
            {busy ? "…" : "تأیید و ثبت"}
          </button>
          <button type="button" onClick={onClose} className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm font-bold dark:bg-white/5">
            انصراف
          </button>
        </div>
      </form>
    </div>
  );
}
