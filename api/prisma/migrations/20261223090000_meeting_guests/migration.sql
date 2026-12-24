-- CreateTable
CREATE TABLE "MeetingGuest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastJoinedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingGuest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MeetingGuest_tokenHash_key" ON "MeetingGuest"("tokenHash");

-- CreateIndex
CREATE INDEX "MeetingGuest_organizationId_entryId_idx" ON "MeetingGuest"("organizationId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEntry_organizationId_id_key" ON "CalendarEntry"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "MeetingGuest" ADD CONSTRAINT "MeetingGuest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingGuest" ADD CONSTRAINT "MeetingGuest_organizationId_entryId_fkey" FOREIGN KEY ("organizationId", "entryId") REFERENCES "CalendarEntry"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingGuest" ADD CONSTRAINT "MeetingGuest_organizationId_invitedById_fkey" FOREIGN KEY ("organizationId", "invitedById") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Hand-written (Prisma can't express these): a guest has a real name, and an email if given is
-- stored trimmed and lower-case.
ALTER TABLE "MeetingGuest" ADD CONSTRAINT "MeetingGuest_name_check"
  CHECK (length(btrim("name")) BETWEEN 1 AND 80);
ALTER TABLE "MeetingGuest" ADD CONSTRAINT "MeetingGuest_email_check"
  CHECK ("email" IS NULL OR ("email" = lower(btrim("email")) AND length("email") <= 254));
