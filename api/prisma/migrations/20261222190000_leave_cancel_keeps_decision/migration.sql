-- A cancelled leave keeps its earlier decision (who approved it, when): a pending one has no
-- decision, an approved or rejected one always has one, a cancelled one may have either.
ALTER TABLE "LeaveRequest" DROP CONSTRAINT "LeaveRequest_decision_check";
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_decision_check" CHECK (
  ("status" = 'PENDING' AND "decidedAt" IS NULL)
  OR ("status" IN ('APPROVED', 'REJECTED') AND "decidedAt" IS NOT NULL)
  OR "status" = 'CANCELLED'
);
