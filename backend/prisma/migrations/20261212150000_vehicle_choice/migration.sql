-- A bicycle has no license, plate or model.
ALTER TABLE "Captain" ALTER COLUMN "licenseImage" DROP NOT NULL;
ALTER TABLE "Captain" ALTER COLUMN "vehicleNumber" DROP NOT NULL;
ALTER TABLE "Captain" ALTER COLUMN "vehicleModel" DROP NOT NULL;

-- What the rider asked for on a RIDE (null = car, as before).
ALTER TABLE "Trip" ADD COLUMN "requestedVehicleType" "VehicleType";

-- Motorcycle ride prices, set apart from the car's (null = same as the car).
ALTER TABLE "PricingConfig" ADD COLUMN "motorcyclePricing" JSONB;
