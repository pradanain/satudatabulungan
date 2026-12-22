export type RateLimitResult = {
  limited: boolean;
  remaining: number;
  retryAfterSec?: number;
};

type RateLimitEntry = {
  count: number;
  windowStart: number;
};

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
}

export class BoundedRateLimiter {
  private readonly store = new Map<string, RateLimitEntry>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxEntries: number;
  private lastPruneAt = 0;

  constructor(options: RateLimiterOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxEntries = options.maxEntries ?? 2000;
  }

  private prune(now: number): void {
    if (now - this.lastPruneAt < Math.min(this.windowMs, 60_000) && this.store.size < this.maxEntries) {
      return;
    }

    this.lastPruneAt = now;
    for (const [key, entry] of this.store.entries()) {
      if (now - entry.windowStart > this.windowMs) {
        this.store.delete(key);
      }
    }

    // Hard cap to prevent unbounded memory growth under header-spoofing DDoS
    if (this.store.size >= this.maxEntries) {
      const overflow = this.store.size - this.maxEntries + 1;
      let removed = 0;
      for (const key of this.store.keys()) {
        this.store.delete(key);
        removed += 1;
        if (removed >= overflow) {
          break;
        }
      }
    }
  }

  peek(key: string): RateLimitResult {
    const now = Date.now();
    this.prune(now);

    const current = this.store.get(key);
    if (!current || now - current.windowStart > this.windowMs) {
      return {
        limited: false,
        remaining: this.maxRequests,
      };
    }

    if (current.count >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - current.windowStart)) / 1000));
      return {
        limited: true,
        remaining: 0,
        retryAfterSec,
      };
    }

    return {
      limited: false,
      remaining: Math.max(0, this.maxRequests - current.count),
    };
  }

  check(key: string): RateLimitResult {
    const now = Date.now();
    this.prune(now);

    const current = this.store.get(key);
    if (!current || now - current.windowStart > this.windowMs) {
      this.store.set(key, { count: 1, windowStart: now });
      return {
        limited: false,
        remaining: Math.max(0, this.maxRequests - 1),
      };
    }

    if (current.count >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - current.windowStart)) / 1000));
      return {
        limited: true,
        remaining: 0,
        retryAfterSec,
      };
    }

    current.count += 1;
    this.store.set(key, current);
    return {
      limited: false,
      remaining: Math.max(0, this.maxRequests - current.count),
    };
  }

  reset(key: string): void {
    this.store.delete(key);
  }
}

export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) {
    return cfIp;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || "unknown-ip";
}
