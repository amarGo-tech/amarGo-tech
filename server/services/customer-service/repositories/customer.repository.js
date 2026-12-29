import { prisma } from "@deliverhub/server-platform/database/prisma";

// An order counts as placed only once it is paid for.
const placedOrders = { status: { notIn: ["DRAFT", "PAYMENT_PENDING", "PAYMENT_FAILED"] } };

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
        },
      },
    },
  });
}
