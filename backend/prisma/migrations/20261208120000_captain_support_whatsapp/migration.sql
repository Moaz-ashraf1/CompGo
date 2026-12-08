-- The captain app gets its own support number. Start it with the current one
-- so captains see no change until an admin sets a different number.
ALTER TABLE "AppSettings" ADD COLUMN "captainSupportWhatsappNumber" TEXT;
UPDATE "AppSettings" SET "captainSupportWhatsappNumber" = "supportWhatsappNumber";
