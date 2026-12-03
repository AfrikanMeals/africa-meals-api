import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { SharedRedisService } from '../../common/redis/shared-redis.service';

/** Payload one-shot pour échanger une session support vendeur. */
export type ImpersonationLinkPayload = {
  adminUserId: string;
  ownerUserId: string;
  storeId: string;
  storeName: string;
  ownerFullName: string;
};

type MemoryRow = ImpersonationLinkPayload & { expiresAt: number };

/**
 * Jetons one-shot admin → portail business (impersonation propriétaire boutique).
 * Même contrat Redis/mémoire que OtpLinkTokenStore.
 */
@Injectable()
export class ImpersonationTokenStore implements OnModuleInit {
  private readonly logger = new Logger(ImpersonationTokenStore.name);
  private readonly memory = new Map<string, MemoryRow>();

  constructor(private readonly sharedRedis: SharedRedisService) {}

  onModuleInit(): void {
    this.warnIfNoPersistentStore();
  }

  private redisClientOrWarn(): ReturnType<SharedRedisService['getClient']> {
    if (!this.sharedRedis.isConfigured()) return null;
    const client = this.sharedRedis.getClient();
    if (!client) {
      this.logger.error(
        'Impersonation token store: REDIS_* configured but client unavailable — refusing in-memory fallback',
      );
    }
    return client;
  }

  private redisKey(token: string): string {
    return `auth:impersonation:${token}`;
  }

  /** Émet un jeton one-shot ; TTL en secondes. */
  async issue(
    payload: ImpersonationLinkPayload,
    ttlSec: number,
  ): Promise<string> {
    const row: ImpersonationLinkPayload = {
      adminUserId: String(payload.adminUserId ?? '').trim(),
      ownerUserId: String(payload.ownerUserId ?? '').trim(),
      storeId: String(payload.storeId ?? '').trim(),
      storeName: String(payload.storeName ?? '').trim(),
      ownerFullName: String(payload.ownerFullName ?? '').trim(),
    };
    if (
      !row.adminUserId ||
      !row.ownerUserId ||
      !row.storeId ||
      ttlSec <= 0
    ) {
      throw new Error('invalid_impersonation_link_payload');
    }

    const token = randomBytes(24).toString('base64url');
    const client = this.redisClientOrWarn();
    if (client) {
      await client.set(this.redisKey(token), JSON.stringify(row), 'EX', ttlSec);
      return token;
    }
    if (this.sharedRedis.isConfigured()) {
      throw new Error('impersonation_store_unavailable');
    }

    this.memory.set(token, { ...row, expiresAt: Date.now() + ttlSec * 1000 });
    return token;
  }

  /** Consume atomique — null si absent, expiré ou déjà utilisé. */
  async consume(tokenRaw: string): Promise<ImpersonationLinkPayload | null> {
    const token = tokenRaw.trim();
    if (!token) return null;

    const client = this.redisClientOrWarn();
    if (client) {
      const key = this.redisKey(token);
      const raw = await client.get(key);
      if (!raw) return null;
      await client.del(key);
      try {
        return JSON.parse(raw) as ImpersonationLinkPayload;
      } catch {
        return null;
      }
    }
    if (this.sharedRedis.isConfigured()) return null;

    const row = this.memory.get(token);
    if (!row || row.expiresAt < Date.now()) {
      this.memory.delete(token);
      return null;
    }
    this.memory.delete(token);
    return {
      adminUserId: row.adminUserId,
      ownerUserId: row.ownerUserId,
      storeId: row.storeId,
      storeName: row.storeName,
      ownerFullName: row.ownerFullName,
    };
  }

  warnIfNoPersistentStore(): void {
    if (!this.sharedRedis.isConfigured()) {
      this.logger.warn(
        'Impersonation tokens use in-memory store (REDIS_* absent) — not suitable for multi-instance production',
      );
    }
  }
}
