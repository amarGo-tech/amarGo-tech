// Accepted deliveries that are not finished yet.
export const activeAssignmentStatuses = [
  "ACCEPTED",
  "ARRIVING_PICKUP",
  "PICKUP_VERIFICATION",
  "PICKED_UP",
  "IN_TRANSIT",
  "ARRIVING_DROPOFF",
];

export const closedAssignmentStatuses = ["CANCELLED", "REJECTED", "FAILED"];

const offerWindowMs = 2 * 60 * 60 * 1000;

// A courier has one delivery at a time, however long ago it was accepted. An
// unanswered offer only counts while it is recent, so a lost one cannot keep
// the courier out of work.
export function busyCourierWhere() {
  return {
    OR: [
      { status: { in: activeAssignmentStatuses } },
      { status: "OFFERED", createdAt: { gte: new Date(Date.now() - offerWindowMs) } },
    ],
  };
}
