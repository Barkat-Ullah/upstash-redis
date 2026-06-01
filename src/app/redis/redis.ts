import { Redis } from '@upstash/redis';

// ─────────────────────────────────────────────────────────────────────────────
// Client Setup  (Upstash HTTP client — works on Vercel Edge & Serverless)
// ─────────────────────────────────────────────────────────────────────────────

const redis = new Redis({
  url:   process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

export default redis;

// ─────────────────────────────────────────────────────────────────────────────
// TTL Constants  (seconds)
// ─────────────────────────────────────────────────────────────────────────────

export const TTL = {
  SHORT:  60 * 5,        //  5 min  — paginated / filtered lists
  MEDIUM: 60 * 30,       // 30 min  — single record by ID
  LONG:   60 * 60 * 6,   //  6 hrs  — rarely-changing data
  DAY:    60 * 60 * 24,  // 24 hrs  — static / config
  TOKEN:  60 * 60 * 24,  // 24 hrs  — JWT blacklist
  AUTH:   60 * 60,       //  1 hr   — auth middleware user lookup
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Cache Key Builders
// ─────────────────────────────────────────────────────────────────────────────

export const CacheKeys = {
  // ── Records ──
  single:  (model: string, id: string)                                   => `${model}:id:${id}`,
  list:    (model: string, params: Record<string, unknown>)               => `${model}:list:${stableHash(params)}`,
  myList:  (model: string, userId: string, params: Record<string, unknown>) => `${model}:my:${userId}:${stableHash(params)}`,

  // ── Glob patterns (used with SCAN) ──
  pattern:       (model: string)                 => `${model}:*`,
  listPattern:   (model: string)                 => `${model}:list:*`,
  myListPattern: (model: string, userId: string) => `${model}:my:${userId}:*`,

  // ── Auth ──
  auth:      (userId: string) => `user:auth:${userId}`,
  blacklist: (token: string)  => `blacklist:${token}`,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// In-flight deduplication  (cache stampede guard)
// ─────────────────────────────────────────────────────────────────────────────

const pendingFetches = new Map<string, Promise<any>>();

// ─────────────────────────────────────────────────────────────────────────────
// cacheOr — read-through cache with stampede protection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 1. HIT  → return cached value immediately
 * 2. MISS → run `fetcher`, store result, return it
 *
 * Redis failures are swallowed so the app never breaks on a cache outage.
 *
 * @example
 * const user = await cacheOr(CacheKeys.single('user', id), TTL.MEDIUM, () =>
 *   prisma.user.findUnique({ where: { id } }),
 * );
 */
export async function cacheOr<T>(
  key:     string,
  ttl:     number,
  fetcher: () => Promise<T>,
): Promise<T> {
  // 1. Try cache
  try {
    const cached = await redis.get<T>(key);
    if (cached !== null) {
      // 🟢 ETAI HOCHHE CACHE HIT LOG
      console.log(`⚡ [Redis] CACHE HIT: key="${key}"`);
      return cached;
    }
  } catch (err: any) {
    console.error(`❌ [Redis] GET failed "${key}": ${err.message}`);
  }

  // 2. Stampede guard
  let fetchPromise = pendingFetches.get(key) as Promise<T> | undefined;

  if (!fetchPromise) {
    // 🟡 ETAI HOCHHE CACHE MISS LOG
    console.log(`🔄 [Redis] CACHE MISS (Fetching from DB): key="${key}"`);
    
    fetchPromise = fetcher();
    pendingFetches.set(key, fetchPromise);
    fetchPromise.finally(() => pendingFetches.delete(key));

    // 3. Write to cache in background
    fetchPromise
      .then((fresh) => {
        if (fresh !== undefined && fresh !== null) {
          redis
            .set(key, fresh, { ex: ttl })
            .then(() => console.log(`💾 [Redis] CACHE SET SUCCESS: key="${key}"`))
            .catch((err) => console.error(`❌ [Redis] SET failed "${key}": ${err.message}`));
        }
      })
      .catch((err) => {
        console.error(`❌ [Redis] Fetcher failed for "${key}": ${err.message}`);
      });
  }

  return fetchPromise;
}

// ─────────────────────────────────────────────────────────────────────────────
// Invalidation helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Delete one or more exact keys. */
export async function invalidateKeys(...keys: string[]): Promise<void> {
  if (!keys.length) return;
  await redis.del(...keys).catch((err) =>
    console.error(`[Redis] DEL failed: ${err.message}`),
  );
}

/**
 * Delete every key matching a glob pattern via cursor-based SCAN.
 * Never use KEYS in production — it blocks the event loop.
 *
 * Note: Upstash supports SCAN via `redis.scan()`.
 */
export async function invalidatePattern(pattern: string): Promise<void> {
  let cursor = "0"; // Upstash uses string cursors
  try {
    do {
      const [nextCursor, keys] = await redis.scan(cursor, {
        match: pattern,
        count: 100,
      });
      cursor = nextCursor; // This is now string to string, which TypeScript loves
      if (keys.length) await redis.del(...keys);
    } while (cursor !== "0"); // Check against string "0"
  } catch (err: any) {
    console.error(`[Redis] SCAN/DEL failed for pattern "${pattern}": ${err.message}`);
  }
}

/** Wipe ALL cached keys for a model (lists + singles). Use after create. */
export async function invalidateModel(model: string): Promise<void> {
  await invalidatePattern(CacheKeys.pattern(model));
}

/** Wipe only list caches — keep single-record caches intact. */
export async function invalidateModelLists(model: string): Promise<void> {
  await invalidatePattern(CacheKeys.listPattern(model));
}

/** Wipe a single record cache + all list caches. Standard for update/delete. */
export async function invalidateRecord(model: string, id: string): Promise<void> {
  await Promise.all([
    invalidateKeys(CacheKeys.single(model, id)),
    invalidatePattern(CacheKeys.listPattern(model)),
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// CacheInvalidator — high-level API for services
// ─────────────────────────────────────────────────────────────────────────────

export const CacheInvalidator = {
  /** update / toggle — wipe single record + all list caches */
  onRecordUpdate: (model: string, id: string) =>
    invalidateRecord(model, id),

  /** update with known owner — also wipe that user's personal lists */
  onOwnedRecordUpdate: (model: string, id: string, userId: string) =>
    Promise.all([
      invalidateRecord(model, id),
      invalidatePattern(CacheKeys.myListPattern(model, userId)),
    ]),

  /** create — wipe all list caches (new record could appear on any page) */
  onRecordCreate: (model: string) =>
    invalidateModel(model),

  /** delete — wipe record + lists + optional owner lists */
  onRecordDelete: (model: string, id: string, userId?: string) =>
    Promise.all([
      invalidateRecord(model, id),
      ...(userId ? [invalidatePattern(CacheKeys.myListPattern(model, userId))] : []),
    ]),

  /** Related model changed: wipe dependent model's list caches only. */
  onRelatedChange: (dependentModel: string) =>
    invalidateModelLists(dependentModel),

  /** Related model changed and it affects detail pages too — full wipe. */
  onRelatedChangeFull: (dependentModel: string) =>
    invalidateModel(dependentModel),

  /** Invalidate multiple models at once. */
  many: (...models: string[]) =>
    Promise.all(models.map((m) => invalidateModel(m))),

  /** Invalidate list caches across multiple models. */
  manyLists: (...models: string[]) =>
    Promise.all(models.map((m) => invalidateModelLists(m))),
};

// ─────────────────────────────────────────────────────────────────────────────
// Token Blacklist  (JWT logout / revocation)
// ─────────────────────────────────────────────────────────────────────────────

export const blacklistToken = async (
  token:      string,
  ttlSeconds: number,
): Promise<void> => {
  await redis.set(CacheKeys.blacklist(token), '1', { ex: ttlSeconds });
};

export const isTokenBlacklisted = async (token: string): Promise<boolean> => {
  const result = await redis.get(CacheKeys.blacklist(token));
  return result !== null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Internal: stable hash for cache key generation
// Sorts keys so { page:1, limit:20 } === { limit:20, page:1 }
// ─────────────────────────────────────────────────────────────────────────────

function stableHash(obj: Record<string, unknown>): string {
  const sorted = Object.keys(obj)
    .sort()
    .reduce<Record<string, unknown>>((acc, k) => {
      const v = obj[k];
      if (v !== undefined && v !== null && v !== '') acc[k] = v;
      return acc;
    }, {});

  const str  = JSON.stringify(sorted);
  let   hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    hash |= 0;
  }
  return (hash >>> 0).toString(36);
}