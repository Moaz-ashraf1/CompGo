import {prisma} from "../../config/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { UpdatePricingDto } from "./pricing.validation.js";

export const findPricingConfig = async()=>{
    return prisma.pricingConfig.findFirst({
        orderBy: {updatedAt: "desc"},
    })
}

export const upsertPricingConfig = async (input: UpdatePricingDto) => {
  // Prisma needs DbNull, not null, to clear a Json column.
  const { motorcyclePricing, ...rest } = input;
  const data = {
    ...rest,
    ...(motorcyclePricing !== undefined
      ? { motorcyclePricing: motorcyclePricing ?? Prisma.DbNull }
      : {}),
  };
  const existing = await prisma.pricingConfig.findFirst();

  if (existing) {
    return prisma.pricingConfig.update({
      where: { id: existing.id },
      data,
    });
  }

  return prisma.pricingConfig.create({ data });
};