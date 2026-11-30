import { notFound } from "next/navigation";
import { extraCategoryGroups } from "@/lib/extra-categories";
import { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import ProductDetailClient from "@/components/store/product/ProductDetailClient";
import { loadVariantView } from "@/lib/variants";
import { loadBundleView } from "@/lib/bundles";
import { loadSizeChart } from "@/lib/size-guide-server";
import {
  SITE_URL,
  canonicalUrl,
  encodeSlug,
  externalImageOrigins,
  buildBaseMetadata,
  buildProductSchema,
  buildProductGroupSchema,
  specSchemaProps,
  buildBreadcrumbSchema,
  buildFAQSchema,
} from "@/lib/seo";
import { reviewAuthorName } from "@/lib/reviews";

interface Props {
  params: Promise<{ slug: string }>;
}

async function getProduct(slug: string) {
  try {
    const product = await prisma.product.findUnique({
      where: {
        slug,
        isActive: true,
      },
      include: {
        brand: {
          select: {
            title: true,
            slug: true,
          },
        },

        category: {
          select: {
            title: true,
            slug: true,
          },
        },

        images: {
          select: {
            url: true,
            id: true,
            alt: true,
            sortOrder: true,
          },
          take: 10,
        },

        specs: {
          include: {
            specItem: {
              include: {
                group: true,
              },
            },
          },
        },

        // فقط نظرهای تأییدشده — نظر در انتظار تأیید نه در صفحه دیده می‌شود
        // نه در اسکیمای گوگل. مفیدترین‌ها اول می‌آیند تا بازدیدکننده و
        // خزنده‌ی گوگل هر دو، بهترین نظرها را بالای فهرست ببینند.
        reviews: {
          where: {
            status: "APPROVED" as const,
          },
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
            replyBy: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: [
            { helpfulYes: "desc" as const },
            { createdAt: "desc" as const },
          ],
          take: 30,
        },

        relatedProducts: {
          include: {
            related: {
              select: {
                id: true,
                title: true,
                slug: true,
                mainImage: true,
                price: true,
                salePrice: true,
                priceFrom: true,
                stock: true,
                trackStock: true,

                category: {
                  select: {
                    title: true,
                    slug: true,
                  },
                },

                brand: {
                  select: {
                    title: true,
                  },
                },

                images: {
                  take: 1,
                  select: {
                    url: true,
                  },
                },
              },
            },
          },
          orderBy: {
            sortOrder: "asc" as const,
          },
        },
      },
    });

    if (!product) return null;

    // تنوع (فاز ۴، docs/plans/inventory-items.md): فقط با کلید روشن و تنوع فعال؛ آن وقت
    // همه‌ی عکس‌ها با رنگشان (بقیه‌ی محصولات همان ۱۰ عکس قبلی را می‌گیرند)
    const [variants, sizeChart, bundle] = await Promise.all([
      loadVariantView(product),
      loadSizeChart(product.id),
      product.isBundle ? loadBundleView(product.id) : Promise.resolve(null),
    ]);
    const variantImages = variants
      ? await prisma.productImage.findMany({
          where: { productId: product.id },
          orderBy: { sortOrder: "asc" },
          select: { url: true, id: true, alt: true, sortOrder: true, attributeValueId: true },
        })
      : null;

    /**
     * محصولات مرتبط. کلیدی که ذخیره نشده یعنی **روشن** — `{}` پیش‌فرض ستون بود
     * و ۲۸۰۴ از ۲۸۰۵ محصول مهام همین را داشتند، پس صفحه‌ی محصول بن‌بست بود
     * و به هیچ محصول دیگری لینک نمی‌داد (ممیزی مهر ۱۴۰۵). خاموشِ صریح محترم است.
     */
    const relatedSettings = (product.relatedSettings ?? {}) as {
      categoryEnabled?: boolean;
      categorySort?: string;
      brandEnabled?: boolean;
      brandSort?: string;
    };

    let categoryRelated: any[] = [];
    let brandRelated: any[] = [];

    if ((relatedSettings.categoryEnabled ?? true) && product.categoryId) {
      categoryRelated = serialize(
        await prisma.product.findMany({
          where: {
            isActive: true,
            categoryId: product.categoryId,
            id: {
              not: product.id,
            },
          },

          orderBy:
            relatedSettings.categorySort === "popular"
              ? {
                  ratingCount: "desc",
                }
              : {
                  createdAt: "desc",
                },

          take: 6,

          select: {
            id: true,
            title: true,
            slug: true,
            mainImage: true,
            price: true,
            salePrice: true,
            priceFrom: true,
            stock: true,
            trackStock: true,

            category: {
              select: {
                title: true,
                slug: true,
              },
            },

            brand: {
              select: {
                title: true,
              },
            },
          },
        })
      );
    }

    if ((relatedSettings.brandEnabled ?? true) && product.brandId) {
      brandRelated = serialize(
        await prisma.product.findMany({
          where: {
            isActive: true,
            brandId: product.brandId,
            id: {
              not: product.id,
            },
          },

          orderBy:
            relatedSettings.brandSort === "popular"
              ? {
                  ratingCount: "desc",
                }
              : {
                  createdAt: "desc",
                },

          take: 6,

          select: {
            id: true,
            title: true,
            slug: true,
            mainImage: true,
            price: true,
            salePrice: true,
            priceFrom: true,
            stock: true,
            trackStock: true,

            category: {
              select: {
                title: true,
                slug: true,
              },
            },

            brand: {
              select: {
                title: true,
              },
            },
          },
        })
      );
    }

    const manualRelated = (
      product.relatedProducts ?? []
    ).map((r: any) => r.related);

    /**
     * آمار نظرها روی **همه‌ی** نظرهای تأییدشده حساب می‌شود، نه فقط ۳۰ تای
     * بالای فهرست — وگرنه نمودار توزیع ستاره‌ها با عددِ کنارش نمی‌خواند.
     */
    const [ratingBuckets, recommendYes, recommendTotal] =
      await Promise.all([
        prisma.review.groupBy({
          by: ["rating"],

          where: {
            productId: product.id,
            status: "APPROVED",
          },

          _count: { _all: true },
        }),

        prisma.review.count({
          where: {
            productId: product.id,
            status: "APPROVED",
            recommends: true,
          },
        }),

        prisma.review.count({
          where: {
            productId: product.id,
            status: "APPROVED",
            recommends: { not: null },
          },
        }),
      ]);

    const distribution = [5, 4, 3, 2, 1].map((star) => ({
      star,

      count:
        ratingBuckets.find(
          (b) => b.rating === star,
        )?._count._all ?? 0,
    }));

    return {
      ...serialize(product),
      ...(variantImages ? { images: variantImages } : {}),
      variants: variants ? serialize(variants) : null,
      sizeChart,
      bundle,
      categoryRelated,
      brandRelated,
      manualRelated,
      // «خودرو: پژو ۲۰۶، تیبا» (docs/features/extra-categories.md)
      extraGroups: await extraCategoryGroups(product.id),

      reviewStats: {
        distribution,
        recommendYes,
        recommendTotal,
      },
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: Props): Promise<Metadata> {
  const { slug } = await params;

  const p = await getProduct(slug);

  if (!p) {
    return {
      title: "محصول یافت نشد",
    };
  }

  const img = p.mainImage ?? p.images?.[0]?.url ?? null;

  
  const absoluteImg = img
    ? img.startsWith("http")
      ? img
      : `${SITE_URL}${img.startsWith("/") ? img : `/${img}`}`
    : undefined;


  const priceNum = Number(p.price);
  const salePriceNum = p.salePrice ? Number(p.salePrice) : null;
  const effectivePrice =
    salePriceNum && salePriceNum < priceNum ? salePriceNum : priceNum;


  const inStock = p.isActive && p.stock !== 0;

  const base = buildBaseMetadata({
    title: p.seoTitle || `خرید ${p.title}`,
    description: buildProductDescription({
      base:
        p.seoDescription ||
        p.shortDescription ||
        `خرید ${p.title} با بهترین قیمت`,
      price: effectivePrice,
      inStock,
    }),
    keywords: p.seoKeywords || undefined,
    image: absoluteImg,
    path: `/products/${slug}`,
    ogType: "product",
  });

  return {
    ...base,
    other: {
      product_price: String(effectivePrice),
      availability: inStock ? "instock" : "outofstock",
      product_name: p.title,
      product_id: p.id,
      ...(p.warranty ? { guarantee: p.warranty } : {}),
    },
  };
}

/**
 * `seoSchema` در ادمین به‌صورت متن آزاد وارد می‌شود، پس ممکن است JSON نامعتبر
 * باشد. اگر parse نشد نادیده گرفته می‌شود تا صفحه نشکند.
 */
function parseCustomSchema(raw?: string | null) {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const META_DESCRIPTION_MAX = 155;

/**
 * قیمت و یک CTA کوتاه را به توضیحات متا اضافه می‌کند، ولی فقط اگر بعد از
 * افزودن هنوز زیر سقف ۱۵۵ کاراکتر باشیم — وگرنه متن پایه دست‌نخورده می‌ماند.
 */
function buildProductDescription(opts: {
  base: string;
  price: number;
  inStock: boolean;
}) {
  const base = opts.base.trim();
  if (!opts.inStock || opts.price <= 0) return base;

  const suffix = ` قیمت ${opts.price.toLocaleString("fa-IR")} تومان — همین حالا سفارش دهید.`;
  return base.length + suffix.length <= META_DESCRIPTION_MAX
    ? base + suffix
    : base;
}

export default async function ProductDetailPage({
  params,
}: Props) {
  const { slug } = await params;

  const product = await getProduct(slug);

  if (!product) {
    notFound();
  }

  // تلفن کادر «تماس بگیرید» محصول بی‌قیمت
  const sitePhone = (await prisma.storeSettings
    .findUnique({ where: { id: "singleton" }, select: { sitePhone: true } })
    .catch(() => null))?.sitePhone ?? null;

  // Schema.org
  const productUrl = canonicalUrl(
    `/products/${encodeSlug(slug)}`
  );

  // JSON-LD سفارشی که در ادمین روی محصول ذخیره شده
  const customSchema = parseCustomSchema(
    product.seoSchema
  );

  const images = [
    product.mainImage,
    ...(product.images?.map(
      (i: any) => i.url
    ) ?? []),
  ].filter(Boolean);

  const faqItems = Array.isArray(
    product.faq
  )
    ? product.faq
        .map((f: any) => ({
          question:
            f.q ??
            f.question ??
            "",

          answer:
            f.a ??
            f.answer ??
            "",
        }))
        .filter(
          (f: any) =>
            f.question &&
            f.answer
        )
    : [];

  const productSchema =
    buildProductSchema({
      name: product.title,

      description:
        product.shortDescription ??
        product.seoDescription,

      image:
        product.mainImage,

      images,

      sku: product.sku,

      gtin13: product.gtin13,

      mpn: product.mpn,

      brand:
        product.brand?.title,

      price:
        product.price,

      salePrice:
        product.salePrice,

      inStock:
        product.isActive &&
        product.stock !== 0,

      url: productUrl,

      ratingValue:
        product.ratingAvg,

      ratingCount:
        product.ratingCount,

      reviews: (product.reviews ?? []).map(
        (r: any) => ({
          author: reviewAuthorName(r),

          rating: r.rating,

          title: r.title,

          body: r.body,

          datePublished:
            new Date(r.createdAt)
              .toISOString()
              .slice(0, 10),

          pros: r.pros,

          cons: r.cons,

          reply: r.replyBody
            ? {
                body: r.replyBody,

                date: new Date(
                  r.replyAt ?? r.createdAt,
                )
                  .toISOString()
                  .slice(0, 10),
              }
            : null,
        }),
      ),

      condition: product.condition,

      // آخرین ویرایش محصول (که قیمت هم در آن ثبت می‌شود) = شروع اعتبار قیمت
      priceValidFrom: product.updatedAt
        ? new Date(product.updatedAt).toISOString().slice(0, 10)
        : null,
    });

  // مشخصات فنی ← material، pattern، audience، additionalProperty (docs/plans/item-specs.md فاز ۳)
  const v = product.variants;
  if (productSchema) {
    const axisProps = ((v?.axes ?? []) as { title: string }[]).map((a) =>
      /رنگ|color/i.test(a.title) ? "color" : /سایز|اندازه|size/i.test(a.title) ? "size" : /جنس|material/i.test(a.title) ? "material" : /طرح|pattern/i.test(a.title) ? "pattern" : "",
    );
    Object.assign(
      productSchema,
      specSchemaProps(
        ((product.specs ?? []) as { value: string; specItem: { title: string } }[]).map((s) => ({ title: s.specItem.title, value: s.value })),
        { variantProps: axisProps },
      ),
    );
  }

  // تنوع‌دار (فاز ۴): ProductGroup با یک آفر برای هر تنوع؛ محصول ساده همان اسکیمای قبلی
  // بدون اسکیمای پایه (محصول بی‌قیمت و بی‌نظر) گروهی هم ساخته نمی‌شود
  const finalProductSchema = v && productSchema
    ? buildProductGroupSchema(productSchema, {
        groupId: product.id,
        axes: v.axes,
        axisIds: v.axes.map((a: { attributeId: string }) => a.attributeId),
        condition: product.condition,
        priceValidFrom: productSchema.offers?.validFrom ?? null,
        variants: v.items.map((it: { id: string; options: Record<string, string> } & Record<string, any>) => ({
          ...it,
          image: Object.values(it.options).map((val) => v.images[val]?.[0]).find(Boolean) ?? null,
        })),
      })
    : productSchema;

  const breadcrumbSchema =
    buildBreadcrumbSchema([
      {
        name: "خانه",
        url: SITE_URL,
      },

      {
        name: "فروشگاه",
        url: `${SITE_URL}/products`,
      },

      ...(product.category
        ? [
            {
              name:
                product.category
                  .title,

              url: `${SITE_URL}/categories/${encodeSlug(product.category.slug)}`,
            },
          ]
        : []),

      {
        name: product.title,
        url: productUrl,
      },
    ]);

  const faqSchema =
    buildFAQSchema(faqItems);

  return (
    // ریشه‌ی div لازم است: Next برای بردن اسکرول به بالای صفحه‌ی تازه اولین عنصر
    // صفحه را می‌گیرد؛ اگر <meta>/<link> باشد React به head می‌بردش و اسکرول صفحه‌ی
    // قبل می‌ماند (کلیک روی محصول پایین فهرست = باز شدن پایین صفحه‌ی محصول)
    <div>
      {/* تصاویر محصول معمولاً روی دامنه‌ی دیگری میزبانی می‌شوند؛ گرم کردن زودهنگام
          اتصال، DNS و TLS را از مسیر بحرانی LCP خارج می‌کند */}
      {externalImageOrigins(images).map((origin) => (
        <link key={origin} rel="preconnect" href={origin} crossOrigin="" />
      ))}

      {/* buildBaseMetadata عمداً og:type را ست نمی‌کند (Next مقدار product را
          رد می‌کند)، پس اینجا مستقیم ساخته می‌شود و React به head منتقلش می‌کند */}
      <meta property="og:type" content="product" />

      {finalProductSchema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(
              finalProductSchema
            ),
          }}
        />
      )}

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbSchema
          ),
        }}
      />

      {faqSchema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(
              faqSchema
            ),
          }}
        />
      )}

      {customSchema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(
              customSchema
            ),
          }}
        />
      )}

      <ProductDetailClient
        product={product}
        variants={product.variants}
        sizeChart={product.sizeChart}
        bundle={product.bundle}
        reviewStats={
          product.reviewStats
        }
        categoryRelated={
          product.categoryRelated
        }
        brandRelated={
          product.brandRelated
        }
        manualRelated={
          product.manualRelated
        }
        sitePhone={sitePhone}
      />
    </div>
  );
}