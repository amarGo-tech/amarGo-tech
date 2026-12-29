import { verifyJwt } from "@deliverhub/server-platform/http/jwt";
import { redisClient } from "@deliverhub/server-platform/redis/client";

const buckets = new Map();
const redisPrefix = process.env.REDIS_KEY_PREFIX ?? "deliverhub";
const storeReads = new Set(["/api/store/dashboard", "/api/store/notifications"]);

function clientKey(request) {
  // These reads run in the background. Stores on one network should not
  // exhaust each other's quota. Login, writes and unverified users stay IP-based.
  if (request.method === "GET" && storeReads.has(request.path)) {
    const token = /^Bearer (\S+)$/i.exec(request.header("authorization") ?? "")?.[1];
    if (token) {
      try {
        const { sub, tenantId, roles } = verifyJwt(token);
        if (typeof sub === "string" && sub && typeof tenantId === "string" && tenantId
            && Array.isArray(roles) && roles.includes("STORE_ADMIN")) {
          return `store:${encodeURIComponent(tenantId)}:${encodeURIComponent(sub)}`;
        }
      } catch {
        // The store service remains responsible for authentication errors.
      }
    }
  }
  const forwardedFor = request.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwardedFor || request.ip || request.socket.remoteAddress || "unknown";
}

function createHttpError(statusCode, message, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

// Count and set the expiry atomically. Recover counters left without an
// expiry by an interrupted INCR/EXPIRE pair from the previous implementation.
const hitScript = `
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    redis.call('SET', KEYS[1], 1, 'PX', ARGV[1])
    return {1, tonumber(ARGV[1])}
  end
  return {redis.call('INCR', KEYS[1]), ttl}
`;

async function redisHit(key, windowMs) {
  const [count, ttl] = await redisClient.command("EVAL", hitScript, 1, `${redisPrefix}:rate:${key}`, windowMs);
  return { count, retryAfterSeconds: Math.max(1, Math.ceil(ttl / 1000)) };
}

function memoryHit(key, windowMs) {
  const now = Date.now();
  const current = buckets.get(key);

  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { count: 1, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }

  current.count += 1;
  return {
    count: current.count,
    retryAfterSeconds: Math.ceil((current.resetAt - now) / 1000),
  };
}

export function rateLimitMiddleware({
  windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
  maxRequests = Number(process.env.RATE_LIMIT_MAX_REQUESTS ?? 120),
} = {}) {
  return async (request, response, next) => {
    try {
      const key = `${clientKey(request)}:${request.method}:${request.path}`;
      const result = redisClient ? await redisHit(key, windowMs) : memoryHit(key, windowMs);

      const remaining = Math.max(maxRequests - result.count, 0);
      response.header("X-RateLimit-Limit", String(maxRequests));
      response.header("X-RateLimit-Remaining", String(remaining));

      if (result.count > maxRequests) {
        response.header("Retry-After", String(result.retryAfterSeconds));
        response.header("Access-Control-Expose-Headers", "Retry-After");
        next(createHttpError(429, "Хэт олон хүсэлт илгээгдлээ. Түр хүлээгээд дахин оролдоно уу.", "RATE_LIMITED"));
        return;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
