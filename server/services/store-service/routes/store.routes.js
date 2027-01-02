import { asyncHandler } from "../controllers/async-handler.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { listStoreNotifications, markStoreNotificationsRead } from "../controllers/notification.controller.js";
import {
  acceptOrder,
  checkSubscriptionPayment,
  createStoreDeliveryRequest,
  createStorePayout,
  createSubscriptionInvoice,
  loginStore,
  markOrderPrepared,
  registerStore,
  showStoreDashboard,
  showStoreSubscription,
  showStoreWallet,
} from "../controllers/store.controller.js";
import { removeProduct, saveProduct, showCatalog, updateProductStock, updateProfile } from "../controllers/catalog.controller.js";

export function registerStoreRoutes(app, { basePath = "/api/store" } = {}) {
  app.post(`${basePath}/auth/register`, asyncHandler(registerStore));
  app.post(`${basePath}/auth/login`, asyncHandler(loginStore));
  app.get(`${basePath}/catalog`, requireAuth, asyncHandler(showCatalog));
  app.post(`${basePath}/profile`, requireAuth, asyncHandler(updateProfile));
  app.post(`${basePath}/products`, requireAuth, asyncHandler(saveProduct));
  app.post(`${basePath}/products/:productId/stock`, requireAuth, asyncHandler(updateProductStock));
  app.post(`${basePath}/products/:productId/delete`, requireAuth, asyncHandler(removeProduct));
  app.get(`${basePath}/dashboard`, requireAuth, asyncHandler(showStoreDashboard));
  app.get(`${basePath}/wallet`, requireAuth, asyncHandler(showStoreWallet));
  app.post(`${basePath}/wallet/payouts`, requireAuth, asyncHandler(createStorePayout));
  app.get(`${basePath}/subscription`, requireAuth, asyncHandler(showStoreSubscription));
  app.post(`${basePath}/subscription/qpay/invoice`, requireAuth, asyncHandler(createSubscriptionInvoice));
  app.post(`${basePath}/subscription/qpay/check`, requireAuth, asyncHandler(checkSubscriptionPayment));
  app.get(`${basePath}/notifications`, requireAuth, asyncHandler(listStoreNotifications));
  app.post(`${basePath}/notifications/read`, requireAuth, asyncHandler(markStoreNotificationsRead));
  app.post(`${basePath}/orders/:orderId/accept`, requireAuth, asyncHandler(acceptOrder));
  app.post(`${basePath}/orders/:orderId/prepared`, requireAuth, asyncHandler(markOrderPrepared));
  app.post(`${basePath}/dispatch-request`, requireAuth, asyncHandler(createStoreDeliveryRequest));
}
