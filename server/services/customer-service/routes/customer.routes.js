import { asyncHandler } from "../controllers/async-handler.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  checkQpayPayment,
  createOrder,
  listOrderHistory,
  listStores,
  login,
  rateOrder,
  register,
  receiveQpayCallback,
  showCurrentCustomerTracking,
  showKnownAddress,
  updateProfile,
} from "../controllers/customer.controller.js";
import { listCustomerNotifications, markCustomerNotificationsRead } from "../controllers/notification.controller.js";

export function registerCustomerRoutes(app, { basePath = "/api/customer" } = {}) {
  app.post(`${basePath}/auth/register`, asyncHandler(register));
  app.post(`${basePath}/auth/login`, asyncHandler(login));
  app.post(`${basePath}/profile`, requireAuth, asyncHandler(updateProfile));
  // Public: browsing the market never requires login. Only checkout does.
  app.get(`${basePath}/stores`, asyncHandler(listStores));
  // A POST, so that the customer's position stays out of addresses and logs.
  app.post(`${basePath}/addresses/known`, requireAuth, asyncHandler(showKnownAddress));
  app.post(`${basePath}/orders`, requireAuth, asyncHandler(createOrder));
  app.post(`${basePath}/payments/qpay/callback`, asyncHandler(receiveQpayCallback));
  app.get(`${basePath}/payments/qpay/callback`, asyncHandler(receiveQpayCallback));
  app.post(`${basePath}/payments/qpay/check`, requireAuth, asyncHandler(checkQpayPayment));
  app.get(`${basePath}/orders/history`, requireAuth, asyncHandler(listOrderHistory));
  app.post(`${basePath}/orders/:orderId/rating`, requireAuth, asyncHandler(rateOrder));
  app.get(`${basePath}/orders/current/tracking`, requireAuth, asyncHandler(showCurrentCustomerTracking));
  app.get(`${basePath}/notifications`, requireAuth, asyncHandler(listCustomerNotifications));
  app.post(`${basePath}/notifications/read`, requireAuth, asyncHandler(markCustomerNotificationsRead));
}
