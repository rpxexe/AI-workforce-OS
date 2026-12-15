-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_demoLinkId_fkey" FOREIGN KEY ("demoLinkId") REFERENCES "DemoLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;

