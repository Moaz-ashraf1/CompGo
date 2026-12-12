import { prisma } from "../../../config/prisma.js";

export const findCaptainByPhone = async (phone: string) => {
  return prisma.captain.findUnique({ where: { phone } });
};

export const createCaptain = async (data: {
  name: string;
  phone: string;
  gender: "MALE" | "FEMALE";
  passwordHash: string;
  profilePhoto: string;
  nationalIdImage: string;
  // Licenses, plate and model are absent for a bicycle.
  licenseImage?: string;
  vehicleLicenseImage?: string;
  vehiclePhoto?: string;
  vehicleNumber?: string;
  vehicleType: "MOTORCYCLE" | "CAR" | "BICYCLE";
  vehicleModel?: string;
}) => {
  return prisma.captain.create({ data });
};

export const findCaptainByVehicleNumber = async (vehicleNumber: string) => {
  return prisma.captain.findUnique({
    where: {
      vehicleNumber,
    },
    select: {
      id: true,
    },
  });
};
