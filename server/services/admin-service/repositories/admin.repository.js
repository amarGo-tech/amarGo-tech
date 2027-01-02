import { prisma } from "@deliverhub/server-platform/database/prisma";
import { hashPassword, normalizeGmailAddress, normalizePhone } from "@deliverhub/server-platform/auth/credentials";
import { ratingTotals } from "@deliverhub/server-platform/ratings/courier-ratings";
import { realPayment } from "@deliverhub/server-platform/wallets/wallets";

const employeeRoleCodes = ["PLATFORM_ADMIN", "SHOP_ADMIN", "STORE_ADMIN", "DELIVERY_EMPLOYEE"];
const storePlanCode = "store-monthly-50000";
const storePlanAmountMnt = 50_000;

function httpError(statusCode, message, code = "VALIDATION_ERROR") {
  return Object.assign(new Error(message), { statusCode, code });
}

function slugify(value) {
  return (
    String(value ?? "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "store"
  );
}

// Month boundaries follow Ulaanbaatar time (UTC+8).
const utcOffsetMs = 8 * 60 * 60 * 1000;

function startOfMonth(now = new Date(), monthsLater = 0) {
  const local = new Date(now.getTime() + utcOffsetMs);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + monthsLater, 1) - utcOffsetMs);
}

export async function getAdminDashboardStats() {
  const [activeDeliveries, pendingPickups, tenants, paidSubscriptions] = await Promise.all([
    prisma.deliveryAssignment.count({
      where: { status: { in: ["ACCEPTED", "PICKUP_VERIFICATION", "PICKED_UP", "IN_TRANSIT"] } },
    }),
    prisma.deliveryAssignment.count({
      where: { status: { in: ["OFFERED", "ARRIVING_PICKUP"] } },
    }),
    prisma.tenant.count(),
    // Admin grants use a free plan, so a priced plan means a QPay payment.
    prisma.subscription.findMany({
      where: { plan: { monthlyPriceMnt: { gt: 0 } } },
      select: { createdAt: true, plan: { select: { monthlyPriceMnt: true } } },
    }),
  ]);
  const monthStart = startOfMonth();
  const total = (rows) => rows.reduce((sum, row) => sum + row.plan.monthlyPriceMnt, 0n);

  return {
    activeDeliveries,
    pendingPickups,
    tenants,
    subscriptionRevenueMnt: total(paidSubscriptions),
    subscriptionMonthMnt: total(paidSubscriptions.filter((row) => row.createdAt >= monthStart)),
    subscriptionPayments: paidSubscriptions.length,
  };
}

// What customers paid for their orders: in total, and in each of the last six months.
export async function getOrderSales(now = new Date()) {
  const starts = [-5, -4, -3, -2, -1, 0, 1].map((shift) => startOfMonth(now, shift));
  const [total, recent] = await Promise.all([
    prisma.paymentInvoice.aggregate({ where: realPayment, _sum: { amountMnt: true } }),
    prisma.paymentInvoice.findMany({
      where: { ...realPayment, paidAt: { gte: starts[0] } },
      select: { amountMnt: true, paidAt: true },
    }),
  ]);

  return {
    totalMnt: total._sum.amountMnt ?? 0n,
    months: starts.slice(0, -1).map((start, index) => ({
      month: new Date(start.getTime() + utcOffsetMs).getUTCMonth() + 1,
      amountMnt: recent
        .filter(({ paidAt }) => paidAt >= start && paidAt < starts[index + 1])
        .reduce((sum, invoice) => sum + invoice.amountMnt, 0n),
    })),
  };
}

export async function getPlatformRatings() {
  return ratingTotals(prisma);
}

export async function listRecentDeliveryAssignments({ limit = 8 } = {}) {
  return prisma.deliveryAssignment.findMany({
    take: limit,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      order: {
        select: {
          store: { select: { name: true } },
        },
      },
    },
  });
}

export async function listPlatformStores({ limit = 200 } = {}) {
  return prisma.store.findMany({
    take: limit,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      isActive: true,
      createdAt: true,
      tenant: {
        select: {
          id: true,
          name: true,
          status: true,
          subscriptions: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              status: true,
              startsAt: true,
              endsAt: true,
              plan: { select: { name: true, monthlyPriceMnt: true } },
            },
          },
        },
      },
      branches: { take: 1, select: { address: true } },
      _count: { select: { products: true, orders: true } },
    },
  });
}

export async function listPlatformEmployees({ limit = 300 } = {}) {
  return prisma.user.findMany({
    take: limit,
    orderBy: { createdAt: "desc" },
    where: {
      userRoles: {
        some: { role: { code: { in: employeeRoleCodes } } },
      },
    },
    select: {
      id: true,
      email: true,
      phone: true,
      fullName: true,
      status: true,
      createdAt: true,
      userRoles: {
        select: { role: { select: { code: true, name: true } } },
      },
      tenantMemberships: {
        select: { role: true, tenant: { select: { name: true } } },
      },
      deliveryEmployee: {
        select: {
          vehicleType: true,
          vehiclePlate: true,
          online: true,
          rating: true,
          verificationStatus: true,
        },
      },
    },
  });
}

// ---------------------------------------------------------------- stores CRUD

// Free access given by an admin. It is not a payment and adds no revenue.
async function ensureGrantPlan(tx) {
  return tx.subscriptionPlan.upsert({
    where: { code: "store-admin-grant" },
    update: {},
    create: { code: "store-admin-grant", name: "Админ эрх", monthlyPriceMnt: 0n, features: {} },
  });
}

async function ensureStorePlan(tx = prisma) {
  const existing = await tx.subscriptionPlan.findUnique({ where: { code: storePlanCode } });
  if (existing) return existing;
  return tx.subscriptionPlan.create({
    data: {
      code: storePlanCode,
      name: "Store monthly",
      monthlyPriceMnt: BigInt(storePlanAmountMnt),
      maxStoreUsers: 5,
      maxCouriers: 10,
      maxMonthlyOrders: 500,
      features: { dashboard: true, orders: true, products: true, delivery: true },
    },
  });
}

export async function createPlatformStore(payload = {}) {
  const name = String(payload.name ?? "").trim();
  if (!name) throw httpError(400, "Дэлгүүрийн нэрээ оруулна уу.");
  const description = String(payload.description ?? "").trim() || null;
  const months = Math.min(60, Math.max(0, Number(payload.subscriptionMonths ?? 6) || 0));

  const ownerName = String(payload.ownerName ?? "").trim();
  const ownerLoginRaw = String(payload.ownerEmail ?? payload.ownerPhone ?? "").trim();
  const ownerPassword = String(payload.ownerPassword ?? "");
  const wantsOwner = Boolean(ownerName && ownerLoginRaw && ownerPassword);

  const suffix = Date.now().toString(36);
  const slug = `${slugify(name)}-${suffix}`;

  return prisma.$transaction(async (tx) => {
    const plan = months > 0 ? await ensureStorePlan(tx) : null;

    const tenant = await tx.tenant.create({
      data: { name, slug, status: months > 0 ? "ACTIVE" : "TRIALING" },
    });
    const store = await tx.store.create({
      data: { tenantId: tenant.id, name, slug, description },
      select: { id: true, name: true },
    });

    if (plan) {
      const now = new Date();
      const endsAt = new Date(now);
      endsAt.setMonth(endsAt.getMonth() + months);
      await tx.subscription.create({
        data: { tenantId: tenant.id, planId: plan.id, status: "ACTIVE", startsAt: now, endsAt },
      });
    }

    if (wantsOwner) {
      const isEmail = ownerLoginRaw.includes("@");
      const login = isEmail ? normalizeGmailAddress(ownerLoginRaw) : normalizePhone(ownerLoginRaw);
      const clash = await tx.user.findFirst({
        where: isEmail ? { email: login } : { phone: login },
        select: { id: true },
      });
      if (clash) throw httpError(409, "Энэ нэвтрэх ID бүртгэлтэй байна.", "CONFLICT");
      const role = await tx.role.upsert({
        where: { code: "STORE_ADMIN" },
        update: {},
        create: { code: "STORE_ADMIN", name: "Store admin" },
      });
      const user = await tx.user.create({
        data: {
          fullName: ownerName,
          email: isEmail ? login : null,
          phone: isEmail ? normalizePhone(payload.ownerPhone ?? "") || null : login,
          passwordHash: hashPassword(ownerPassword),
          tenantMemberships: { create: { tenantId: tenant.id, role: "STORE_ADMIN", isOwner: true } },
        },
      });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id, tenantId: tenant.id } });
    }

    return { id: store.id, name: store.name, tenantId: tenant.id };
  });
}

export async function updatePlatformStore(storeId, { name, description, isActive }) {
  return prisma.store.update({
    where: { id: storeId },
    data: {
      ...(name?.trim() ? { name: name.trim() } : {}),
      ...(description !== undefined ? { description: String(description).trim() || null } : {}),
      ...(typeof isActive === "boolean" ? { isActive } : {}),
    },
    select: { id: true },
  });
}

export async function deactivatePlatformStore(storeId) {
  return prisma.store.update({
    where: { id: storeId },
    data: { isActive: false },
    select: { id: true },
  });
}

export async function deletePlatformStore(storeId) {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { tenantId: true } });
  if (!store) throw httpError(404, "Дэлгүүр олдсонгүй.", "NOT_FOUND");
  // Cascades wipe stores/branches/products/subscriptions for the tenant.
  await prisma.tenant.delete({ where: { id: store.tenantId } });
  return { id: storeId };
}

export async function activateAllStoreSubscriptions({ days, months } = {}) {
  const now = new Date();
  let endsAt;
  let label;
  if (Number(days) > 0) {
    const step = Math.min(3650, Math.max(1, Number(days)));
    endsAt = new Date(now.getTime() + step * 24 * 60 * 60 * 1000);
    label = `${step} days`;
  } else {
    const step = Math.min(120, Math.max(1, Number(months) || 6));
    endsAt = new Date(now);
    endsAt.setMonth(endsAt.getMonth() + step);
    label = `${step} months`;
  }

  const tenants = await prisma.tenant.findMany({
    where: { stores: { some: {} } },
    select: { id: true },
  });

  let activated = 0;
  await prisma.$transaction(async (tx) => {
    const plan = await ensureGrantPlan(tx);
    for (const tenant of tenants) {
      await tx.tenant.update({ where: { id: tenant.id }, data: { status: "ACTIVE" } });
      await tx.subscription.create({
        data: { tenantId: tenant.id, planId: plan.id, status: "ACTIVE", startsAt: now, endsAt },
      });
      activated += 1;
    }
  });

  return { activated, endsAt: endsAt.toISOString(), duration: label };
}

export async function extendPlatformStoreSubscription(storeId, months = 1) {
  const step = Math.min(60, Math.max(1, Number(months) || 1));
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { tenantId: true } });
  if (!store) throw httpError(404, "Дэлгүүр олдсонгүй.", "NOT_FOUND");

  return prisma.$transaction(async (tx) => {
    const plan = await ensureGrantPlan(tx);
    const current = await tx.subscription.findFirst({
      where: { tenantId: store.tenantId },
      orderBy: { createdAt: "desc" },
    });
    const now = new Date();
    const base = current?.endsAt && current.endsAt > now ? new Date(current.endsAt) : now;
    const endsAt = new Date(base);
    endsAt.setMonth(endsAt.getMonth() + step);

    await tx.tenant.update({ where: { id: store.tenantId }, data: { status: "ACTIVE" } });
    await tx.subscription.create({
      data: { tenantId: store.tenantId, planId: plan.id, status: "ACTIVE", startsAt: now, endsAt },
    });
    return { storeId, endsAt: endsAt.toISOString() };
  });
}

// ------------------------------------------------------------- employees CRUD

export async function createPlatformEmployee(payload = {}) {
  const fullName = String(payload.fullName ?? "").trim();
  if (!fullName) throw httpError(400, "Ажилтны нэрээ оруулна уу.");
  const roleCode = employeeRoleCodes.includes(payload.roleCode) ? payload.roleCode : "DELIVERY_EMPLOYEE";
  const password = String(payload.password ?? "");
  if (password.length < 8) throw httpError(400, "Нууц үг 8+ тэмдэгттэй байх ёстой.");

  const emailRaw = String(payload.email ?? "").trim();
  const phoneRaw = String(payload.phone ?? "").trim();
  const email = emailRaw ? normalizeGmailAddress(emailRaw) : null;
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (!email && !phone) throw httpError(400, "Имэйл эсвэл утасны дугаар оруулна уу.");

  return prisma.$transaction(async (tx) => {
    const clash = await tx.user.findFirst({
      where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
      select: { id: true },
    });
    if (clash) throw httpError(409, "Энэ хэрэглэгч бүртгэлтэй байна.", "CONFLICT");

    const role = await tx.role.upsert({
      where: { code: roleCode },
      update: {},
      create: { code: roleCode, name: roleCode },
    });
    const user = await tx.user.create({
      data: { fullName, email, phone, passwordHash: hashPassword(password), status: "ACTIVE" },
    });
    await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });

    if (roleCode === "DELIVERY_EMPLOYEE") {
      const tenant = await tx.tenant.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
      if (tenant) {
        await tx.deliveryEmployee.create({
          data: {
            userId: user.id,
            tenantId: tenant.id,
            vehicleType: String(payload.vehicleType ?? "WALK"),
            vehiclePlate: String(payload.vehiclePlate ?? "").trim() || null,
          },
        });
      }
    }

    return { id: user.id, fullName: user.fullName };
  });
}

export async function updatePlatformEmployee(userId, payload = {}) {
  const { fullName, status, phone, email, vehicleType, vehiclePlate } = payload;

  await prisma.user.update({
    where: { id: userId },
    data: {
      ...(fullName?.trim() ? { fullName: fullName.trim() } : {}),
      ...(status ? { status } : {}),
      ...(phone !== undefined ? { phone: String(phone).trim() ? normalizePhone(phone) : null } : {}),
      ...(email !== undefined ? { email: String(email).trim() ? normalizeGmailAddress(email) : null } : {}),
    },
    select: { id: true },
  });

  if (vehicleType !== undefined || vehiclePlate !== undefined) {
    await prisma.deliveryEmployee
      .update({
        where: { userId },
        data: {
          ...(vehicleType !== undefined ? { vehicleType: String(vehicleType) } : {}),
          ...(vehiclePlate !== undefined ? { vehiclePlate: String(vehiclePlate).trim() || null } : {}),
        },
      })
      .catch(() => null);
  }

  return { id: userId };
}

// The same account may also be a customer or a store admin. In that case only
// the courier role is removed.
async function removeCourierRoleOnly(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { customer: true, tenantMemberships: true },
  });
  if (!user?.customer && !user?.tenantMemberships.some((membership) => membership.role === "STORE_ADMIN")) return false;

  await prisma.$transaction([
    prisma.deliveryEmployee.deleteMany({ where: { userId } }),
    prisma.userRole.deleteMany({ where: { userId, role: { code: "DELIVERY_EMPLOYEE" } } }),
    prisma.tenantMember.deleteMany({ where: { userId, role: "DELIVERY_EMPLOYEE" } }),
  ]);
  return true;
}

export async function deactivatePlatformEmployee(userId) {
  if (await removeCourierRoleOnly(userId)) return { id: userId };
  return prisma.user.update({
    where: { id: userId },
    data: { status: "DELETED" },
    select: { id: true },
  });
}

export async function deletePlatformEmployee(userId) {
  if (!(await removeCourierRoleOnly(userId))) await prisma.user.delete({ where: { id: userId } });
  return { id: userId };
}
