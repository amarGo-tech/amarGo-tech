import { validateGmailAddress } from "@deliverhub/server-platform/auth/credentials";
import { prisma } from "@deliverhub/server-platform/database/prisma";
import { findStoreOtpEmail } from "@deliverhub/server-platform/notifications/store-otp-email";

// Keep in step with client/src/shared/marketCategories.ts.
export const marketCategories = ["Хүнс", "Гэр ахуй", "Хоол захиалга", "Эмийн сан", "Цэцгийн дэлгүүр", "Спорт бараа", "Цахилгаан бараа", "Хувцас", "Гар утас, дагалдах", "Гоо сайхан", "Бусад"];
// Products may also be filed under a subcategory.
const productCategories = [...marketCategories, "Ундаа", "Мах, махан бүтээгдэхүүн", "Сүү, сүүн бүтээгдэхүүн", "Жимс, ногоо", "Гурил, будаа", "Амттан, зууш", "Гал тогоо", "Унтлагын өрөө", "Цэвэрлэгээ", "Тавилга, чимэглэл", "Бэлэн хоол", "Хөнгөн зууш", "Кафе, ундаа", "Витамин, нэмэлт", "Эмнэлгийн хэрэгсэл", "Ариутгал, хамгаалалт", "Тасалгааны ургамал", "Бэлгийн багц", "Цэцгийн баглаа", "Фитнес", "Бөмбөг", "Дугуй", "Аялал, уулын хэрэгсэл", "Спорт гутал, цүнх", "Чихэвч, спикер", "Компьютерын хэрэгсэл", "Цэнэглэгч, тэжээл", "Гэрийн цахилгаан", "Хүүхдийн хувцас", "Гутал", "Малгай, ороолт", "Доод хувцас", "Дээд хувцас", "Таблет", "Гэр, шил хамгаалагч", "Цэнэглэгч, кабель", "Гар утас", "Үнэртэй ус", "Нүүр будалт", "Арьс арчилгаа", "Үс, бие арчилгаа", "Ном, бичиг хэрэг", "Барилгын дэлгүүр", "Хүүхдийн бараа", "Амьтны бараа"];
const maxImageLength = 600_000;

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function imageValue(value) {
  const url = String(value ?? "");
  if (!url) return "";
  if (url.length > maxImageLength || !/^(data:image\/(png|jpeg|webp);base64,|https:\/\/)/.test(url)) {
    throw httpError(400, "Зураг хэт том эсвэл буруу форматтай байна.");
  }
  return url;
}

function wholeNumber(value, message) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 1_000_000_000) throw httpError(400, message);
  return number;
}

async function findStore(tenantId) {
  const store = tenantId ? await prisma.store.findFirst({ where: { tenantId }, include: { branches: { take: 1 } } }) : null;
  if (!store) throw httpError(404, "Дэлгүүр олдсонгүй.");
  return store;
}

// Stock lives in a warehouse of a branch; a new store has neither yet.
async function ensureWarehouse(store) {
  const branch = store.branches[0] ?? await prisma.branch.create({
    data: { tenantId: store.tenantId, storeId: store.id, name: "Төв салбар", address: "Улаанбаатар хот" },
  });
  return await prisma.warehouse.findFirst({ where: { tenantId: store.tenantId, branchId: branch.id } })
    ?? prisma.warehouse.create({ data: { tenantId: store.tenantId, branchId: branch.id, name: "Үндсэн агуулах" } });
}

async function findProduct(store, productId) {
  const product = await prisma.product.findFirst({
    where: { id: String(productId), storeId: store.id, tenantId: store.tenantId, isActive: true },
    include: { variants: { take: 1 } },
  });
  if (!product) throw httpError(404, "Бараа олдсонгүй.");
  return product;
}

async function setStock(store, variantId, quantity) {
  const warehouse = await ensureWarehouse(store);
  await prisma.inventoryItem.upsert({
    where: { warehouseId_variantId: { warehouseId: warehouse.id, variantId } },
    update: { quantity },
    create: { warehouseId: warehouse.id, variantId, quantity },
  });
}

export async function getStoreCatalog(tenantId) {
  const store = await findStore(tenantId);
  const products = await prisma.product.findMany({
    where: { storeId: store.id, tenantId, isActive: true },
    orderBy: { createdAt: "desc" },
    include: {
      category: true,
      variants: { take: 1, include: { inventoryItems: true } },
      media: { take: 1, orderBy: { sortOrder: "asc" } },
    },
  });

  return {
    profile: {
      name: store.name,
      logoUrl: store.logoUrl ?? "",
      phone: store.phone ?? "",
      email: await findStoreOtpEmail(prisma, store) ?? "",
      address: store.branches[0]?.address ?? "",
      description: store.description ?? "",
      categories: store.categories ?? [],
    },
    products: products.map((product) => {
      const variant = product.variants[0];
      return {
        id: product.id,
        sku: variant?.sku ?? product.id.slice(-8),
        name: product.name,
        category: product.category?.name ?? "Бусад",
        priceMnt: Number(variant?.priceMnt ?? 0),
        stockCount: variant?.inventoryItems.reduce((sum, item) => sum + item.quantity, 0) ?? 0,
        description: product.description ?? "",
        imageUrl: product.media[0]?.url ?? "",
      };
    }),
  };
}

export async function saveStoreProfile(tenantId, payload = {}) {
  const store = await findStore(tenantId);
  const name = String(payload.name ?? "").trim();
  if (!name) throw httpError(400, "Дэлгүүрийн нэрээ оруулна уу.");
  const categories = [...new Set(Array.isArray(payload.categories) ? payload.categories : [])]
    .filter((category) => marketCategories.includes(category));
  const address = String(payload.address ?? "").trim();
  const email = String(payload.email ?? "").trim();

  await prisma.store.update({
    where: { id: store.id },
    data: {
      name,
      categories,
      logoUrl: imageValue(payload.logoUrl) || null,
      phone: String(payload.phone ?? "").trim() || null,
      ...(payload.email === undefined ? {} : { otpEmail: email ? validateGmailAddress(email) : null }),
      description: String(payload.description ?? "").trim() || null,
    },
  });

  if (address) {
    if (store.branches[0]) await prisma.branch.update({ where: { id: store.branches[0].id }, data: { address } });
    else await prisma.branch.create({ data: { tenantId, storeId: store.id, name: "Төв салбар", address } });
  }
  return { success: true };
}

export async function saveStoreProduct(tenantId, payload = {}) {
  const store = await findStore(tenantId);
  const name = String(payload.name ?? "").trim();
  if (!name) throw httpError(400, "Барааны нэрээ оруулна уу.");
  if (!productCategories.includes(payload.category)) throw httpError(400, "Ангиллаа жагсаалтаас сонгоно уу.");
  const priceMnt = BigInt(wholeNumber(payload.priceMnt, "Үнээ зөв оруулна уу."));
  if (priceMnt <= 0n) throw httpError(400, "Үнээ зөв оруулна уу.");
  const stockCount = wholeNumber(payload.stockCount ?? 0, "Үлдэгдлээ зөв оруулна уу.");
  const imageUrl = imageValue(payload.imageUrl);

  const category = await prisma.category.upsert({
    where: { tenantId_slug: { tenantId, slug: payload.category } },
    update: {},
    create: { tenantId, slug: payload.category, name: payload.category },
  });
  const data = { name, categoryId: category.id, description: String(payload.description ?? "").trim() || null };
  const media = imageUrl ? { create: { url: imageUrl, altText: name } } : undefined;
  const existing = payload.id ? await findProduct(store, payload.id) : null;

  let variantId = existing?.variants[0]?.id;
  let productId = existing?.id;
  if (existing) {
    await prisma.product.update({ where: { id: existing.id }, data: { ...data, media: { deleteMany: {}, ...media } } });
    if (variantId) await prisma.productVariant.update({ where: { id: variantId }, data: { name, priceMnt } });
  } else {
    const created = await prisma.product.create({
      data: {
        ...data,
        tenantId,
        storeId: store.id,
        media,
        variants: { create: { sku: `SKU-${Date.now().toString(36).toUpperCase()}`, name, priceMnt } },
      },
      include: { variants: true },
    });
    productId = created.id;
    variantId = created.variants[0].id;
  }
  if (variantId) await setStock(store, variantId, stockCount);
  return { id: productId };
}

export async function setStoreProductStock(tenantId, productId, payload = {}) {
  const store = await findStore(tenantId);
  const product = await findProduct(store, productId);
  const stockCount = wholeNumber(payload.stockCount, "Үлдэгдлээ зөв оруулна уу.");
  if (product.variants[0]) await setStock(store, product.variants[0].id, stockCount);
  return { success: true };
}

// Past orders still refer to the product, so it is hidden instead of erased.
export async function deleteStoreProduct(tenantId, productId) {
  const store = await findStore(tenantId);
  const product = await findProduct(store, productId);
  await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
  return { success: true };
}
