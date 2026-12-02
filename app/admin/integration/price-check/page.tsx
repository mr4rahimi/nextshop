import HelpButton from "@/components/admin/worklist/HelpButton";
import PriceCheckClient from "./PriceCheckClient";

export const dynamic = "force-dynamic";

export default function PriceCheckPage() {
  return (
    <div className="max-w-5xl mx-auto space-y-6" dir="rtl">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black text-gray-900 dark:text-white">مغایرت قیمت</h1>
          <HelpButton topic="integrationPriceCheck" />
        </div>
        <p className="text-sm text-gray-500 mt-1">
          محصول‌هایی که قیمت سایت یا بازارگاهشان با «قوانین قیمت» نمی‌خواند — با یک دکمه یکسان کنید
        </p>
      </div>
      <PriceCheckClient />
    </div>
  );
}
