import * as accountController from "../account/account.controller.js";
import { deleteOwnAccountSchema } from "../account/account.validation.js";
import { Router } from "express";
import * as captainController from "./captain.controller.js";
import {
  updateCaptainProfileSchema,
  updateAvailabilitySchema,
  changeCaptainPasswordSchema,
  updateCaptainLocationSchema,
  updateSettlementCycleSchema,
} from "./captain.validation.js";
import { validate } from "../../middlewares/validation.middleware.js";
import authRouter from "./auth/auth.route.js";
import { authenticate, authorize } from "../../middlewares/auth.js";
import tripRouter from "./trip/trip.route.js";
import * as pricingController from "../pricing/pricing.controller.js";
import * as appSettingsController from "../app-settings/app-settings.controller.js";
import * as deviceTokenController from "../device-token/device-token.controller.js";
import {
  registerDeviceTokenSchema,
  removeDeviceTokenSchema,
} from "../device-token/device-token.validation.js";
import * as notificationController from "../notification/notification.controller.js";
import * as settlementController from "../settlement/settlement.controller.js";
import { createSettlementSubmissionSchema } from "../settlement/settlement.validation.js";
import { settlementScreenshotUpload } from "../../config/upload.js";
import * as walletController from "../wallet/wallet.controller.js";
import { requirePermission as perm } from "../../middlewares/requirePermission.js";
import { attachSettlementScreenshot } from "../../middlewares/attachSettlementScreenshot.js";

const router = Router();

router.use("/auth", authRouter);
router.use("/trips", tripRouter);

router.get("/me", authenticate, authorize("CAPTAIN"), captainController.getMe);
router.patch(
  "/me",
  authenticate,
  authorize("CAPTAIN"),
  validate(updateCaptainProfileSchema),
  captainController.updateMe,
);
router.delete(
  "/me",
  authenticate,
  authorize("CAPTAIN"),
  validate(deleteOwnAccountSchema),
  accountController.deleteMyCaptainAccount,
);
router.get(
  "/wallet",
  authenticate,
  authorize("CAPTAIN"),
  captainController.getWallet,
);
router.get(
  "/wallet/transactions",
  authenticate,
  authorize("CAPTAIN"),
  walletController.getMyTransactions,
);
router.get(
  "/me/rating",
  authenticate,
  authorize("CAPTAIN"),
  captainController.getRating,
);
router.patch(
  "/availability",
  authenticate,
  authorize("CAPTAIN"),
  validate(updateAvailabilitySchema),
  captainController.updateAvailability,
);
router.patch(
  "/me/password",
  authenticate,
  authorize("CAPTAIN"),
  validate(changeCaptainPasswordSchema),
  captainController.changePassword,
);
router.patch(
  "/me/location",
  authenticate,
  authorize("CAPTAIN"),
  validate(updateCaptainLocationSchema),
  captainController.updateLocation,
);
router.get(
  "/pricing",
  authenticate,
  authorize("CAPTAIN"),
  pricingController.getPublicPricing,
);
router.get(
  "/app-settings",
  authenticate,
  authorize("CAPTAIN"),
  appSettingsController.getCaptainPublicSettings,
);
router.patch(
  "/me/device-token",
  authenticate,
  authorize("CAPTAIN"),
  validate(registerDeviceTokenSchema),
  deviceTokenController.registerDeviceToken,
);
router.delete(
  "/me/device-token",
  authenticate,
  authorize("CAPTAIN"),
  validate(removeDeviceTokenSchema),
  deviceTokenController.removeDeviceToken,
);
// Registered before the ADMIN "/:id" catch-all below - "notifications"
// would otherwise match it as an :id and 403 (see the wallet/trips bug
// from earlier: a named route after a param catch-all gets shadowed).
router.get(
  "/notifications",
  authenticate,
  authorize("CAPTAIN"),
  notificationController.getNotifications,
);
router.patch(
  "/notifications/read-all",
  authenticate,
  authorize("CAPTAIN"),
  notificationController.markAllRead,
);
router.patch(
  "/notifications/:id/read",
  authenticate,
  authorize("CAPTAIN"),
  notificationController.markRead,
);
// Registered before the ADMIN "/:id" catch-all below - see the
// route-shadowing note above.
router.post(
  "/settlements",
  authenticate,
  authorize("CAPTAIN"),
  settlementScreenshotUpload,
  attachSettlementScreenshot,
  validate(createSettlementSubmissionSchema),
  settlementController.submitSettlement,
);
router.get(
  "/settlements/pending",
  authenticate,
  authorize("CAPTAIN"),
  settlementController.getMyPendingSubmission,
);

router.get(
  "/",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "VIEW"),
  captainController.getAllCaptains,
);
// Registered before the ADMIN "/:id" catch-all below - "pending" would
// otherwise match it as an :id (see the route-shadowing note above).
router.get(
  "/pending",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "VIEW"),
  captainController.getPendingCaptains,
);
router.get(
  "/:id",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "VIEW"),
  captainController.getCaptainById,
);
router.patch(
  "/:id/block",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "EDIT"),
  captainController.blockCaptain,
);
router.patch(
  "/:id/unblock",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "EDIT"),
  captainController.unblockCaptain,
);
router.patch(
  "/:id/reset-amount-due",
  authenticate,
  authorize("ADMIN"),
  perm("wallet", "EDIT"),
  captainController.resetAmountDue,
);
router.patch(
  "/:id/settlement-cycle",
  authenticate,
  authorize("ADMIN"),
  perm("captains", "EDIT"),
  validate(updateSettlementCycleSchema),
  captainController.updateSettlementCycle,
);

export default router;
