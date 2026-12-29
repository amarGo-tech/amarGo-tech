export class RateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfter: string | null) {
    super(message);
    const value = retryAfter?.trim() ?? "";
    const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    // A proxy may hide Retry-After. In that case wait one gateway window.
    this.retryAfterMs = Number.isFinite(ms) ? Math.max(1000, ms) : 60_000;
  }
}

type RefetchOptions = { signal?: AbortSignal; silent?: boolean };

// Timers, socket events and tab visibility all share one pending refresh.
export function createResourceRefresh<T>(
  load: (signal: AbortSignal, silent: boolean) => Promise<T>,
  onError: (error: unknown, silent: boolean) => void,
  pollMs = 0,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | null = null;
  let pending = false;
  let stopped = false;
  let hidden = false;
  let retryAt = 0;
  let nextAutoAt = 0;

  function schedule(at: number) {
    clearTimeout(timer);
    if (hidden || stopped) return;
    const delay = Math.max(at, retryAt, nextAutoAt) - Date.now();
    timer = setTimeout(() => void refetch({ silent: true }), Math.min(Math.max(0, delay), 2_147_483_647));
  }

  async function refetch(options?: AbortSignal | RefetchOptions): Promise<T | null> {
    const { signal, silent = false } = options instanceof AbortSignal ? { signal: options } : options ?? {};
    if (stopped || signal?.aborted || (hidden && silent)) return null;
    if (active) {
      pending = true;
      return null;
    }
    if (Date.now() < retryAt || (silent && Date.now() < nextAutoAt)) {
      schedule(0);
      return null;
    }

    clearTimeout(timer);
    active = new AbortController();
    const controller = active;
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    // Only throttle automatically refreshed resources. A busy event stream
    // should trigger a trailing read, never a request for every event.
    nextAutoAt = Date.now() + (pollMs ? Math.min(3000, pollMs) : 0);
    try {
      return await load(requestSignal, silent);
    } catch (error) {
      if (stopped || signal?.aborted) return null;
      if (error instanceof RateLimitError) retryAt = Date.now() + error.retryAfterMs;
      onError(error, silent);
      return null;
    } finally {
      clearTimeout(timeout);
      active = null;
      if (pending || retryAt > Date.now()) schedule(0);
      else if (pollMs) schedule(Date.now() + pollMs);
      pending = false;
    }
  }

  function setHidden(value: boolean) {
    if (value === hidden) return;
    hidden = value;
    if (hidden) clearTimeout(timer);
    else void refetch({ silent: true });
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    active?.abort();
  }

  return { refetch, setHidden, stop };
}
