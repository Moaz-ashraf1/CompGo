import type { TripType, VehicleType } from "../generated/prisma/enums.js";

/// Which trips each vehicle works. Used by the available-trips list, accept
/// and the new-trip notifications so all three stay in agreement.
///   - ORDER (delivery): every vehicle, bicycles included.
///   - RIDE: the vehicle the rider picked - car (default) or motorcycle/scooter.
///   - AIRPORT: cars only.
export const canVehicleServe = (
  vehicleType: VehicleType | undefined,
  trip: { type: TripType; requestedVehicleType?: VehicleType | null },
) => {
  if (trip.type === "ORDER") return true;
  if (trip.type === "AIRPORT") return vehicleType === "CAR";
  return vehicleType === (trip.requestedVehicleType ?? "CAR");
};
