import { Suspense } from "react";
import PassportClient from "@/components/admin/accounting/inventory/PassportClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "شناسنامه‌ی کالا" };

export default function Page() {
  return (
    <Suspense>
      <PassportClient />
    </Suspense>
  );
}
