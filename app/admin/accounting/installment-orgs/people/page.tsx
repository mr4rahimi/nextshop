import { Suspense } from "react";
import PeopleReport from "@/components/admin/accounting/org-installments/PeopleReport";

export const dynamic = "force-dynamic";
export const metadata = { title: "اقساط اشخاص" };

export default function Page() {
  return (
    <Suspense>
      <PeopleReport />
    </Suspense>
  );
}
