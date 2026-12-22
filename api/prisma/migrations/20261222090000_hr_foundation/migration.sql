-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('INVITED', 'ACTIVE', 'NOTICE', 'EXITED');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "LeaveAccrual" AS ENUM ('YEARLY_UPFRONT', 'MONTHLY', 'MANUAL');

-- CreateEnum
CREATE TYPE "LeaveLedgerKind" AS ENUM ('GRANT', 'ACCRUAL', 'CARRY_FORWARD', 'ADJUSTMENT', 'USED', 'REVERSAL', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- AlterEnum
ALTER TYPE "OrganizationRole" ADD VALUE 'HR';

-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN     "employeeId" TEXT;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "leaveYearStartMonth" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "weekendDays" INTEGER[] DEFAULT ARRAY[0, 6]::INTEGER[];

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "parentId" TEXT,
    "headId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkLocation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "countryCode" TEXT,
    "city" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeProfile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT,
    "employeeCode" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL DEFAULT '',
    "workEmail" TEXT NOT NULL,
    "designation" TEXT,
    "departmentId" TEXT,
    "managerId" TEXT,
    "locationId" TEXT,
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "joiningDate" DATE NOT NULL,
    "probationEndsOn" DATE,
    "confirmedOn" DATE,
    "exitDate" DATE,
    "exitReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeePersonal" (
    "employeeId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "phone" TEXT,
    "personalEmail" TEXT,
    "dateOfBirth" DATE,
    "pronouns" TEXT,
    "bio" TEXT,
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "currentAddress" TEXT,
    "emergencyContactName" TEXT,
    "emergencyContactPhone" TEXT,
    "emergencyContactRelation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeePersonal_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "InvitationTeam" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "role" "TeamRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvitationTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "assigneeUserId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "teamId" TEXT,
    "dueOn" DATE,
    "completedAt" TIMESTAMP(3),
    "completionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskComment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveType" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "color" TEXT,
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "annualAllowance" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual" "LeaveAccrual" NOT NULL DEFAULT 'YEARLY_UPFRONT',
    "minTenureDays" INTEGER NOT NULL DEFAULT 0,
    "carryForwardMax" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "allowHalfDay" BOOLEAN NOT NULL DEFAULT true,
    "allowNegative" BOOLEAN NOT NULL DEFAULT false,
    "maxConsecutiveDays" INTEGER,
    "noticeDays" INTEGER NOT NULL DEFAULT 0,
    "employmentTypes" "EmploymentType"[] DEFAULT ARRAY[]::"EmploymentType"[],
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveLedgerEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "leaveYear" INTEGER NOT NULL,
    "kind" "LeaveLedgerKind" NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "leaveRequestId" TEXT,
    "note" TEXT,
    "createdByUserId" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "startHalf" BOOLEAN NOT NULL DEFAULT false,
    "endHalf" BOOLEAN NOT NULL DEFAULT false,
    "days" DECIMAL(6,2) NOT NULL,
    "reason" TEXT,
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'PENDING',
    "approverUserId" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "body" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "PolicyStatus" NOT NULL DEFAULT 'DRAFT',
    "requiresAcknowledgement" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" DATE,
    "publishedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyAcknowledgement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "locationId" TEXT,
    "isOptional" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Department_organizationId_parentId_idx" ON "Department"("organizationId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "Department_organizationId_id_key" ON "Department"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Department_organizationId_name_key" ON "Department"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "WorkLocation_organizationId_id_key" ON "WorkLocation"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkLocation_organizationId_name_key" ON "WorkLocation"("organizationId", "name");

-- CreateIndex
CREATE INDEX "EmployeeProfile_organizationId_managerId_idx" ON "EmployeeProfile"("organizationId", "managerId");

-- CreateIndex
CREATE INDEX "EmployeeProfile_organizationId_departmentId_idx" ON "EmployeeProfile"("organizationId", "departmentId");

-- CreateIndex
CREATE INDEX "EmployeeProfile_organizationId_status_idx" ON "EmployeeProfile"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_organizationId_id_key" ON "EmployeeProfile"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_organizationId_userId_key" ON "EmployeeProfile"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_organizationId_employeeCode_key" ON "EmployeeProfile"("organizationId", "employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_organizationId_workEmail_key" ON "EmployeeProfile"("organizationId", "workEmail");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeePersonal_organizationId_employeeId_key" ON "EmployeePersonal"("organizationId", "employeeId");

-- CreateIndex
CREATE INDEX "InvitationTeam_organizationId_teamId_idx" ON "InvitationTeam"("organizationId", "teamId");

-- CreateIndex
CREATE UNIQUE INDEX "InvitationTeam_invitationId_teamId_key" ON "InvitationTeam"("invitationId", "teamId");

-- CreateIndex
CREATE INDEX "Task_organizationId_assigneeUserId_status_idx" ON "Task"("organizationId", "assigneeUserId", "status");

-- CreateIndex
CREATE INDEX "Task_organizationId_createdByUserId_status_idx" ON "Task"("organizationId", "createdByUserId", "status");

-- CreateIndex
CREATE INDEX "Task_organizationId_teamId_status_idx" ON "Task"("organizationId", "teamId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Task_organizationId_id_key" ON "Task"("organizationId", "id");

-- CreateIndex
CREATE INDEX "TaskComment_organizationId_taskId_createdAt_idx" ON "TaskComment"("organizationId", "taskId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveType_organizationId_id_key" ON "LeaveType"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveType_organizationId_code_key" ON "LeaveType"("organizationId", "code");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_organizationId_employeeId_leaveTypeId_leav_idx" ON "LeaveLedgerEntry"("organizationId", "employeeId", "leaveTypeId", "leaveYear");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_organizationId_leaveRequestId_idx" ON "LeaveLedgerEntry"("organizationId", "leaveRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveLedgerEntry_organizationId_idempotencyKey_key" ON "LeaveLedgerEntry"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "LeaveRequest_organizationId_employeeId_startDate_idx" ON "LeaveRequest"("organizationId", "employeeId", "startDate");

-- CreateIndex
CREATE INDEX "LeaveRequest_organizationId_approverUserId_status_idx" ON "LeaveRequest"("organizationId", "approverUserId", "status");

-- CreateIndex
CREATE INDEX "LeaveRequest_organizationId_status_startDate_idx" ON "LeaveRequest"("organizationId", "status", "startDate");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_organizationId_id_key" ON "LeaveRequest"("organizationId", "id");

-- CreateIndex
CREATE INDEX "CompanyPolicy_organizationId_status_idx" ON "CompanyPolicy"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyPolicy_organizationId_id_key" ON "CompanyPolicy"("organizationId", "id");

-- CreateIndex
CREATE INDEX "PolicyAcknowledgement_organizationId_userId_idx" ON "PolicyAcknowledgement"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyAcknowledgement_policyId_version_userId_key" ON "PolicyAcknowledgement"("policyId", "version", "userId");

-- CreateIndex
CREATE INDEX "Holiday_organizationId_date_idx" ON "Holiday"("organizationId", "date");

-- CreateIndex
CREATE INDEX "Notification_organizationId_userId_readAt_createdAt_idx" ON "Notification"("organizationId", "userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "Invitation_organizationId_employeeId_idx" ON "Invitation"("organizationId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_organizationId_id_key" ON "Invitation"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Team_organizationId_id_key" ON "Team"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_organizationId_employeeId_fkey" FOREIGN KEY ("organizationId", "employeeId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_organizationId_parentId_fkey" FOREIGN KEY ("organizationId", "parentId") REFERENCES "Department"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_organizationId_headId_fkey" FOREIGN KEY ("organizationId", "headId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkLocation" ADD CONSTRAINT "WorkLocation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_departmentId_fkey" FOREIGN KEY ("organizationId", "departmentId") REFERENCES "Department"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_managerId_fkey" FOREIGN KEY ("organizationId", "managerId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_organizationId_locationId_fkey" FOREIGN KEY ("organizationId", "locationId") REFERENCES "WorkLocation"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeePersonal" ADD CONSTRAINT "EmployeePersonal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeePersonal" ADD CONSTRAINT "EmployeePersonal_organizationId_employeeId_fkey" FOREIGN KEY ("organizationId", "employeeId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationTeam" ADD CONSTRAINT "InvitationTeam_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationTeam" ADD CONSTRAINT "InvitationTeam_organizationId_invitationId_fkey" FOREIGN KEY ("organizationId", "invitationId") REFERENCES "Invitation"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationTeam" ADD CONSTRAINT "InvitationTeam_organizationId_teamId_fkey" FOREIGN KEY ("organizationId", "teamId") REFERENCES "Team"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_assigneeUserId_fkey" FOREIGN KEY ("organizationId", "assigneeUserId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_createdByUserId_fkey" FOREIGN KEY ("organizationId", "createdByUserId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_teamId_fkey" FOREIGN KEY ("organizationId", "teamId") REFERENCES "Team"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_organizationId_taskId_fkey" FOREIGN KEY ("organizationId", "taskId") REFERENCES "Task"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_organizationId_authorUserId_fkey" FOREIGN KEY ("organizationId", "authorUserId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveType" ADD CONSTRAINT "LeaveType_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_organizationId_employeeId_fkey" FOREIGN KEY ("organizationId", "employeeId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_organizationId_leaveTypeId_fkey" FOREIGN KEY ("organizationId", "leaveTypeId") REFERENCES "LeaveType"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_organizationId_leaveRequestId_fkey" FOREIGN KEY ("organizationId", "leaveRequestId") REFERENCES "LeaveRequest"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_organizationId_employeeId_fkey" FOREIGN KEY ("organizationId", "employeeId") REFERENCES "EmployeeProfile"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_organizationId_leaveTypeId_fkey" FOREIGN KEY ("organizationId", "leaveTypeId") REFERENCES "LeaveType"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_organizationId_approverUserId_fkey" FOREIGN KEY ("organizationId", "approverUserId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_organizationId_decidedByUserId_fkey" FOREIGN KEY ("organizationId", "decidedByUserId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyPolicy" ADD CONSTRAINT "CompanyPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_organizationId_policyId_fkey" FOREIGN KEY ("organizationId", "policyId") REFERENCES "CompanyPolicy"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_organizationId_locationId_fkey" FOREIGN KEY ("organizationId", "locationId") REFERENCES "WorkLocation"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "OrganizationMembership"("organizationId", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ─── Hand-written: rules Prisma can't express (docs/15_HR_DATA_MODEL.md "Database guarantees") ──
-- Prisma leaves CHECK/EXCLUDE constraints and expression indexes alone, so later migrations keep them.

-- Settings stay in range.
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_leaveYearStartMonth_check" CHECK ("leaveYearStartMonth" BETWEEN 1 AND 12);
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_weekendDays_check" CHECK ("weekendDays" <@ ARRAY[0,1,2,3,4,5,6]);

-- Employees: one canonical lower-case work email; codes unique regardless of case; sane dates;
-- nobody reports to themselves (longer cycles are refused in code, EmployeeService).
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_workEmail_lowercase_check" CHECK ("workEmail" = lower("workEmail"));
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_not_own_manager_check" CHECK ("managerId" IS NULL OR "managerId" <> "id");
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_dates_check" CHECK (
  ("exitDate" IS NULL OR "exitDate" >= "joiningDate")
  AND ("probationEndsOn" IS NULL OR "probationEndsOn" >= "joiningDate")
);
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_invited_has_no_account_check" CHECK ("status" <> 'INVITED' OR "userId" IS NULL);
CREATE UNIQUE INDEX "EmployeeProfile_organizationId_employeeCode_ci_key" ON "EmployeeProfile" ("organizationId", upper("employeeCode")) WHERE "employeeCode" IS NOT NULL;

ALTER TABLE "Department" ADD CONSTRAINT "Department_not_own_parent_check" CHECK ("parentId" IS NULL OR "parentId" <> "id");
CREATE UNIQUE INDEX "Department_organizationId_name_ci_key" ON "Department" ("organizationId", lower("name"));

-- Leave rules are never negative; codes unique regardless of case.
ALTER TABLE "LeaveType" ADD CONSTRAINT "LeaveType_amounts_check" CHECK (
  "annualAllowance" >= 0 AND "carryForwardMax" >= 0 AND "minTenureDays" >= 0 AND "noticeDays" >= 0
  AND ("maxConsecutiveDays" IS NULL OR "maxConsecutiveDays" > 0)
);
CREATE UNIQUE INDEX "LeaveType_organizationId_code_ci_key" ON "LeaveType" ("organizationId", upper("code"));

-- A ledger row always moves the balance.
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_days_check" CHECK ("days" <> 0);

-- Leave requests: a real range, a positive day count, and a decision only on a decided request.
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_range_check" CHECK ("endDate" >= "startDate" AND "days" > 0);
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_decision_check" CHECK (
  ("status" IN ('APPROVED', 'REJECTED')) = ("decidedAt" IS NOT NULL)
);

-- No overlapping leave for one employee: two PENDING/APPROVED requests can't share a day, even
-- when two requests race (the database decides, not a read-then-write in code).
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_no_overlap" EXCLUDE USING gist (
  "organizationId" WITH =,
  "employeeId" WITH =,
  daterange("startDate", "endDate", '[]') WITH &&
) WHERE ("status" IN ('PENDING', 'APPROVED'));

-- Tasks: DONE and completedAt always agree.
ALTER TABLE "Task" ADD CONSTRAINT "Task_completed_check" CHECK (("status" = 'DONE') = ("completedAt" IS NOT NULL));

-- One holiday per name and day per location (NULL location = every office).
CREATE UNIQUE INDEX "Holiday_organizationId_date_location_name_key" ON "Holiday" ("organizationId", "date", COALESCE("locationId", ''), lower("name"));

-- ─── Backfill: every existing member gets their company record ──────────────────────────────
INSERT INTO "EmployeeProfile" ("id", "organizationId", "userId", "firstName", "lastName", "workEmail", "status", "joiningDate", "updatedAt")
SELECT gen_random_uuid()::text, m."organizationId", m."userId", u."firstName", u."lastName", lower(u."email"),
       CASE WHEN m."isActive" THEN 'ACTIVE'::"EmployeeStatus" ELSE 'EXITED'::"EmployeeStatus" END,
       m."createdAt"::date, now()
FROM "OrganizationMembership" m
JOIN "User" u ON u."id" = m."userId"
ON CONFLICT DO NOTHING;
