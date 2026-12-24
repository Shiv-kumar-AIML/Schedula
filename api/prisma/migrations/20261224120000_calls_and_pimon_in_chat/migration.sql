-- Calls from a chat, urgent meetings (D45, D46) and @Pimon in team chat (D47).
-- CreateEnum
CREATE TYPE "MessageKind" AS ENUM ('TEXT', 'PIMON', 'CALL');

-- CreateEnum
CREATE TYPE "PimonReplyStatus" AS ENUM ('PENDING', 'ANSWERED', 'FAILED');

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "approvalId" TEXT,
ADD COLUMN     "kind" "MessageKind" NOT NULL DEFAULT 'TEXT',
ADD COLUMN     "meetingId" TEXT,
ADD COLUMN     "pimonStatus" "PimonReplyStatus",
ADD COLUMN     "sources" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "ai_conversations" ADD COLUMN     "chat_conversation_id" TEXT;

-- AlterTable
ALTER TABLE "CalendarEntry" ADD COLUMN     "instant" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sourceConversationId" TEXT,
ADD COLUMN     "urgent" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_organizationId_id_key" ON "Conversation"("organizationId", "id");

-- CreateIndex
CREATE INDEX "Message_organizationId_meetingId_idx" ON "Message"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "Message_organizationId_approvalId_idx" ON "Message"("organizationId", "approvalId");

-- CreateIndex
CREATE INDEX "Message_organizationId_kind_pimonStatus_idx" ON "Message"("organizationId", "kind", "pimonStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversations_chat_conversation_id_user_id_key" ON "ai_conversations"("chat_conversation_id", "user_id");

-- CreateIndex
CREATE INDEX "CalendarEntry_organizationId_sourceConversationId_meetingSt_idx" ON "CalendarEntry"("organizationId", "sourceConversationId", "meetingStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRequest_organizationId_id_key" ON "ApprovalRequest"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_organizationId_approvalId_fkey" FOREIGN KEY ("organizationId", "approvalId") REFERENCES "ApprovalRequest"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_organizationId_meetingId_fkey" FOREIGN KEY ("organizationId", "meetingId") REFERENCES "CalendarEntry"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_organization_id_chat_conversation_id_fkey" FOREIGN KEY ("organization_id", "chat_conversation_id") REFERENCES "Conversation"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_organizationId_sourceConversationId_fkey" FOREIGN KEY ("organizationId", "sourceConversationId") REFERENCES "Conversation"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;



-- Hand-written (Prisma can't express these). ------------------------------------------------

-- A Pimon reply always has a status, nothing else does; only those cite sources or hold a proposal.
ALTER TABLE "Message" ADD CONSTRAINT "Message_pimon_status_check" CHECK (("kind" = 'PIMON') = ("pimonStatus" IS NOT NULL));
ALTER TABLE "Message" ADD CONSTRAINT "Message_approval_check" CHECK ("approvalId" IS NULL OR "kind" = 'PIMON');
ALTER TABLE "Message" ADD CONSTRAINT "Message_meeting_check" CHECK ("meetingId" IS NULL OR "kind" = 'CALL');

-- A call is a timed meeting, and only a call belongs to the chat it was started from.
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_instant_check" CHECK (NOT "instant" OR ("kind" = 'MEETING' AND NOT "allDay"));
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_urgent_check" CHECK (NOT "urgent" OR "kind" = 'MEETING');
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_source_check" CHECK ("sourceConversationId" IS NULL OR "instant");

-- One open call per chat: two people pressing Call at once end up in the same room.
CREATE UNIQUE INDEX "CalendarEntry_one_open_call_per_chat" ON "CalendarEntry" ("sourceConversationId") WHERE "instant" AND "meetingStatus" <> 'ENDED';
