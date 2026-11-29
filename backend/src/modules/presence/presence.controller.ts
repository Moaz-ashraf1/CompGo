import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import asyncHandler from "express-async-handler";
import * as presenceService from "./presence.service.js";

export const getLiveCaptains = asyncHandler(async (_req: Request, res: Response) => {
  const data = await presenceService.getLiveCaptains();
  res.status(StatusCodes.OK).json({ status: "success", data });
});

export const getLiveClients = asyncHandler(async (_req: Request, res: Response) => {
  const data = await presenceService.getLiveClients();
  res.status(StatusCodes.OK).json({ status: "success", data });
});
