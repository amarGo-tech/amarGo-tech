import { prisma } from "@deliverhub/server-platform/database/prisma";

// An order counts as placed only once it is paid for.
const placedOrders = { status: { notIn: ["DRAFT", "PAYMENT_PENDING", "PAYMENT_FAILED"] } };
const deliveredAssignment = { where: { status: "DELIVERED", employeeId: { not: null } }, take: 1, orderBy: { deliveredAt: "desc" } };

export async function findCustomerWithLatestOrder(userId) {
  return prisma.customer.findUnique({
    where: { userId },
    include: {
      orders: {
        where: placedOrders,
        take: 1,
        orderBy: { createdAt: "desc" },
        include: {
          store: true,
          branch: true,
          customerAddress: true,
          items: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
          deliveryAssignments: {
            take: 1,
            orderBy: { createdAt: "desc" },
            include: {
              employee: {
                include: { user: true },
              },
            },
          },
        },
      },
    },
  });
}

export async function findCustomerOrderHistory(userId, { limit = 10 } = {}) {
  return prisma.customer.findUnique({
    where: { userId },
    include: {
      orders: {
        where: placedOrders,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          store: true,
          customerAddress: true,
          items: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
          deliveryAssignments: deliveredAssignment,
        },
      },
    },
  });
}

// Where customers were, and what they wrote, when they ordered around this point.
export async function findAddressesAround(userId, { latitude, longitude }, metres) {
  const lat = metres / 111_195;
  const lng = lat / Math.cos(latitude * Math.PI / 180);
  const where = {
    latitude: { gte: latitude - lat, lte: latitude + lat },
    longitude: { gte: longitude - lng, lte: longitude + lng },
  };
  const query = {
    orderBy: { id: "desc" },
    select: { address: true, latitude: true, longitude: true, customer: { select: { userId: true } } },
  };
  const [own, others] = await Promise.all([
    prisma.customerAddress.findMany({ ...query, where: { ...where, customer: { userId } }, take: 20 }),
    prisma.customerAddress.findMany({ ...query, where: { ...where, customer: { userId: { not: userId } } }, take: 200 }),
  ]);
  return [...own, ...others].map(({ customer, ...row }) => ({ ...row, userId: customer.userId }));
}

export async function findDeliveredOrder(userId, orderId) {
  return prisma.order.findFirst({
    where: { id: orderId, customer: { userId } },
    include: { store: true, deliveryAssignments: deliveredAssignment },
  });
}
