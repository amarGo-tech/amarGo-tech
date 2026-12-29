import { verifyPassword } from "./credentials.js";

// One person has one account (unique Gmail and phone) that can hold several
// roles: customer, store admin, courier, platform admin. Each app checks its
// own role at login.
function conflict(message) {
  return Object.assign(new Error(message), { statusCode: 409, code: "CONFLICT" });
}

/**
 * Returns the existing account that a new role should be added to, or null when
 * the Gmail and phone are both unused. Adding a role needs that account's
 * password, so nobody can claim another person's Gmail or phone.
 */
export async function findAccountForNewRole(prisma, { email, phone, password }) {
  const filters = [email ? { email } : null, phone ? { phone } : null].filter(Boolean);
  const matches = await prisma.user.findMany({
    where: { OR: filters },
    include: { userRoles: { include: { role: true } }, tenantMemberships: true, customer: true, deliveryEmployee: true, identityProfile: true },
  });

  if (!matches.length) return null;
  if (matches.length > 1) throw conflict("Gmail болон утас тань өөр өөр бүртгэлд харьяалагдаж байна.");

  const [user] = matches;
  if (email && user.email && user.email !== email) throw conflict("Энэ утасны дугаар өөр Gmail-тэй бүртгэлд ашиглагдсан байна.");
  if (user.status && user.status !== "ACTIVE") throw conflict("Энэ бүртгэл идэвхгүй байна.");
  if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    throw conflict("Энэ Gmail эсвэл утас бүртгэлтэй байна. Шинэ эрх нэмэхийн тулд тэр бүртгэлийнхээ нууц үгийг оруулна уу.");
  }
  return user;
}

// Contact fields the existing account does not have yet.
export function missingContact(user, { email, phone }) {
  return { ...(!user.email && email ? { email } : {}), ...(!user.phone && phone ? { phone } : {}) };
}
