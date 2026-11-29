import { prisma } from "../config/prisma.js";
import { logger } from "../config/logger.js";

/// Who has the app open / used it recently, for the dashboard. Everything
/// here is best-effort and fire-and-forget: it must never slow down or break
/// the request it piggybacks on.
///
/// Raw SQL on purpose: a Prisma update would bump `updatedAt` on every ping.

const WRITE_EVERY_MS = 60_000;
const lastWrite = new Map<string, number>();

const report = (error: unknown) =>
  logger.warn("Could not save presence", { error: String(error) });

export const touchLastSeen = (role: string, id: string, force = false) => {
  if (role !== "CLIENT" && role !== "CAPTAIN") return;

  const key = `${role}:${id}`;
  const now = Date.now();
  if (!force && now - (lastWrite.get(key) ?? 0) < WRITE_EVERY_MS) return;
  lastWrite.set(key, now);

  const query =
    role === "CLIENT"
      ? prisma.$executeRaw`UPDATE "Client" SET "lastSeenAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`
      : prisma.$executeRaw`UPDATE "Captain" SET "lastSeenAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`;
  query.catch(report);
};

/// The rider's phone position, as reported by the app's airport check.
export const saveClientLocation = (id: string, lat: number, lng: number) => {
  prisma.$executeRaw`UPDATE "Client" SET "lastLat" = ${lat}, "lastLng" = ${lng}, "lastLocationAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`.catch(
    report,
  );
};
