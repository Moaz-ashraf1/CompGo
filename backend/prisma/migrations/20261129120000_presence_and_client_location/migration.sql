-- Admin "where are people / who is online" page.
ALTER TABLE "Client" ADD COLUMN "lastLat" DOUBLE PRECISION;
ALTER TABLE "Client" ADD COLUMN "lastLng" DOUBLE PRECISION;
ALTER TABLE "Client" ADD COLUMN "lastLocationAt" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN "lastSeenAt" TIMESTAMP(3);
ALTER TABLE "Captain" ADD COLUMN "lastSeenAt" TIMESTAMP(3);
