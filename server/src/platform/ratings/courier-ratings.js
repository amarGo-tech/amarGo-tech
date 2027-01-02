import { Prisma } from "@prisma/client";

// Ratings that customers give to a finished delivery. Each one is a row of the
// audit log whose id comes from the order, so an order counts only once and a
// customer who changes their mind replaces the earlier rating.
const ratingType = "COURIER_RATING";
const ratingId = (orderId) => `courier-rating-${orderId}`;

export async function saveCourierRating(client, { order, employeeId, userId, score, comment }) {
  const metadata = { orderId: order.id, storeName: order.store.name, score, comment };
  await client.auditLog.upsert({
    where: { id: ratingId(order.id) },
    update: { metadata },
    create: {
      id: ratingId(order.id),
      tenantId: order.tenantId,
      actorId: userId,
      action: "delivery.rated",
      entityType: ratingType,
      entityId: employeeId,
      metadata,
    },
  });
  const { average } = await ratingTotals(client, employeeId);
  await client.deliveryEmployee.update({ where: { id: employeeId }, data: { rating: average } });
}

// Without a courier: the average of the whole platform. No ratings means 0.
export async function ratingTotals(client, employeeId) {
  const ofCourier = employeeId ? Prisma.sql`AND "entityId" = ${employeeId}` : Prisma.empty;
  const [totals] = await client.$queryRaw`
    SELECT COUNT(*)::int AS count, COALESCE(AVG((metadata->>'score')::int), 0)::float8 AS average
    FROM audit_logs WHERE "entityType" = ${ratingType} ${ofCourier}`;
  return totals;
}

export async function courierRatings(client, employeeId) {
  const [totals, latest] = await Promise.all([
    ratingTotals(client, employeeId),
    client.auditLog.findMany({
      where: { entityType: ratingType, entityId: employeeId },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);
  return {
    ...totals,
    latest: latest.map(({ id, createdAt, metadata }) => ({
      id,
      createdAt,
      storeName: metadata.storeName,
      score: metadata.score,
      comment: metadata.comment,
    })),
  };
}

export async function orderRatings(client, orderIds) {
  const rows = await client.auditLog.findMany({ where: { id: { in: orderIds.map(ratingId) } } });
  return new Map(rows.map(({ metadata }) => [metadata.orderId, { score: metadata.score, comment: metadata.comment }]));
}
