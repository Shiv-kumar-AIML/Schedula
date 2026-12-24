-- CreateEnum
CREATE TYPE "MeetingDocumentStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "MeetingAskStatus" AS ENUM ('PENDING', 'ANSWERED', 'FAILED');

-- CreateTable
CREATE TABLE "MeetingDocument" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "status" "MeetingDocumentStatus" NOT NULL DEFAULT 'PROCESSING',
    "failureReason" TEXT,
    "pageCount" INTEGER,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "embeddingModel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingDocumentChunk" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "page" INTEGER,
    "text" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingDocumentChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingAsk" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "askerId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "status" "MeetingAskStatus" NOT NULL DEFAULT 'PENDING',
    "answer" TEXT,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "model" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingAsk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MeetingDocument_storageKey_key" ON "MeetingDocument"("storageKey");

-- CreateIndex
CREATE INDEX "MeetingDocument_organizationId_entryId_idx" ON "MeetingDocument"("organizationId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingDocument_organizationId_id_key" ON "MeetingDocument"("organizationId", "id");

-- CreateIndex
CREATE INDEX "MeetingDocumentChunk_organizationId_documentId_idx" ON "MeetingDocumentChunk"("organizationId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingDocumentChunk_documentId_ordinal_key" ON "MeetingDocumentChunk"("documentId", "ordinal");

-- CreateIndex
CREATE INDEX "MeetingAsk_organizationId_entryId_createdAt_idx" ON "MeetingAsk"("organizationId", "entryId", "createdAt");

-- AddForeignKey
ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_organizationId_entryId_fkey" FOREIGN KEY ("organizationId", "entryId") REFERENCES "CalendarEntry"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_organizationId_uploadedById_fkey" FOREIGN KEY ("organizationId", "uploadedById") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingDocumentChunk" ADD CONSTRAINT "MeetingDocumentChunk_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingDocumentChunk" ADD CONSTRAINT "MeetingDocumentChunk_organizationId_documentId_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "MeetingDocument"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingAsk" ADD CONSTRAINT "MeetingAsk_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingAsk" ADD CONSTRAINT "MeetingAsk_organizationId_entryId_fkey" FOREIGN KEY ("organizationId", "entryId") REFERENCES "CalendarEntry"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingAsk" ADD CONSTRAINT "MeetingAsk_organizationId_askerId_fkey" FOREIGN KEY ("organizationId", "askerId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Hand-written (Prisma can't express these). ------------------------------------------------

-- Keyword search over a document's passages (MeetingAskService). An expression index, so the
-- schema needs no tsvector column.
CREATE INDEX "MeetingDocumentChunk_text_fts_idx" ON "MeetingDocumentChunk" USING GIN (to_tsvector('english', "text"));

ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_size_check" CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 20971520);
ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_name_check" CHECK (length(btrim("fileName")) BETWEEN 1 AND 200);
ALTER TABLE "MeetingDocument" ADD CONSTRAINT "MeetingDocument_status_check" CHECK (("status" = 'FAILED') = ("failureReason" IS NOT NULL));
ALTER TABLE "MeetingDocumentChunk" ADD CONSTRAINT "MeetingDocumentChunk_text_check" CHECK (length("text") BETWEEN 1 AND 6000 AND "ordinal" >= 0);
ALTER TABLE "MeetingAsk" ADD CONSTRAINT "MeetingAsk_question_check" CHECK (length(btrim("question")) BETWEEN 1 AND 500);
ALTER TABLE "MeetingAsk" ADD CONSTRAINT "MeetingAsk_answer_check" CHECK (("status" = 'PENDING') = ("answer" IS NULL));
