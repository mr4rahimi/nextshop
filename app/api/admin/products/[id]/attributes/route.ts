import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { managedRows } from "@/lib/item-specs-store";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const attrs = await prisma.productAttribute.findMany({
    where: { productId: id },
    include: { attribute: true, value: true },
  });
  // ویژگی‌هایی که قالب مشخصات حسابداری می‌نویسد — فرم قفلشان می‌کند
  const managed = await managedRows(id);
  return NextResponse.json(attrs.map((a) => ({ ...a, managed: managed.attributeIds.includes(a.attributeId) })));
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { attributes } = await req.json();
  // ویژگی‌های مدیریت‌شده (قالب مشخصات حسابداری) دست نمی‌خورند
  const { attributeIds: locked } = await managedRows(id);
  const rows = (Array.isArray(attributes) ? attributes : []).filter((a: any) => a?.attributeId && a?.attributeValueId && !locked.includes(a.attributeId));

  await prisma.productAttribute.deleteMany({
    where: { productId: id, attributeId: { notIn: locked } },
  });

  if (rows.length > 0) {
    await prisma.productAttribute.createMany({
      data: rows.map((a: any) => ({
        productId: id,
        attributeId: a.attributeId,
        attributeValueId: a.attributeValueId,
      })),
    });
  }

  return NextResponse.json({ success: true });
}
