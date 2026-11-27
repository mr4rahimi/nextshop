import { Suspense } from "react";
import SpecsClient from "@/components/admin/accounting/inventory/SpecsClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "مشخصات کالا" };

export default function Page() {
  return (
    <Suspense>
      <SpecsClient />
    </Suspense>
  );
}
