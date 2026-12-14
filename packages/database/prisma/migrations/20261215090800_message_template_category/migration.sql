-- Template sends from a platform number: the category the provider lists, what the meter bills.
ALTER TABLE "ChannelMessage" ADD COLUMN "templateCategory" TEXT;
