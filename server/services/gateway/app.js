import { createServiceApp } from "@deliverhub/server-platform/http/create-service-app";
import { errorHandler, notFoundMiddleware } from "./middlewares/error-handler.middleware.js";
import { rateLimitMiddleware } from "./middlewares/rate-limit.middleware.js";

const upstreams = {
  admin: process.env.ADMIN_SERVICE_URL ?? "http://127.0.0.1:3101",
  store: process.env.STORE_SERVICE_URL ?? "http://127.0.0.1:3102",
  courier: process.env.COURIER_SERVICE_URL ?? "http://127.0.0.1:3103",
  customer: process.env.CUSTOMER_SERVICE_URL ?? "http://127.0.0.1:3104",
};

// The only request headers a service reads. The rest (cf-*, cdn-loop,
// x-forwarded-*) describe the visitor's own trip through the host's proxy, and
// repeating them on the next trip through it can get the request refused.
const forwardedRequestHeaders = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "cookie",
  "origin",
  "user-agent",
  "x-request-id",
  "x-role",
  "x-tenant-id",
  "x-user-id",
];

const skippedResponseHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

// The host's traffic filter can answer in place of a service. Every answer of
// a service is JSON, so anything else with these codes never reached one.
function refusedOnTheWay(upstreamResponse) {
  return [403, 429].includes(upstreamResponse.status)
    && !(upstreamResponse.headers.get("content-type") ?? "").includes("json");
}

function setResponseHeaders(response, upstreamResponse) {
  const setCookies = typeof upstreamResponse.headers.getSetCookie === "function"
    ? upstreamResponse.headers.getSetCookie()
    : [];

  for (const [name, value] of upstreamResponse.headers.entries()) {
    const headerName = name.toLowerCase();
    if (skippedResponseHeaders.has(headerName) || headerName === "set-cookie") continue;
    response.setHeader(name, value);
  }

  if (setCookies.length) {
    response.setHeader("set-cookie", setCookies);
    return;
  }

  const setCookie = upstreamResponse.headers.get("set-cookie");
  if (setCookie) response.setHeader("set-cookie", setCookie);
}

function createProxyHandler(upstreamUrl) {
  return async (request, response, next) => {
    try {
      const target = new URL(request.originalUrl, upstreamUrl);
      const headers = new Headers();

      for (const name of forwardedRequestHeaders) {
        const value = request.header(name);
        if (value !== undefined) headers.set(name, value);
      }

      const upstreamResponse = await fetch(target, {
        method: request.method,
        headers,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : JSON.stringify(request.body ?? {}),
      });

      if (refusedOnTheWay(upstreamResponse)) {
        await upstreamResponse.body?.cancel();
        // The apps answer this code by calling the service directly.
        response.status(503).json({
          status: "error",
          statusCode: 503,
          code: "UPSTREAM_BLOCKED",
          message: "Сервер түр завгүй байна. Хэдэн секундийн дараа дахин оролдоно уу.",
          service: "api-gateway",
        });
        return;
      }

      response.status(upstreamResponse.status);
      setResponseHeaders(response, upstreamResponse);
      response.send(Buffer.from(await upstreamResponse.arrayBuffer()));
    } catch (error) {
      next(error);
    }
  };
}

export function createApiGatewayApp() {
  const app = createServiceApp({
    serviceName: "api-gateway",
    registerRoutes: (app) => {
      app.use(rateLimitMiddleware());

      app.use("/api/admin", createProxyHandler(upstreams.admin));
      app.use("/api/store", createProxyHandler(upstreams.store));
      app.use("/api/courier", createProxyHandler(upstreams.courier));
      app.use("/api/customer", createProxyHandler(upstreams.customer));

      app.get("/api/health", (_request, response) => {
        response.json({
          ok: true,
          service: "api-gateway",
          upstreams,
        });
      });
    },
  });

  app.use(notFoundMiddleware);
  app.use(errorHandler);

  return app;
}

export default createApiGatewayApp;
