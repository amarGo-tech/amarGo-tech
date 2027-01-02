import { activeAssignmentStatuses } from "../dispatch/open-assignments.js";
import { notificationFor } from "../notifications/notification-center.js";
import { readBankAccount } from "./bank-account.js";

// Who gets what of a paid order: the store the price of its goods, the courier
// the delivery fee, and the platform the service fee.
//
// Customers pay into the platform's own QPay account, and QPay cannot send money
// out. So a wallet is what the platform owes its owner, and a withdrawal is a
// request that an admin transfers at the bank and then marks as done.
//
// A wallet has a kind ("courier" or "store") and an owner: the id of the delivery
// employee, or the tenant id of the store.

// Early versions also recorded pretend payments, which never brought in money.
export const realPayment = {
  provider: "qpay",
  status: "PAID",
  NOT: [{ providerInvoiceId: { startsWith: "DEMO-QPAY-" } }, { providerInvoiceId: { startsWith: "local-" } }],
};
const paidOrder = { paymentInvoices: { some: realPayment } };
const finishedOrders = ["DELIVERED", "CUSTOMER_CONFIRMED", "COMPLETED"];
// Paid for and not delivered yet: only these may be prepared or sent to a courier.
export const openOrders = [
  "PAID", "CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "COURIER_ASSIGNED", "COURIER_ARRIVING",
  "PICKUP_VERIFICATION", "PICKED_UP", "IN_TRANSIT", "ARRIVING",
];
const historySize = 50;

// Withdrawals are rows of the audit log: the action tells how far one has come,
// the metadata holds the amount and the bank account.
const payoutTypes = { courier: "COURIER_PAYOUT", store: "STORE_PAYOUT" };
const payoutStatuses = { "payout.requested": "requested", "payout.paid": "paid", "payout.rejected": "rejected" };

function httpError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

const money = (amountMnt) => `₮${amountMnt.toLocaleString("mn-MN")}`;

// One request at a time works on a wallet, so the same money is never credited
// or taken out twice.
function withLockedWallet(client, kind, ownerId, work) {
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${kind}-wallet-${ownerId}`}))`;
    return work(tx);
  }, { timeout: 15_000 });
}

// Also credits the finished deliveries that are not in the wallet yet, once per order.
async function courierIncome(tx, employeeId) {
  const wallet = await tx.courierWallet.upsert({ where: { employeeId }, update: {}, create: { employeeId } });
  const finished = await tx.deliveryAssignment.findMany({
    where: {
      employeeId,
      status: "DELIVERED",
      order: { ...paidOrder, deliveryFeeMnt: { gt: 0 }, deliveryAssignments: { none: { walletTransactions: { some: {} } } } },
    },
    distinct: ["orderId"],
    select: { id: true, deliveredAt: true, order: { select: { deliveryFeeMnt: true, store: { select: { name: true } } } } },
  });
  if (finished.length) {
    await tx.walletTransaction.createMany({
      data: finished.map(({ id, deliveredAt, order }) => ({
        walletId: wallet.id,
        assignmentId: id,
        amountMnt: order.deliveryFeeMnt,
        status: "AVAILABLE",
        note: order.store.name,
        createdAt: deliveredAt ?? new Date(),
      })),
    });
  }

  const credits = { walletId: wallet.id, status: "AVAILABLE" };
  const { _sum } = await tx.walletTransaction.aggregate({ where: credits, _sum: { amountMnt: true } });
  const latest = await tx.walletTransaction.findMany({ where: credits, orderBy: { createdAt: "desc" }, take: historySize });
  const underway = await tx.deliveryAssignment.findMany({
    where: { employeeId, status: { in: activeAssignmentStatuses }, order: paidOrder },
    select: { order: { select: { deliveryFeeMnt: true } } },
  });
  return {
    earnedMnt: Number(_sum.amountMnt ?? 0),
    pendingMnt: underway.reduce((sum, { order }) => sum + Number(order.deliveryFeeMnt), 0),
    income: latest.map(({ id, note, amountMnt, createdAt }) => ({ id, title: note, amountMnt: Number(amountMnt), at: createdAt })),
  };
}

async function storeIncome(tx, tenantId) {
  const goodsMnt = async (statuses) => {
    const where = { tenantId, status: { in: statuses }, ...paidOrder };
    const { _sum } = await tx.order.aggregate({ where, _sum: { subtotalMnt: true } });
    return Number(_sum.subtotalMnt ?? 0);
  };
  const latest = await tx.order.findMany({
    where: { tenantId, status: { in: finishedOrders }, ...paidOrder },
    orderBy: { createdAt: "desc" },
    take: historySize,
    select: { id: true, subtotalMnt: true, createdAt: true },
  });
  return {
    earnedMnt: await goodsMnt(finishedOrders),
    pendingMnt: await goodsMnt(openOrders),
    income: latest.map(({ id, subtotalMnt, createdAt }) => ({
      id, title: `Захиалга #${id.slice(-6)}`, amountMnt: Number(subtotalMnt), at: createdAt,
    })),
  };
}

function payoutView({ id, action, entityType, createdAt, metadata }) {
  const kind = entityType === payoutTypes.courier ? "courier" : "store";
  const { amountMnt, bankName, accountNo, accountName, name, phone, reason = "", reviewedAt = null } = metadata;
  return { id, kind, status: payoutStatuses[action], requestedAt: createdAt, amountMnt, bankName, accountNo, accountName, name, phone, reason, reviewedAt };
}

async function readWallet(tx, kind, ownerId) {
  const { earnedMnt, pendingMnt, income } = await (kind === "courier" ? courierIncome : storeIncome)(tx, ownerId);
  const rows = await tx.auditLog.findMany({
    where: { entityType: payoutTypes[kind], entityId: ownerId },
    orderBy: { createdAt: "desc" },
  });
  const payouts = rows.map(payoutView);
  const sumOf = (wanted) => payouts.reduce((sum, { status, amountMnt }) => sum + (status === wanted ? amountMnt : 0), 0);
  const requestedMnt = sumOf("requested");
  const paidOutMnt = sumOf("paid");
  const balanceMnt = earnedMnt - requestedMnt - paidOutMnt;
  if (kind === "courier") await tx.courierWallet.update({ where: { employeeId: ownerId }, data: { balanceMnt } });

  const [last] = payouts;
  return {
    balanceMnt,
    pendingMnt,
    requestedMnt,
    paidOutMnt,
    earnedMnt,
    // Fills in the form the next time.
    account: last ? { bankName: last.bankName, accountNo: last.accountNo, accountName: last.accountName } : null,
    history: [
      ...income.map((entry) => ({ ...entry, type: "income" })),
      ...payouts.map(({ id, status, requestedAt, amountMnt, bankName, accountNo, reason }) => ({
        id, type: "payout", title: `${bankName} •••${accountNo.slice(-4)}`, amountMnt, at: requestedAt, status, reason,
      })),
    ].sort((left, right) => right.at - left.at).slice(0, historySize),
  };
}

export function getWallet(client, kind, ownerId) {
  return withLockedWallet(client, kind, ownerId, (tx) => readWallet(tx, kind, ownerId));
}

export async function requestPayout(client, { kind, ownerId, tenantId, userId, name, phone }, input = {}) {
  const account = readBankAccount(input);
  const amountMnt = Number(input.amountMnt);
  if (!Number.isSafeInteger(amountMnt) || amountMnt <= 0) {
    throw httpError(400, "VALIDATION_ERROR", "Татах дүнгээ зөв оруулна уу.");
  }

  return withLockedWallet(client, kind, ownerId, async (tx) => {
    const { balanceMnt, requestedMnt } = await readWallet(tx, kind, ownerId);
    if (requestedMnt) {
      throw httpError(409, "PAYOUT_OPEN", "Өмнөх хүсэлтийг шилжүүлж дуустал түр хүлээнэ үү.");
    }
    if (amountMnt > balanceMnt) {
      throw httpError(409, "BALANCE_TOO_LOW", `Үлдэгдэл хүрэлцэхгүй байна. Татах боломжтой дүн: ${money(balanceMnt)}.`);
    }

    await tx.auditLog.create({
      data: {
        tenantId,
        actorId: userId,
        action: "payout.requested",
        entityType: payoutTypes[kind],
        entityId: ownerId,
        metadata: { ...account, amountMnt, name, phone },
      },
    });
    await tx.notification.create({
      data: notificationFor("admin", { title: "Мөнгө татах хүсэлт", body: `${name}: ${money(amountMnt)} · ${account.bankName}` }),
    });
    return readWallet(tx, kind, ownerId);
  });
}

// What an admin needs for the transfers, and how the customers' money is divided.
export async function payoutOverview(client) {
  const entityType = { in: Object.values(payoutTypes) };
  const [open, done, paidOut, orders] = await Promise.all([
    client.auditLog.findMany({ where: { entityType, action: "payout.requested" }, orderBy: { createdAt: "asc" } }),
    client.auditLog.findMany({
      where: { entityType, action: { in: ["payout.paid", "payout.rejected"] } },
      orderBy: { createdAt: "desc" },
      take: historySize,
    }),
    client.$queryRaw`
      SELECT "entityType", SUM((metadata->>'amountMnt')::bigint)::bigint AS "amountMnt"
      FROM audit_logs
      WHERE "entityType" IN (${payoutTypes.courier}, ${payoutTypes.store}) AND action = 'payout.paid'
      GROUP BY "entityType"`,
    client.order.aggregate({
      where: { status: { in: [...openOrders, ...finishedOrders] }, ...paidOrder },
      _sum: { subtotalMnt: true, deliveryFeeMnt: true, serviceFeeMnt: true },
    }),
  ]);
  const share = (kind, totalMnt) => ({
    totalMnt: Number(totalMnt ?? 0),
    paidOutMnt: Number(paidOut.find((row) => row.entityType === payoutTypes[kind])?.amountMnt ?? 0),
  });
  return {
    open: open.map(payoutView),
    done: done.map(payoutView),
    stores: share("store", orders._sum.subtotalMnt),
    couriers: share("courier", orders._sum.deliveryFeeMnt),
    platformMnt: Number(orders._sum.serviceFeeMnt ?? 0),
  };
}

// Transferred at the bank, or turned down: then the money is in the wallet again.
export async function finishPayout(client, payoutId, input = {}, adminId) {
  const paid = input.paid === true;
  const reason = paid ? "" : String(input.reason ?? "").trim().slice(0, 200);
  if (!paid && !reason) throw httpError(400, "VALIDATION_ERROR", "Татгалзсан шалтгаанаа бичнэ үү.");

  const row = await client.auditLog.findFirst({ where: { id: payoutId, entityType: { in: Object.values(payoutTypes) } } });
  if (!row) throw httpError(404, "NOT_FOUND", "Хүсэлт олдсонгүй.");
  const { kind, amountMnt, bankName, accountNo } = payoutView(row);

  await withLockedWallet(client, kind, row.entityId, async (tx) => {
    const { count } = await tx.auditLog.updateMany({
      where: { id: payoutId, action: "payout.requested" },
      data: {
        action: paid ? "payout.paid" : "payout.rejected",
        metadata: { ...row.metadata, reason, reviewedAt: new Date().toISOString(), reviewedBy: adminId },
      },
    });
    if (!count) throw httpError(409, "PAYOUT_DONE", "Энэ хүсэлтийг аль хэдийн шийдсэн байна.");

    // The courier's account may have been deleted in the meantime.
    if (kind === "courier" && await tx.courierWallet.count({ where: { employeeId: row.entityId } })) {
      await readWallet(tx, kind, row.entityId);
    }
    await tx.notification.create({
      data: notificationFor(kind, {
        ...(kind === "store" ? { tenantId: row.entityId } : { userId: row.actorId }),
        ...(paid
          ? { title: "Мөнгө данс руу шилжлээ", body: `${money(amountMnt)} · ${bankName} •••${accountNo.slice(-4)}` }
          : { title: "Мөнгө татах хүсэлт татгалзагдлаа", body: `${reason} · ${money(amountMnt)} хэтэвчинд буцаж орлоо.` }),
      }),
    });
  });
}
