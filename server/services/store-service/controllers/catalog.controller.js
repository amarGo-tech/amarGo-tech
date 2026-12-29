import { tenantIdFromRequest } from "@deliverhub/server-platform/http/request-context";
import { deleteStoreProduct, getStoreCatalog, saveStoreProduct, saveStoreProfile, setStoreProductStock } from "../services/catalog.service.js";

export async function showCatalog(request, response) {
  response.json(await getStoreCatalog(tenantIdFromRequest(request)));
}

export async function updateProfile(request, response) {
  response.json(await saveStoreProfile(tenantIdFromRequest(request), request.body));
}

export async function saveProduct(request, response) {
  response.json(await saveStoreProduct(tenantIdFromRequest(request), request.body));
}

export async function updateProductStock(request, response) {
  response.json(await setStoreProductStock(tenantIdFromRequest(request), request.params.productId, request.body));
}

export async function removeProduct(request, response) {
  response.json(await deleteStoreProduct(tenantIdFromRequest(request), request.params.productId));
}
