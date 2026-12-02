/** متن کوتاه نتیجه‌ی قیمت‌گذاری دوباره برای رابط — docs/integrations/price-sync.md */
export interface RepriceResultLite {
  mappings:    number;
  shopUpdated: number;
  queued:      Record<string, number>;
  held:        unknown[];
  noRule:      number;
}

const fa = (n: number) => n.toLocaleString("fa-IR");

export function repriceMessage(r: RepriceResultLite | null | undefined): { text: string; held: number } | null {
  if (!r) return null;
  const queued = Object.values(r.queued).reduce((a, b) => a + b, 0);
  const parts: string[] = [];
  parts.push(r.shopUpdated ? `قیمت ${fa(r.shopUpdated)} محصول در سایت عوض شد` : "قیمت سایت تغییری نکرد");
  if (queued) parts.push(`${fa(queued)} ارسال به بازارگاه‌ها در صف است و تا چند دقیقه می‌رسد`);
  if (r.noRule) parts.push(`${fa(r.noRule)} محصول قانون منطبق ندارد`);
  if (r.held.length) parts.push(`${fa(r.held.length)} قیمت بیش از حد مجاز تغییر می‌کرد و نگه داشته شد`);
  return { text: parts.join(" · "), held: r.held.length };
}

export const REPRICE_FLASH_KEY = "integ-reprice-flash";
