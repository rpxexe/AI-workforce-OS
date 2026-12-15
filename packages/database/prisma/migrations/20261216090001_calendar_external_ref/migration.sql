-- The copy on an external calendar: renamed (data kept), plus which provider holds it.
ALTER TABLE "CalendarEvent" RENAME COLUMN "googleEventId" TO "externalEventId";
ALTER TABLE "CalendarEvent" ADD COLUMN "externalProvider" TEXT;
UPDATE "CalendarEvent" SET "externalProvider" = 'google' WHERE "externalEventId" IS NOT NULL;
