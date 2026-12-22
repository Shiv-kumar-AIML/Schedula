-- AlterTable
ALTER TABLE "EmployeeProfile" ADD COLUMN     "joiningDateConfirmed" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dedupeKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Notification_organizationId_dedupeKey_key" ON "Notification"("organizationId", "dedupeKey");


-- Records made automatically got the day they arrived as their joining date. Ask those people
-- (and HR) to confirm the real first day. A record HR added for someone starting that same day is
-- asked too, which is harmless.
UPDATE "EmployeeProfile" SET "joiningDateConfirmed" = false WHERE "joiningDate" = ("createdAt" AT TIME ZONE 'UTC')::date;
