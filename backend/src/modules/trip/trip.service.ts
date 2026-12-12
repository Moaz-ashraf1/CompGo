import * as tripRepo from "./trip.repository.js";
import * as boundaryRepo from "../compound-boundary/compound-boundary.repository.js";
import * as pricingRepo from "../pricing/pricing.repository.js";
import * as captainRepo from "../captain/captain.repository.js";
import * as appSettingsRepo from "../app-settings/app-settings.repository.js";
import * as clientRepo from "../client/client.repo.js";
import {
  emitToClient,
  emitToCaptain,
  emitToCaptainsBroadcast,
} from "../../realtime/socket.js";
import {
  notifyAccount,
  notifyCaptains,
} from "../notification/notification.service.js";
import * as benefits from "../offers/benefits.service.js";
import { notifyWatchers } from "../family/family.service.js";
import { splitFare, tripCompanyShare, type CommissionCategory } from "../../utils/commission.js";
import {
  isPointInsidePolygon,
  distanceToPolygonEdgeMeters,
  haversineDistanceKm,
} from "../../utils/geo.js";
import { getDrivingDistanceKm, getDrivingRoute } from "../../utils/roadDistance.js";
import { canVehicleServe } from "../../utils/vehicles.js";
import { motorcycleConfig } from "../../utils/motorcyclePricing.js";
import {
  TripStatus,
  TripType,
  type PricingConfig,
  type VehicleType,
} from "../../generated/prisma/client.js";
import type {
  CreateTripDTO,
  CancelTripDTO,
  RateTripDTO,
} from "./trip.validation.js";
import { CaptainNotFoundError } from "../../exceptions/captain.exceptions.js";
import {
  TripNotFoundError,
  NotYourTripError,
  InvalidTripStatusError,
  TripAlreadyTakenError,
  MissingDropoffError,
  NoCompoundBoundaryError,
  NoPricingConfigError,
  FemaleCaptainOnlyRestrictedError,
  AirportOutsideCompoundError,
  TripRestrictedToFemaleCaptainsError,
  TripPlaceNotFoundError,
  ClientHasActiveTripError,
  TripNotAvailableForCaptainError,
} from "../../exceptions/trip.exceptions.js";

// Trip rows only ever carry raw `clientId`/`captainId` strings - these
// batch-attach the *public* profile of whichever party is relevant, so
// trip responses are actually usable in the apps (who is this from/who
// picked this up). Phone numbers are only attached once a client and
// captain are already tied together by the trip (assigned captain, or a
// trip that's already "theirs"), never for the general available-trips
// list every captain can browse before anyone has accepted.
const attachClientInfo = async <T extends { clientId: string }>(
  trips: T[],
  { withPhone }: { withPhone: boolean },
) => {
  const ids = [...new Set(trips.map((t) => t.clientId))];
  const clients = withPhone
    ? await clientRepo.findClientsPublicByIds(ids)
    : await clientRepo.findClientsNameOnlyByIds(ids);
  const byId = new Map(clients.map((c) => [c.id, c]));
  return trips.map((trip) => ({ ...trip, client: byId.get(trip.clientId) ?? null }));
};

const attachCaptainInfo = async <T extends { captainId: string | null }>(
  trips: T[],
) => {
  const ids = [
    ...new Set(
      trips
        .map((t) => t.captainId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const [captains, ratingStats] = await Promise.all([
    captainRepo.findCaptainsPublicByIds(ids),
    tripRepo.getCaptainRatingStatsByIds(ids),
  ]);
  const ratingById = new Map(
    ratingStats.map((r) => [
      r.captainId as string,
      { avgRating: r._avg.rating, ratingsCount: r._count.rating },
    ]),
  );
  const byId = new Map(
    captains.map((c) => [
      c.id,
      { ...c, ...(ratingById.get(c.id) ?? { avgRating: null, ratingsCount: 0 }) },
    ]),
  );
  return trips.map((trip) => ({
    ...trip,
    captain: trip.captainId ? (byId.get(trip.captainId) ?? null) : null,
  }));
};

const attachClientInfoOne = async <T extends { clientId: string }>(
  trip: T,
  opts: { withPhone: boolean },
) => (await attachClientInfo([trip], opts))[0]!;

const attachCaptainInfoOne = async <T extends { captainId: string | null }>(
  trip: T,
) => (await attachCaptainInfo([trip]))[0]!;

/// Phone GPS is often 20-50 m off and a hand-drawn boundary rarely hugs the
/// wall, so a point this close to the edge still counts as inside.
const COMPOUND_EDGE_TOLERANCE_METERS = 75;

const resolveIsInsideCompound = async (lat: number, lng: number) => {
  const boundary = await boundaryRepo.findBoundary();
  if (!boundary) throw new NoCompoundBoundaryError();

  const points = boundary.points as { lat: number; lng: number }[];
  const point = { lat, lng };
  return (
    isPointInsidePolygon(point, points) ||
    distanceToPolygonEdgeMeters(point, points) <=
      COMPOUND_EDGE_TOLERANCE_METERS
  );
};

/// For the client app: is this location inside the compound? Used to hide
/// the airport service for clients who are outside it. With no boundary set
/// up yet nothing is hidden (requesting a trip would fail anyway).
export const checkLocation = async (lat: number, lng: number) => {
  const boundary = await boundaryRepo.findBoundary();
  if (!boundary) return { isInsideCompound: true };
  return { isInsideCompound: await resolveIsInsideCompound(lat, lng) };
};

const calculatePrice = (
  params: {
    type: TripType;
    isInsideCompound: boolean;
    distanceKm: number | null;
    placesCount: number | null;
  },
  pricing: PricingConfig,
) => {
  if (params.type === TripType.AIRPORT) {
    return Number(pricing.airportPrice) + Number(pricing.airportCardFee ?? 0);
  }

  if (params.type === TripType.ORDER) {
    const baseOrderPrice = params.isInsideCompound
      ? Number(pricing.orderInsideCompoundPrice)
      : Number(
          pricing.orderOutsideCompoundPrice ?? pricing.orderInsideCompoundPrice,
        );

    if (pricing.orderPlacesMode === "PER_PLACE") {
      const extraPlaces = Math.max(0, (params.placesCount ?? 1) - 1);
      return (
        baseOrderPrice + extraPlaces * Number(pricing.orderExtraPlacePrice ?? 0)
      );
    }
    if (pricing.orderPlacesMode === "TIERED") {
      const places = params.placesCount ?? 1;
      const tiers =
        (pricing.orderPlaceTiers as
          | { minPlaces: number; price: number }[]
          | null) ?? [];
      const matched = tiers
        .filter((t) => t.minPlaces <= places)
        .sort((a, b) => b.minPlaces - a.minPlaces)[0];
      return matched ? Number(matched.price) : baseOrderPrice;
    }
    return baseOrderPrice;
  }

  if (params.isInsideCompound) return Number(pricing.rideInsideCompoundPrice);
  if (params.distanceKm === null) throw new MissingDropoffError();

  switch (pricing.outsideCompoundMode) {
    case "FLAT":
      return Number(pricing.outsideCompoundFlatPrice ?? 0);
    case "DISTANCE_BANDS": {
      const limit = Number(pricing.outsideBandLimitKm ?? 0);
      const rate =
        params.distanceKm <= limit
          ? Number(pricing.outsideRateNearKm ?? 0)
          : Number(pricing.outsideRateFarKm ?? 0);
      return params.distanceKm * rate;
    }
    case "THRESHOLD": {
      const thresholdKm = Number(pricing.outsideCompoundThresholdKm ?? 0);
      const basePrice = Number(pricing.outsideCompoundBasePrice ?? 0);
      const extraKm = Math.max(0, params.distanceKm - thresholdKm);
      return basePrice + extraKm * Number(pricing.rideOutsidePricePerKm);
    }
    case "PER_KM":
    default:
      return params.distanceKm * Number(pricing.rideOutsidePricePerKm);
  }
};

const commissionCategoryFor = (
  type: TripType,
  isInsideCompound: boolean,
): CommissionCategory => {
  if (type === TripType.AIRPORT) return "AIRPORT";
  if (type === TripType.ORDER) return "ORDER";
  return isInsideCompound ? "RIDE_INSIDE" : "RIDE_OUTSIDE";
};

const AIRPORT_LABEL = "مطار القاهرة الدولي";

const TYPE_LABELS: Record<TripType, string> = {
  RIDE: "رحلة",
  ORDER: "طلب",
  AIRPORT: "مطار",
};

/// How far ahead of a scheduled trip's `scheduledAt` captains start seeing
/// it (getAvailableTrips) and get pushed a `trip:new` for it. A trip
/// scheduled further out than this just sits as REQUESTED - visible to the
/// client in their own trip list/cancellable as normal, invisible to
/// captains - until the dispatcher job (src/jobs/dispatchScheduledTrips.ts)
/// crosses this window.
export const LEAD_WINDOW_MS = 60 * 60 * 1000;

/// Who may see/accept a trip, by gender: a female captain only works
/// female clients' trips (never a male client's), a `femaleCaptainOnly`
/// trip is for female captains only, and a female client's normal trip is
/// open to everyone. Used by the available-trips list, accept, and the
/// dispatch fan-out below so all three stay in agreement.
const isTripVisibleToCaptain = (
  trip: { femaleCaptainOnly: boolean },
  clientGender: string | undefined,
  captainGender: string | undefined,
) => {
  if (captainGender === "FEMALE") return clientGender === "FEMALE";
  return !trip.femaleCaptainOnly;
};

/// The single place a trip actually becomes visible/pushed to captains -
/// used both for an immediate (unscheduled, or already-due) trip at
/// creation time, and later by the scheduled-trip dispatcher job.
const dispatchTripToCaptains = async (trip: {
  id: string;
  type: TripType;
  clientId: string;
  femaleCaptainOnly: boolean;
  requestedVehicleType: VehicleType | null;
}) => {
  const [withClient] = await attachClientInfo([trip], { withPhone: false });
  const [client] = await clientRepo.findClientGendersByIds([trip.clientId]);
  const notifyPayload = {
    title: "طلب جديد",
    body: `طلب ${TYPE_LABELS[trip.type]} جديد بالقرب منك`,
    data: { tripId: trip.id, type: "trip:new" },
  };
  const captains = await captainRepo.findDispatchCaptains();
  const ids = captains
    .filter(
      (c) =>
        isTripVisibleToCaptain(trip, client?.gender, c.gender) &&
        canVehicleServe(c.vehicleType, trip),
    )
    .map((c) => c.id);
  ids.forEach((id) => emitToCaptain(id, "trip:new", withClient));
  void notifyCaptains(ids, notifyPayload);
};
export const requestTrip = async (clientId: string, data: CreateTripDTO) => {
  const existingActiveTrip = await tripRepo.findActiveTripForClient(clientId);
  if (existingActiveTrip) throw new ClientHasActiveTripError();

  if (data.femaleCaptainOnly) {
    const client = await clientRepo.findClientById(clientId);
    if (client?.gender !== "FEMALE") {
      throw new FemaleCaptainOnlyRestrictedError();
    }
  }

  const pickupInside = await resolveIsInsideCompound(
    data.pickupLat,
    data.pickupLng,
  );
  const dropoffInside =
    data.dropoffLat !== undefined && data.dropoffLng !== undefined
      ? await resolveIsInsideCompound(data.dropoffLat, data.dropoffLng)
      : null;

  // A RIDE counts as "inside the compound" only when BOTH ends are inside it.
  // Starting inside but ending outside is an outside trip (it leaves the
  // boundary), so it gets the outside pricing/commission. Airport trips keep
  // going by the pickup point alone.
  // An ORDER is judged by where its places actually are: every pickup place
  // and the delivery address must be inside. Orders without place locations
  // (older app builds) keep going by the pickup point.
  const placesWithLocation = (data.places ?? []).filter(
    (p) => p.lat !== undefined && p.lng !== undefined,
  );
  let isInsideCompound = pickupInside;
  if (data.type === "RIDE") {
    isInsideCompound = pickupInside && dropoffInside !== false;
  } else if (data.type === "ORDER" && placesWithLocation.length > 0) {
    const placesInside = await Promise.all(
      placesWithLocation.map((p) => resolveIsInsideCompound(p.lat!, p.lng!)),
    );
    isInsideCompound = placesInside.every(Boolean) && dropoffInside !== false;
  }

  // Airport trips run between the compound and the airport, so one end has to
  // be inside it: the pickup ("to the airport") or the drop-off ("from the
  // airport" - the pickup there is the airport itself).
  if (data.type === "AIRPORT" && !pickupInside && !dropoffInside) {
    throw new AirportOutsideCompoundError();
  }

  const hasDropoff =
    data.dropoffLat !== undefined && data.dropoffLng !== undefined;

  const distanceKm = hasDropoff
    ? await getDrivingDistanceKm(
        { lat: data.pickupLat, lng: data.pickupLng },
        { lat: data.dropoffLat!, lng: data.dropoffLng! },
      )
    : null;

  const requestedVehicleType =
    data.type === "RIDE" ? (data.requestedVehicleType ?? "CAR") : null;
  const basePricing = await pricingRepo.findPricingConfig();
  if (!basePricing) throw new NoPricingConfigError();
  const pricingConfig =
    requestedVehicleType === "MOTORCYCLE"
      ? motorcycleConfig(basePricing)
      : basePricing;

  const fare = calculatePrice(
    {
      type: data.type as TripType,
      isInsideCompound,
      distanceKm,
      placesCount: data.placesCount ?? null,
    },
    pricingConfig,
  );
  const { price, companyShare } = splitFare(
    fare,
    commissionCategoryFor(data.type as TripType, isInsideCompound),
    pricingConfig,
  );

  const plan = await benefits.planBenefits(clientId, price, {
    promoCode: data.promoCode,
    useCredit: data.useCredit,
  });
  const releaseBenefits = await benefits.reserveBenefits(clientId, plan);

  let created;
  try {
    created = await tripRepo.createTrip({
      type: data.type,
      clientId,
      pickupLat: data.pickupLat,
      pickupLng: data.pickupLng,
      pickupLabel: data.pickupLabel,
      dropoffLat: data.dropoffLat ?? null,
      dropoffLng: data.dropoffLng ?? null,
      dropoffLabel:
        data.dropoffLabel ?? (data.type === "AIRPORT" ? AIRPORT_LABEL : null),
      isInsideCompound,
      requestedVehicleType,
      distanceKm,
      price,
      companyShare,
      discountAmount: plan.discountAmount > 0 ? plan.discountAmount : null,
      creditUsed: plan.creditUsed > 0 ? plan.creditUsed : null,
      promoCodeId: plan.promo?.id ?? null,
      status: TripStatus.REQUESTED,
      paymentMethod: data.paymentMethod ?? "CASH",
      scheduledAt: data.scheduledAt ?? null,
      passengers: data.passengers ?? null,
      luggageCount: data.luggageCount ?? null,
      flightNumber: data.flightNumber ?? null,
      femaleCaptainOnly: data.femaleCaptainOnly ?? false,
      placesCount: data.placesCount ?? null,
      ...(data.places
        ? {
            places: {
              create: data.places.map((p, index) => ({
                name: p.name,
                details: p.details ?? null,
                lat: p.lat ?? null,
                lng: p.lng ?? null,
                order: index,
              })),
            },
          }
        : {}),
    });
  } catch (err) {
    await releaseBenefits();
    throw err;
  }
  await benefits.recordBenefits(clientId, created.id, plan);
  void notifyWatchers(clientId, {
    kind: "requested",
    type: created.type,
    dropoffLabel: created.dropoffLabel,
  });

  const isDueNow =
    !created.scheduledAt ||
    created.scheduledAt.getTime() <= Date.now() + LEAD_WINDOW_MS;

  if (isDueNow) {
    await tripRepo.markTripDispatched(created.id);
    await dispatchTripToCaptains(created);
  }
  // Otherwise this is a scheduled trip further out than the lead window -
  // it stays REQUESTED and invisible to captains until
  // src/jobs/dispatchScheduledTrips.ts crosses that window and dispatches
  // it the same way.

  return created;
};

export const getClientTrips = async (clientId: string) => {
  const trips = await tripRepo.findTripsByClient(clientId);
  return attachCaptainInfo(trips);
};

export const getClientTripById = async (clientId: string, tripId: string) => {
  const trip = await tripRepo.findTripById(tripId);
  if (!trip) throw new TripNotFoundError();
  if (trip.clientId !== clientId) throw new NotYourTripError();
  return attachCaptainInfoOne(trip);
};

/// Road line + ETA for the client's live tracking map. While the captain is
/// coming (ACCEPTED) it runs captain -> pickup; once the ride has started
/// (IN_PROGRESS) it runs captain -> drop-off. Anything else (or no captain
/// position / drop-off yet) has no route to show: `route` is null.
export const getClientTripRoute = async (clientId: string, tripId: string) => {
  const trip = await getClientTripById(clientId, tripId);
  const captain = trip.captain;

  let phase: "TO_PICKUP" | "TO_DROPOFF" | null = null;
  let target: { lat: number; lng: number } | null = null;
  if (trip.status === TripStatus.ACCEPTED) {
    phase = "TO_PICKUP";
    target = { lat: Number(trip.pickupLat), lng: Number(trip.pickupLng) };
  } else if (trip.status === TripStatus.IN_PROGRESS && trip.dropoffLat !== null) {
    phase = "TO_DROPOFF";
    target = { lat: Number(trip.dropoffLat), lng: Number(trip.dropoffLng) };
  }

  if (
    !phase ||
    !target ||
    captain?.lastLat === null ||
    captain?.lastLat === undefined ||
    captain.lastLng === null ||
    captain.lastLng === undefined
  ) {
    return { status: trip.status, phase, route: null };
  }

  const route = await getDrivingRoute(
    { lat: Number(captain.lastLat), lng: Number(captain.lastLng) },
    target,
  );
  return { status: trip.status, phase, route };
};

export const rateTrip = async (
  clientId: string,
  tripId: string,
  data: RateTripDTO,
) => {
  const trip = await tripRepo.findTripById(tripId);
  if (!trip) throw new TripNotFoundError();
  if (trip.clientId !== clientId) throw new NotYourTripError();

  if (trip.status !== TripStatus.COMPLETED) {
    throw new InvalidTripStatusError("Only a completed trip can be rated");
  }
  if (trip.rating !== null) {
    throw new InvalidTripStatusError("This trip has already been rated");
  }

  const rated = await tripRepo.updateTripStatus(tripId, {
    rating: data.rating,
    ratingComment: data.comment ?? null,
  });

  if (trip.captainId) {
    void notifyAccount(trip.captainId, "CAPTAIN", {
      title: "تقييم جديد",
      body: `قيّمك العميل بـ ${data.rating} ${data.rating === 1 ? "نجمة" : "نجوم"}`,
      data: { tripId, type: "trip:rated" },
    });
  }

  return attachCaptainInfoOne(rated);
};

export const cancelClientTrip = async (
  clientId: string,
  tripId: string,
  data: CancelTripDTO,
) => {
  const trip = await getClientTripById(clientId, tripId);

  if (
    trip.status !== TripStatus.REQUESTED &&
    trip.status !== TripStatus.ACCEPTED
  ) {
    throw new InvalidTripStatusError(
      "Trip can only be cancelled before it starts",
    );
  }

  const cancelled = await tripRepo.updateTripStatus(tripId, {
    status: TripStatus.CANCELLED,
    cancelledAt: new Date(),
    cancelReason: data.reason ?? null,
    cancelledBy: "CLIENT",
  });
  void benefits.refundTripBenefits(cancelled);
  void notifyWatchers(trip.clientId, { kind: "cancelled" });

  if (trip.status === TripStatus.REQUESTED) {
    // Wasn't assigned yet - every captain currently browsing it needs it
    // removed from their available-trips list.
    emitToCaptainsBroadcast("trip:taken", { tripId });
  } else if (trip.captainId) {
    // Was already accepted - the assigned captain needs to know the
    // client just pulled the trip out from under them. They see this
    // trip with *client* info attached (their own normal view of it),
    // not the captain-attached shape this function returns to the client.
    const forCaptain = await attachClientInfoOne(cancelled, { withPhone: true });
    emitToCaptain(trip.captainId, "trip:updated", forCaptain);
    void notifyAccount(trip.captainId, "CAPTAIN", {
      title: "تم إلغاء الرحلة",
      body: "العميل ألغى الرحلة",
      data: { tripId, type: "trip:updated" },
    });
  }

  return attachCaptainInfoOne(cancelled);
};

export const getAvailableTrips = async (captainId: string) => {
  const [trips, captain] = await Promise.all([
    tripRepo.findAvailableTrips(new Date(Date.now() + LEAD_WINDOW_MS)),
    captainRepo.findCaptainById(captainId),
  ]);
  const genders = await clientRepo.findClientGendersByIds([
    ...new Set(trips.map((t) => t.clientId)),
  ]);
  const genderById = new Map(genders.map((c) => [c.id, c.gender]));
  const visible = trips.filter(
    (t) =>
      isTripVisibleToCaptain(t, genderById.get(t.clientId), captain?.gender) &&
      canVehicleServe(captain?.vehicleType, t),
  );
  return attachClientInfo(visible, { withPhone: false });
};

export const acceptTrip = async (captainId: string, tripId: string) => {
  const trip = await tripRepo.findTripById(tripId);
  if (!trip) throw new TripNotFoundError();

  const captain = await captainRepo.findCaptainById(captainId);
  if (trip.femaleCaptainOnly && captain?.gender !== "FEMALE") {
    throw new TripRestrictedToFemaleCaptainsError();
  }
  const [client] = await clientRepo.findClientGendersByIds([trip.clientId]);
  if (
    !isTripVisibleToCaptain(trip, client?.gender, captain?.gender) ||
    !canVehicleServe(captain?.vehicleType, trip)
  ) {
    throw new TripNotAvailableForCaptainError();
  }

  const accepted = await tripRepo.acceptTrip(tripId, captainId);
  if (!accepted) throw new TripAlreadyTakenError();

  const updated = await tripRepo.findTripById(tripId);
  const forCaptain = await attachClientInfoOne(updated!, { withPhone: true });

  emitToCaptainsBroadcast("trip:taken", { tripId });
  void notifyWatchers(trip.clientId, {
    kind: "accepted",
    captainName: captain?.name ?? "كابتن",
    vehicle: [captain?.vehicleModel, captain?.vehicleNumber].filter(Boolean).join(" "),
  });
  // The client sees *captain* info attached (who picked them up), not the
  // client-attached shape this function returns to the accepting captain.
  emitToClient(trip.clientId, "trip:updated", await attachCaptainInfoOne(updated!));
  void notifyAccount(trip.clientId, "CLIENT", {
    title: "تم قبول رحلتك",
    body: "الكابتن في الطريق إليك",
    data: { tripId, type: "trip:updated" },
  });

  return forCaptain;
};

const getCaptainTripOrThrow = async (captainId: string, tripId: string) => {
  const trip = await tripRepo.findTripById(tripId);
  if (!trip) throw new TripNotFoundError();
  if (trip.captainId !== captainId) throw new NotYourTripError();
  return trip;
};

export const startTrip = async (captainId: string, tripId: string) => {
  const trip = await getCaptainTripOrThrow(captainId, tripId);

  if (trip.status !== TripStatus.ACCEPTED) {
    throw new InvalidTripStatusError(
      "Trip must be accepted before it can start",
    );
  }

  const started = await tripRepo.updateTripStatus(tripId, {
    status: TripStatus.IN_PROGRESS,
    startedAt: new Date(),
  });
  void notifyWatchers(trip.clientId, { kind: "started" });
  emitToClient(trip.clientId, "trip:updated", await attachCaptainInfoOne(started));
  void notifyAccount(trip.clientId, "CLIENT", {
    title: "بدأت رحلتك",
    body: "وصلة سعيدة!",
    data: { tripId, type: "trip:updated" },
  });
  return attachClientInfoOne(started, { withPhone: true });
};

/// Captain checks/unchecks one item of a multi-place ORDER trip as
/// collected (see TripPlace in schema.prisma) - the client sees this
/// update live over the socket plus gets a push notification, same
/// pairing as every other trip-state change in this file.
export const togglePlaceCollected = async (
  captainId: string,
  tripId: string,
  placeId: string,
) => {
  const trip = await getCaptainTripOrThrow(captainId, tripId);

  const place = trip.places.find((p) => p.id === placeId);
  if (!place) throw new TripPlaceNotFoundError();

  const updatedPlace = await tripRepo.setTripPlaceCollected(
    placeId,
    !place.collected,
  );

  const updatedTrip = await tripRepo.findTripById(tripId);
  const forClient = await attachCaptainInfoOne(updatedTrip!);
  emitToClient(trip.clientId, "trip:place_collected", forClient);

  if (updatedPlace.collected) {
    void notifyAccount(trip.clientId, "CLIENT", {
      title: "تم تجهيز جزء من طلبك",
      body: `تم إحضار "${updatedPlace.name}"`,
      data: { tripId, type: "trip:place_collected" },
    });
  }

  return attachClientInfoOne(updatedTrip!, { withPhone: true });
};

export const completeTrip = async (captainId: string, tripId: string) => {
  const trip = await getCaptainTripOrThrow(captainId, tripId);

  if (trip.status !== TripStatus.IN_PROGRESS) {
    throw new InvalidTripStatusError(
      "Trip must be in progress before it can be completed",
    );
  }

  const pricing = await pricingRepo.findPricingConfig();
  if (!pricing) throw new NoPricingConfigError();

  // The company covers any promo discount / bonus credit the client used:
  // the captain collected that much less cash, so it comes off what they
  // owe (this can take their dues below zero - the company then owes them).
  const commission =
    tripCompanyShare(trip, pricing.commissionPercentage) -
    Number(trip.discountAmount ?? 0) -
    Number(trip.creditUsed ?? 0);

  const [updatedTrip] = await Promise.all([
    tripRepo.updateTripStatus(tripId, {
      status: TripStatus.COMPLETED,
      completedAt: new Date(),
    }),
    captainRepo.incrementAmountDue(captainId, commission),
  ]);

  void benefits.awardCashback(updatedTrip);
  void notifyWatchers(trip.clientId, { kind: "completed" });
  emitToClient(trip.clientId, "trip:updated", await attachCaptainInfoOne(updatedTrip));
  void notifyAccount(trip.clientId, "CLIENT", {
    title: "اكتملت رحلتك",
    body: "وصلت بأمان! قيّم رحلتك دلوقتي",
    data: { tripId, type: "trip:updated" },
  });
  return attachClientInfoOne(updatedTrip, { withPhone: true });
};

/// Charges the captain an automatic penalty once their all-time
/// captain-initiated cancellation count passes the admin-configured free
/// limit (see AppSettings.captainCancellationFreeLimit/
/// captainCancellationPenaltyAmount) - every cancellation beyond the
/// limit is charged, not just the one that first crosses it. A no-op
/// when either setting is unset (feature disabled) - best-effort, never
/// blocks the cancellation itself from succeeding.
const applyCancellationPenaltyIfDue = async (captainId: string) => {
  const settings = await appSettingsRepo.findAppSettings();
  const freeLimit = settings?.captainCancellationFreeLimit;
  const penaltyAmount = settings?.captainCancellationPenaltyAmount;
  if (freeLimit === null || freeLimit === undefined) return;
  if (penaltyAmount === null || penaltyAmount === undefined) return;

  const cancellationCount = await tripRepo.countCaptainCancellations(captainId);
  if (cancellationCount <= freeLimit) return;

  const amount = Number(penaltyAmount);
  await Promise.all([
    captainRepo.incrementAmountDue(captainId, amount),
    captainRepo.createWalletTransaction(
      captainId,
      amount,
      `غرامة إلغاء رحلة (تجاوز الحد المسموح: ${freeLimit})`,
      "PENALTY",
    ),
  ]);
  void notifyAccount(captainId, "CAPTAIN", {
    title: "تم خصم غرامة إلغاء",
    body: `تجاوزت الحد المسموح لإلغاء الرحلات (${freeLimit}) - اتخصم ${amount} ج.م من رصيدك`,
    data: { type: "wallet:cancellation_penalty" },
  });
};

export const cancelCaptainTrip = async (
  captainId: string,
  tripId: string,
  data: CancelTripDTO,
) => {
  const trip = await getCaptainTripOrThrow(captainId, tripId);

  if (trip.status !== TripStatus.ACCEPTED) {
    throw new InvalidTripStatusError(
      "Only an accepted trip can be cancelled by the captain",
    );
  }

  const cancelled = await tripRepo.updateTripStatus(tripId, {
    status: TripStatus.CANCELLED,
    cancelledAt: new Date(),
    cancelReason: data.reason ?? null,
    cancelledBy: "CAPTAIN",
  });
  void benefits.refundTripBenefits(cancelled);
  void notifyWatchers(trip.clientId, { kind: "cancelled" });
  emitToClient(trip.clientId, "trip:updated", await attachCaptainInfoOne(cancelled));
  void notifyAccount(trip.clientId, "CLIENT", {
    title: "تم إلغاء رحلتك",
    body: "الكابتن ألغى الرحلة، حاول تاني",
    data: { tripId, type: "trip:updated" },
  });
  void applyCancellationPenaltyIfDue(captainId);
  return attachClientInfoOne(cancelled, { withPhone: true });
};

export const getCaptainTrips = async (
  captainId: string,
  filters: { type?: TripType; status?: TripStatus } = {},
) => {
  const trips = await tripRepo.findTripsByCaptain(captainId, filters);
  return attachClientInfo(trips, { withPhone: true });
};

export const getAllTrips = async (
  filters: {
    status?: TripStatus;
    type?: TripType;
    isInsideCompound?: boolean;
    from?: Date;
    to?: Date;
  } = {},
) => {
  const trips = await tripRepo.findAllTrips(filters);
  return attachCaptainInfo(await attachClientInfo(trips, { withPhone: true }));
};

export const getTripById = async (tripId: string) => {
  const trip = await tripRepo.findTripById(tripId);
  if (!trip) throw new TripNotFoundError();
  return attachCaptainInfoOne(await attachClientInfoOne(trip, { withPhone: true }));
};

export const getCaptainWallet = async (captainId: string) => {
  const [captain, stats, recentTrips, pricing, walletTransactions] =
    await Promise.all([
      captainRepo.findCaptainById(captainId),
      tripRepo.getCaptainTripStats(captainId),
      tripRepo.findRecentCompletedTrips(captainId),
      pricingRepo.findPricingConfig(),
      captainRepo.findWalletTransactionsByCaptain(captainId),
    ]);

  if (!captain) throw new CaptainNotFoundError();

  const commissionPercentage = pricing
    ? Number(pricing.commissionPercentage)
    : 0;

  const tripTransactions = recentTrips.flatMap((trip) => {
    const commission =
      tripCompanyShare(trip, commissionPercentage) -
      Number(trip.discountAmount ?? 0) -
      Number(trip.creditUsed ?? 0);
    return [
      {
        type: "TRIP_FARE" as const,
        tripId: trip.id as string | null,
        reason: null as string | null,
        amount: Number(trip.price),
        occurredAt: trip.completedAt,
      },
      {
        type: "PLATFORM_COMMISSION" as const,
        tripId: trip.id as string | null,
        reason: null as string | null,
        amount: -commission,
        occurredAt: trip.completedAt,
      },
    ];
  });

  // Manual admin adjustments (see WalletTransaction in schema.prisma) -
  // folded into the same feed so a captain sees the full picture of why
  // their balance changed, not just per-trip commission.
  const adjustmentTransactions = walletTransactions.map((w) => ({
    type: "ADMIN_ADJUSTMENT" as const,
    tripId: null as string | null,
    reason: w.reason as string | null,
    amount: Number(w.amount),
    occurredAt: w.createdAt as Date | null,
  }));

  const recentTransactions = [
    ...tripTransactions,
    ...adjustmentTransactions,
  ].sort(
    (a, b) =>
      new Date(b.occurredAt ?? 0).getTime() -
      new Date(a.occurredAt ?? 0).getTime(),
  );

  return {
    amountDue: Number(captain.amountDue),
    completedTripsCount: stats.completedTripsCount,
    todayEarnings: stats.todayEarnings,
    todayTripsCount: stats.todayTripsCount,
    monthlyEarnings: stats.monthlyEarnings,
    commissionPercentage,
    recentTransactions,
  };
};

export const getCaptainRatingStats = async (captainId: string) => {
  return tripRepo.getCaptainRatingStats(captainId);
};

/// Polled by src/jobs/dispatchScheduledTrips.ts - finds every scheduled
/// trip that just entered its lead window and hasn't been shown to
/// captains yet, and dispatches each one the same way an immediate trip
/// is dispatched at creation.
export const dispatchDueScheduledTrips = async () => {
  const due = await tripRepo.findDueScheduledTrips(
    new Date(Date.now() + LEAD_WINDOW_MS),
  );
  for (const trip of due) {
    await tripRepo.markTripDispatched(trip.id);
    await dispatchTripToCaptains(trip);
  }
};

/// Distance thresholds (km) for the one-time "captain is close"/"captain
/// arrived" push notifications below - tuned for a residential compound's
/// scale (short trips), not a citywide ride-hailing app.
const NEAR_PICKUP_THRESHOLD_KM = 0.5;
const ARRIVED_THRESHOLD_KM = 0.1;

export const notifyCaptainLocationUpdate = async (
  captainId: string,
  lat: number,
  lng: number,
) => {
  const trip = await tripRepo.findActiveTripForCaptain(captainId);
  if (!trip) return;
  emitToClient(trip.clientId, "captain:location", {
    tripId: trip.id,
    lat,
    lng,
    updatedAt: new Date().toISOString(),
  });

  // Only meaningful while the captain is still heading to pick the client
  // up - once IN_PROGRESS they're already together, and there's nothing
  // to alert the client about anymore.
  if (trip.status !== TripStatus.ACCEPTED) return;

  const distanceKm = haversineDistanceKm(
    { lat, lng },
    { lat: Number(trip.pickupLat), lng: Number(trip.pickupLng) },
  );

  if (distanceKm <= ARRIVED_THRESHOLD_KM && !trip.arrivedNotifiedAt) {
    await tripRepo.updateTripStatus(trip.id, { arrivedNotifiedAt: new Date() });
    void notifyAccount(trip.clientId, "CLIENT", {
      title: "الكابتن وصل",
      body: "الكابتن وصل مكان الاستلام وواصلك دلوقتي",
      data: { tripId: trip.id, type: "trip:captain_arrived" },
    });
  } else if (
    distanceKm <= NEAR_PICKUP_THRESHOLD_KM &&
    !trip.nearPickupNotifiedAt
  ) {
    await tripRepo.updateTripStatus(trip.id, {
      nearPickupNotifiedAt: new Date(),
    });
    void notifyAccount(trip.clientId, "CLIENT", {
      title: "الكابتن قرّب يوصل",
      body: "الكابتن قريب منك جدًا، استعد للنزول",
      data: { tripId: trip.id, type: "trip:captain_near" },
    });
  }
};
