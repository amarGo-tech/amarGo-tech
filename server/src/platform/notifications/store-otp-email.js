import { isGmailAddress, normalizeGmailAddress } from "../auth/credentials.js";

// Where a store's pickup codes go: the address saved in its settings, otherwise
// the owner's Gmail login.
export async function findStoreOtpEmail(db, store) {
  if (store.otpEmail) return store.otpEmail;
  const owner = await db.tenantMember.findFirst({
    where: { tenantId: store.tenantId, role: "STORE_ADMIN" },
    include: { user: { select: { email: true } } },
  });
  const email = normalizeGmailAddress(owner?.user?.email ?? "");
  return isGmailAddress(email) ? email : null;
}
