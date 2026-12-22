-- AlterTable
ALTER TABLE "EmployeeProfile" ADD COLUMN     "joinedViaInvitationId" TEXT,
ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN     "collectProfile" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "label" TEXT,
ADD COLUMN     "maxUses" INTEGER,
ADD COLUMN     "useCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "EmployeeProfile_organizationId_needsReview_idx" ON "EmployeeProfile"("organizationId", "needsReview");

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_joinedViaInvitationId_fkey" FOREIGN KEY ("organizationId", "joinedViaInvitationId") REFERENCES "Invitation"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Hand-written (Prisma leaves CHECKs alone): a cap is positive, and the count never goes below 0
-- or past the cap — the join is refused by the database even if two people use the last seat at once.
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_uses_check" CHECK (
  "useCount" >= 0 AND ("maxUses" IS NULL OR ("maxUses" > 0 AND "useCount" <= "maxUses"))
);
