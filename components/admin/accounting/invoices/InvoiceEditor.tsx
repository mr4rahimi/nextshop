"use client";

/**
 * فرم فاکتور — فروش، خرید، پیش‌فاکتور و برگشتی‌ها (docs/plans/accounting.md بخش ۱۰ و ۱۳).
 *
 * - کالا با جستجو یا بارکدخوان اضافه می‌شود (هر اسکن یک عدد)؛ قیمت پیش‌فرض
 *   فروش از سایت و خرید از آخرین خرید همین فروشنده.
 * - ردیف خدمت/هزینه کالا ندارد و روی یک حساب درآمد یا هزینه می‌نشیند.
 * - جمع‌ها با همان `calcInvoice` سرور حساب می‌شوند — عددی که دیده می‌شود همان
 *   است که ذخیره می‌شود.
 * - برگشتی از فاکتور مرجع ساخته می‌شود: فقط تعداد قابل تغییر است؛ مبلغ همان مبلغ فاکتور اصلی.
 * - میانبر: Ctrl+Enter صدور.
 * - `batch` (فاز ۱۰): «یک فاکتور برای چند مشتری» — به‌جای یک طرف حساب، فهرست
 *   اشخاص با «ضریب» تعداد؛ برای هرکدام یک فاکتور جدا صادر می‌شود (همه یا هیچ).
 * - `templateId` (webhesab-parity.md بخش ۳۵): فرم از «قالب فاکتور» پر می‌شود؛ «ذخیره به‌عنوان قالب» اقلام همین فرم را نگه می‌دارد.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { amountToWords, faNum, formatAmount, toLatinDigits } from "@/lib/accounting/money";
import { calcInvoice, divRound, INVOICE_TYPE_LABELS, type CalcResult, type InvoiceTypeKey } from "@/lib/accounting/invoices/calc";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import AmountInput from "../AmountInput";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import ProductPicker, { type ProductOption } from "../ProductPicker";
import SerialField from "../inventory/SerialField";
import PackToggle, { PerUnitHint } from "../PackToggle";
import { api, btn, Card, ErrorText, Field, inputCls, Money, PageHeader, SectionTitle } from "../ui";
import { BookmarkPlus, Plus } from "lucide-react";
import TemplateMenu from "./TemplateMenu";
import ReturnStart from "../returns/ReturnStart";
import { ReturnReasonField } from "../returns/ReturnPicker";

interface FormCfg {
  mode: string;
  vatEnabled: boolean;
  serialRequired: boolean;
  vatRateBp: number;
  pricesIncludeVat: boolean;
  warehouses: { id: string; name: string; isDefault: boolean; sellable: boolean }[];
  revenueAccounts: { id: string; code: string; name: string; systemKey: string | null }[];
  expenseAccounts: { id: string; code: string; name: string; systemKey: string | null }[];
  today: string;
  year: { id: string; title: string } | null;
}

interface Line {
  key: number;
  productId: string | null;
  title: string;
  qty: string;
  unitPrice: string;
  discount: string;
  vatPct: string;
  accountId: string;
  image?: string | null;
  sku?: string | null;
  stock?: Record<string, number>;
  /** برگشتی */
  refLineId?: string;
  maxQty?: number;
  refQty?: number;
  refDisc?: bigint;
  /** فاکتور خرید از روی سفارش — سقف تعداد این ردیف (webhesab-parity.md بخش ۱۳) */
  poLineId?: string;
  poLeft?: number;
  /** کالای سریال‌دار (webhesab-parity.md بخش ۱۴) */
  hasSerial?: boolean;
  serials: string[];
  /** برگشتی: سریال‌های ردیف مرجع */
  serialChoices?: string[];
  /** بسته‌ی کالا (webhesab-parity.md بخش ۲۹) — `packSize` پر یعنی همین ردیف به بسته است: `qty` تعداد بسته و فی برای هر بسته */
  unit?: string;
  pack?: { unit: string; size: number } | null;
  packSize?: number;
  /** برگشتی از ردیف بسته‌ای — `qty` به واحد پایه */
  refPack?: number;
}

interface DetailLine {
  id: string;
  productId: string | null;
  title: string;
  qty: number;
  unitPrice: string;
  discount: string;
  invoiceDiscountShare: string;
  vatRateBp: number;
  accountId: string | null;
  image: string | null;
  sku: string | null;
  returnedQty: number;
  refLineId: string | null;
  poLineId: string | null;
  poLeft: number | null;
  hasSerial: boolean;
  serials: string[];
  unit: string | null;
  packSize: number | null;
  itemUnit: string | null;
  itemPack: { unit: string; size: number } | null;
}

interface Detail {
  invoice: {
    id: string;
    type: InvoiceTypeKey;
    number: number | null;
    status: "DRAFT" | "ISSUED" | "VOID";
    channel: string;
    date: string;
    dueDate: string | null;
    validUntil: string | null;
    partyId: string;
    partyName: string;
    party: { id: string; code: number; name: string; mobile: string | null };
    warehouseId: string | null;
    pricesIncludeVat: boolean;
    invoiceDiscount: string;
    additions: string;
    additionsTitle: string | null;
    note: string | null;
    returnReason?: string | null;
    refInvoiceId: string | null;
    lines: DetailLine[];
  };
  purchaseOrder?: { id: string; number: number } | null;
}

let seq = 0;
const nextKey = () => ++seq;
const digits = (v: string) => toLatinDigits(v).replace(/[^\d.]/g, "");
const pctToBp = (v: string) => Math.round(Number(digits(v) || "0") * 100);
const bpToPct = (bp: number) => (bp ? String(bp / 100) : "");
/** تعداد ردیف به واحد پایه (کاردکس) */
const baseQty = (l: Pick<Line, "qty" | "packSize">) => Number(digits(l.qty) || "0") * (l.packSize ?? 1);

const RETURN_OF: Partial<Record<InvoiceTypeKey, InvoiceTypeKey>> = { SALES: "SALES_RETURN", PURCHASE: "PURCHASE_RETURN" };

export default function InvoiceEditor({
  type: typeProp,
  id,
  refId,
  batch = false,
  pick,
  reason,
  freeStart = false,
  templateId,
}: {
  type?: InvoiceTypeKey;
  id?: string;
  refId?: string;
  batch?: boolean;
  /** برگشتی از «مرجوعی»: `refLineId:qty,…` — تعدادهای انتخاب‌شده (webhesab-parity.md بخش ۳۴.۱) */
  pick?: string;
  reason?: string;
  /** «برگشت بی‌فاکتور» از صفحه‌ی مرجوعی — بی انتخابگر خریدها */
  freeStart?: boolean;
  /** فرم تازه از قالب فاکتور */
  templateId?: string;
}) {
  const router = useRouter();
  const [cfg, setCfg] = useState<FormCfg | null>(null);
  const [type, setType] = useState<InvoiceTypeKey>(typeProp ?? "SALES");
  const [status, setStatus] = useState<"NEW" | "DRAFT" | "ISSUED">("NEW");
  const [number, setNumber] = useState<number | null>(null);
  const [channel, setChannel] = useState("MANUAL");
  const [party, setParty] = useState<PartyOption | null>(null);
  const [batchParties, setBatchParties] = useState<{ party: PartyOption; factor: string }[]>([]);
  const [date, setDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [inclVat, setInclVat] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [invDiscount, setInvDiscount] = useState("");
  const [additions, setAdditions] = useState("");
  const [additionsTitle, setAdditionsTitle] = useState("");
  const [note, setNote] = useState("");
  const [returnReason, setReturnReason] = useState(reason ?? "");
  /** برگشت از فروش تازه بی‌مرجع: اول انتخاب از خریدهای مشتری، مگر «ردیف آزاد» */
  const [free, setFree] = useState(freeStart);
  const [po, setPo] = useState<{ id: string; number: number } | null>(null);
  const [refInvoice, setRefInvoice] = useState<{ id: string; number: number | null; type: InvoiceTypeKey } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [fromTemplate, setFromTemplate] = useState<{ id: string; name: string; missing: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const saveRef = useRef<(issue: boolean, overrideCredit?: boolean) => Promise<void>>(async () => {});

  const isReturn = type === "SALES_RETURN" || type === "PURCHASE_RETURN";
  const salesSide = type === "SALES" || type === "SALES_RETURN" || type === "PROFORMA";
  const hasRef = !!refInvoice;

  // ── بارگذاری ──
  useEffect(() => {
    (async () => {
      try {
        const c = await api<FormCfg>("/api/admin/accounting/invoices/form");
        setCfg(c);
        const def = c.warehouses.find((w) => w.isDefault) ?? c.warehouses[0];
        setWarehouseId(def?.id ?? "");
        setDate(c.today);
        setInclVat(c.vatEnabled && c.pricesIncludeVat);

        if (id) {
          const d = await api<Detail>(`/api/admin/accounting/invoices/${id}`);
          const inv = d.invoice;
          if (inv.status === "VOID") throw new Error("فاکتور باطل‌شده ویرایش نمی‌شود");
          setType(inv.type);
          setStatus(inv.status);
          setNumber(inv.number);
          setChannel(inv.channel);
          setParty({ id: inv.party.id, code: inv.party.code, name: inv.party.name, mobile: inv.party.mobile });
          setDate(inv.date.slice(0, 10));
          setDueDate(inv.dueDate?.slice(0, 10) ?? "");
          setValidUntil(inv.validUntil?.slice(0, 10) ?? "");
          if (inv.warehouseId) setWarehouseId(inv.warehouseId);
          setInclVat(inv.pricesIncludeVat);
          setInvDiscount(inv.invoiceDiscount === "0" ? "" : inv.invoiceDiscount);
          setAdditions(inv.additions === "0" ? "" : inv.additions);
          setAdditionsTitle(inv.additionsTitle ?? "");
          setNote(inv.note ?? "");
          setReturnReason(inv.returnReason ?? "");
          setPo(d.purchaseOrder ?? null);
          if (inv.refInvoiceId) {
            const r = await api<Detail>(`/api/admin/accounting/invoices/${inv.refInvoiceId}`);
            setRefInvoice({ id: r.invoice.id, number: r.invoice.number, type: r.invoice.type });
            const mine = new Map(inv.lines.map((l) => [l.refLineId, l.qty]));
            const mineSerials = new Map(inv.lines.map((l) => [l.refLineId, l.serials]));
            setLines(r.invoice.lines.map((rl) => ({ ...refLine(rl, mine.get(rl.id) ?? 0, mine.get(rl.id) ?? 0), serials: mineSerials.get(rl.id) ?? [] })));
          } else {
            setLines(inv.lines.map(fromDetail));
          }
        } else if (templateId) {
          const { template: t } = await api<{
            template: {
              id: string;
              name: string;
              type: InvoiceTypeKey;
              party: { id: string; code: number; name: string; mobile: string | null } | null;
              warehouseId: string | null;
              pricesIncludeVat: boolean;
              invoiceDiscount: string;
              additions: string;
              additionsTitle: string | null;
              note: string | null;
              lines: (DetailLine & { missing: boolean })[];
            };
          }>(`/api/admin/accounting/invoices/templates?id=${encodeURIComponent(templateId)}`);
          setType(t.type);
          if (t.party && !batch) setParty(t.party);
          if (t.warehouseId && c.warehouses.some((w) => w.id === t.warehouseId)) setWarehouseId(t.warehouseId);
          setInclVat(t.pricesIncludeVat);
          setInvDiscount(t.invoiceDiscount === "0" ? "" : t.invoiceDiscount);
          setAdditions(t.additions === "0" ? "" : t.additions);
          setAdditionsTitle(t.additionsTitle ?? "");
          setNote(t.note ?? "");
          const ok = t.lines.filter((l) => !l.missing);
          setLines(ok.map(fromDetail));
          setFromTemplate({ id: t.id, name: t.name, missing: t.lines.length - ok.length });
        } else if (refId) {
          const r = await api<Detail>(`/api/admin/accounting/invoices/${refId}`);
          const rt = RETURN_OF[r.invoice.type];
          if (!rt) throw new Error("برای این نوع فاکتور برگشتی ثبت نمی‌شود");
          setType(rt);
          setRefInvoice({ id: r.invoice.id, number: r.invoice.number, type: r.invoice.type });
          setParty({ id: r.invoice.party.id, code: r.invoice.party.code, name: r.invoice.party.name, mobile: r.invoice.party.mobile });
          setInclVat(r.invoice.pricesIncludeVat);
          if (r.invoice.warehouseId) setWarehouseId(r.invoice.warehouseId);
          // از «مرجوعی»: فقط تعدادهای انتخاب‌شده؛ بقیه‌ی ردیف‌ها با صفر می‌مانند تا اضافه شوند
          const picked = pick ? new Map(pick.split(",").map((x) => x.split(":")).map(([lid, n]) => [lid, Number(n) || 0])) : null;
          setLines(
            r.invoice.lines
              .map((rl) => refLine(rl, picked ? Math.min(picked.get(rl.id) ?? 0, rl.qty - rl.returnedQty) : rl.qty - rl.returnedQty, 0))
              .filter((l) => (l.maxQty ?? 0) > 0),
          );
        }
        setLoaded(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : "بارگذاری نشد");
      }
    })();
  }, [id, refId, pick, templateId, batch]);

  function fromDetail(l: DetailLine): Line {
    return {
      key: nextKey(),
      productId: l.productId,
      title: l.title,
      qty: String(l.packSize ? l.qty / l.packSize : l.qty),
      unit: l.itemUnit ?? undefined,
      pack: l.packSize ? { unit: l.unit ?? "بسته", size: l.packSize } : l.itemPack,
      ...(l.packSize ? { packSize: l.packSize } : {}),
      unitPrice: l.unitPrice,
      discount: l.discount === "0" ? "" : l.discount,
      vatPct: bpToPct(l.vatRateBp),
      accountId: l.accountId ?? "",
      image: l.image,
      sku: l.sku,
      ...(l.poLineId ? { poLineId: l.poLineId, poLeft: l.poLeft ?? 0 } : {}),
      hasSerial: l.hasSerial,
      serials: l.serials ?? [],
    };
  }

  /** ردیف برگشتی از ردیف فاکتور مرجع — `own` تعدادی که همین برگشتی قبلاً داشته */
  function refLine(rl: DetailLine, qty: number, own: number): Line {
    return {
      key: nextKey(),
      productId: rl.productId,
      title: rl.title,
      qty: String(qty),
      unitPrice: rl.unitPrice,
      discount: "",
      vatPct: bpToPct(rl.vatRateBp),
      accountId: rl.accountId ?? "",
      image: rl.image,
      sku: rl.sku,
      refLineId: rl.id,
      maxQty: rl.qty - rl.returnedQty + own,
      refQty: rl.qty,
      refDisc: BigInt(rl.discount) + BigInt(rl.invoiceDiscountShare),
      ...(rl.packSize ? { refPack: rl.packSize, unit: rl.unit ?? undefined } : {}),
      hasSerial: rl.hasSerial,
      serials: [],
      serialChoices: rl.serials ?? [],
    };
  }

  const patch = (key: number, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const defaultVat = useCallback((p?: ProductOption) => (cfg?.vatEnabled ? bpToPct(p?.vatRateBp ?? cfg.vatRateBp) : ""), [cfg]);

  function addProduct(p: ProductOption) {
    setLines((x) => {
      const hit = x.find((l) => l.productId === p.id);
      // سریال اسکن‌شده: اگر عددی از ردیف بی‌سریال مانده به همان می‌نشیند، وگرنه یک عدد اضافه
      if (hit) {
        if (p.serial && hit.serials.includes(p.serial)) return x;
        const fills = p.serial && hit.serials.length < Number(hit.qty || 0);
        return x.map((l) => (l.key === hit.key ? { ...l, qty: fills ? l.qty : String(Number(l.qty || 0) + 1), serials: p.serial ? [...l.serials, p.serial] : l.serials } : l));
      }
      return [
        ...x,
        {
          key: nextKey(),
          productId: p.id,
          title: p.title,
          qty: "1",
          unitPrice: p.price && p.price !== "0" ? p.price : "",
          discount: "",
          vatPct: defaultVat(p),
          accountId: "",
          image: p.image,
          sku: p.sku,
          stock: p.byWarehouse,
          unit: p.unit,
          pack: p.packSize && p.packUnit ? { unit: p.packUnit, size: p.packSize } : null,
          hasSerial: !!p.hasSerial,
          serials: p.serial ? [p.serial] : [],
        },
      ];
    });
  }

  function addService() {
    const accs = salesSide ? cfg?.revenueAccounts : cfg?.expenseAccounts;
    const def = salesSide ? accs?.find((a) => a.systemKey === "SERVICE_REVENUE") : undefined;
    setLines((x) => [...x, { key: nextKey(), productId: null, title: "", qty: "1", unitPrice: "", discount: "", vatPct: defaultVat(), accountId: def?.id ?? "", serials: [] }]);
  }

  // ── محاسبه ──
  const active = useMemo(() => lines.filter((l) => !hasRef || Number(l.qty) > 0), [lines, hasRef]);
  const calc = useMemo((): { r: CalcResult | null; err: string | null } => {
    try {
      const r = calcInvoice({
        lines: active.map((l) => {
          const qty = Number(digits(l.qty) || "0");
          const discount =
            hasRef && l.refDisc !== undefined && l.refQty
              ? qty === l.refQty
                ? l.refDisc
                : divRound(l.refDisc * BigInt(qty), BigInt(l.refQty))
              : BigInt(l.discount || "0");
          const vatRateBp = cfg?.vatEnabled || hasRef || channel !== "MANUAL" ? pctToBp(l.vatPct) : 0;
          const price = BigInt(l.unitPrice || "0");
          // برگشت از ردیف بسته‌ای: بسته‌ی کامل با فی بسته، تکی با فی هر عدد (همان قاعده‌ی سرور)
          if (hasRef && l.refPack) {
            const whole = qty % l.refPack === 0;
            return { qty, unitPrice: whole ? price : divRound(price, BigInt(l.refPack)), packSize: whole ? l.refPack : null, discount, vatRateBp };
          }
          return { qty: baseQty(l), unitPrice: price, packSize: l.packSize ?? null, discount, vatRateBp };
        }),
        invoiceDiscount: hasRef ? 0n : BigInt(invDiscount || "0"),
        additions: BigInt(additions || "0"),
        pricesIncludeVat: inclVat,
      });
      return { r, err: null };
    } catch (e) {
      return { r: null, err: e instanceof Error ? e.message : "محاسبه نشد" };
    }
  }, [active, invDiscount, additions, inclVat, hasRef, cfg, channel]);

  const save = useCallback(
    async (issue: boolean, overrideCredit = false) => {
      setBusy(true);
      setError(null);
      try {
        const body = {
          overrideCredit,
          type,
          date,
          dueDate: dueDate || null,
          validUntil: validUntil || null,
          partyId: party?.id,
          warehouseId: warehouseId || null,
          pricesIncludeVat: inclVat,
          invoiceDiscount: hasRef ? "0" : invDiscount || "0",
          additions: additions || "0",
          additionsTitle: additionsTitle || null,
          note,
          returnReason: type === "SALES_RETURN" ? returnReason || null : null,
          refInvoiceId: refInvoice?.id ?? null,
          issue,
          lines: active.map((l) => ({
            productId: l.productId,
            title: l.title,
            qty: String(baseQty(l)),
            packSize: l.packSize ?? null,
            unitPrice: l.unitPrice || "0",
            discount: l.discount || "0",
            vatRateBp: pctToBp(l.vatPct),
            accountId: l.accountId || null,
            refLineId: l.refLineId ?? null,
            poLineId: l.poLineId ?? null,
            serials: l.hasSerial ? l.serials : [],
          })),
        };
        if (batch) {
          const r = await api<{ batchId: string }>("/api/admin/accounting/invoices/batch", {
            method: "POST",
            json: { ...body, partyId: undefined, parties: batchParties.map((b) => ({ partyId: b.party.id, factor: Number(digits(b.factor)) || 1 })) },
          });
          router.push(`${salesSide ? "/admin/accounting/sales" : "/admin/accounting/purchases"}?batch=${r.batchId}`);
          return;
        }
        const r = id
          ? await api<{ id: string }>(`/api/admin/accounting/invoices/${id}`, { method: "PUT", json: body })
          : await api<{ id: string }>("/api/admin/accounting/invoices", { method: "POST", json: body });
        router.push(`/admin/accounting/invoices/${r.id}`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "ذخیره نشد";
        setBusy(false);
        // سقف اعتبار — هشدار است نه منع؛ با تأیید کاربر دوباره می‌فرستیم
        if (msg.startsWith("OVER_CREDIT: ")) {
          const text = msg.slice("OVER_CREDIT: ".length);
          if (window.confirm(`${text}.\n\nبا این حال صادر شود؟`)) return saveRef.current(issue, true);
          setError(text);
          return;
        }
        setError(msg);
      }
    },
    [type, date, dueDate, validUntil, party, warehouseId, inclVat, invDiscount, additions, additionsTitle, note, returnReason, refInvoice, active, id, router, hasRef, batch, batchParties, salesSide],
  );

  /** «ذخیره به‌عنوان قالب» — اقلام و تنظیم‌های همین فرم با یک نام (بی تاریخ، شماره و سریال) */
  async function saveAsTemplate() {
    const name = window.prompt("نام قالب (مثلاً «اجاره‌ی ماهانه» یا «سبد ثابت فروشگاه X»):", fromTemplate?.name ?? "");
    if (!name?.trim()) return;
    setError(null);
    setNotice(null);
    try {
      // همان نام قالبی که فرم از آن پر شد = به‌روزرسانی همان قالب
      const same = fromTemplate && name.trim() === fromTemplate.name;
      const r = await api<{ id: string; name: string }>(same ? `/api/admin/accounting/invoices/templates/${fromTemplate.id}` : "/api/admin/accounting/invoices/templates", {
        method: same ? "PUT" : "POST",
        json: {
          name: name.trim(),
          type,
          partyId: batch ? null : party?.id ?? null,
          body: {
            warehouseId: warehouseId || null,
            pricesIncludeVat: inclVat,
            invoiceDiscount: invDiscount || "0",
            additions: additions || "0",
            additionsTitle: additionsTitle || null,
            note,
            lines: active.map((l) => ({
              productId: l.productId,
              title: l.title,
              qty: String(baseQty(l)),
              packSize: l.packSize ?? null,
              unitPrice: l.unitPrice || "0",
              discount: l.discount || "0",
              vatRateBp: pctToBp(l.vatPct),
              accountId: l.accountId || null,
            })),
          },
        },
      });
      setNotice(same ? `قالب «${name.trim()}» به‌روز شد؛ فاکتورهای مکرر بعدی با همین اقلام ساخته می‌شوند.` : `قالب «${r.name}» ذخیره شد. از دکمه‌ی «از قالب» یا صفحه‌ی «فاکتور مکرر» به کارش ببرید.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "قالب ذخیره نشد");
    }
  }
  const templatable = (type === "SALES" || type === "PURCHASE" || type === "PROFORMA") && !hasRef;

  const canSubmit = cfg?.mode === "INTERNAL" && (batch ? batchParties.length > 0 : !!party) && active.length > 0 && !!calc.r && !busy;
  const issueRef = useRef(save);
  issueRef.current = save;
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && canSubmit) {
        e.preventDefault();
        issueRef.current(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canSubmit]);

  if (!loaded || !cfg) {
    return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  }

  if (type === "SALES_RETURN" && !id && !refId && !batch && !free) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="برگشت از فروش تازه"
          help="accountingReturns"
          back={{ href: "/admin/accounting/sales?type=SALES_RETURN", label: "فروش" }}
          desc="مشتری را با موبایل یا نام پیدا کنید (یا رسید/فاکتور را بزنید)، کالاهای برگشتی را از خریدهایش انتخاب کنید؛ مبلغ همان مبلغ فروش است."
        />
        <ReturnStart onFree={() => setFree(true)} />
      </div>
    );
  }

  const label = INVOICE_TYPE_LABELS[type];
  const title = batch ? `صدور گروهی ${label}` : id ? `ویرایش ${label}${number ? ` ${faNum(number)}` : ""}` : `${label} تازه`;
  const showWarehouse = type !== "PROFORMA" && cfg.warehouses.length > 1 && lines.some((l) => l.productId);
  const showVat = cfg.vatEnabled || lines.some((l) => pctToBp(l.vatPct) > 0);
  const accounts = salesSide ? cfg.revenueAccounts : cfg.expenseAccounts;
  const r = calc.r;

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        help={batch ? "accountingBatch" : "accountingInvoiceForm"}
        actions={templatable && !id ? <TemplateMenu type={type} batch={batch} current={fromTemplate?.id} /> : undefined}
        back={{ href: salesSide ? `/admin/accounting/sales?type=${type}` : `/admin/accounting/purchases?type=${type}`, label: salesSide ? "فروش" : "خرید" }}
        desc={
          refInvoice
            ? `از ${INVOICE_TYPE_LABELS[refInvoice.type]} ${faNum(refInvoice.number ?? 0)} — تعداد برگشتی هر کالا را بنویسید؛ مبلغ همان مبلغ فاکتور اصلی است.`
            : batch
              ? "اقلام را یک بار وارد کنید و طرف‌حساب‌ها را انتخاب کنید؛ برای هر کدام یک فاکتور جدا با شماره‌ی خودش صادر می‌شود."
              : po
                ? `از سفارش خرید ${faNum(po.number)} — تعداد هر کالا را به آنچه واقعاً رسیده اصلاح کنید؛ مانده در سفارش باز می‌ماند.`
                : undefined
        }
      />

      {fromTemplate && (
        <p className="text-xs rounded-xl bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 px-3 py-2 leading-6">
          از قالب «{fromTemplate.name}» پر شد؛ تاریخ و {salesSide ? "خریدار" : "فروشنده"} را بررسی کنید و هر ردیف را لازم بود تغییر دهید.
          {fromTemplate.missing > 0 && ` ${faNum(fromTemplate.missing)} کالای قالب دیگر پیدا نشد و نیامد.`}
        </p>
      )}
      {status === "ISSUED" && (
        <p className="text-xs rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 px-3 py-2 leading-6">
          این فاکتور صادر شده است. با ذخیره، موجودی انبار و حساب‌ها از روی مبالغ تازه دوباره ساخته می‌شوند و شماره عوض نمی‌شود.
          {channel !== "MANUAL" && " این فاکتور خودکار از سفارش ساخته شده؛ فقط وقتی سفارش واقعاً فرق کرده ویرایشش کنید."}
        </p>
      )}
      {cfg.mode !== "INTERNAL" && (
        <div className="text-xs rounded-xl bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 px-3 py-2 leading-6 space-y-1">
          <p className="font-bold">حسابداری داخلی هنوز راه‌اندازی نشده؛ این فاکتور ذخیره نمی‌شود.</p>
          <p>فاکتور باید روی حساب‌هایی مثل «موجودی کالا»، «فروش» و «بدهی به فروشندگان» بنشیند. این حساب‌ها (سرفصل حساب‌ها) و سال مالی فقط با راه‌اندازی ساخته می‌شوند.</p>
          <p>
            <Link href="/admin/accounting/setup" className="font-bold underline">راه‌اندازی حسابداری داخلی</Link>
            {" "}یک بار انجام می‌شود: سال مالی را انتخاب کنید و «راه‌اندازی» را بزنید. بعد همین فاکتور را دوباره باز کنید و ثبت کنید.
          </p>
        </div>
      )}

      <Card className="p-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Field label={salesSide ? (batch ? "خریداران" : "خریدار") : batch ? "فروشندگان" : "فروشنده"} className="md:col-span-2">
          {hasRef ? (
            <p className={`${inputCls} font-bold`}>{party?.name}</p>
          ) : batch ? (
            <div className="space-y-2">
              <PartyPicker
                value={null}
                onChange={(p) => p && setBatchParties((x) => (x.some((y) => y.party.id === p.id) ? x : [...x, { party: p, factor: "1" }]))}
                canCreate
                otherRoles
                role={salesSide ? "customer" : "supplier"}
              />
              {batchParties.length > 0 && (
                <div className="rounded-xl border border-gray-100 dark:border-white/10 divide-y divide-gray-100 dark:divide-white/5 max-h-72 overflow-y-auto">
                  {batchParties.map((b, i) => (
                    <div key={b.party.id} className="flex items-center gap-2 px-3 py-2">
                      <span className="text-[11px] text-gray-400 w-5">{faNum(i + 1)}</span>
                      <span className="flex-1 min-w-0 text-sm font-bold truncate">{b.party.name}</span>
                      <label className="flex items-center gap-1 text-[11px] text-gray-500" title="تعداد هر ردیف × ضریب">
                        ضریب
                        <input
                          value={b.factor}
                          onChange={(e) => setBatchParties((x) => x.map((y) => (y.party.id === b.party.id ? { ...y, factor: digits(e.target.value) } : y)))}
                          className={`${inputCls} !w-14 !py-1 text-center`}
                          inputMode="numeric"
                        />
                      </label>
                      <button type="button" onClick={() => setBatchParties((x) => x.filter((y) => y.party.id !== b.party.id))} className="text-gray-400 hover:text-red-600 px-1" aria-label="حذف">
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-gray-400">
                {batchParties.length ? `${faNum(batchParties.length)} فاکتور صادر می‌شود` : "طرف‌حساب‌ها را یکی‌یکی اضافه کنید"}
              </p>
            </div>
          ) : (
            <PartyPicker value={party} onChange={setParty} canCreate otherRoles role={salesSide ? "customer" : "supplier"} />
          )}
        </Field>
        <Field label="تاریخ">
          <JalaliDatePicker value={date} onChange={setDate} clearable={false} />
        </Field>
        {type === "PROFORMA" ? (
          <Field label="اعتبار تا" hint="بعد از این روز «منقضی» نشان داده می‌شود">
            <JalaliDatePicker value={validUntil} onChange={setValidUntil} />
          </Field>
        ) : !isReturn ? (
          <Field label={salesSide ? "سررسید دریافت (اختیاری)" : "سررسید پرداخت (اختیاری)"}>
            <JalaliDatePicker value={dueDate} onChange={setDueDate} />
          </Field>
        ) : (
          <div />
        )}
        {showWarehouse && (
          <Field label={salesSide || type === "PURCHASE_RETURN" ? "خروج از انبار" : "ورود به انبار"}>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={inputCls}>
              {cfg.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {cfg.vatEnabled && !hasRef && (
          <label className="flex items-center gap-2 text-sm self-end pb-3">
            <input type="checkbox" checked={inclVat} onChange={(e) => setInclVat(e.target.checked)} />
            قیمت‌ها با مالیات‌اند
          </label>
        )}
      </Card>

      <Card className="p-4 space-y-3">
        <SectionTitle
          title={`اقلام (${faNum(active.length)})`}
          help="accountingInvoiceForm"
          actions={
            !hasRef && (
              <button type="button" onClick={addService} className={btn.small}>
                <Plus className="h-4 w-4" aria-hidden />
                {salesSide ? "ردیف خدمت" : "ردیف خدمت یا هزینه"}
              </button>
            )
          }
        />
        {!hasRef && (
          <ProductPicker
            onPick={addProduct}
            warehouseId={warehouseId || undefined}
            priceFor={salesSide ? "sales" : "purchase"}
            partyId={batch ? undefined : party?.id}
            autoFocus={!id}
            placeholder="افزودن کالا: نام، کد کالا یا اسکن بارکد"
            allowCreate={type === "PURCHASE"}
          />
        )}

        {/* سرستون دسکتاپ */}
        {lines.length > 0 && (
          <div className="hidden lg:grid gap-2 px-2 text-[11px] font-bold text-gray-500" style={{ gridTemplateColumns: gridCols(showVat, hasRef) }}>
            <span>شرح</span>
            <span className="text-center">تعداد</span>
            <span>فی</span>
            {!hasRef && <span>تخفیف ردیف</span>}
            {showVat && <span className="text-center">مالیات٪</span>}
            <span className="text-left">جمع ردیف</span>
            <span />
          </div>
        )}

        <div className="space-y-2">
          {lines.map((l) => {
            const idx = active.indexOf(l);
            const cl = idx >= 0 && r ? r.lines[idx] : null;
            const avail = l.stock && warehouseId ? l.stock[warehouseId] ?? 0 : null;
            const short = salesSide && type !== "PROFORMA" && avail !== null && baseQty(l) > avail;
            return (
              <div key={l.key} className={`rounded-xl bg-gray-50 dark:bg-white/5 p-2.5 ${hasRef && !Number(l.qty) ? "opacity-50" : ""}`}>
                <LineGrid showVat={showVat} hasRef={hasRef}>
                  <div className="min-w-0 col-span-2 lg:col-span-1 flex items-center gap-2">
                    {l.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={l.image} alt="" className="w-9 h-9 rounded-lg object-cover shrink-0" />
                    ) : (
                      <span className={`w-9 h-9 rounded-lg shrink-0 flex items-center justify-center text-sm ${l.productId ? "bg-gray-200 dark:bg-white/10" : "bg-blue-500/10 text-blue-600"}`}>{l.productId ? "" : "✦"}</span>
                    )}
                    <div className="min-w-0 flex-1">
                      {l.productId || hasRef ? (
                        <p className="text-sm font-bold truncate">{l.title}</p>
                      ) : (
                        <input value={l.title} onChange={(e) => patch(l.key, { title: e.target.value })} placeholder="شرح خدمت یا هزینه" className={`${inputCls} !py-1.5`} />
                      )}
                      <p className={`text-[10px] ${short ? "text-amber-600 font-bold" : "text-gray-400"}`}>
                        {hasRef
                          ? `حداکثر ${faNum(l.maxQty ?? 0)} از ${faNum(l.refQty ?? 0)}`
                          : l.productId
                            ? [l.sku && `کد ${faNum(l.sku)}`, l.poLineId && `مانده‌ی سفارش ${faNum(l.poLeft ?? 0)}${baseQty(l) > (l.poLeft ?? 0) ? " — بیشتر از سفارش؛ اضافه را ردیف جدا بزنید" : ""}`, avail !== null && `موجودی ${faNum(avail)}${short ? " — کمتر از تعداد؛ ثبت می‌شود ولی موجودی منفی می‌شود" : ""}`].filter(Boolean).join(" · ") || "کالا"
                            : null}
                      </p>
                      {l.productId && l.hasSerial && type !== "PROFORMA" && (!hasRef || Number(l.qty) > 0) && (
                        <SerialField
                          value={l.serials}
                          onChange={(serials) => patch(l.key, { serials })}
                          qty={baseQty(l)}
                          itemId={l.productId}
                          warehouseId={warehouseId || null}
                          pick={type === "SALES" || type === "PURCHASE_RETURN" ? "stock" : undefined}
                          choices={hasRef && l.serialChoices?.length ? l.serialChoices : undefined}
                          required={type === "SALES" && !!cfg?.serialRequired && channel === "MANUAL"}
                        />
                      )}
                      {!l.productId && !hasRef && (
                        <select value={l.accountId} onChange={(e) => patch(l.key, { accountId: e.target.value })} className="mt-1 w-full text-xs rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 px-2 py-1.5">
                          <option value="">— حساب {salesSide ? "درآمد" : "هزینه"} —</option>
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                  <Cell label="تعداد">
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => patch(l.key, { qty: String(Math.max(hasRef ? 0 : 1, Number(l.qty || 0) - 1)) })} className="w-7 h-9 rounded-lg bg-white dark:bg-gray-800 text-gray-500 shrink-0">
                        −
                      </button>
                      <input
                        value={faNum(l.qty)}
                        onChange={(e) => {
                          let v = digits(e.target.value).replace(/\..*/, "");
                          if (hasRef && l.maxQty !== undefined && Number(v) > l.maxQty) v = String(l.maxQty);
                          patch(l.key, { qty: v });
                        }}
                        inputMode="numeric"
                        className="w-full min-w-0 px-1 py-2 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 text-center font-bold text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => patch(l.key, { qty: String(Math.min(hasRef && l.maxQty !== undefined ? l.maxQty : Infinity, Number(l.qty || 0) + 1)) })}
                        className="w-7 h-9 rounded-lg bg-white dark:bg-gray-800 text-gray-500 shrink-0"
                      >
                        +
                      </button>
                    </div>
                    {l.pack && !hasRef && <PackToggle row={l} pack={l.pack} unit={l.unit} onChange={(p) => patch(l.key, p)} />}
                  </Cell>
                  <Cell label={l.packSize ? `فی هر ${l.pack?.unit ?? "بسته"}` : "فی"}>
                    {hasRef ? (
                      <span className="text-sm font-bold tabular-nums">{formatAmount(l.refPack && cl && Number(l.qty) % l.refPack ? divRound(BigInt(l.unitPrice), BigInt(l.refPack)) : l.unitPrice)}</span>
                    ) : (
                      <AmountInput compact value={l.unitPrice} onChange={(v) => patch(l.key, { unitPrice: v })} />
                    )}
                    <PerUnitHint row={l} unit={l.unit} formatAmount={formatAmount} />
                  </Cell>
                  {!hasRef && (
                    <Cell label="تخفیف ردیف">
                      <AmountInput compact value={l.discount} onChange={(v) => patch(l.key, { discount: v })} />
                    </Cell>
                  )}
                  {showVat && (
                    <Cell label="مالیات٪">
                      {hasRef ? (
                        <span className="text-sm tabular-nums">{faNum(l.vatPct || "0")}</span>
                      ) : (
                        <input value={faNum(l.vatPct)} onChange={(e) => patch(l.key, { vatPct: digits(e.target.value) })} inputMode="decimal" className="w-full px-2 py-2 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 text-center text-sm" />
                      )}
                    </Cell>
                  )}
                  <Cell label="جمع ردیف" end>
                    <span className="text-sm font-black tabular-nums">{cl ? formatAmount(cl.lineTotal) : "—"}</span>
                    {cl && (cl.share > 0n || cl.vatAmount > 0n) && (
                      <span className="block text-[10px] text-gray-400">
                        {cl.share > 0n && `سهم تخفیف ${formatAmount(cl.share)}`} {cl.vatAmount > 0n && `مالیات ${formatAmount(cl.vatAmount)}`}
                      </span>
                    )}
                  </Cell>
                  <div className="flex justify-end">
                    {!hasRef && (
                      <button type="button" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} className="text-gray-400 hover:text-red-600 px-2 py-2" aria-label="حذف ردیف">
                        ✕
                      </button>
                    )}
                  </div>
                </LineGrid>
              </div>
            );
          })}
          {!lines.length && <p className="text-xs text-gray-400 text-center py-6">هنوز ردیفی اضافه نشده. کالا را جستجو یا بارکدش را اسکن کنید.</p>}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-[1fr_320px] items-start">
        <Card className="p-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {!hasRef && (
              <Field label="تخفیف کل فاکتور" hint="به نسبت مبلغ بین ردیف‌ها پخش می‌شود">
                <AmountInput value={invDiscount} onChange={setInvDiscount} />
              </Field>
            )}
            {type !== "PURCHASE_RETURN" && (
              <Field label={salesSide ? (isReturn ? "برگشت هزینه‌ی ارسال" : "هزینه‌ی ارسال و اضافات") : "کرایه‌ی حمل"} hint={salesSide ? undefined : "روی بهای خرید کالاها پخش می‌شود"}>
                <AmountInput value={additions} onChange={setAdditions} />
                {additions && additions !== "0" && (
                  <input value={additionsTitle} onChange={(e) => setAdditionsTitle(e.target.value)} placeholder={salesSide ? "هزینه‌ی ارسال" : "کرایه‌ی حمل"} className={`${inputCls} mt-2`} />
                )}
              </Field>
            )}
          </div>
          {type === "SALES_RETURN" && (
            <Field label="دلیل مرجوعی" hint="در گزارش «مرجوعی‌ها» دسته‌بندی می‌شود">
              <ReturnReasonField value={returnReason} onChange={setReturnReason} />
            </Field>
          )}
          <Field label="توضیح (روی فاکتور چاپ می‌شود)">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={inputCls} />
          </Field>
        </Card>

        <Card className="p-4 space-y-2 text-sm">
          <Row k="جمع اقلام" v={r?.subtotal} />
          {r && r.lineDiscount + r.invoiceDiscount > 0n && <Row k="تخفیف" v={-(r.lineDiscount + r.invoiceDiscount)} />}
          {r && r.vatTotal > 0n && <Row k={inclVat ? "مالیات (داخل قیمت)" : "مالیات بر ارزش افزوده"} v={r.vatTotal} />}
          {r && r.additions > 0n && <Row k={additionsTitle || (salesSide ? "هزینه‌ی ارسال" : "کرایه‌ی حمل")} v={r.additions} />}
          <div className="border-t border-gray-100 dark:border-white/10 pt-2 flex items-center justify-between">
            <span className="font-black">جمع کل</span>
            <Money value={r?.total ?? null} className="text-lg" />
          </div>
          {r && r.total > 0n && <p className="text-[11px] text-gray-500 leading-5">{amountToWords(r.total)} تومان</p>}
          <ErrorText>{calc.err}</ErrorText>
        </Card>
      </div>

      <ErrorText>{error}</ErrorText>
      {notice && <p className="text-xs rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-3 py-2">{notice}</p>}

      {/* نوار ثابت پایین — جمع و ذخیره (بخش ۱۳.۳) */}
      <div className="sticky bottom-16 md:bottom-0 z-30 -mx-4 lg:-mx-6 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-t border-gray-200 dark:border-white/10">
        <div className="px-4 lg:px-6 py-2.5 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-[10px] text-gray-400">جمع کل</p>
            <Money value={r?.total ?? null} className="text-base" />
          </div>
          {templatable && active.length > 0 && !!calc.r && (
            <button onClick={saveAsTemplate} disabled={busy} className={btn.soft} title="اقلام همین فرم برای دفعه‌های بعد و فاکتور مکرر">
              <BookmarkPlus className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">ذخیره به‌عنوان قالب</span>
            </button>
          )}
          {status !== "ISSUED" && !batch && (
            <button onClick={() => save(false)} disabled={!canSubmit} className={btn.soft}>
              پیش‌نویس
            </button>
          )}
          <button onClick={() => save(true)} disabled={!canSubmit} className={btn.primary} title="Ctrl+Enter">
            {busy
              ? "در حال ثبت…"
              : batch
                ? `صدور ${faNum(batchParties.length || 0)} ${label}`
                : status === "ISSUED"
                  ? "ذخیره‌ی تغییرات"
                  : type === "PROFORMA"
                    ? "صدور پیش‌فاکتور"
                    : `صدور ${label}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function gridCols(showVat: boolean, hasRef: boolean) {
  return ["minmax(0,1fr)", "120px", "140px", ...(hasRef ? [] : ["120px"]), ...(showVat ? ["70px"] : []), "130px", "36px"].join(" ");
}

function LineGrid({ showVat, hasRef, children }: { showVat: boolean; hasRef: boolean; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-2 items-center lg:[grid-template-columns:var(--cols)]" style={{ ["--cols" as string]: gridCols(showVat, hasRef) }}>
      {children}
    </div>
  );
}

function Cell({ label, children, end }: { label: string; children: React.ReactNode; end?: boolean }) {
  return (
    <div className={end ? "lg:text-left" : ""}>
      <span className="lg:hidden block text-[10px] text-gray-400 mb-0.5">{label}</span>
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: bigint | undefined | null }) {
  return (
    <div className="flex items-center justify-between text-gray-600 dark:text-gray-300">
      <span className="text-xs">{k}</span>
      <span className={`font-bold tabular-nums ${v !== undefined && v !== null && v < 0n ? "text-emerald-600" : ""}`}>{v === undefined || v === null ? "—" : formatAmount(v)}</span>
    </div>
  );
}

