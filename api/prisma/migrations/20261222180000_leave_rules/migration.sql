-- CreateEnum
CREATE TYPE "LeavePeriod" AS ENUM ('MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeaveAccrual" ADD VALUE 'QUARTERLY';
ALTER TYPE "LeaveAccrual" ADD VALUE 'HALF_YEARLY';

-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "sandwichDays" DECIMAL(6,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LeaveType" ADD COLUMN     "allowedDuringProbation" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "limitDays" DECIMAL(6,2),
ADD COLUMN     "limitPeriod" "LeavePeriod",
ADD COLUMN     "prorate" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sandwich" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "unlimited" BOOLEAN NOT NULL DEFAULT false;


-- ─── Hand-written (docs/15_HR_DATA_MODEL.md §4) ───────────────────────────────
-- A usage limit is a positive number of days per period: both set, or neither.
ALTER TABLE "LeaveType" ADD CONSTRAINT "LeaveType_limit_check" CHECK (
  ("limitDays" IS NULL) = ("limitPeriod" IS NULL) AND ("limitDays" IS NULL OR "limitDays" > 0)
);
-- Sandwich days are part of the request's days.
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_sandwich_check" CHECK ("sandwichDays" >= 0 AND "sandwichDays" < "days");
