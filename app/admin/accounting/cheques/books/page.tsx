import ChequeBooks from "@/components/admin/accounting/cash/ChequeBooks";
import { PageHeader } from "@/components/admin/accounting/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "دسته‌چک‌ها" };

export default function Page() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="دسته‌چک‌ها"
        help="accountingChequeBooks"
        back={{ href: "/admin/accounting/cheques?dir=ISSUED", label: "چک‌ها" }}
        desc="هر دسته‌چکی که از بانک گرفته‌اید: کدام برگ صادر شده، کدام باطل شده و چند برگ سفید مانده."
      />
      <ChequeBooks />
    </div>
  );
}
