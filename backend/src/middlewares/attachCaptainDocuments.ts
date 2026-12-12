import type { Request, Response, NextFunction } from "express";
import { StatusCodes } from "http-status-codes";

export const attachCaptainDocuments = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const files = req.files as
    | { [field: string]: Express.Multer.File[] }
    | undefined;

  const profilePhotoFile = files?.profilePhoto?.[0];
  const nationalIdFile = files?.nationalIdImage?.[0];
  const licenseFile = files?.licenseImage?.[0];
  const vehicleLicenseFile = files?.vehicleLicenseImage?.[0];

  // A bicycle captain only sends their photo and national ID.
  const needsLicenses = req.body.vehicleType !== "BICYCLE";

  if (
    !profilePhotoFile ||
    !nationalIdFile ||
    (needsLicenses && (!licenseFile || !vehicleLicenseFile))
  ) {
    res.status(StatusCodes.BAD_REQUEST).json({
      status: "fail",
      message: needsLicenses
        ? "profilePhoto, nationalIdImage, licenseImage and vehicleLicenseImage files are required"
        : "profilePhoto and nationalIdImage files are required",
    });
    return;
  }

  req.body.profilePhoto = `/uploads/captains/${profilePhotoFile.filename}`;
  req.body.nationalIdImage = `/uploads/captains/${nationalIdFile.filename}`;
  if (licenseFile) {
    req.body.licenseImage = `/uploads/captains/${licenseFile.filename}`;
  }
  if (vehicleLicenseFile) {
    req.body.vehicleLicenseImage = `/uploads/captains/${vehicleLicenseFile.filename}`;
  }

  // Optional so already-installed app builds (which do not send it) can still register.
  const vehiclePhotoFile = files?.vehiclePhoto?.[0];
  if (vehiclePhotoFile) {
    req.body.vehiclePhoto = `/uploads/captains/${vehiclePhotoFile.filename}`;
  }

  next();
};
