import { Suspense } from "react";
import LetterPrint from "@/components/admin/accounting/org-installments/LetterPrint";

export const dynamic = "force-dynamic";
export const metadata = { title: "نامه‌ی اقساط سازمانی" };

export default async function Page({ params }: { params: Promise<{ lid: string }> }) {
  const { lid } = await params;
  return (
    <Suspense>
      <LetterPrint id={lid} />
    </Suspense>
  );
}
