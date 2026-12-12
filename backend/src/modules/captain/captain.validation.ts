import { z } from "zod";

const captainSignupFields = z.object({
  name: z
    .string()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must not exceed 100 characters"),

  phone: z
    .string()
    .regex(/^01[0125][0-9]{8}$/, "Invalid Egyptian phone number"),
  password: z.string().min(8, "Password must be at least 8 characters"),

  gender: z.enum(["MALE", "FEMALE"]),

  profilePhoto: z.string().min(1),

  nationalIdImage: z.string().min(1),

  // Licenses, plate and model: required for everything but a bicycle
  // (checked below).
  licenseImage: z.string().min(1).optional(),

  vehicleLicenseImage: z.string().min(1).optional(),

  vehiclePhoto: z.string().min(1).optional(),

  vehicleNumber: z.string().min(2, "Vehicle number is required").max(50).optional(),

  vehicleType: z.enum(["MOTORCYCLE", "CAR", "BICYCLE"]),

  vehicleModel: z.string().min(2, "Vehicle model is required").max(100).optional(),
});

export const registerCaptainSchema = captainSignupFields
  .superRefine((data, ctx) => {
    if (data.vehicleType === "BICYCLE") return;
    const required = [
      ["licenseImage", "Driving license image is required"],
      ["vehicleLicenseImage", "Vehicle license image is required"],
      ["vehicleNumber", "Vehicle number is required"],
      ["vehicleModel", "Vehicle model is required"],
    ] as const;
    for (const [field, message] of required) {
      if (!data[field]) ctx.addIssue({ code: "custom", path: [field], message });
    }
  })
  // A bicycle account keeps none of these, whatever an app build sends.
  .transform((data) =>
    data.vehicleType === "BICYCLE"
      ? {
          ...data,
          licenseImage: undefined,
          vehicleLicenseImage: undefined,
          vehiclePhoto: undefined,
          vehicleNumber: undefined,
          vehicleModel: undefined,
        }
      : data,
  );

export const loginCaptainSchema = z.object({
  phone: z
    .string()
    .regex(/^01[0125][0-9]{8}$/, "Invalid Egyptian phone number"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const updateCaptainProfileSchema = z
  .object({
    name: z.string().min(2).max(100).optional(),
    phone: z
      .string()
      .regex(/^01[0125][0-9]{8}$/, "Invalid Egyptian phone number")
      .optional(),
  })
  .refine((data) => data.name !== undefined || data.phone !== undefined, {
    message: "At least one field (name or phone) must be provided",
  });

export type RegisterCaptainDTO = z.infer<typeof registerCaptainSchema>;
export type LoginCaptainDTO = z.infer<typeof loginCaptainSchema>;

export type UpdateCaptainProfileDTO = z.infer<
  typeof updateCaptainProfileSchema
>;

export const updateAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});

export type UpdateAvailabilityDTO = z.infer<typeof updateAvailabilitySchema>;

export const changeCaptainPasswordSchema = z.object({
  currentPassword: z.string().min(8),
  newPassword: z.string().min(8, "Password must be at least 8 characters"),
});

export type ChangeCaptainPasswordDTO = z.infer<
  typeof changeCaptainPasswordSchema
>;

export const updateCaptainLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export type UpdateCaptainLocationDTO = z.infer<
  typeof updateCaptainLocationSchema
>;

export const updateSettlementCycleSchema = z.object({
  // `null` clears the cycle (stops tracking a next-due date for this
  // captain).
  settlementCycleDays: z.number().int().min(1).max(365).nullable(),
  // Block the captain automatically when they miss the deadline. Ignored
  // (forced off) when no cycle is set.
  autoBlockOnOverdue: z.boolean().optional(),
});

export type UpdateSettlementCycleDTO = z.infer<
  typeof updateSettlementCycleSchema
>;
