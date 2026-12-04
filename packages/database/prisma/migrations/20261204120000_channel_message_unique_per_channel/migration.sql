-- One email sent to two employees (or two businesses) carries one Message-ID: dedupe per receiving channel.
-- DropIndex
DROP INDEX "ChannelMessage_channel_direction_providerMessageId_key";

-- CreateIndex
CREATE UNIQUE INDEX "ChannelMessage_channelId_direction_providerMessageId_key" ON "ChannelMessage"("channelId", "direction", "providerMessageId");
