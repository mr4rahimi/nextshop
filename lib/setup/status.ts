/**
 * نصب آسان — وضعیت ذخیره‌شده و سنجش خودکار «انجام شد» هر مرحله از خود داده‌ها.
 * تعریف مرحله‌ها: `lib/setup/steps.ts`. مستندات: docs/features/easy-setup.md
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canOpenPath, type GateAccess } from "@/lib/admin-sections";
import { pathAllowedByPlan, type PanelFeatures } from "@/lib/plan/features";
import { DEFAULT_PROFILE, SETUP_STEPS, stepsFor, type SetupProfile, type SetupProfileKey } from "./steps";

export interface SetupState {
  profile: SetupProfile | null;
  /** ردشده‌ها */
  skipped: string[];
  /** تأیید دستی «انجام دادم» — برای وقتی سنجش خودکار چیزی نمی‌بیند */
  done: string[];
  /** کارت «نصب آسان» پیشخوان بسته شد */
  dismissed: boolean;
  /** آخرین مرحله‌ای که کاربر رویش بود */
  current: string | null;
}

const EMPTY: SetupState = { profile: null, skipped: [], done: [], dismissed: false, current: null };
const CHANNEL_KEYS: SetupProfileKey[] = ["online", "shop", "market"];

function parse(raw: unknown): SetupState {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const p = o.profile as { channels?: unknown; accounting?: unknown } | null | undefined;
  const profile: SetupProfile | null = p
    ? {
        channels: list(p.channels).filter((c): c is SetupProfileKey => CHANNEL_KEYS.includes(c as SetupProfileKey)),
        accounting: p.accounting === "none" ? "none" : "internal",
      }
    : null;
  return {
    profile,
    skipped: list(o.skipped),
    done: list(o.done),
    dismissed: o.dismissed === true,
    current: typeof o.current === "string" ? o.current : null,
  };
}

export async function readSetupState(): Promise<SetupState> {
  const row = await prisma.storeSettings.findUnique({ where: { id: "singleton" }, select: { setupWizard: true } });
  return row ? parse(row.setupWizard) : { ...EMPTY };
}

export async function writeSetupState(patch: Partial<SetupState>): Promise<SetupState> {
  const next = { ...(await readSetupState()), ...patch };
  const json = next as unknown as Prisma.InputJsonValue;
  await prisma.storeSettings.upsert({
    where: { id: "singleton" },
    update: { setupWizard: json },
    create: { id: "singleton", setupWizard: json },
  });
  return next;
}

export interface StepStatus {
  /** از داده‌ها خوانده شد */
  auto: boolean;
  /** خلاصه‌ی وضعیت فعلی به زبان ساده — «۱۲ محصول ساخته شده» */
  detail: string;
}

const fa = (n: number) => n.toLocaleString("fa-IR");

/** سنجش همه‌ی مرحله‌ها — هر کدام یک یا دو شمارش سبک */
export async function detectSteps(state: SetupState): Promise<Record<string, StepStatus>> {
  const [
    store, acc, banks, posDevices, items, openingMoves, openingVouchers, terminals,
    categories, brands, products, shipping, slides, widgets,
    integ, activeMarkets, connected, mappings, rules, roles, admins,
  ] = await Promise.all([
    prisma.storeSettings.findUnique({
      where: { id: "singleton" },
      select: {
        storeName: true, sitePhone: true, siteAddress: true, storeLogo: true,
        paymentGatewayActive: true, paymentGatewayMerchant: true, cardNumber: true,
        senderAddress: true, smsEnabled: true, smsApiKey: true, smsPatternOtp: true, clubEnabled: true,
      },
    }),
    prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { mode: true } }),
    prisma.accTreasury.count({ where: { kind: "BANK", isActive: true } }),
    prisma.accTreasury.count({ where: { kind: { in: ["POS", "GATEWAY"] }, isActive: true } }),
    prisma.accItem.count(),
    prisma.accStockMove.count({ where: { type: "OPENING" } }),
    prisma.accVoucher.count({ where: { source: "OPENING" } }),
    prisma.accPosTerminal.count({ where: { isActive: true } }),
    prisma.category.count({ where: { isActive: true } }),
    prisma.brand.count(),
    prisma.product.count({ where: { isActive: true } }),
    prisma.shippingMethod.count({ where: { isActive: true } }),
    prisma.heroSlide.count({ where: { isActive: true } }),
    prisma.widget.count({ where: { isActive: true } }),
    prisma.integSettings.findUnique({ where: { id: "singleton" }, select: { profile: true } }),
    prisma.integPlatform.count({ where: { type: "MARKETPLACE", isActive: true } }),
    prisma.integConnection.count({
      where: { status: { in: ["CONNECTED", "SYNCING"] }, platform: { type: "MARKETPLACE", isActive: true } },
    }),
    prisma.integMapping.count({
      where: { isActive: true, links: { some: { isActive: true, platformCode: { notIn: ["shop", "hesaban"] } } } },
    }),
    prisma.integPriceRule.count({ where: { isActive: true } }),
    prisma.staffRole.count({ where: { isActive: true } }),
    prisma.user.count({ where: { role: "ADMIN", isActive: true } }),
  ]);

  const s = store ?? {
    storeName: null, sitePhone: null, siteAddress: null, storeLogo: null, paymentGatewayActive: false,
    paymentGatewayMerchant: null, cardNumber: null, senderAddress: null, smsEnabled: false, smsApiKey: null,
    smsPatternOtp: null, clubEnabled: false,
  };
  const internalOn = acc?.mode === "INTERNAL";
  const missing = (pairs: [unknown, string][]) => pairs.filter(([v]) => !v).map(([, l]) => l);

  const storeMissing = missing([[s.storeName, "نام"], [s.sitePhone, "تلفن"], [s.siteAddress, "آدرس"], [s.storeLogo, "لوگو"]]);
  const smsMissing = missing([[s.smsApiKey, "کلید API"], [s.smsPatternOtp, "الگوی کد تأیید"], [s.smsEnabled, "روشن بودن پیامک"]]);

  return {
    profile: {
      auto: !!state.profile,
      detail: state.profile ? "نوع کسب‌وکار انتخاب شده" : "هنوز انتخاب نشده",
    },
    store: {
      auto: !!s.storeName && !!s.sitePhone,
      detail: storeMissing.length ? `مانده: ${storeMissing.join("، ")}` : "نام، تلفن، آدرس و لوگو کامل است",
    },
    accounting: {
      auto: internalOn,
      detail: internalOn ? "حسابداری داخلی روشن است" : "حسابداری هنوز روشن نشده",
    },
    treasury: {
      auto: banks > 0,
      detail: banks || posDevices
        ? `${fa(banks)} حساب بانکی، ${fa(posDevices)} کارتخوان و درگاه تعریف شده`
        : "هنوز حساب بانکی تعریف نشده",
    },
    items: {
      auto: items > 0,
      detail: items ? `${fa(items)} کالا در حسابداری` : "هنوز کالایی ثبت نشده",
    },
    opening: {
      auto: openingMoves > 0 || openingVouchers > 0,
      detail: openingMoves ? `موجودی اول دوره‌ی ${fa(openingMoves)} ردیف کالا ثبت شده` : openingVouchers ? "مانده‌های اول دوره ثبت شده" : "هنوز چیزی ثبت نشده",
    },
    pos: {
      auto: terminals > 0,
      detail: terminals ? `${fa(terminals)} صندوق فعال` : "هنوز صندوقی ساخته نشده",
    },
    categories: {
      auto: categories > 0,
      detail: categories ? `${fa(categories)} دسته و ${fa(brands)} برند` : "هنوز دسته‌ای ساخته نشده",
    },
    products: {
      auto: products > 0,
      detail: products ? `${fa(products)} محصول فعال در سایت` : "هنوز محصولی در سایت نیست",
    },
    payment: {
      auto: (s.paymentGatewayActive && !!s.paymentGatewayMerchant) || !!s.cardNumber,
      detail: s.paymentGatewayActive && s.paymentGatewayMerchant
        ? "درگاه پرداخت روشن است"
        : s.cardNumber ? "کارت‌به‌کارت فعال است؛ درگاه هنوز نه" : "هنوز روش پرداختی تنظیم نشده",
    },
    shipping: {
      auto: shipping > 0 && !!s.senderAddress,
      detail: shipping
        ? `${fa(shipping)} روش ارسال فعال${s.senderAddress ? "" : "؛ آدرس فرستنده مانده"}`
        : "هنوز روش ارسالی فعال نیست",
    },
    sms: {
      auto: smsMissing.length === 0,
      detail: smsMissing.length ? `مانده: ${smsMissing.join("، ")}` : "پیامک و کد ورود آماده است",
    },
    appearance: {
      auto: slides > 0 && widgets > 0,
      detail: `${fa(slides)} اسلاید و ${fa(widgets)} بخش صفحه‌ی اصلی`,
    },
    integSettings: {
      auto: !!integ?.profile,
      detail: integ?.profile ? `${fa(activeMarkets)} بازارگاه روشن` : "هنوز انتخاب نشده",
    },
    connections: {
      auto: connected > 0,
      detail: connected ? `${fa(connected)} بازارگاه متصل` : "هنوز به بازارگاهی وصل نشده",
    },
    mapping: {
      auto: mappings > 0,
      detail: mappings ? `${fa(mappings)} محصول نگاشت شده` : "هنوز محصولی نگاشت نشده",
    },
    priceRules: {
      auto: rules > 0,
      detail: rules ? `${fa(rules)} قانون قیمت فعال` : "قانونی ساخته نشده؛ قیمت بازارگاه همان قیمت سایت است",
    },
    team: {
      auto: roles > 0 || admins > 1,
      detail: `${fa(admins)} مدیر، ${fa(roles)} نقش`,
    },
    club: {
      auto: s.clubEnabled,
      detail: s.clubEnabled ? "باشگاه روشن است" : "باشگاه خاموش است",
    },
  };
}

export interface SetupOverview {
  state: SetupState;
  steps: { key: string; status: "done" | "skipped" | "todo"; detail: string; auto: boolean; open: boolean }[];
  doneCount: number;
  total: number;
  complete: boolean;
}

/** مرحله‌های این کسب‌وکار با وضعیت، فقط آن‌ها که کاربر صفحه‌شان را باز می‌کند */
export async function setupOverview(access: GateAccess | null, plan: PanelFeatures): Promise<SetupOverview> {
  const state = await readSetupState();
  const detected = await detectSteps(state);
  const canOpen = (href: string) => {
    const path = href.split("?")[0];
    return (!access || canOpenPath(path, access)) && pathAllowedByPlan(path, plan);
  };
  const steps = stepsFor(state.profile ?? DEFAULT_PROFILE)
    .map((st) => {
      const d = detected[st.key] ?? { auto: false, detail: "" };
      const done = d.auto || state.done.includes(st.key);
      return {
        key: st.key,
        status: (done ? "done" : state.skipped.includes(st.key) ? "skipped" : "todo") as "done" | "skipped" | "todo",
        detail: d.detail,
        auto: d.auto,
        // مرحله‌ی فرم‌دار همیشه باز است؛ بقیه فقط اگر دست‌کم یک دکمه‌شان باز شود
        open: st.inline === "profile" || st.inline === "store" || st.actions.some((a) => canOpen(a.href)),
      };
    })
    .filter((x) => x.open);
  const required = steps.filter((x) => !SETUP_STEPS.find((s) => s.key === x.key)?.optional);
  const doneCount = steps.filter((x) => x.status !== "todo").length;
  return {
    state,
    steps,
    doneCount,
    total: steps.length,
    complete: required.every((x) => x.status !== "todo"),
  };
}
