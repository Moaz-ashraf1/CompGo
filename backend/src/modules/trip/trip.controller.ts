import asyncHandler from "express-async-handler";
import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import * as tripService from "./../trip/trip.service.js";
import { saveClientLocation } from "../../utils/presence.js";

export const requestTrip = asyncHandler(async (req: Request, res: Response) => {
  const trip = await tripService.requestTrip(req.user!.id, req.body);
  res.status(StatusCodes.CREATED).json({ status: "success", data: { trip } });
});

export const getMyTrips = asyncHandler(async (req: Request, res: Response) => {
  const trips = await tripService.getClientTrips(req.user!.id);
  res.status(StatusCodes.OK).json({ status: "success", data: { trips } });
});

export const getTripById = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const trip = await tripService.getClientTripById(req.user!.id, id as string);
  res.status(StatusCodes.OK).json({ status: "success", data: { trip } });
});

export const getTripRoute = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const data = await tripService.getClientTripRoute(req.user!.id, id as string);
  res.status(StatusCodes.OK).json({ status: "success", data });
});

export const cancelTrip = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const trip = await tripService.cancelClientTrip(
    req.user!.id,
    id as string,
    req.body,
  );
  res.status(StatusCodes.OK).json({ status: "success", data: { trip } });
});

export const rateTrip = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const trip = await tripService.rateTrip(req.user!.id, id as string, req.body);
  res.status(StatusCodes.OK).json({ status: "success", data: { trip } });
});

export const checkLocation = asyncHandler(async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(StatusCodes.BAD_REQUEST).json({ status: "fail", message: "lat and lng are required" });
    return;
  }
  // The app calls this with the phone's own position, so it doubles as the
  // rider's "last known location" on the dashboard.
  saveClientLocation(req.user!.id, lat, lng);
  const result = await tripService.checkLocation(lat, lng);
  res.status(StatusCodes.OK).json({ status: "success", data: result });
});
