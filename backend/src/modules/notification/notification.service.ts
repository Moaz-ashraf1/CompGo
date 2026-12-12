import * as notificationRepo from "./notification.repository.js";
import * as captainRepo from "../captain/captain.repository.js";
import * as clientRepo from "../client/client.repo.js";
import {
  emitToClient,
  emitToCaptain,
} from "../../realtime/socket.js";
import {
  pushToAccount,
  pushToCaptains,
} from "../../realtime/push.js";
import type { AccountRole } from "../../generated/prisma/client.js";

interface NotifyPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

/// The single place a trip-lifecycle event turns into "the rider/captain
/// actually finds out": persists to the notification center (so it shows
/// up in "كل الإشعارات" even if push was never configured), pushes a live
/// `notification:new` over the socket for an instant badge update while
/// the app is open, and sends a real OS push for when it isn't.
export const notifyAccount = async (
  accountId: string,
  role: AccountRole,
  payload: NotifyPayload,
) => {
  const notification = await notificationRepo.createNotification({
    accountId,
    role,
    title: payload.title,
    body: payload.body,
    data: payload.data,
  });

  if (role === "CLIENT") {
    emitToClient(accountId, "notification:new", notification);
  } else if (role === "CAPTAIN") {
    emitToCaptain(accountId, "notification:new", notification);
  }

  void pushToAccount(accountId, payload);
};

/// One notification for a chosen set of captains (e.g. those who can take a
/// new trip).
export const notifyCaptains = async (ids: string[], payload: NotifyPayload) => {
  if (ids.length === 0) return;

  await notificationRepo.createNotificationsForAccounts(ids, {
    role: "CAPTAIN",
    title: payload.title,
    body: payload.body,
    data: payload.data,
  });

  for (const id of ids) {
    emitToCaptain(id, "notification:new", payload);
  }
  void pushToCaptains(ids, payload);
};

export const getNotifications = async (accountId: string) => {
  const [notifications, unreadCount] = await Promise.all([
    notificationRepo.findByAccountId(accountId),
    notificationRepo.countUnread(accountId),
  ]);
  return { notifications, unreadCount };
};

export const markRead = async (id: string, accountId: string) => {
  await notificationRepo.markRead(id, accountId);
};

export const markAllRead = async (accountId: string) => {
  await notificationRepo.markAllRead(accountId);
};

const NOTIFICATIONS_PAGE_SIZE = 20;

/// Platform-wide notification log for the dashboard - a notification only
/// carries `accountId`/`role` (no relation), so this batch-attaches the
/// captain or client name/phone per role, same pattern as trip.service.ts
/// attaching client/captain info onto trips.
export const getAllForAdmin = async (params: {
  role?: AccountRole;
  page?: number;
}) => {
  const page = Math.max(1, params.page ?? 1);
  const skip = (page - 1) * NOTIFICATIONS_PAGE_SIZE;

  const [notifications, total] = await Promise.all([
    notificationRepo.findAll({
      role: params.role,
      skip,
      take: NOTIFICATIONS_PAGE_SIZE,
    }),
    notificationRepo.countAll({ role: params.role }),
  ]);

  const captainIds = [
    ...new Set(
      notifications.filter((n) => n.role === "CAPTAIN").map((n) => n.accountId),
    ),
  ];
  const clientIds = [
    ...new Set(
      notifications.filter((n) => n.role === "CLIENT").map((n) => n.accountId),
    ),
  ];
  const [captains, clients] = await Promise.all([
    captainRepo.findCaptainsPublicByIds(captainIds),
    clientRepo.findClientsPublicByIds(clientIds),
  ]);
  const captainById = new Map(captains.map((c) => [c.id, c]));
  const clientById = new Map(clients.map((c) => [c.id, c]));

  return {
    notifications: notifications.map((n) => ({
      ...n,
      account:
        n.role === "CAPTAIN"
          ? (captainById.get(n.accountId) ?? null)
          : (clientById.get(n.accountId) ?? null),
    })),
    total,
    page,
    pageSize: NOTIFICATIONS_PAGE_SIZE,
  };
};
