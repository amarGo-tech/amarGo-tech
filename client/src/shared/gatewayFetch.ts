// The gateway reaches every service through the host's public traffic filter,
// which sees all users as one visitor and sometimes refuses it with its own
// 429/403 page. Such a request never reached a service, so it is safe to send
// it again, straight to the service and from the user's own address.
const servicesByRole: Record<string, string> = {
  admin: "https://amar-go-admin.onrender.com",
  store: "https://amar-go-store.onrender.com",
  courier: "https://amar-go-employee.onrender.com",
  customer: "https://amar-go-customer.onrender.com",
};
const gatewayPath = /^https:\/\/amar-go-gateway\.onrender\.com(\/api\/(admin|store|courier|customer)(?:[/?].*)?)$/;
const directMs = 5 * 60_000;
let directUntil = 0;

export function directServiceUrl(url: string) {
  const match = gatewayPath.exec(url);
  return match ? `${servicesByRole[match[2]]}${match[1]}` : null;
}

// Our own answers are always JSON. That includes RATE_LIMITED, which is meant
// for this user and must not be worked around.
async function refusedOnTheWay(response: Response) {
  const isJson = (response.headers.get("content-type") ?? "").includes("json");
  if (response.status === 403 || response.status === 429) return !isJson;
  if (response.status !== 503 || !isJson) return false;
  const body = await response.clone().json().catch(() => null) as { code?: string } | null;
  return body?.code === "UPSTREAM_BLOCKED";
}

export async function gatewayFetch(url: string, init: RequestInit = {}, send: typeof fetch = fetch): Promise<Response> {
  const direct = directServiceUrl(url);
  if (!direct) return send(url, init);

  const wasDirect = Date.now() < directUntil;
  const [first, second] = wasDirect ? [direct, url] : [url, direct];
  let refusal: Response | null = null;

  try {
    const response = await send(first, init);
    if (!await refusedOnTheWay(response)) return response;
    refusal = response;
  } catch (error) {
    if (init.signal?.aborted) throw error;
  }

  directUntil = wasDirect ? 0 : Date.now() + directMs;
  // With no answer at all the request may have been handled, so only reads and
  // sign-ins are repeated. Anything else uses the other address next time.
  const repeatable = (init.method ?? "GET") === "GET" || url.endsWith("/auth/login");
  if (!refusal && !repeatable) throw new TypeError("No answer from the gateway");

  try {
    return await send(second, init);
  } catch (error) {
    if (refusal) return refusal;
    throw error;
  }
}
