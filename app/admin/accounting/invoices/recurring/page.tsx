import { Suspense } from "react";
import RecurringClient from "@/components/admin/accounting/invoices/RecurringClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "فاکتور مکرر" };

export default function Page() {
  return (
    <Suspense>
      <RecurringClient />
    </Suspense>
  );
}
