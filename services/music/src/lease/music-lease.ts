// Spec 126, NFR-2

import { randomUUID } from 'node:crypto';

export const MUSIC_LEASE_KEY = 'perceptor:music:lease';

export const LEASE_TTL_MS = 30_000;
export const LEASE_RENEW_INTERVAL_MS = 10_000;

export const LEASE_ACQUIRE_TIMEOUT_MS = 60_000;
export const LEASE_ACQUIRE_RETRY_MS = 3_000;

export const RENEW_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

export const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export interface LeaseRedis {
  set(key: string, value: string, px: 'PX', ttlMs: number, nx: 'NX'): Promise<string | null>;
  get(key: string): Promise<string | null>;
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

export interface AcquireLeaseOptions {
  timeoutMs?: number;
  retryMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onWait?: (holder: string | null) => void;
}

export function newLeaseId(): string {
  return randomUUID();
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function tryAcquireMusicLease(
  redis: LeaseRedis,
  leaseId: string,
): Promise<boolean> {
  const reply = await redis.set(MUSIC_LEASE_KEY, leaseId, 'PX', LEASE_TTL_MS, 'NX');
  return reply === 'OK';
}

export async function renewMusicLease(redis: LeaseRedis, leaseId: string): Promise<boolean> {
  const reply = await redis.eval(RENEW_SCRIPT, 1, MUSIC_LEASE_KEY, leaseId, LEASE_TTL_MS);
  return Number(reply) === 1;
}

export async function releaseMusicLease(redis: LeaseRedis, leaseId: string): Promise<boolean> {
  const reply = await redis.eval(RELEASE_SCRIPT, 1, MUSIC_LEASE_KEY, leaseId);
  return Number(reply) === 1;
}

export async function acquireMusicLease(
  redis: LeaseRedis,
  leaseId: string,
  options: AcquireLeaseOptions = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? LEASE_ACQUIRE_TIMEOUT_MS;
  const retryMs = options.retryMs ?? LEASE_ACQUIRE_RETRY_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const deadline = now() + timeoutMs;

  for (;;) {
    if (await tryAcquireMusicLease(redis, leaseId)) {
      return true;
    }

    if (now() >= deadline) {
      return false;
    }

    if (options.onWait) {
      options.onWait(await redis.get(MUSIC_LEASE_KEY));
    }

    await sleep(retryMs);
  }
}
