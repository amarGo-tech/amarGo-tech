import { findAccountForNewRole, missingContact } from "@deliverhub/server-platform/auth/account-roles";
import { deliveryPrice } from "../utils/delivery-pricing.js";
import { ActorRole, OrderStatus, PaymentStatus } from "@prisma/client";
import { appCache } from "@deliverhub/server-platform/cache/memory-cache";
import {
  hashPassword,
  normalizePhone,
  validateGmailAddress,
  validateStrongPassword,
  verifyPassword,
} from "@deliverhub/server-platform/auth/credentials";
import { prisma, readPrisma } from "@deliverhub/server-platform/database/prisma";
import { sendMail } from "@deliverhub/server-platform/email/smtp-mailer";
import { signJwt } from "@deliverhub/server-platform/http/jwt";
import { otpMatches } from "@deliverhub/server-platform/security/otp";
import { createNotificationFromEvent } from "@deliverhub/server-platform/notifications/notification-center";
import { orderRatings, saveCourierRating } from "@deliverhub/server-platform/ratings/courier-ratings";
import { customerEventBus } from "../messaging.js";
import { findAddressesAround, findCustomerOrderHistory, findCustomerWithLatestOrder, findDeliveredOrder } from "../repositories/customer.repository.js";
import { formatTrackingTime, maskPhone } from "../utils/customer-formatting.js";
import { knownAddress } from "../utils/known-address.js";
import { buildingsAround } from "../utils/official-address.js";
import { checkQpayInvoice, createQpayInvoice, isQpayConfigured } from "./qpay.service.js";

const demoTenantSlug = "deliverhub-public";
const demoStoreSlug = "nomincart-public";
const customerJwtExpiresInSeconds = 60 * 60 * 24 * 7;

const deliveryRates = {
  foot: { label: "Явган хүргэлт", speedKmh: 4 },
  bike: { label: "Мопед/дугуй", speedKmh: 18 },
  car: { label: "Машин", speedKmh: 28 },
};

function createHttpError(statusCode, message, code = "VALIDATION_ERROR") {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function money(value) {
  return Math.max(0, Math.round(Number(value || 0)));
}

function publicCustomer(customer) {
  return {
    id: customer.id,
    fullName: customer.fullName,
    email: customer.email,
    phone: customer.phone,
  };
}

function customerToken(user, customer, tenantId) {
  return signJwt(
    {
      sub: user.id,
      customerId: customer.id,
      tenantId,
      roles: [ActorRole.CUSTOMER],
    },
    { expiresInSeconds: customerJwtExpiresInSeconds },
  );
}

function distanceKm(from, to) {
  const lat1 = Number(from.latitude);
  const lon1 = Number(from.longitude);
  const lat2 = Number(to.latitude);
  const lon2 = Number(to.longitude);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)
    || Math.abs(lat1) > 90 || Math.abs(lat2) > 90
    || Math.abs(lon1) > 180 || Math.abs(lon2) > 180) return NaN;

  const earthRadiusKm = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;

  return Math.max(0.8, Math.round(earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10);
}

function toNumber(value, fallback) {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

function customerCourierLocation(order, assignment) {
  const pickup = {
    latitude: toNumber(order.branch?.latitude, 47.9186),
    longitude: toNumber(order.branch?.longitude, 106.9176),
  };
  const dropoff = {
    latitude: toNumber(order.customerAddress?.latitude, pickup.latitude + 0.035),
    longitude: toNumber(order.customerAddress?.longitude, pickup.longitude + 0.052),
  };
  const status = assignment?.status;

  if (["PICKED_UP", "IN_TRANSIT", "ARRIVING_DROPOFF", "DELIVERED"].includes(status)) {
    const progress = status === "DELIVERED" ? 1 : 0.58 + Math.sin(Date.now() / 22000) * 0.18;
    return {
      latitude: pickup.latitude + (dropoff.latitude - pickup.latitude) * progress,
      longitude: pickup.longitude + (dropoff.longitude - pickup.longitude) * progress,
      updatedAt: new Date().toISOString(),
    };
  }

  const approach = status === "PICKUP_VERIFICATION" ? 1 : status === "ACCEPTED" ? 0.72 : 0.35;
  return {
    latitude: pickup.latitude - 0.018 + 0.018 * approach,
    longitude: pickup.longitude - 0.024 + 0.024 * approach,
    updatedAt: new Date().toISOString(),
  };
}

function publicOrderStatusLabel(order, assignment) {
  if (assignment?.status === "DELIVERED" || order.status === OrderStatus.DELIVERED || order.status === OrderStatus.COMPLETED) return "Захиалга дууссан";
  if (["PICKED_UP", "IN_TRANSIT", "ARRIVING_DROPOFF"].includes(assignment?.status) || [OrderStatus.PICKED_UP, OrderStatus.IN_TRANSIT, OrderStatus.ARRIVING].includes(order.status)) return "Хүргэлтэнд гарсан";
  if (assignment?.status === "PICKUP_VERIFICATION" || order.status === OrderStatus.PICKUP_VERIFICATION) return "Дэлгүүр дээр OTP баталгаажуулж байна";
  if (assignment?.status === "ACCEPTED" || order.status === OrderStatus.COURIER_ARRIVING) return "Хүргэлтийн ажилтан дэлгүүр рүү ирж байна";
  if (order.status === OrderStatus.READY_FOR_PICKUP || order.status === OrderStatus.COURIER_ASSIGNED) return "Бэлтгэж дууссан";
  if (order.status === OrderStatus.PREPARING) return "Захиалга бэлтгэж байна";
  return "Захиалга баталгаажсан";
}

function publicTimelineState(order, assignment, stepStatus) {
  const orderStatus = order.status;
  const assignmentStatus = assignment?.status;
  const reached = {
    confirmed: [OrderStatus.PAID, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY_FOR_PICKUP, OrderStatus.COURIER_ASSIGNED, OrderStatus.COURIER_ARRIVING, OrderStatus.PICKUP_VERIFICATION, OrderStatus.PICKED_UP, OrderStatus.IN_TRANSIT, OrderStatus.ARRIVING, OrderStatus.DELIVERED, OrderStatus.COMPLETED].includes(orderStatus),
    prepared: [OrderStatus.READY_FOR_PICKUP, OrderStatus.COURIER_ASSIGNED, OrderStatus.COURIER_ARRIVING, OrderStatus.PICKUP_VERIFICATION, OrderStatus.PICKED_UP, OrderStatus.IN_TRANSIT, OrderStatus.ARRIVING, OrderStatus.DELIVERED, OrderStatus.COMPLETED].includes(orderStatus),
    pickedUp: ["PICKED_UP", "IN_TRANSIT", "ARRIVING_DROPOFF", "DELIVERED"].includes(assignmentStatus) || [OrderStatus.PICKED_UP, OrderStatus.IN_TRANSIT, OrderStatus.ARRIVING, OrderStatus.DELIVERED, OrderStatus.COMPLETED].includes(orderStatus),
    delivered: assignmentStatus === "DELIVERED" || [OrderStatus.DELIVERED, OrderStatus.COMPLETED].includes(orderStatus),
  };
  const orderKeys = ["confirmed", "prepared", "pickedUp", "delivered"];
  const currentIndex = Math.max(0, orderKeys.findIndex((key) => !reached[key]));
  const stepIndex = orderKeys.indexOf(stepStatus);

  if (reached[stepStatus]) return "done";
  return stepIndex === currentIndex ? "active" : "pending";
}

function quoteDelivery({ distanceKmValue, weightKg, deliveryType }) {
  const rate = deliveryRates[deliveryType] ?? deliveryRates.bike;
  const feeMnt = deliveryPrice(distanceKmValue, deliveryType);
  if (feeMnt === null) {
    throw createHttpError(400, "Хүргэлтийн байршил хэт хол байна. Хаяг, GPS байршлаа шалгана уу.", "DELIVERY_OUT_OF_RANGE");
  }
  const etaMinutes = Math.max(12, Math.round((distanceKmValue / rate.speedKmh) * 60 + 10));

  return {
    deliveryType,
    deliveryTypeLabel: rate.label,
    distanceKm: distanceKmValue,
    weightKg,
    deliveryFeeMnt: feeMnt,
    etaMinutes,
  };
}

function buildPaidEventPayload({ order, quote, paymentMethod }) {
  return {
    orderId: order.id,
    storeId: order.store.id,
    storeName: order.store.name,
    customerId: order.customer.id,
    customerName: order.customer.fullName,
    customerPhone: order.customer.phone,
    addressText: order.customerAddress?.address ?? "Хаяг сонгогдоогүй",
    addressLabel: order.customerAddress?.label ?? "Одоогийн байршил",
    paymentMethod,
    amountMnt: order.totalMnt.toString(),
    subtotalMnt: order.subtotalMnt.toString(),
    deliveryFeeMnt: order.deliveryFeeMnt.toString(),
    deliveryType: quote?.deliveryType ?? "bike",
    deliveryTypeLabel: quote?.deliveryTypeLabel ?? "Мопед/дугуй",
    items: order.items.map((item) => ({
      name: item.productName,
      quantity: item.quantity,
      amountMnt: item.totalMnt.toString(),
    })),
  };
}

function publishPaidOrder(order, quote, paymentMethod = "QPay") {
  const paidEventPayload = buildPaidEventPayload({ order, quote, paymentMethod });
  customerEventBus.publishSoon("order.paid", paidEventPayload);
  createNotificationFromEvent("store", {
    type: "order.paid",
    payload: paidEventPayload,
  }).catch((error) => {
    console.warn("[customer-service] store notification create failed", error.message);
  });
}

async function ensureCustomerRole() {
  return prisma.role.upsert({
    where: { code: ActorRole.CUSTOMER },
    update: {},
    create: {
      code: ActorRole.CUSTOMER,
      name: "Хэрэглэгч",
    },
  });
}

async function ensureDemoTenant() {
  return prisma.tenant.upsert({
    where: { slug: demoTenantSlug },
    update: {},
    create: {
      name: "AmarGo Public",
      slug: demoTenantSlug,
    },
  });
}

async function ensureDemoStore() {
  const tenant = await ensureDemoTenant();

  const store = await prisma.store.upsert({
    where: { slug: demoStoreSlug },
    update: {
      name: "Номин Супермаркет",
      description: "Landing page маркетийн demo catalog",
    },
    create: {
      tenantId: tenant.id,
      name: "Номин Супермаркет",
      slug: demoStoreSlug,
      description: "Landing page маркетийн demo catalog",
    },
  });

  const branch = await prisma.branch.upsert({
    where: { id: `${store.id}-main-branch` },
    update: {
      name: "Төв салбар",
      address: "Улаанбаатар хот",
      latitude: 47.9186,
      longitude: 106.9176,
    },
    create: {
      id: `${store.id}-main-branch`,
      tenantId: tenant.id,
      storeId: store.id,
      name: "Төв салбар",
      address: "Улаанбаатар хот",
      latitude: 47.9186,
      longitude: 106.9176,
    },
  });

  const warehouse = await prisma.warehouse.upsert({
    where: { id: `${branch.id}-warehouse` },
    update: {
      name: "Үндсэн агуулах",
    },
    create: {
      id: `${branch.id}-warehouse`,
      tenantId: tenant.id,
      branchId: branch.id,
      name: "Үндсэн агуулах",
    },
  });

  return { tenant, store, branch, warehouse };
}

async function ensureVariant(tx, { tenantId, storeId, warehouseId, item }) {
  const sku = String(item.sku ?? item.id ?? item.name).slice(0, 32);
  const slug = String(item.category ?? "public").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "public";
  const category = await tx.category.upsert({
    where: {
      tenantId_slug: {
        tenantId,
        slug,
      },
    },
    update: {},
    create: {
      tenantId,
      name: String(item.category ?? "Бараа"),
      slug,
    },
  });

  const product = await tx.product.upsert({
    where: { id: `${storeId}-${sku}-product` },
    update: {
      name: String(item.name),
      description: String(item.description ?? ""),
      categoryId: category.id,
    },
    create: {
      id: `${storeId}-${sku}-product`,
      tenantId,
      storeId,
      categoryId: category.id,
      name: String(item.name),
      description: String(item.description ?? ""),
    },
  });

  const variant = await tx.productVariant.upsert({
    where: {
      productId_sku: {
        productId: product.id,
        sku,
      },
    },
    update: {
      name: String(item.name),
      priceMnt: BigInt(money(item.priceMnt)),
      weightGrams: money(item.weightGrams ?? 500),
    },
    create: {
      productId: product.id,
      sku,
      name: String(item.name),
      priceMnt: BigInt(money(item.priceMnt)),
      weightGrams: money(item.weightGrams ?? 500),
    },
  });

  await tx.inventoryItem.upsert({
    where: {
      warehouseId_variantId: {
        warehouseId,
        variantId: variant.id,
      },
    },
    update: {},
    create: {
      warehouseId,
      variantId: variant.id,
      quantity: 100,
    },
  });

  return variant;
}

export async function registerCustomer({ fullName, email, phone, password }) {
  if (!fullName?.trim() || !phone?.trim() || !password) {
    throw createHttpError(400, "Нэр, утас, нууц үгээ бүрэн оруулна уу.");
  }

  const normalizedEmail = email?.trim() ? validateGmailAddress(email) : null;
  const normalizedPhone = normalizePhone(phone);
  validateStrongPassword(password);

  const tenant = await ensureDemoTenant();
  const role = await ensureCustomerRole();

  const account = await findAccountForNewRole(prisma, { email: normalizedEmail, phone: normalizedPhone, password });
  if (account && (account.customer || account.userRoles.some((userRole) => userRole.role.code === ActorRole.CUSTOMER))) {
    throw createHttpError(409, "Энэ хэрэглэгч аль хэдийн бүртгэлтэй байна. Нэвтэрнэ үү.", "CONFLICT");
  }

  const customerData = {
    create: {
      tenantId: tenant.id,
      fullName: fullName.trim(),
      phone: normalizedPhone,
      email: normalizedEmail,
    },
  };
  const userRoles = { create: { roleId: role.id } };
  const user = account
    ? await prisma.user.update({
      where: { id: account.id },
      data: { ...missingContact(account, { email: normalizedEmail, phone: normalizedPhone }), userRoles, customer: customerData },
      include: { customer: true },
    })
    : await prisma.user.create({
      data: {
        email: normalizedEmail,
        phone: normalizedPhone,
        fullName: fullName.trim(),
        passwordHash: hashPassword(password),
        userRoles,
        customer: customerData,
      },
      include: { customer: true },
    });

  return {
    token: customerToken(user, user.customer, tenant.id),
    customer: publicCustomer(user.customer),
  };
}

export async function loginCustomer({ login, password }) {
  if (!login?.trim() || !password) {
    throw createHttpError(400, "Нэвтрэх нэр болон нууц үгээ оруулна уу.");
  }

  const loginValue = String(login).trim();
  const where = loginValue.includes("@")
    ? { email: validateGmailAddress(loginValue) }
    : { phone: normalizePhone(loginValue) };

  const user = await prisma.user.findUnique({
    where,
    include: {
      customer: true,
      userRoles: { include: { role: true } },
    },
  });

  const isCustomer = user?.userRoles.some((userRole) => userRole.role.code === ActorRole.CUSTOMER);
  if (!user || !user.customer || !isCustomer || !verifyPassword(password, user.passwordHash)) {
    throw createHttpError(401, "Нэвтрэх мэдээлэл буруу байна.", "UNAUTHENTICATED");
  }

  return {
    token: customerToken(user, user.customer, user.customer.tenantId),
    customer: publicCustomer(user.customer),
  };
}

export async function updateCustomerProfile(userId, input = {}) {
  if (!userId) {
    throw createHttpError(401, "Профайл засахын тулд нэвтэрнэ үү.", "UNAUTHENTICATED");
  }

  const customer = await prisma.customer.findUnique({ where: { userId } });
  if (!customer) throw createHttpError(404, "Хэрэглэгч олдсонгүй.", "NOT_FOUND");

  const patch = {};

  if (input.fullName !== undefined) {
    const fullName = String(input.fullName).trim();
    if (!fullName) throw createHttpError(400, "Нэрээ хоосон орхиж болохгүй.");
    patch.fullName = fullName;
  }

  if (input.phone !== undefined) {
    const rawPhone = String(input.phone).trim();
    if (!rawPhone) throw createHttpError(400, "Утасны дугаараа хоосон орхиж болохгүй.");
    const phone = normalizePhone(rawPhone);
    if (!/^\+?\d{8,15}$/.test(phone.replace(/[^\d+]/g, ""))) {
      throw createHttpError(400, "Утасны дугаараа зөв оруулна уу.");
    }
    patch.phone = phone;
  }

  if (input.email !== undefined) {
    const rawEmail = String(input.email).trim();
    if (!rawEmail) {
      patch.email = null;
    } else {
      try {
        patch.email = validateGmailAddress(rawEmail);
      } catch {
        throw createHttpError(400, "Gmail хаягаа зөв оруулна уу.");
      }
    }
  }

  if (patch.email) {
    const clash = await prisma.user.findFirst({
      where: { email: patch.email, NOT: { id: userId } },
      select: { id: true },
    });
    if (clash) throw createHttpError(409, "Энэ Gmail хаяг өөр бүртгэлд ашиглагдсан байна.", "CONFLICT");
  }
  if (patch.phone) {
    const clash = await prisma.user.findFirst({
      where: { phone: patch.phone, NOT: { id: userId } },
      select: { id: true },
    });
    if (clash) throw createHttpError(409, "Энэ утасны дугаар өөр бүртгэлд ашиглагдсан байна.", "CONFLICT");
  }

  if (!Object.keys(patch).length) {
    return { success: true, customer: publicCustomer(customer) };
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: patch });
    return tx.customer.update({ where: { id: customer.id }, data: patch });
  });

  appCache.forget?.(`customer:tracking:${userId}`);

  return { success: true, customer: publicCustomer(updated) };
}

const defaultPickup = { latitude: 47.9186, longitude: 106.9176 };

// Decides which store receives the order. Products saved by a real store go to
// that store at its saved price; the built-in market samples go to the demo store.
async function resolveOrderTarget(items) {
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((item) => String(item.id ?? "")) }, store: { slug: { not: demoStoreSlug } } },
    include: {
      store: { include: { branches: { take: 1 } } },
      variants: { take: 1, include: { inventoryItems: true } },
    },
  });
  if (!products.length) return { ...await ensureDemoStore(), lines: items };

  const byId = new Map(products.map((product) => [product.id, product]));
  const { store } = products[0];
  if (items.some((item) => byId.get(String(item.id))?.storeId !== store.id)) {
    throw createHttpError(400, "Нэг захиалгад зөвхөн нэг дэлгүүрийн бараа сонгоно уу.");
  }

  const lines = items.map((item) => {
    const product = byId.get(String(item.id));
    const variant = product.variants[0];
    const stock = variant?.inventoryItems.reduce((sum, row) => sum + row.quantity, 0);
    const wanted = items
      .filter((other) => String(other.id) === product.id)
      .reduce((sum, other) => sum + money(other.quantity), 0);
    if (!store.isActive || !product.isActive || !variant || (variant.inventoryItems.length && stock < wanted)) {
      throw createHttpError(409, `"${product.name}" барааны үлдэгдэл хүрэлцэхгүй байна.`, "CONFLICT");
    }
    return {
      variantId: variant.id,
      name: product.name,
      quantity: money(item.quantity),
      priceMnt: Number(variant.priceMnt),
      weightGrams: variant.weightGrams ?? 500,
    };
  });

  const branch = store.branches[0] ?? await prisma.branch.create({
    data: { tenantId: store.tenantId, storeId: store.id, name: "Төв салбар", address: "Улаанбаатар хот" },
  });
  return { tenant: { id: store.tenantId }, store, branch, lines };
}

export async function createCustomerOrder(userId, input) {
  if (!userId) {
    throw createHttpError(401, "Захиалга хийхийн тулд нэвтэрнэ үү.", "UNAUTHENTICATED");
  }

  if (String(input.paymentMethod ?? "QPay").toLowerCase() !== "qpay") {
    throw createHttpError(400, "Зөвхөн QPay төлбөр дэмжинэ.", "PAYMENT_METHOD_UNSUPPORTED");
  }
  if (!isQpayConfigured()) {
    throw createHttpError(503, "QPay merchant тохиргоо дутуу байна.", "QPAY_NOT_CONFIGURED");
  }

  const customer = await prisma.customer.findUnique({ where: { userId } });
  if (!customer) throw createHttpError(404, "Хэрэглэгч олдсонгүй.", "NOT_FOUND");

  const items = Array.isArray(input.items) ? input.items.filter((item) => Number(item.quantity) > 0) : [];
  if (!items.length) throw createHttpError(400, "Захиалах бараагаа сонгоно уу.");
  if (!input.addressText?.trim()) throw createHttpError(400, "Хаягаа текстээр баталгаажуулна уу.");
  const contactEmail = input.contactEmail?.trim()
    ? validateGmailAddress(input.contactEmail)
    : customer.email?.trim()
      ? validateGmailAddress(customer.email)
      : null;
  if (!contactEmail) throw createHttpError(400, "OTP авах Gmail хаягаа оруулна уу.");
  const contactPhone = input.contactPhone?.trim()
    ? normalizePhone(input.contactPhone)
    : customer.phone;
  if (!/^\+?\d{8,15}$/.test(contactPhone.replace(/[^\d+]/g, ""))) {
    throw createHttpError(400, "Холбоо барих утасны дугаараа зөв оруулна уу.");
  }

  const { tenant, store, branch, warehouse, lines } = await resolveOrderTarget(items);
  const pickup = {
    latitude: Number(branch.latitude ?? defaultPickup.latitude),
    longitude: Number(branch.longitude ?? defaultPickup.longitude),
  };
  const dropoff = {
    latitude: Number(input.location?.latitude ?? pickup.latitude),
    longitude: Number(input.location?.longitude ?? pickup.longitude),
  };
  const distanceKmValue = distanceKm(pickup, dropoff);
  const subtotalMnt = lines.reduce((sum, item) => sum + money(item.priceMnt) * money(item.quantity), 0);
  const weightKg = Math.round(lines.reduce((sum, item) => sum + money(item.weightGrams ?? 500) * money(item.quantity), 0) / 100) / 10;
  const quote = quoteDelivery({ distanceKmValue, weightKg, deliveryType: input.deliveryType });
  const serviceFeeMnt = 500;
  const totalMnt = subtotalMnt + quote.deliveryFeeMnt + serviceFeeMnt;
  const paymentMethod = String(input.paymentMethod ?? "QPay");
  const useQpay = paymentMethod.toLowerCase().includes("qpay");

  const order = await prisma.$transaction(async (tx) => {
    if (contactEmail !== customer.email || contactPhone !== customer.phone) {
      await tx.customer.update({
        where: { id: customer.id },
        data: { email: contactEmail, phone: contactPhone },
      });
    }

    const address = await tx.customerAddress.create({
      data: {
        customerId: customer.id,
        label: String(input.addressLabel ?? "Одоогийн байршил"),
        address: input.addressText.trim(),
        latitude: Number.isFinite(dropoff.latitude) ? dropoff.latitude : null,
        longitude: Number.isFinite(dropoff.longitude) ? dropoff.longitude : null,
        isDefault: true,
      },
    });

    const createdOrder = await tx.order.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        branchId: branch.id,
        customerId: customer.id,
        customerAddressId: address.id,
        status: OrderStatus.PAYMENT_PENDING,
        subtotalMnt: BigInt(subtotalMnt),
        deliveryFeeMnt: BigInt(quote.deliveryFeeMnt),
        serviceFeeMnt: BigInt(serviceFeeMnt),
        totalMnt: BigInt(totalMnt),
      },
    });

    for (const item of lines) {
      const variantId = item.variantId ?? (await ensureVariant(tx, { tenantId: tenant.id, storeId: store.id, warehouseId: warehouse.id, item })).id;
      await tx.orderItem.create({
        data: {
          orderId: createdOrder.id,
          variantId,
          productName: String(item.name),
          quantity: money(item.quantity),
          unitPriceMnt: BigInt(money(item.priceMnt)),
          totalMnt: BigInt(money(item.priceMnt) * money(item.quantity)),
        },
      });
    }

    await tx.orderStatusHistory.createMany({
      data: [
        {
          orderId: createdOrder.id,
          status: OrderStatus.PAYMENT_PENDING,
          note: useQpay ? "QPay төлбөр хүлээгдэж байна" : "Төлбөр төлөгдсөн",
          evidence: { contactEmail, otpChannel: "email" },
        },
      ],
    });

    return createdOrder;
  });

  appCache.forget?.(`customer:tracking:${userId}`);

  let payment = {
    status: "PENDING",
    provider: "qpay",
  };

  if (useQpay) {
    try {
      const qpayInvoice = await createQpayInvoice({
        orderId: order.id,
        amountMnt: totalMnt,
        description: `AmarGo захиалга ${order.id}`,
        customerCode: customer.phone,
      });

      await prisma.paymentInvoice.create({
        data: {
          tenantId: tenant.id,
          orderId: order.id,
          provider: "qpay",
          providerInvoiceId: qpayInvoice.providerInvoiceId,
          amountMnt: BigInt(totalMnt),
          status: PaymentStatus.PENDING,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          callbackPayload: {
            deliveryType: quote.deliveryType,
            deliveryTypeLabel: quote.deliveryTypeLabel,
            distanceKm: quote.distanceKm,
            weightKg: quote.weightKg,
            contactEmail,
            otpChannel: "email",
            senderInvoiceNo: qpayInvoice.senderInvoiceNo,
            qpay: qpayInvoice.raw,
          },
        },
      });

      payment = {
        status: "PENDING",
        provider: "qpay",
        mode: qpayInvoice.mode ?? "live",
        warning: qpayInvoice.warning ?? "",
        invoiceId: qpayInvoice.providerInvoiceId,
        qrText: qpayInvoice.qrText,
        qrImage: qpayInvoice.qrImage,
        shortUrl: qpayInvoice.shortUrl,
        urls: qpayInvoice.urls,
      };
    } catch (error) {
      await prisma.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.PAYMENT_FAILED },
      });
      await prisma.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: OrderStatus.PAYMENT_FAILED,
          note: "QPay invoice үүсгэхэд алдаа гарлаа",
          evidence: { message: error?.message, code: error?.code },
        },
      });
      throw error;
    }
  }

  return {
    success: true,
    message: useQpay ? "QPay invoice үүслээ. Төлбөр баталгаажмагц захиалга дэлгүүр рүү илгээгдэнэ." : "Хүсэлт амжилттай. Төлбөр баталгаажиж хүргэлтэд шилжлээ.",
    orderNo: order.id,
    quote,
    subtotalMnt,
    serviceFeeMnt,
    totalMnt,
    payment,
  };
}

export async function listCustomerStores(userId, input = {}) {
  // Intentionally no auth requirement here - browsing the market is public;
  // only checkout (createOrder) requires a logged-in customer.
  const search = String(input.search ?? "").trim();
  const page = Math.max(1, Number.parseInt(String(input.page ?? "1"), 10) || 1);
  const pageSize = Math.min(50, Math.max(4, Number.parseInt(String(input.pageSize ?? "50"), 10) || 50));
  const where = {
    isActive: true,
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            { branches: { some: { address: { contains: search, mode: "insensitive" } } } },
            { products: { some: { name: { contains: search, mode: "insensitive" } } } },
            { products: { some: { category: { name: { contains: search, mode: "insensitive" } } } } },
          ],
        }
      : {}),
  };

  const [total, stores] = await Promise.all([
    readPrisma.store.count({ where }),
    readPrisma.store.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        branches: { take: 1 },
        products: {
          where: { isActive: true },
          take: 50,
          include: {
            category: true,
            variants: { take: 1, include: { inventoryItems: true } },
            media: { take: 1, orderBy: { sortOrder: "asc" } },
          },
        },
        _count: {
          select: { products: { where: { isActive: true } }, orders: true },
        },
      },
    }),
  ]);

  const items = stores.map((store) => {
    const branch = store.branches[0];
    const categories = [...new Set([...(store.categories ?? []), ...store.products.map((product) => product.category?.name).filter(Boolean)])];
    return {
      id: store.id,
      name: store.name,
      description: store.description ?? "Хэрэглэгчдэд нээлттэй маркет",
      slug: store.slug,
      logoUrl: store.logoUrl ?? "",
      address: branch?.address ?? "Хаяг бүртгэгдээгүй",
      latitude: branch?.latitude ? Number(branch.latitude) : null,
      longitude: branch?.longitude ? Number(branch.longitude) : null,
      coverUrl: store.products[0]?.media[0]?.url ?? "",
      productCount: store._count.products,
      orderCount: store._count.orders,
      categories,
      products: store.products.map((product) => {
        const variant = product.variants[0];
        return {
          id: product.id,
          name: product.name,
          category: product.category?.name ?? "Бараа",
          priceMnt: variant?.priceMnt?.toString() ?? "0",
          weightGrams: variant?.weightGrams ?? 500,
          imageUrl: product.media[0]?.url ?? "",
          description: product.description ?? "",
          ...(variant?.inventoryItems?.length
            ? { stockCount: variant.inventoryItems.reduce((sum, item) => sum + item.quantity, 0) }
            : {}),
        };
      }),
    };
  });

  return {
    items,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

async function sendOrderPlacedEmail(order, quote) {
  const to = quote.contactEmail ?? order.customer?.email;
  if (!to) return;
  const items = order.items.map((item) => `- ${item.productName} x${item.quantity}`).join("\n");
  try {
    const sent = await sendMail({
      to,
      subject: "Таны захиалга амжилттай илгээгдлээ",
      text: [
        "Сайн байна уу,",
        "",
        `Таны захиалга амжилттай илгээгдэж, төлбөр баталгаажлаа. Дэлгүүр: ${order.store.name}`,
        items,
        `Нийт дүн: ${Number(order.totalMnt).toLocaleString("en-US")}₮`,
        "",
        "Захиалгын явцаа апп-ын «Миний захиалсан» хэсгээс шалгах боломжтой.",
        "",
        "AmarGo",
      ].join("\n"),
    });
    if (!sent) console.warn("order_placed_email_not_sent", { orderId: order.id });
  } catch (error) {
    console.warn("order_placed_email_failed", { orderId: order.id, message: error.message });
  }
}

export async function confirmQpayPayment(input = {}, { userId } = {}) {
  const providerInvoiceId = String(
    input.invoice_id
    ?? input.object_id
    ?? input.qpay_invoice_id
    ?? input.payment_invoice_id
    ?? "",
  ).trim();
  const senderInvoiceNo = String(input.sender_invoice_no ?? input.order_id ?? "").trim();

  if (!providerInvoiceId && !senderInvoiceNo) {
    throw createHttpError(400, "QPay invoice дугаар ирсэнгүй.");
  }

  const invoice = await prisma.paymentInvoice.findFirst({
    where: providerInvoiceId
      ? { provider: "qpay", providerInvoiceId }
      : { provider: "qpay", orderId: senderInvoiceNo },
    include: {
      order: {
        include: {
          store: true,
          customer: true,
          customerAddress: true,
          items: true,
        },
      },
    },
  });

  if (!invoice) {
    throw createHttpError(404, "QPay invoice бүртгэл олдсонгүй.", "NOT_FOUND");
  }

  if (userId !== undefined && (!userId || invoice.order?.customer?.userId !== userId)) {
    throw createHttpError(404, "QPay invoice бүртгэл олдсонгүй.", "NOT_FOUND");
  }

  if (invoice.status === PaymentStatus.PAID) {
    return {
      success: true,
      status: "PAID",
      orderNo: invoice.orderId,
      message: "Төлбөр өмнө нь баталгаажсан байна.",
    };
  }

  const paymentCheck = await checkQpayInvoice(invoice.providerInvoiceId);
  if (!paymentCheck.paid || paymentCheck.paidAmount < Number(invoice.amountMnt) || Number(invoice.amountMnt) <= 0) {
    return {
      success: false,
      status: "PENDING",
      orderNo: invoice.orderId,
      message: "QPay төлбөр хараахан баталгаажаагүй байна.",
    };
  }

  const quote = invoice.callbackPayload ?? {};
  const paidRow = paymentCheck.rows[0] ?? {};
  const providerTransactionId = String(paidRow.payment_id ?? paidRow.transaction_id ?? invoice.providerInvoiceId);
  const idempotencyKey = `qpay:${invoice.id}:${providerTransactionId}`;

  const firstConfirmation = await prisma.$transaction(async (tx) => {
    // QPay's callback and the app's own check can arrive together; only the
    // one that flips the invoice goes on, so the order is announced once.
    const claimed = await tx.paymentInvoice.updateMany({
      where: { id: invoice.id, status: { not: PaymentStatus.PAID } },
      data: {
        status: PaymentStatus.PAID,
        paidAt: new Date(),
        callbackPayload: {
          ...quote,
          callback: input,
          paymentCheck: paymentCheck.raw,
        },
      },
    });

    if (!claimed.count) return false;

    await tx.paymentTransaction.upsert({
      where: { idempotencyKey },
      update: {
        status: PaymentStatus.PAID,
        rawPayload: paymentCheck.raw,
      },
      create: {
        invoiceId: invoice.id,
        providerTransactionId,
        amountMnt: BigInt(Math.round(paymentCheck.paidAmount || Number(invoice.amountMnt))),
        status: PaymentStatus.PAID,
        idempotencyKey,
        rawPayload: paymentCheck.raw,
      },
    });

    await tx.order.update({
      where: { id: invoice.orderId },
      data: { status: OrderStatus.PAID },
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId: invoice.orderId,
        status: OrderStatus.PAID,
        note: "QPay төлбөр баталгаажлаа",
        evidence: {
          providerInvoiceId: invoice.providerInvoiceId,
          providerTransactionId,
        },
      },
    });
    return true;
  });

  appCache.forget?.(`customer:tracking:${invoice.order.customer.userId}`);
  if (firstConfirmation) {
    publishPaidOrder(invoice.order, quote, "QPay");
    // Not awaited: a slow mail provider must not hold up the payment response.
    void sendOrderPlacedEmail(invoice.order, quote);
  }

  return {
    success: true,
    status: "PAID",
    orderNo: invoice.orderId,
    message: "QPay төлбөр баталгаажлаа.",
  };
}

export async function getCurrentCustomerTracking(userId) {
  return appCache.remember(`customer:tracking:${userId || "default"}`, () => loadCurrentCustomerTracking(userId), 8_000);
}

export async function listCustomerOrderHistory(userId, { limit = 10 } = {}) {
  const customer = await findCustomerOrderHistory(userId, { limit: Math.min(20, Math.max(1, Number(limit) || 10)) });
  const orders = customer?.orders ?? [];
  const ratings = await orderRatings(prisma, orders.map((order) => order.id));

  return {
    items: orders.map((order) => {
      const latestHistory = order.statusHistory[order.statusHistory.length - 1];

      return {
        orderNo: order.id,
        storeName: order.store.name,
        district: order.customerAddress?.address ?? "Хаяг сонгогдоогүй байна",
        statusLabel: order.status,
        totalMnt: order.totalMnt.toString(),
        createdAt: order.createdAt.toISOString(),
        updatedAt: latestHistory?.createdAt?.toISOString() ?? order.updatedAt.toISOString(),
        statusNote: latestHistory?.note ?? "Захиалгын явц шинэчлэгдэж байна",
        canRate: order.deliveryAssignments.length > 0,
        rating: ratings.get(order.id) ?? null,
        items: order.items.map((item) => ({
          label: `${item.productName} x${item.quantity}`,
          amountMnt: item.totalMnt.toString(),
        })),
      };
    }),
  };
}

export async function findKnownAddress(userId, input = {}) {
  const point = { latitude: Number(input.latitude), longitude: Number(input.longitude) };
  if (!(Math.abs(point.latitude) <= 85) || !(Math.abs(point.longitude) <= 180)) {
    throw createHttpError(400, "Байршил буруу байна.");
  }
  const known = knownAddress(await findAddressesAround(userId, point, 120), { userId, ...point });
  // The customer's own words need no second opinion.
  if (known.own) return { ...known, nearby: [] };
  const { building, nearby } = await buildingsAround({ ...point, accuracy: Number(input.accuracy) });
  return { ...known, building: building || known.building, nearby };
}

export async function rateDelivery(userId, orderId, input = {}) {
  if (!userId) throw createHttpError(401, "Үнэлгээ өгөхийн тулд нэвтэрнэ үү.", "UNAUTHENTICATED");
  const score = Number(input.score);
  if (!Number.isInteger(score) || score < 1 || score > 5) throw createHttpError(400, "1-5 од сонгоно уу.");
  const comment = String(input.comment ?? "").trim().slice(0, 200);

  const order = await findDeliveredOrder(userId, orderId);
  if (!order) throw createHttpError(404, "Захиалга олдсонгүй.", "NOT_FOUND");
  const employeeId = order.deliveryAssignments[0]?.employeeId;
  if (!employeeId) throw createHttpError(409, "Захиалгаа хүлээж авсны дараа үнэлгээ өгнө үү.", "CONFLICT");

  await prisma.$transaction((tx) => saveCourierRating(tx, { order, employeeId, userId, score, comment }));
  return { rating: { score, comment } };
}

// The code of the latest courier arrival, while the order still waits for it.
function currentDropoffCode(order) {
  if (order.status !== OrderStatus.ARRIVING) return null;
  return order.statusHistory
    .map((item) => item.evidence?.dropoffOtp)
    .find((code) => otpMatches(code, order.deliveryOtpHash)) ?? null;
}

async function loadCurrentCustomerTracking(userId) {
  const customer = await findCustomerWithLatestOrder(userId);
  const order = customer?.orders[0];
  if (!order) return null;

  const assignment = order.deliveryAssignments[0];
  const courier = assignment?.employee;
  const trackingSteps = [
    { key: "confirmed", historyStatuses: [OrderStatus.PAID, OrderStatus.CONFIRMED], title: "Захиалга баталгаажсан" },
    { key: "prepared", historyStatuses: [OrderStatus.READY_FOR_PICKUP, OrderStatus.COURIER_ASSIGNED], title: "Бэлтгэж дууссан" },
    { key: "pickedUp", historyStatuses: [OrderStatus.PICKED_UP, OrderStatus.IN_TRANSIT], title: "Хүргэлтэнд гарсан" },
    { key: "delivered", historyStatuses: [OrderStatus.DELIVERED, OrderStatus.COMPLETED], title: "Захиалга дууссан" },
  ];

  return {
    orderNo: order.id,
    storeName: order.store.name,
    district: order.customerAddress?.address ?? "Хаяг сонгогдоогүй байна",
    statusLabel: publicOrderStatusLabel(order, assignment),
    items: order.items.map((item) => ({
      label: `${item.productName} x${item.quantity}`,
      amountMnt: item.totalMnt.toString(),
    })),
    totalMnt: order.totalMnt.toString(),
    timeline: trackingSteps.map((step) => {
      const history = order.statusHistory.find((item) => step.historyStatuses.includes(item.status));
      const state = publicTimelineState(order, assignment, step.key);
      return {
        state,
        icon: state === "done" ? "ok" : "[]",
        title: step.title,
        description: history?.note ?? (state === "active" ? "Одоогийн төлөв" : "Хүлээгдэж байна"),
        time: history ? formatTrackingTime(history.createdAt) : "",
      };
    }),
    courier: {
      name: courier?.user.fullName ?? "Курьер оноогдоогүй",
      rating: courier?.rating?.toString() ?? "-",
      vehicle: courier?.vehicleType ?? "-",
      plate: courier?.vehiclePlate ?? "-",
      etaText: assignment ? "Realtime байршил идэвхтэй" : "Хүргэлтийн ажилтан хүлээгдэж байна",
    },
    courierLocation: assignment ? customerCourierLocation(order, assignment) : null,
    secretCode: [],
    dropoffCode: currentDropoffCode(order),
    maskedPhone: maskPhone(customer?.phone),
  };
}

