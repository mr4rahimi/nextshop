import type { Metadata } from "next";

export const SITE_URL = process.env.SITE_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? "https://example.com";

// ── Helpers ────────────────────────────────────────────────────────────────────
export function canonicalUrl(path: string) {
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * اسلاگ‌ها ممکن است فارسی باشند (مثل `شیرالات-دوم`). در JSON-LD مقدار `item`
 * باید URL معتبر باشد، پس قبل از ساخت آدرس percent-encode می‌شوند.
 * اگر اسلاگ از قبل encode شده باشد دوباره encode نمی‌شود.
 */
export function encodeSlug(slug: string) {
  try {
    return encodeURIComponent(decodeURIComponent(slug));
  } catch {
    return encodeURIComponent(slug);
  }
}

function toFa(n: number | string) { return Number(n).toLocaleString("fa-IR"); }

/**
 * قیمت‌ها در دیتابیس و رابط کاربری به **تومان** ذخیره و نمایش داده می‌شوند،
 * ولی تومان کد ISO 4217 ندارد و Schema.org فقط کد ISO می‌پذیرد.
 * پس برای JSON-LD به ریال (IRR) تبدیل می‌کنیم: ۱ تومان = ۱۰ ریال.
 * بدون این تبدیل، قیمت اعلام‌شده به گوگل ۱۰ برابر کمتر از قیمت واقعی است
 * که در Merchant Center به‌عنوان price mismatch شناخته می‌شود.
 */
export const SCHEMA_CURRENCY = "IRR";
const TOMAN_TO_IRR = 10;
export function tomanToIrr(n: number) { return Math.round(n * TOMAN_TO_IRR); }

/**
 * پایان سال میلادی بعدی. برخلاف `now + 7 روز`، در طول یک سال ثابت می‌ماند
 * و باعث نمی‌شود خروجی JSON-LD در هر ریکوئست عوض شود.
 */
function defaultPriceValidUntil() {
  return `${new Date().getUTCFullYear() + 1}-12-31`;
}

// ── Base Metadata ──────────────────────────────────────────────────────────────
export function buildBaseMetadata(opts: {
  title: string;
  description?: string;
  keywords?: string;
  image?: string | null;
  path: string;
  noIndex?: boolean;
  /** برای صفحات فیلتری: noindex ولی follow (پیش‌فرض false) */
  followWhenNoIndex?: boolean;
  /** اگر داده شود، به‌جای path برای canonical استفاده می‌شود */
  canonicalPath?: string;
  /** `product` مقدار معتبر og است ولی در تایپ‌های Next نیست (پایین cast می‌شود) */
  ogType?: "website" | "article" | "product";
  siteName?: string;
}): Metadata {
  const url      = canonicalUrl(opts.path);
  const canon    = canonicalUrl(opts.canonicalPath ?? opts.path);
  const siteName = opts.siteName ?? process.env.NEXT_PUBLIC_STORE_NAME;
  // تصویر اشتراک‌گذاری پیش‌فرض: لوگوی فروشگاه (app/og-image) — بدون آن صفحه‌های
  // عمومی مثل «درباره ما» و «مجله» در تلگرام و واتساپ بی‌تصویر پیش‌نمایش می‌شدند
  const image    = opts.image || canonicalUrl("/og-image");
  return {
    // عنوانی که نام فروشگاه را خودش دارد قالب «… | نام فروشگاه» نمی‌گیرد
    title:       siteName && opts.title.includes(siteName.trim()) ? { absolute: opts.title } : opts.title,
    description: opts.description,
    keywords:    opts.keywords,
    alternates:  { canonical: canon },
    robots:      opts.noIndex
      ? { index: false, follow: opts.followWhenNoIndex ?? false }
      : { index: true, follow: true },
    openGraph: {
      title:       opts.title,
      description: opts.description,
      url,
      siteName,
      locale:      "fa_IR",
      // Next در زمان اجرا هر og:type غیر از مقادیر شناخته‌شدهٔ خودش را رد می‌کند
      // («Invalid OpenGraph type»)، و تزریق از راه `other` هم `name=` تولید
      // می‌کند نه `property=`. پس برای product اینجا چیزی ست نمی‌شود و خودِ
      // صفحه تگ را با JSX می‌سازد (React آن را به head منتقل می‌کند).
      ...(opts.ogType === "product" ? {} : { type: opts.ogType ?? "website" }),
      images:      opts.image ? [{ url: opts.image, width: 1200, height: 630 }] : [{ url: image }],
    },
    twitter: {
      card:        "summary_large_image",
      title:       opts.title,
      description: opts.description,
      images:      [image],
    },
  };
}

/**
 * توضیح متا از متن ساده: حداکثر `max` نویسه و بریده روی مرز کلمه.
 * برای مطلب بی‌خلاصه و بی‌توضیح سئو که بدون آن گوگل تکه‌ای تصادفی نشان می‌داد.
 */
export function metaDescriptionFromText(text?: string | null, max = 155): string | undefined {
  const t = text?.replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[،,؛:.\-–—\s]+$/, "") + "…";
}

/**
 * دامنه‌های خارجی یکتای مجموعه‌ای از آدرس تصاویر — برای `<link rel="preconnect">`.
 *
 * تصاویر محصولات روی دامنه‌ی دیگری میزبانی می‌شوند و مرورگر تا وقتی خود تگ
 * `<img>` را نبیند DNS و TLS آن دامنه را شروع نمی‌کند. در صفحات لیستی که ده‌ها
 * کارت محصول دارند این تأخیر روی LCP می‌نشیند. preconnect اتصال را زودتر
 * گرم می‌کند.
 *
 * سقف دارد چون هر preconnect خودش هزینه دارد؛ بیش از دو تا ضدبهره می‌شود.
 */
export function externalImageOrigins(
  urls: (string | null | undefined)[],
  limit = 2
): string[] {
  const origins = new Set<string>();
  for (const u of urls) {
    if (!u || !/^https?:\/\//i.test(u)) continue;
    try {
      const { origin } = new URL(u);
      if (origin && origin !== SITE_URL) origins.add(origin);
    } catch {
      // آدرس خراب — نادیده
    }
    if (origins.size >= limit) break;
  }
  return [...origins];
}

/**
 * متادیتای صفحات خصوصی (سبد خرید، تسویه، پنل کاربر، ورود).
 *
 * این صفحات در robots.txt **بلاک نشده‌اند** و نباید بشوند: از هدر به همه‌جا
 * لینک دارند و اگر خزیدنشان را ببندیم گوگل تگ noindex را نمی‌بیند و ممکن است
 * URL خالی را ایندکس کند. اجازه‌ی خزیدن + noindex حذف قطعی را تضمین می‌کند.
 *
 * `follow` روشن می‌ماند تا لینک‌های داخلی همچنان دنبال شوند.
 */
export function noIndexMetadata(title: string): Metadata {
  return {
    title,
    robots: { index: false, follow: true },
  };
}

// ── JSON-LD Builders ───────────────────────────────────────────────────────────

export function buildOrganizationSchema(opts: {
  name: string;
  url: string;
  logo?: string | null;
  description?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
  socialInstagram?: string | null;
  socialTelegram?: string | null;
  socialWhatsapp?: string | null;
  socialTwitter?: string | null;
}) {
  const waNumber = opts.socialWhatsapp?.replace(/\D/g, "") ?? "";
  const sameAs = [
    opts.socialInstagram,
    opts.socialTelegram,
    waNumber.length > 5 ? `https://wa.me/${waNumber}` : null,
    opts.socialTwitter,
  ].filter((v): v is string => typeof v === "string" && v.startsWith("http"));

  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id":       `${opts.url}#organization`,
    name:        opts.name,
    url:         opts.url,
    logo:        opts.logo ? { "@type": "ImageObject", url: opts.logo } : undefined,
    description: cleanText(opts.description),
    email:       cleanText(opts.email),
    telephone:   cleanText(opts.phone),
    address: cleanText(opts.address) ? {
      "@type":          "PostalAddress",
      streetAddress:    cleanText(opts.address),
      addressLocality:  cleanText(opts.city),
      addressRegion:    cleanText(opts.province),
      postalCode:       cleanText(opts.postalCode),
      addressCountry:   "IR",
    } : undefined,
    sameAs: sameAs.length ? sameAs : undefined,
  };
}

/** WebSite schema + SearchAction */
export function buildWebSiteSchema(opts: { name: string; url: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: opts.name,
    url:  opts.url,
    potentialAction: {
      "@type":       "SearchAction",
      target:        { "@type": "EntryPoint", urlTemplate: `${opts.url}/search?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

/** BreadcrumbList schema */
export function buildBreadcrumbSchema(items: { name: string; url: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type":    "ListItem",
      position:   i + 1,
      name:       item.name,
      item:       item.url,
    })),
  };
}

/**
 * رشته‌ی خالی یا فقط-فاصله را به `undefined` تبدیل می‌کند.
 *
 * `?? undefined` جلوی `null` را می‌گیرد ولی `""` را رد می‌کند و نتیجه‌اش
 * فیلد خالی در JSON-LD است — گوگل آن را ناقص می‌شمارد.
 */
function blankToUndefined(v?: string | null): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

export type ProductConditionValue = "NEW" | "STOCK" | "USED" | "REFURBISHED";

/**
 * وضعیت کالا به itemCondition. استوک در بازار ایران یعنی کارکرده، پس Used است؛
 * اعلام «نو» برای کالای استوک یا دست‌دوم خلاف قوانین Merchant Center است.
 */
function schemaItemCondition(c?: ProductConditionValue | null) {
  if (c === "STOCK" || c === "USED") return "https://schema.org/UsedCondition";
  if (c === "REFURBISHED") return "https://schema.org/RefurbishedCondition";
  return "https://schema.org/NewCondition";
}

/** فاصله‌ها و خط‌های اضافه‌ی متن‌های تنظیمات را یکی می‌کند؛ خالی → undefined */
function cleanText(v?: string | null): string | undefined {
  return blankToUndefined(v?.replace(/\s+/g, " "));
}

/** Product schema */
export function buildProductSchema(opts: {
  name: string;
  description?: string | null;
  image?: string | null;
  images?: string[];
  sku?: string | null;
  gtin13?: string | null;
  mpn?: string | null;
  brand?: string | null;
  /** قیمت به تومان (همان چیزی که در دیتابیس و UI است) */
  price: string | number | bigint;
  /** قیمت تخفیف‌خورده به تومان */
  salePrice?: string | number | bigint | null;
  inStock: boolean;
  url: string;
  ratingValue?: number;
  ratingCount?: number;
  /** نظرهای **تأییدشده** برای بخش review اسکیما */
  reviews?: SchemaReview[];
  /** ISO 8601 (YYYY-MM-DD). پیش‌فرض: پایان سال میلادی بعدی */
  priceValidUntil?: string;
  /** ISO 8601 (YYYY-MM-DD) — از کی این قیمت معتبر است؛ آخرین به‌روزرسانی محصول */
  priceValidFrom?: string | null;
  /** وضعیت کالا (نو، استوک، دست‌دوم، بازسازی‌شده). پیش‌فرض: نو */
  condition?: ProductConditionValue | null;
}) {
  const price     = Number(opts.price);
  const salePrice = opts.salePrice ? Number(opts.salePrice) : null;
  const offerPrice = salePrice && salePrice < price ? salePrice : price;

  /**
   * قیمت صفر یعنی «قیمت ثبت نشده»، نه «رایگان».
   *
   * اگر `price: 0` همراه `availability: InStock` منتشر شود، گوگل آفر را نامعتبر
   * می‌داند: نه rich result قیمتی می‌دهد و در Search Console خطای
   * «Invalid object» ثبت می‌کند. در mahamprint این حالت روی اکثر محصولات فعال
   * بود. راه درست حذف کامل `offers` است — محصول بدون آفر اسکیمای معتبری است.
   */
  const hasPrice = Number.isFinite(offerPrice) && offerPrice > 0;

  // تومان → ریال، چون priceCurrency باید کد ISO 4217 باشد
  const offerPriceIrr = hasPrice ? tomanToIrr(offerPrice) : null;

  const schema: any = {
    "@context": "https://schema.org",
    "@type": "Product",
    name:        opts.name,
    description: blankToUndefined(opts.description),
    image:       opts.images?.length ? opts.images : (opts.image ? [opts.image] : undefined),
    sku:         opts.sku    ?? undefined,
    gtin13:      opts.gtin13 ?? undefined,
    mpn:         opts.mpn    ?? undefined,
    brand:       opts.brand ? { "@type": "Brand", name: opts.brand } : undefined,
    // `category` عمداً منتشر نمی‌شود: گوگل در Merchant listings فقط شناسه یا مسیر
    // کامل طبقه‌بندی محصولات گوگل را می‌پذیرد و عنوان دسته‌ی فارسی («کارتریج») را
    // «Invalid value in field category» می‌داند. دسته از BreadcrumbList خوانده می‌شود.
    url:         opts.url,
    offers: hasPrice ? {
      "@type":         "Offer",
      url:             opts.url,
      priceCurrency:   SCHEMA_CURRENCY,
      price:           offerPriceIrr,
      // تاریخ ثابت است تا خروجی JSON-LD در هر ریکوئست تغییر نکند
      validFrom:       blankToUndefined(opts.priceValidFrom),
      priceValidUntil: opts.priceValidUntil ?? defaultPriceValidUntil(),
      availability:    opts.inStock
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
      itemCondition:   schemaItemCondition(opts.condition),
     seller: { "@type": "Organization", name: process.env.STORE_NAME ?? process.env.NEXT_PUBLIC_STORE_NAME ?? "فروشگاه" },
      shippingDetails: {
        "@type": "OfferShippingDetails",
        shippingRate: {
          "@type": "MonetaryAmount",
          value: "0",
          currency: SCHEMA_CURRENCY,
        },
        shippingDestination: {
          "@type": "DefinedRegion",
          addressCountry: "IR",
        },
        deliveryTime: {
          "@type": "ShippingDeliveryTime",
          handlingTime: { "@type": "QuantitativeValue", minValue: 0, maxValue: 1, unitCode: "DAY" },
          transitTime:  { "@type": "QuantitativeValue", minValue: 1, maxValue: 3, unitCode: "DAY" },
        },
      },
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "IR",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: 7,
        returnMethod: "https://schema.org/ReturnByMail",
        returnFees: "https://schema.org/FreeReturn",
      },
    } : undefined,
  };

  if (hasPrice && salePrice && salePrice < price) {
    schema.offers.priceSpecification = [
      { "@type": "UnitPriceSpecification", price: tomanToIrr(salePrice), priceCurrency: SCHEMA_CURRENCY, priceType: "https://schema.org/SalePrice" },
      { "@type": "UnitPriceSpecification", price: tomanToIrr(price),     priceCurrency: SCHEMA_CURRENCY, priceType: "https://schema.org/ListPrice" },
    ];
  }

  if (opts.ratingValue && opts.ratingCount && opts.ratingCount > 0) {
    schema.aggregateRating = {
      "@type":       "AggregateRating",
      ratingValue:   opts.ratingValue.toFixed(1),
      reviewCount:   opts.ratingCount,
      bestRating:    "5",
      worstRating:   "1",
    };
  }

  const reviewNodes = (opts.reviews ?? []).map(buildReviewNode);
  if (reviewNodes.length > 0) schema.review = reviewNodes;

  /**
   * گوگل برای Product یکی از offers، review یا aggregateRating را **الزامی**
   * می‌داند. محصول «تماس بگیرید» (قیمت صفر) بی‌نظر هیچ‌کدام را ندارد و اسکیمایش
   * در سرچ‌کنسول خطای Product snippets می‌ساخت (ممیزی مهر ۱۴۰۵). Offer بی‌قیمت هم
   * نامعتبر است، پس برای این محصولات اصلاً Product منتشر نمی‌شود — breadcrumb و
   * FAQ سر جایشان می‌مانند.
   */
  if (!schema.offers && !schema.aggregateRating && !schema.review) return null;

  return schema;
}

/** یک نظر، به شکلی که در اسکیمای Product می‌نشیند */
export interface SchemaReview {
  author: string;
  rating: number;
  body?: string | null;
  title?: string | null;
  datePublished: string;
  pros?: string[];
  cons?: string[];
  /** پاسخ رسمی فروشگاه، اگر ثبت شده باشد */
  reply?: { body: string; date: string } | null;
}

/**
 * گره‌ی `Review` — بدون `itemReviewed` عمداً، چون داخل خودِ Product قرار
 * می‌گیرد و تکرارش گوگل را به حلقه می‌اندازد.
 *
 * `positiveNotes`/`negativeNotes` همان نقاط قوت و ضعف‌اند و گوگل آن‌ها را
 * در rich result نظرات نشان می‌دهد.
 */
function buildReviewNode(r: SchemaReview) {
  const node: any = {
    "@type": "Review",
    author: { "@type": "Person", name: r.author },
    datePublished: r.datePublished,
    reviewRating: {
      "@type": "Rating",
      ratingValue: String(r.rating),
      bestRating: "5",
      worstRating: "1",
    },
    name: blankToUndefined(r.title),
    reviewBody: blankToUndefined(r.body),
  };

  if (r.pros?.length) {
    node.positiveNotes = {
      "@type": "ItemList",
      itemListElement: r.pros.map((text, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: text,
      })),
    };
  }

  if (r.cons?.length) {
    node.negativeNotes = {
      "@type": "ItemList",
      itemListElement: r.cons.map((text, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: text,
      })),
    };
  }

  if (r.reply) {
    node.comment = [
      {
        "@type": "Comment",
        text: r.reply.body,
        dateCreated: r.reply.date,
        author: {
          "@type": "Organization",
          name:
            process.env.STORE_NAME ??
            process.env.NEXT_PUBLIC_STORE_NAME ??
            "فروشگاه",
        },
      },
    ];
  }

  return node;
}

/**
 * مشخصات فنی محصول ← ویژگی‌های schema.org — docs/plans/item-specs.md فاز ۳.
 * جنس ← `material`، طرح ← `pattern`، کشور سازنده ← `countryOfOrigin`، جنسیت ← `audience`
 * (suggestedGender)، رنگ/سایز فقط وقتی محور تنوع نیستند؛ و همه‌ی ردیف‌ها به‌صورت
 * `additionalProperty` (PropertyValue). مقدار خالی یا «متفرقه» نادیده.
 */
export function specSchemaProps(specs: { title: string; value: string }[], opts: { variantProps?: string[] } = {}) {
  const out: Record<string, unknown> = {};
  const skip = new Set(opts.variantProps ?? []);
  const rows = specs.map((s) => ({ title: s.title.trim(), value: s.value.trim() })).filter((s) => s.title && s.value && s.value !== "متفرقه" && s.value !== "—");
  const pick = (re: RegExp) => rows.find((r) => re.test(r.title))?.value;
  const material = pick(/^(جنس|جنس پارچه|جنس محصول|متریال|material)$/i);
  if (material && !skip.has("material")) out.material = material;
  const pattern = pick(/^(طرح|طرح پارچه|pattern)$/i);
  if (pattern && !skip.has("pattern")) out.pattern = pattern;
  const color = pick(/^(رنگ|color)$/i);
  if (color && !skip.has("color")) out.color = color;
  const size = pick(/^(سایز|اندازه|size)$/i);
  if (size && !skip.has("size")) out.size = size;
  const country = pick(/^(کشور سازنده|ساخت کشور|کشور)$/);
  if (country) out.countryOfOrigin = { "@type": "Country", name: country };
  const gender = pick(/^(جنسیت|مناسب برای)$/);
  const g = gender && (/زنانه|دخترانه|زن/.test(gender) ? "female" : /مردانه|پسرانه|مرد/.test(gender) ? "male" : /یونیسکس|unisex/i.test(gender) ? "unisex" : null);
  if (g) out.audience = { "@type": "PeopleAudience", suggestedGender: g, ...(/دخترانه|پسرانه|بچگانه|کودک/.test(gender!) ? { suggestedMaxAge: 12 } : {}) };
  if (rows.length) out.additionalProperty = rows.slice(0, 30).map((r) => ({ "@type": "PropertyValue", name: r.title, value: r.value }));
  return out;
}

/**
 * محصول تنوع‌دار (فاز ۴، docs/plans/inventory-items.md) — `ProductGroup` با یک `Product`
 * برای هر تنوع فعال (قیمت، موجودی و نشانی `?v=` خودش). `base` همان خروجی
 * `buildProductSchema` محصول است؛ امتیاز و نظرها روی گروه می‌مانند. محصول ساده
 * هرگز به اینجا نمی‌رسد.
 */
export function buildProductGroupSchema(
  base: Record<string, any>,
  opts: {
    groupId: string;
    axes: { title: string; values: { id: string; value: string }[] }[];
    variants: { id: string; title: string; sku: string | null; price: string; salePrice: string | null; stock: number; options: Record<string, string>; image?: string | null }[];
    axisIds: string[];
    condition?: ProductConditionValue | null;
    priceValidFrom?: string | null;
  },
) {
  const prop = (t: string) => (/رنگ|color/i.test(t) ? "color" : /سایز|اندازه|size/i.test(t) ? "size" : /جنس|material/i.test(t) ? "material" : /طرح|pattern/i.test(t) ? "pattern" : null);
  const props = opts.axes.map((a) => prop(a.title));
  const { offers: _offers, "@context": ctx, ...rest } = base;
  void _offers;
  return {
    "@context": ctx,
    ...rest,
    "@type": "ProductGroup",
    productGroupID: base.sku ?? opts.groupId,
    variesBy: [...new Set(props.filter(Boolean).map((p) => `https://schema.org/${p}`))],
    hasVariant: opts.variants.map((v) => {
      const one: any = buildProductSchema({
        name: `${base.name} ${v.title}`,
        image: v.image ?? null,
        images: v.image ? [v.image] : base.image,
        sku: v.sku,
        brand: base.brand?.name ?? null,
        price: v.price,
        salePrice: v.salePrice,
        inStock: v.stock > 0,
        url: `${base.url}?v=${encodeURIComponent(v.id)}`,
        condition: opts.condition,
        priceValidFrom: opts.priceValidFrom,
      });
      delete one["@context"];
      opts.axisIds.forEach((axisId, i) => {
        const key = props[i];
        const val = opts.axes[i].values.find((x) => x.id === v.options[axisId])?.value;
        if (key && val) one[key] = val;
      });
      return one;
    }),
  };
}

export function buildArticleSchema(opts: {
  title: string;
  description?: string | null;
  image?: string | null;
  url: string;
  publishedAt?: string | null;
  updatedAt?: string;
  authorName?: string;
  publisherName: string;
  publisherLogo?: string | null;
  /** نظرهای تأییدشده‌ی مقاله */
  comments?: SchemaComment[];
  /** تعداد نظرهای تأییدشده، شامل پاسخ‌ها */
  commentCount?: number;
  /** دسته‌ی مقاله */
  section?: string | null;
  keywords?: string | null;
  wordCount?: number;
}) {
  return {
    "@context":      "https://schema.org",
    "@type":         "Article",
    headline:        opts.title,
    description:     opts.description ?? undefined,
    image:           opts.image ? [opts.image] : undefined,
    url:             opts.url,
    datePublished:   opts.publishedAt ?? undefined,
    dateModified:    opts.updatedAt   ?? opts.publishedAt ?? undefined,
    author: {
      "@type": "Organization",
      name:    opts.authorName ?? opts.publisherName,
    },
    publisher: {
      "@type": "Organization",
      name:    opts.publisherName,
      logo:    opts.publisherLogo
        ? { "@type": "ImageObject", url: opts.publisherLogo }
        : undefined,
    },
    inLanguage: "fa",
    articleSection: opts.section || undefined,
    keywords:       opts.keywords || undefined,
    wordCount:      opts.wordCount || undefined,
    /**
     * فقط نظرهای **تأییدشده** — و `commentCount` هم همان‌ها را می‌شمارد.
     * عددی که با فهرست زیرش نخواند، از نظر گوگل خطاست.
     */
    commentCount: opts.commentCount ?? undefined,
    comment: opts.comments?.length
      ? opts.comments.map(buildCommentNode)
      : undefined,
  };
}

/** یک نظر مقاله، به شکلی که در اسکیمای Article می‌نشیند */
export interface SchemaComment {
  author: string;
  text: string;
  datePublished: string;
  /** پاسخ‌ها — یک لایه، همان چیزی که صفحه نشان می‌دهد */
  replies?: SchemaComment[];
}

function buildCommentNode(c: SchemaComment): Record<string, unknown> {
  return {
    "@type": "Comment",
    author: { "@type": "Person", name: c.author },
    text: c.text,
    dateCreated: c.datePublished,
    comment: c.replies?.length ? c.replies.map(buildCommentNode) : undefined,
  };
}

export function buildItemListSchema(opts: {
  name: string;
  url: string;
  items: { name: string; url: string; image?: string | null; position: number }[];
}) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name:    opts.name,
    url:     opts.url,
    itemListElement: opts.items.map(item => ({
      "@type":    "ListItem",
      position:   item.position,
      name:       item.name,
      url:        item.url,
      image:      item.image ?? undefined,
    })),
  };
}

export function buildFAQSchema(faqs: { question: string; answer: string }[]) {
  if (!faqs.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map(f => ({
      "@type":          "Question",
      name:             f.question,
      acceptedAnswer:   { "@type": "Answer", text: f.answer },
    })),
  };
}

export function buildLocalBusinessSchema(opts: {
  name: string;
  url: string;
  logo?: string | null;
  description?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
  openingHours?: string | null;
  socialInstagram?: string | null;
  socialTelegram?: string | null;
  socialWhatsapp?: string | null;
  socialTwitter?: string | null;
}) {
  const waNum = opts.socialWhatsapp?.replace(/\D/g, "") ?? "";
  const sameAs = [
    opts.socialInstagram,
    opts.socialTelegram,
    waNum.length > 5 ? `https://wa.me/${waNum}` : null,
    opts.socialTwitter,
  ].filter((v): v is string => typeof v === "string" && v.startsWith("http"));

  return {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id":       `${opts.url}#store`,
    parentOrganization: { "@id": `${opts.url}#organization` },
    name:        opts.name,
    url:         opts.url,
    logo:        opts.logo ? { "@type": "ImageObject", url: opts.logo } : undefined,
    image:       cleanText(opts.logo),
    description: cleanText(opts.description),
    telephone:   cleanText(opts.phone),
    email:       cleanText(opts.email),
    address: cleanText(opts.address) ? {
      "@type":         "PostalAddress",
      streetAddress:   cleanText(opts.address),
      addressLocality: cleanText(opts.city),
      addressRegion:   cleanText(opts.province),
      postalCode:      cleanText(opts.postalCode),
      addressCountry:  "IR",
    } : undefined,
    openingHours:  cleanText(opts.openingHours),
    sameAs:        sameAs.length ? sameAs : undefined,
    hasMap:        opts.address ? `https://maps.google.com/?q=${encodeURIComponent(opts.address + (opts.city ? " " + opts.city : ""))}` : undefined,
  };
}
