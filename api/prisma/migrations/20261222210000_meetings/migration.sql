-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('SCHEDULED', 'LIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "RsvpResponse" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

-- AlterEnum
ALTER TYPE "ConversationKind" ADD VALUE 'MEETING';

-- AlterTable
ALTER TABLE "CalendarEntry" ADD COLUMN     "agenda" TEXT,
ADD COLUMN     "conversationId" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "meetingStatus" "MeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN     "startedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CalendarEntryAttendee" ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "response" "RsvpResponse" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEntry_conversationId_key" ON "CalendarEntry"("conversationId");

-- AddForeignKey
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written rules (D42): only meetings have a room, a LIVE room has started, an ENDED one has ended.
ALTER TABLE "CalendarEntry" ADD CONSTRAINT "CalendarEntry_meeting_status_check" CHECK (
  ("meetingStatus" = 'SCHEDULED' OR "kind" = 'MEETING')
  AND ("meetingStatus" <> 'LIVE' OR "startedAt" IS NOT NULL)
  AND ("meetingStatus" <> 'ENDED' OR "endedAt" IS NOT NULL)
  AND ("conversationId" IS NULL OR "kind" = 'MEETING')
);
