"use client";

/**
 * شناسنامه‌ی کالا — docs/plans/item-specs.md بخش ۴.
 * یک کد (کد تنوع، کد مدل، بارکد، کد قبلی) ← همه‌چیز آن کالا روی یک صفحه؛ هر عدد کلیک‌پذیر.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ScanLine } from "lucide-react";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { formatJalali } from "@/lib/club/jalali";
import InventoryTabs from "./InventoryTabs";
import ModelSpecsSheet, { VisBadge, type ModelSpecsData } from "./ModelSpecsSheet";
import { api, Badge, btn, Card, Empty, ErrorText, inputCls, Money, PageHeader, SectionTitle, Sheet } from "../ui";

interface SaleLine {
  invoiceId: string;
  number: number | null;
  type: "SALES" | "SALES_RETURN";
  date: string;
  partyId: string;
  partyName: string;
  itemId: string;
  itemCode: string;
  qty: number;
  amount: string;
  channel: string;
  month: string;
}

interface P {
  scope: "item" | "model";
  item: { id: string; code: string; title: string; unit: string; attrs: { axis: string; value: string; hex: string | null }[]; barcodes: string[]; isActive: boolean; supplier: { id: string; name: string } | null } | null;
  model: { id: string; title: string; code: string | null; group: string | null } | null;
  specs: ModelSpecsData | null;
  product: { id: string; title: string; slug: string; isActive: boolean; image: string | null; variant: string | null } | null;
  variants: { id: string; code: string; title: string; attrs: Record<string, string>; stock: number; sold90: number; isActive: boolean }[];
  axes: string[];
  stock: { total: number; sellable: number; warehouses: { id: string; name: string; qty: number; sellable: boolean }[] };
  cost: { avg: string | null; last: string | null; value: string };
  prices: { shop: string | null; site: string | null; siteSale: string | null; marginBp: number | null };
  purchases: { invoiceId: string; number: number | null; date: string; partyId: string; partyName: string; itemCode: string; qty: number; unitPrice: string }[];
  sales: {
    windows: { days: 30 | 90 | 365; qty: number; amount: string }[];
    avgMonthly: number;
    daysOfCover: number | null;
    sellThroughBp: number | null;
    returnsQty: number;
    returnRateBp: number | null;
    firstSale: string | null;
    lastSale: string | null;
    months: { key: string; label: string; qty: number; amount: string }[];
    channels: { key: string; label: string; qty: number; amount: string }[];
    lines: SaleLine[];
  };
  buyers: { ages: { key: string; label: string; qty: number }[]; genders: { key: string; label: string; qty: number }[]; cities: { city: string; qty: number }[]; known: number; total: number };
}

type Hit = { kind: "item"; itemId: string } | { kind: "model"; modelId: string } | { kind: "list"; models: { id: string; title: string; code: string | null; items: number }[]; items: { id: string; title: string; code: string }[] };
interface Resp {
  hit: Hit;
  passport?: P;
  can?: { costs: boolean; manage: boolean };
}

const pct = (bp: number | null) => (bp === null ? "—" : `${faNum((bp / 100).toFixed(bp % 100 ? 1 : 0))}٪`);
const DAY = 86_400_000;

export default function PassportClient() {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [data, setData] = useState<Resp | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [editSpecs, setEditSpecs] = useState(false);
  const [detail, setDetail] = useState<{ title: string; lines: SaleLine[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const fetchIt = useCallback(async (params: string) => {
    setBusy(true);
    setError(null);
    try {
      const d = await api<Resp>(`/api/admin/accounting/items/passport?${params}`);
      setData(d);
      // نشانی ماندگار: شناسنامه‌ی کالا/مدل با بازکردن دوباره همان‌جا می‌آید
      if (d.hit.kind === "item") router.replace(`?item=${d.hit.itemId}`, { scroll: false });
      else if (d.hit.kind === "model") router.replace(`?model=${d.hit.modelId}`, { scroll: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : "پیدا نشد");
      setData(null);
    } finally {
      setBusy(false);
    }
  }, [router]);

  useEffect(() => {
    const item = sp.get("item");
    const model = sp.get("model");
    const qq = sp.get("q");
    if (item) fetchIt(`item=${encodeURIComponent(item)}`);
    else if (model) fetchIt(`model=${encodeURIComponent(model)}`);
    else if (qq) fetchIt(`q=${encodeURIComponent(qq)}`);
    input.current?.focus();
    api<{ templates: { id: string; name: string }[] }>("/api/admin/accounting/items/specs").then((d) => setTemplates(d.templates)).catch(() => {});
    // فقط بار اول — جابه‌جایی بعدی با دکمه‌ها
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!q.trim()) return;
    fetchIt(`q=${encodeURIComponent(q.trim())}`);
  }
  const open = (kind: "item" | "model", id: string) => {
    setQ("");
    fetchIt(`${kind}=${id}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const p = data?.passport;
  return (
    <div className="space-y-4">
      <PageHeader title="شناسنامه‌ی کالا" help="accountingItemPassport" desc="کد تنوع، کد مدل، بارکد یا کد قبلی را بزنید یا اسکن کنید — مشخصات، موجودی، بها، تأمین‌کننده، فروش و خریداران همان کالا." />
      <InventoryTabs />
      <form onSubmit={search} className="flex gap-2">
        <div className="relative flex-1">
          <ScanLine className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="مثلاً ۱۷۰۰۲۵۳۲ یا ۱۷۰۰۲۵ یا نام کالا"
            className={`${inputCls} !py-3.5 !text-base pr-11`}
            inputMode="search"
            autoComplete="off"
          />
        </div>
        <button disabled={busy} className={`${btn.primary} !px-6`}>
          {busy ? "…" : "نمایش"}
        </button>
      </form>
      <ErrorText>{error}</ErrorText>
      {toast && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl px-3 py-2">{toast}</p>}

      {data?.hit.kind === "list" && <HitList hit={data.hit} onOpen={open} />}
      {!data && !busy && !error && (
        <Card>
          <Empty title="یک کد بزنید" desc="کد تنوع (رنگ و سایز مشخص) شناسنامه‌ی همان تنوع را می‌دهد؛ کد مدل، جمع همه‌ی تنوع‌ها را. بارکدخوان هم کار می‌کند." />
        </Card>
      )}
      {p && data?.can && (
        <PassportView
          p={p}
          can={data.can}
          onOpen={open}
          onEditSpecs={() => setEditSpecs(true)}
          onDetail={setDetail}
        />
      )}
      {editSpecs && p?.model && (
        <ModelSpecsSheet
          modelId={p.model.id}
          templates={templates}
          onClose={() => setEditSpecs(false)}
          onSaved={(m) => {
            setToast(m);
            fetchIt(p.item ? `item=${p.item.id}` : `model=${p.model!.id}`);
          }}
        />
      )}
      {detail && <LinesSheet title={detail.title} lines={detail.lines} onClose={() => setDetail(null)} />}
    </div>
  );
}

function HitList({ hit, onOpen }: { hit: Extract<Hit, { kind: "list" }>; onOpen: (k: "item" | "model", id: string) => void }) {
  if (!hit.models.length && !hit.items.length)
    return (
      <Card>
        <Empty title="چیزی پیدا نشد" desc="کد را دوباره بررسی کنید یا بخشی از نام را بنویسید." />
      </Card>
    );
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {hit.models.length > 0 && (
        <Card className="divide-y divide-gray-100 dark:divide-white/5">
          <p className="px-4 py-2.5 text-xs font-black text-gray-500">مدل‌ها</p>
          {hit.models.map((m) => (
            <button key={m.id} onClick={() => onOpen("model", m.id)} className="w-full text-right px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-white/[0.03] text-sm">
              {m.code && <span dir="ltr" className="font-mono text-[11px] text-gray-400 ml-1.5">{m.code}</span>}
              <span className="font-bold">{m.title}</span>
              <span className="text-[11px] text-gray-400"> · {faNum(m.items)} تنوع</span>
            </button>
          ))}
        </Card>
      )}
      {hit.items.length > 0 && (
        <Card className="divide-y divide-gray-100 dark:divide-white/5">
          <p className="px-4 py-2.5 text-xs font-black text-gray-500">کالاها</p>
          {hit.items.map((i) => (
            <button key={i.id} onClick={() => onOpen("item", i.id)} className="w-full text-right px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-white/[0.03] text-sm">
              <span dir="ltr" className="font-mono text-[11px] text-gray-400 ml-1.5">{i.code}</span>
              <span className="font-bold">{i.title}</span>
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}

function Kpi({ label, value, sub, onClick, tone }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void; tone?: "green" | "red" | "amber" }) {
  const toneCls = tone === "green" ? "text-emerald-600" : tone === "red" ? "text-red-600" : tone === "amber" ? "text-amber-600" : "text-gray-900 dark:text-white";
  const body = (
    <>
      <p className="text-[11px] font-bold text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`text-lg font-black mt-1 tracking-tight tabular-nums ${toneCls}`}>{value}</p>
      {sub && <p className="text-[10px] text-gray-400 mt-0.5">{sub}</p>}
    </>
  );
  const cls = "acc-card block text-right rounded-2xl border border-[var(--adm-border)] bg-[var(--adm-surface)] p-3.5 shadow-[var(--adm-shadow)]";
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} transition hover:-translate-y-0.5 hover:border-[var(--adm-border-strong)]`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function PassportView({
  p,
  can,
  onOpen,
  onEditSpecs,
  onDetail,
}: {
  p: P;
  can: { costs: boolean; manage: boolean };
  onOpen: (k: "item" | "model", id: string) => void;
  onEditSpecs: () => void;
  onDetail: (d: { title: string; lines: SaleLine[] }) => void;
}) {
  const title = p.item?.title ?? p.model?.title ?? "";
  const w = (d: 30 | 90 | 365) => p.sales.windows.find((x) => x.days === d)!;
  const linesIn = (days: number) => p.sales.lines.filter((l) => Date.now() - new Date(l.date).getTime() <= days * DAY);
  const price = p.prices.siteSale ?? p.prices.site ?? p.prices.shop;

  return (
    <div className="space-y-4">
      {/* سربرگ */}
      <Card className="p-4">
        <div className="flex gap-4">
          {p.product?.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.product.image} alt="" className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl object-cover bg-gray-100 shrink-0" />
          ) : (
            <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl bg-gray-100 dark:bg-white/5 grid place-items-center text-3xl shrink-0">🧬</div>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-base sm:text-lg font-black leading-7">{title}</h2>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              {p.item && (
                <span dir="ltr" className="font-mono text-xs px-2 py-0.5 rounded-lg bg-gray-900 text-white dark:bg-white dark:text-gray-900">
                  {p.item.code}
                </span>
              )}
              {p.model?.code && (
                <button onClick={() => onOpen("model", p.model!.id)} className="font-mono text-xs px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-200" title="شناسنامه‌ی کل مدل" dir="ltr">
                  {p.model.code}
                </button>
              )}
              {p.item?.attrs.map((a) => (
                <span key={a.axis} className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-lg bg-blue-500/10 text-blue-700 dark:text-blue-300">
                  {a.hex && <span className="h-3 w-3 rounded-full border border-black/10" style={{ background: a.hex }} />}
                  {a.axis} {a.value}
                </span>
              ))}
              {p.scope === "model" && <Badge tone="blue">کل مدل · {faNum(p.variants.length)} تنوع</Badge>}
              {p.specs?.template && <Badge>{p.specs.template.name}</Badge>}
              {p.model?.group && <Badge>{p.model.group}</Badge>}
              {p.item && !p.item.isActive && <Badge tone="red">غیرفعال</Badge>}
            </div>
            {p.item?.barcodes.length ? <p className="text-[11px] text-gray-400 mt-1.5" dir="ltr">{p.item.barcodes.join(" · ")}</p> : null}
            <div className="flex flex-wrap gap-1.5 mt-3">
              {p.item && (
                <Link href={`/admin/accounting/inventory/${p.item.id}`} className={btn.small}>
                  کاردکس
                </Link>
              )}
              {p.item && p.model && (
                <button onClick={() => onOpen("model", p.model!.id)} className={btn.small}>
                  کل مدل
                </button>
              )}
              {p.product && (
                <>
                  <a href={`/products/${p.product.slug}`} target="_blank" rel="noreferrer" className={btn.small}>
                    صفحه‌ی سایت {p.product.isActive ? "" : "(غیرفعال)"}
                  </a>
                  <Link href={`/admin/products/${p.product.id}`} className={btn.small}>
                    ویرایش محصول
                  </Link>
                </>
              )}
              {p.model && can.manage && (
                <button onClick={onEditSpecs} className={btn.small}>
                  ✏️ مشخصات مدل
                </button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* شاخص‌ها */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <Kpi label="موجودی" value={faNum(p.stock.total)} sub={p.stock.sellable !== p.stock.total ? `${faNum(p.stock.sellable)} قابل فروش در سایت` : p.item?.unit} />
        <Kpi label="فروش ۳۰ روز" value={faNum(w(30).qty)} sub={`${formatAmount(w(30).amount)} تومان`} onClick={() => onDetail({ title: "فروش ۳۰ روز اخیر", lines: linesIn(30) })} />
        <Kpi label="میانگین ماهانه" value={faNum(p.sales.avgMonthly)} sub="عدد در ماه، ۱۲ ماه اخیر" />
        <Kpi
          label="روز پوشش موجودی"
          value={p.sales.daysOfCover === null ? "—" : faNum(p.sales.daysOfCover)}
          sub="با سرعت فروش ۹۰ روز"
          tone={p.sales.daysOfCover !== null && p.sales.daysOfCover < 14 ? "red" : p.sales.daysOfCover !== null && p.sales.daysOfCover > 180 ? "amber" : undefined}
        />
        <Kpi label="قیمت فروش" value={price ? formatAmount(price) : "—"} sub={p.prices.siteSale && p.prices.site ? `قبل از تخفیف ${formatAmount(p.prices.site)}` : p.prices.shop && price !== p.prices.shop ? `فروشگاه ${formatAmount(p.prices.shop)}` : "تومان"} />
        {can.costs ? (
          <Kpi label="بهای تمام‌شده" value={p.cost.avg ? formatAmount(p.cost.avg) : "—"} sub={p.prices.marginBp !== null ? `حاشیه‌ی سود ${pct(p.prices.marginBp)}` : "میانگین موزون"} tone={p.prices.marginBp !== null && p.prices.marginBp < 1500 ? "red" : undefined} />
        ) : (
          <Kpi label="نرخ فروش" value={pct(p.sales.sellThroughBp)} sub="فروش ۱۲ ماه ÷ (فروش + موجودی)" />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* ستون مشخصات */}
        <div className="lg:col-span-2 space-y-4">
          <SpecsCard p={p} onEdit={can.manage && p.model ? onEditSpecs : undefined} />
          <Card className="p-4">
            <SectionTitle title="موجودی هر انبار" />
            {p.stock.warehouses.length ? (
              <div className="space-y-1.5">
                {p.stock.warehouses.map((w) => (
                  <div key={w.id} className="flex items-center justify-between text-sm">
                    <span>
                      {w.name} {!w.sellable && <span className="text-[10px] text-gray-400">(فروش سایت نه)</span>}
                    </span>
                    <span className="font-black tabular-nums">{faNum(w.qty)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-400">موجودی ندارد</p>
            )}
          </Card>
          <Card className="p-4">
            <SectionTitle title="تأمین" />
            <div className="space-y-1 text-sm mb-3">
              {p.item?.supplier && (
                <p>
                  تأمین‌کننده:{" "}
                  <Link href={`/admin/accounting/parties/${p.item.supplier.id}`} className="font-bold text-blue-600 hover:underline">
                    {p.item.supplier.name}
                  </Link>
                </p>
              )}
              {can.costs && p.cost.last && <p className="text-xs text-gray-500">آخرین بهای ورود: <Money value={p.cost.last} /></p>}
            </div>
            {p.purchases.length ? (
              <div className="divide-y divide-gray-50 dark:divide-white/5 text-xs">
                {p.purchases.map((x, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0">
                      <Link href={`/admin/accounting/invoices/${x.invoiceId}`} className="font-bold text-blue-600 hover:underline">
                        خرید {x.number ? faNum(x.number) : "—"}
                      </Link>{" "}
                      <span className="text-gray-400">{formatJalali(new Date(x.date))}</span>
                      <Link href={`/admin/accounting/parties/${x.partyId}`} className="block truncate text-gray-500 hover:text-blue-600">
                        {x.partyName}
                        {p.scope === "model" && <span dir="ltr" className="font-mono mr-1 text-gray-400">{x.itemCode}</span>}
                      </Link>
                    </span>
                    <span className="text-left shrink-0">
                      <span className="font-black">{faNum(x.qty)}</span>
                      {can.costs && <span className="block text-[10px] text-gray-400">{formatAmount(x.unitPrice)}</span>}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-400">فاکتور خریدی ثبت نشده</p>
            )}
          </Card>
        </div>

        {/* ستون فروش */}
        <div className="lg:col-span-3 space-y-4">
          {p.variants.length > 1 && <Matrix p={p} onOpen={onOpen} />}
          <Card className="p-4">
            <SectionTitle title="فروش" />
            <div className="grid grid-cols-3 gap-2 mb-4">
              {([30, 90, 365] as const).map((d) => (
                <button key={d} onClick={() => onDetail({ title: `فروش ${faNum(d)} روز اخیر`, lines: linesIn(d) })} className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2 text-right hover:bg-gray-100 dark:hover:bg-white/10 transition">
                  <span className="block text-[10px] font-bold text-gray-500">{d === 365 ? "۱۲ ماه" : `${faNum(d)} روز`}</span>
                  <span className="block text-base font-black tabular-nums">{faNum(w(d).qty)}</span>
                  <span className="block text-[10px] text-gray-400 tabular-nums">{formatAmount(w(d).amount)}</span>
                </button>
              ))}
            </div>
            <MonthBars months={p.sales.months} onPick={(m) => onDetail({ title: `فروش ${m.label}`, lines: p.sales.lines.filter((l) => l.month === m.key) })} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4 text-[11px]">
              <div>
                <span className="block text-gray-400">برگشتی ۱۲ ماه</span>
                <button
                  onClick={() => onDetail({ title: "برگشت از فروش", lines: p.sales.lines.filter((l) => l.type === "SALES_RETURN") })}
                  className="font-black text-sm hover:text-blue-600"
                >
                  {faNum(p.sales.returnsQty)} <span className="text-[10px] font-bold text-gray-400">({pct(p.sales.returnRateBp)})</span>
                </button>
              </div>
              <div>
                <span className="block text-gray-400">نرخ فروش</span>
                <span className="font-black text-sm">{pct(p.sales.sellThroughBp)}</span>
              </div>
              <div>
                <span className="block text-gray-400">اولین فروش</span>
                <span className="font-bold">{p.sales.firstSale ? formatJalali(new Date(p.sales.firstSale)) : "—"}</span>
              </div>
              <div>
                <span className="block text-gray-400">آخرین فروش</span>
                <span className="font-bold">{p.sales.lastSale ? formatJalali(new Date(p.sales.lastSale)) : "—"}</span>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card className="p-4">
              <SectionTitle title="کانال فروش · ۱۲ ماه" />
              <ShareBars
                rows={p.sales.channels.map((c) => ({ key: c.key, label: c.label, qty: c.qty }))}
                onPick={(k, label) => onDetail({ title: `فروش ${label}`, lines: p.sales.lines.filter((l) => l.channel === k) })}
                empty="فروشی نبوده"
              />
            </Card>
            <Card className="p-4">
              <SectionTitle title="خریداران · ۱۲ ماه" />
              {p.buyers.known > 0 ? (
                <>
                  <ShareBars rows={p.buyers.ages.filter((a) => a.qty).map((a) => ({ key: a.key, label: a.label, qty: a.qty }))} empty="" />
                  {p.buyers.genders.length > 0 && (
                    <p className="text-[11px] text-gray-500 mt-3">{p.buyers.genders.map((g) => `${g.label}: ${faNum(g.qty)}`).join(" · ")}</p>
                  )}
                </>
              ) : (
                <p className="text-xs text-gray-400 leading-6">سن و جنسیت از باشگاه مشتریان می‌آید؛ هنوز خریدار عضو باشگاهی با تاریخ تولد ثبت نشده.</p>
              )}
              {p.buyers.cities.length > 0 && <p className="text-[11px] text-gray-500 mt-2">شهرها: {p.buyers.cities.map((c) => `${c.city} (${faNum(c.qty)})`).join("، ")}</p>}
              {p.buyers.total > 0 && <p className="text-[10px] text-gray-400 mt-2">پوشش: {faNum(p.buyers.known)} از {faNum(p.buyers.total)} عدد فروش</p>}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function SpecsCard({ p, onEdit }: { p: P; onEdit?: () => void }) {
  const s = p.specs;
  const groups = useMemo(() => {
    const out: { title: string; rows: { name: string; value: string | null; vis: "INTERNAL" | "PUBLIC" | "FILTER"; required: boolean }[] }[] = [];
    for (const f of s?.fields ?? []) {
      const t = f.section || "مشخصات";
      const g = out.find((x) => x.title === t) ?? (out.push({ title: t, rows: [] }), out[out.length - 1]);
      g.rows.push({ name: f.name, value: f.display, vis: f.visibility, required: f.required });
    }
    return out;
  }, [s]);
  return (
    <Card className="p-4">
      <SectionTitle
        title="مشخصات"
        actions={
          onEdit && (
            <button onClick={onEdit} className={btn.small}>
              ✏️ ویرایش
            </button>
          )
        }
      />
      {p.item && p.item.attrs.length > 0 && (
        <div className="mb-3 rounded-xl bg-blue-500/5 px-3 py-2">
          <p className="text-[10px] font-black text-blue-600 mb-1">ویژگی‌های همین تنوع</p>
          {p.item.attrs.map((a) => (
            <div key={a.axis} className="flex justify-between text-sm py-0.5">
              <span className="text-gray-500">{a.axis}</span>
              <span className="font-bold">{a.value}</span>
            </div>
          ))}
        </div>
      )}
      {!p.model && <p className="text-xs text-gray-400 leading-6">این کالا عضو هیچ مدلی نیست؛ مشخصات روی مدل نوشته می‌شود. از «ورود سریع» یا «ساخت محصول ← ساخت مدل» مدلش کنید.</p>}
      {p.model && !s?.template && (
        <Empty
          title="هنوز قالب مشخصات ندارد"
          desc="یک قالب (بلوز، کت و شلوار…) انتخاب کنید و جنس پارچه، برند، تأمین‌کننده و بقیه را یک بار برای کل مدل بنویسید."
          action={onEdit && <button onClick={onEdit} className={btn.primary}>افزودن مشخصات</button>}
        />
      )}
      {groups.map((g) => (
        <div key={g.title} className="mb-3 last:mb-0">
          <p className="text-[10px] font-black text-gray-400 mb-1">{g.title}</p>
          {g.rows.map((r) => (
            <div key={r.name} className="flex items-center justify-between gap-2 py-1 text-sm border-b border-gray-50 dark:border-white/5 last:border-0">
              <span className="flex items-center gap-1 text-gray-500">
                <VisBadge v={r.vis} short />
                {r.name}
              </span>
              <span className={`font-bold text-left ${r.value ? "" : r.required ? "text-amber-600 text-xs" : "text-gray-300"}`}>{r.value ?? (r.required ? "مانده" : "—")}</span>
            </div>
          ))}
        </div>
      ))}
      {s && Object.keys(s.legacy).length > 0 && (
        <p className="text-[10px] text-gray-400 mt-2 leading-5">نرم‌افزار قبلی: {Object.entries(s.legacy).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
      )}
    </Card>
  );
}

/** ماتریس تنوع‌های مدل — دو محور: جدول؛ وگرنه فهرست */
function Matrix({ p, onOpen }: { p: P; onOpen: (k: "item", id: string) => void }) {
  const [a1, a2] = p.axes;
  const cell = (v: P["variants"][number]) => (
    <button
      onClick={() => onOpen("item", v.id)}
      title={`${v.code} · فروش ۹۰ روز ${v.sold90}`}
      className={`w-full rounded-lg px-1.5 py-1 text-center transition ${p.item?.id === v.id ? "ring-2 ring-blue-500 bg-blue-500/10" : "hover:bg-gray-100 dark:hover:bg-white/10"} ${v.stock <= 0 ? "text-gray-300 dark:text-gray-600" : ""}`}
    >
      <span className="block text-sm font-black tabular-nums">{faNum(v.stock)}</span>
      {v.sold90 !== 0 && <span className="block text-[9px] text-emerald-600 tabular-nums">↗{faNum(v.sold90)}</span>}
    </button>
  );
  if (p.axes.length === 2) {
    const rows = [...new Set(p.variants.map((v) => v.attrs[a1]).filter(Boolean))];
    const cols = [...new Set(p.variants.map((v) => v.attrs[a2]).filter(Boolean))];
    return (
      <Card className="p-4">
        <SectionTitle title={`تنوع‌ها · ${a1} × ${a2}`} />
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="p-1 text-right text-gray-400 font-bold">{a1} \ {a2}</th>
                {cols.map((c) => (
                  <th key={c} className="p-1 font-black text-gray-600 dark:text-gray-300">
                    {c}
                  </th>
                ))}
                <th className="p-1 text-gray-400 font-bold">جمع</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const inRow = p.variants.filter((v) => v.attrs[a1] === r);
                return (
                  <tr key={r} className="border-t border-gray-50 dark:border-white/5">
                    <td className="p-1 font-bold whitespace-nowrap">{r}</td>
                    {cols.map((c) => {
                      const v = inRow.find((x) => x.attrs[a2] === c);
                      return <td key={c} className="p-0.5">{v ? cell(v) : <span className="block text-center text-gray-200">·</span>}</td>;
                    })}
                    <td className="p-1 text-center font-black tabular-nums text-gray-500">{faNum(inRow.reduce((n, v) => n + v.stock, 0))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-gray-400 mt-2">عدد = موجودی؛ ↗ فروش ۹۰ روز. روی هر خانه بزنید تا شناسنامه‌ی همان تنوع باز شود.</p>
      </Card>
    );
  }
  return (
    <Card className="p-4">
      <SectionTitle title={`تنوع‌ها${p.axes.length ? ` · ${p.axes.join(" × ")}` : ""}`} />
      <div className="divide-y divide-gray-50 dark:divide-white/5">
        {p.variants.map((v) => (
          <button key={v.id} onClick={() => onOpen("item", v.id)} className={`w-full flex items-center justify-between gap-2 py-1.5 px-1 text-sm text-right rounded-lg ${p.item?.id === v.id ? "bg-blue-500/10" : "hover:bg-gray-50 dark:hover:bg-white/5"}`}>
            <span className="min-w-0 truncate">
              <span dir="ltr" className="font-mono text-[11px] text-gray-400 ml-1.5">{v.code}</span>
              {p.axes.map((a) => v.attrs[a]).filter(Boolean).join(" · ") || v.title}
            </span>
            <span className="shrink-0 text-xs">
              <b className="tabular-nums">{faNum(v.stock)}</b>
              {v.sold90 !== 0 && <span className="text-emerald-600 mr-1.5">↗{faNum(v.sold90)}</span>}
            </span>
          </button>
        ))}
      </div>
    </Card>
  );
}

/** نمودار ستونی تک‌سری فروش ماهانه — یک رنگ، سر گرد، راهنمای شناور؛ کلیک = ردیف‌های همان ماه */
function MonthBars({ months, onPick }: { months: P["sales"]["months"]; onPick: (m: P["sales"]["months"][number]) => void }) {
  const max = Math.max(1, ...months.map((m) => m.qty));
  return (
    <div>
      <p className="text-[11px] font-bold text-gray-500 mb-2">تعداد فروش هر ماه</p>
      <div className="flex items-end gap-[2px] h-28" role="list">
        {months.map((m) => (
          <button
            key={m.key}
            role="listitem"
            onClick={() => onPick(m)}
            className="group relative flex-1 h-full flex flex-col justify-end items-stretch"
            aria-label={`${m.label}: ${m.qty} عدد`}
          >
            <span
              className="block rounded-t-[4px] bg-blue-500/80 group-hover:bg-blue-600 dark:bg-blue-400/80 transition-colors"
              style={{ height: m.qty > 0 ? `${Math.max(4, (m.qty / max) * 100)}%` : "2px", opacity: m.qty > 0 ? 1 : 0.25 }}
            />
            <span className="pointer-events-none absolute bottom-full mb-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-gray-900 text-white text-[10px] px-2 py-1 opacity-0 group-hover:opacity-100 transition z-10">
              {m.label}: {faNum(m.qty)} عدد · {formatAmount(m.amount)}
            </span>
          </button>
        ))}
      </div>
      <div className="flex gap-[2px] mt-1 border-t border-gray-100 dark:border-white/10 pt-1">
        {months.map((m, i) => (
          <span key={m.key} className="flex-1 text-center text-[9px] text-gray-400 truncate">
            {i % 2 === 0 || months.length <= 6 ? m.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function ShareBars({ rows, onPick, empty }: { rows: { key: string; label: string; qty: number }[]; onPick?: (k: string, label: string) => void; empty: string }) {
  const total = rows.reduce((n, r) => n + Math.max(0, r.qty), 0);
  if (!rows.length) return empty ? <p className="text-xs text-gray-400">{empty}</p> : null;
  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const share = total ? Math.max(0, r.qty) / total : 0;
        const body = (
          <>
            <span className="flex justify-between text-xs mb-1">
              <span className="font-bold">{r.label}</span>
              <span className="tabular-nums text-gray-500">
                {faNum(r.qty)} · {faNum(Math.round(share * 100))}٪
              </span>
            </span>
            <span className="block h-1.5 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden">
              <span className="block h-full rounded-full bg-blue-500" style={{ width: `${share * 100}%` }} />
            </span>
          </>
        );
        return onPick ? (
          <button key={r.key} onClick={() => onPick(r.key, r.label)} className="block w-full text-right hover:opacity-80">
            {body}
          </button>
        ) : (
          <div key={r.key}>{body}</div>
        );
      })}
    </div>
  );
}

function LinesSheet({ title, lines, onClose }: { title: string; lines: SaleLine[]; onClose: () => void }) {
  const qty = lines.reduce((n, l) => n + l.qty, 0);
  const amount = lines.reduce((n, l) => n + BigInt(l.amount), 0n);
  return (
    <Sheet open onClose={onClose} wide title={title}>
      <p className="text-xs text-gray-500 mb-3">
        {faNum(lines.length)} ردیف · {faNum(qty)} عدد · <Money value={amount} />
      </p>
      {lines.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-400 text-right">
                <th className="py-1.5 font-bold">تاریخ</th>
                <th className="py-1.5 font-bold">فاکتور</th>
                <th className="py-1.5 font-bold">مشتری</th>
                <th className="py-1.5 font-bold">کد</th>
                <th className="py-1.5 font-bold text-left">تعداد</th>
                <th className="py-1.5 font-bold text-left">مبلغ</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-t border-gray-50 dark:border-white/5">
                  <td className="py-1.5 whitespace-nowrap">{formatJalali(new Date(l.date))}</td>
                  <td className="py-1.5 whitespace-nowrap">
                    <Link href={`/admin/accounting/invoices/${l.invoiceId}`} className="font-bold text-blue-600 hover:underline">
                      {l.type === "SALES_RETURN" ? "برگشت " : ""}
                      {l.number ? faNum(l.number) : "—"}
                    </Link>
                  </td>
                  <td className="py-1.5 max-w-[10rem] truncate">
                    <Link href={`/admin/accounting/parties/${l.partyId}`} className="hover:text-blue-600">
                      {l.partyName}
                    </Link>
                  </td>
                  <td className="py-1.5 font-mono text-gray-400" dir="ltr">
                    {l.itemCode}
                  </td>
                  <td className={`py-1.5 text-left font-black tabular-nums ${l.qty < 0 ? "text-red-600" : ""}`}>{faNum(l.qty)}</td>
                  <td className="py-1.5 text-left tabular-nums">{formatAmount(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="ردیفی نیست" />
      )}
    </Sheet>
  );
}
