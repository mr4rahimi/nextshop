-- AlterTable
ALTER TABLE "SpecGroup" ADD COLUMN     "accTemplateId" TEXT;

-- AlterTable
ALTER TABLE "AccItemModel" ADD COLUMN     "templateId" TEXT;

-- CreateTable
CREATE TABLE "AccSpecField" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'TEXT',
    "unit" TEXT,
    "options" JSONB NOT NULL DEFAULT '[]',
    "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
    "storeAttributeId" TEXT,
    "hint" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccSpecField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccSpecTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupId" TEXT,
    "axes" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccSpecTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccSpecTemplateField" (
    "templateId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "section" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AccSpecTemplateField_pkey" PRIMARY KEY ("templateId","fieldId")
);

-- CreateTable
CREATE TABLE "AccModelSpec" (
    "modelId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccModelSpec_pkey" PRIMARY KEY ("modelId","fieldId")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccSpecField_name_key" ON "AccSpecField"("name");

-- CreateIndex
CREATE INDEX "AccSpecField_storeAttributeId_idx" ON "AccSpecField"("storeAttributeId");

-- CreateIndex
CREATE UNIQUE INDEX "AccSpecTemplate_name_key" ON "AccSpecTemplate"("name");

-- CreateIndex
CREATE INDEX "AccSpecTemplateField_fieldId_idx" ON "AccSpecTemplateField"("fieldId");

-- CreateIndex
CREATE INDEX "AccModelSpec_fieldId_value_idx" ON "AccModelSpec"("fieldId", "value");

-- CreateIndex
CREATE UNIQUE INDEX "SpecGroup_accTemplateId_key" ON "SpecGroup"("accTemplateId");

-- CreateIndex
CREATE INDEX "AccItemModel_templateId_idx" ON "AccItemModel"("templateId");

-- AddForeignKey
ALTER TABLE "SpecGroup" ADD CONSTRAINT "SpecGroup_accTemplateId_fkey" FOREIGN KEY ("accTemplateId") REFERENCES "AccSpecTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccItemModel" ADD CONSTRAINT "AccItemModel_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "AccSpecTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccSpecField" ADD CONSTRAINT "AccSpecField_storeAttributeId_fkey" FOREIGN KEY ("storeAttributeId") REFERENCES "Attribute"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccSpecTemplate" ADD CONSTRAINT "AccSpecTemplate_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "AccItemGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccSpecTemplateField" ADD CONSTRAINT "AccSpecTemplateField_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "AccSpecTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccSpecTemplateField" ADD CONSTRAINT "AccSpecTemplateField_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "AccSpecField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccModelSpec" ADD CONSTRAINT "AccModelSpec_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "AccItemModel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccModelSpec" ADD CONSTRAINT "AccModelSpec_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "AccSpecField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

