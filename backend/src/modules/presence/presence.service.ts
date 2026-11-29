import { prisma } from "../../config/prisma.js";
import { connectedAccountIds } from "../../realtime/socket.js";
import { findGovernorate } from "../../utils/governorate.js";

/// The dashboard's "where is everyone / who is online" lists.

/// Also counts as online: used the app this recently. Covers an app whose
/// live connection dropped while it is still making requests.
const RECENT_MS = 3 * 60_000;

const ONGOING = ["REQUESTED", "ACCEPTED", "IN_PROGRESS"] as const;

const isOnline = (connected: Set<string>, id: string, lastSeenAt: Date | null) =>
  connected.has(id) ||
  (lastSeenAt !== null && Date.now() - lastSeenAt.getTime() < RECENT_MS);

const place = (lat: number | null, lng: number | null) =>
  lat === null || lng === null
    ? { lat: null, lng: null, governorate: null }
    : { lat, lng, governorate: findGovernorate(lat, lng) };

export const getLiveCaptains = async () => {
  const [captains, trips] = await Promise.all([
    prisma.captain.findMany({
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        isAvailable: true,
        lastLat: true,
        lastLng: true,
        lastLocationAt: true,
        lastSeenAt: true,
      },
    }),
    prisma.trip.findMany({
      where: { status: { in: ["ACCEPTED", "IN_PROGRESS"] }, captainId: { not: null } },
      select: { id: true, captainId: true, status: true },
    }),
  ]);

  const connected = connectedAccountIds("CAPTAIN");
  const tripByCaptain = new Map(trips.map((t) => [t.captainId, t]));

  return captains.map(({ lastLat, lastLng, ...captain }) => {
    const trip = tripByCaptain.get(captain.id);
    return {
      ...captain,
      ...place(lastLat, lastLng),
      online: isOnline(connected, captain.id, captain.lastSeenAt),
      activeTrip: trip ? { id: trip.id, status: trip.status } : null,
    };
  });
};

export const getLiveClients = async () => {
  const [clients, trips] = await Promise.all([
    prisma.client.findMany({
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        lastLat: true,
        lastLng: true,
        lastLocationAt: true,
        lastSeenAt: true,
      },
    }),
    prisma.trip.findMany({
      where: { status: { in: [...ONGOING] } },
      select: { id: true, clientId: true, status: true },
    }),
  ]);

  const connected = connectedAccountIds("CLIENT");
  const tripByClient = new Map(trips.map((t) => [t.clientId, t]));

  return clients.map(({ lastLat, lastLng, ...client }) => {
    const trip = tripByClient.get(client.id);
    return {
      ...client,
      ...place(lastLat, lastLng),
      online: isOnline(connected, client.id, client.lastSeenAt),
      activeTrip: trip ? { id: trip.id, status: trip.status } : null,
    };
  });
};
