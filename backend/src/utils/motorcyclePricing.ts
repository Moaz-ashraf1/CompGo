import { Prisma, type PricingConfig } from "../generated/prisma/client.js";

/// A motorcycle/scooter ride has its own prices, shaped like the car's:
/// a flat fare inside the compound, and outside it a per-km fare (one rate
/// picked by the total distance) plus the company's meter fee on top.
export interface MotorcyclePricing {
  insidePrice: number;
  insideShare: number;
  meterFee: number;
  bandLimitKm: number;
  rateNearKm: number;
  rateFarKm: number;
}

/// The pricing config as it applies to a motorcycle ride, so the normal fare
/// and company-share code works unchanged. With no motorcycle prices set, a
/// motorcycle ride costs the same as a car ride.
export const motorcycleConfig = (config: PricingConfig): PricingConfig => {
  const own = config.motorcyclePricing as unknown as MotorcyclePricing | null;
  if (!own) return config;

  return {
    ...config,
    rideInsideCompoundPrice: new Prisma.Decimal(own.insidePrice),
    outsideCompoundMode: "DISTANCE_BANDS",
    outsideBandLimitKm: new Prisma.Decimal(own.bandLimitKm),
    outsideRateNearKm: new Prisma.Decimal(own.rateNearKm),
    outsideRateFarKm: new Prisma.Decimal(own.rateFarKm),
    commissionRules: {
      ...(config.commissionRules as Prisma.JsonObject | null),
      RIDE_INSIDE: { mode: "FIXED", value: own.insideShare, onTop: false },
      RIDE_OUTSIDE: { mode: "FIXED", value: own.meterFee, onTop: true },
    },
  };
};
