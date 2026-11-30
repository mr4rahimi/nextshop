import { Suspense } from "react";
import ShopStockSyncClient from "@/components/admin/accounting/inventory/ShopStockSyncClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "یکسان‌سازی موجودی سایت با حسابداری" };

export default function Page() {
  return (
    <Suspense>
      <ShopStockSyncClient />
    </Suspense>
  );
}
