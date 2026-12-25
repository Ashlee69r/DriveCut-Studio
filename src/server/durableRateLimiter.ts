import fs from 'node:fs';
import path from 'node:path';
import type { CloudPersistenceAdapter } from './cloudPersistenceAdapter';

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  scope: 'user' | 'ip';
}

interface PersistedBucket {
  count: number;
  resetAt: number;
}

export class DurableRateLimiter {
  private readonly storePath: string;
  private readonly bucketDocId: string;
  private readonly windowMs: number;
  private readonly authenticatedMax: number;
  private readonly anonymousMax: number;
  private readonly buckets = new Map<string, PersistedBucket>();
  private readonly cloudAdapter?: CloudPersistenceAdapter;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    dataDir: string;
    fileName?: string;
    windowMs?: number;
    authenticatedMax?: number;
    anonymousMax?: number;
    cloudAdapter?: CloudPersistenceAdapter;
  }) {
    const resolvedBase = path.resolve(options.dataDir);
    const safeFile = path.basename(options.fileName || 'rate-limits.json');
    const candidatePath = path.resolve(resolvedBase, safeFile);
    if (!candidatePath.startsWith(resolvedBase + path.sep)) {
      throw new Error('Rate limit store path escapes data directory.');
    }
    this.storePath = candidatePath;
    this.bucketDocId = safeFile.replace(/[^A-Za-z0-9_-]/g, '_');
    this.windowMs = options.windowMs ?? 60_000;
    this.authenticatedMax = options.authenticatedMax ?? 60;
    this.anonymousMax = options.anonymousMax ?? 30;
    this.cloudAdapter = options.cloudAdapter;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, PersistedBucket>;
      const now = Date.now();
      for (const [key, bucket] of Object.entries(parsed)) {
        if (
          bucket &&
          typeof bucket.count === 'number' &&
          typeof bucket.resetAt === 'number' &&
          bucket.resetAt > now
        ) {
          this.buckets.set(key, { count: bucket.count, resetAt: bucket.resetAt });
        }
      }
    } catch {
      // Ignore corrupt/missing rate-limit file on boot
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushSync();
    }, 500);
    this.persistTimer.unref?.();
  }

  public flushSync(): void {
    try {
      const dir = path.dirname(this.storePath);
      fs.mkdirSync(dir, { recursive: true });
      const now = Date.now();
      const snapshot: Record<string, PersistedBucket> = {};
      for (const [key, bucket] of this.buckets.entries()) {
        if (bucket.resetAt > now) {
          snapshot[key] = bucket;
        }
      }
      const tmpPath = `${this.storePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
      fs.renameSync(tmpPath, this.storePath);
      if (this.cloudAdapter?.getStatus().configured) {
        void this.cloudAdapter.upsertDocument('rate_limits', this.bucketDocId, {
          updatedAt: now,
          bucketCount: Object.keys(snapshot).length,
          bucketsJson: JSON.stringify(snapshot),
        });
      }
    } catch {
      // Best-effort durable persistence
    }
  }

  public consume(identityKey: string, isAuthenticated: boolean, now = Date.now()): RateLimitDecision {
    const limit = isAuthenticated ? this.authenticatedMax : this.anonymousMax;
    const scope: 'user' | 'ip' = isAuthenticated ? 'user' : 'ip';
    const existing = this.buckets.get(identityKey);

    if (!existing || now >= existing.resetAt) {
      const resetAt = now + this.windowMs;
      this.buckets.set(identityKey, { count: 1, resetAt });
      if (this.buckets.size > 1000) {
        for (const [key, bucket] of this.buckets.entries()) {
          if (now >= bucket.resetAt) this.buckets.delete(key);
        }
      }
      this.schedulePersist();
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - 1),
        resetAt,
        scope,
      };
    }

    existing.count += 1;
    this.schedulePersist();
    const allowed = existing.count <= limit;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - existing.count),
      resetAt: existing.resetAt,
      scope,
    };
  }
}
