/** node-saml正式CacheProvider的PostgreSQL适配；provider+版本隔离，消费/保存均原子，跨进程不靠内存重放表。 */
import { createHash } from "node:crypto";
import type { CacheProvider, CacheItem } from "@node-saml/node-saml";
import { FEDERATION_POLICY, type FederationDatabase } from "./store";
import { serviceClock } from "../service-identities/store";

export class FederationSamlCache implements CacheProvider {
  constructor(private readonly database: FederationDatabase, private readonly tenantId: string,
    private readonly providerId: string, private readonly version: number, private readonly flowState: string) {}
  private hash(key: string) {
    if (!key || key.length > 8192) throw new Error("federation_replay_key_invalid");
    return createHash("sha256").update(JSON.stringify([this.tenantId, this.providerId, this.version, this.flowState, key])).digest("hex");
  }
  async saveAsync(key: string, value: string): Promise<CacheItem | null> {
    const createdAt = Date.now();
    const saved = await this.saveIfAbsentAsync(key, value, createdAt + FEDERATION_POLICY.flowSeconds * 1000);
    return saved ? { createdAt, value } : null;
  }
  async saveIfAbsentAsync(key: string, value: string, expiresAtMs: number): Promise<boolean> {
    const hash = this.hash(key);
    if (value.length > 4096 || !Number.isFinite(expiresAtMs) || expiresAtMs > Date.now() + FEDERATION_POLICY.replayRetentionSeconds * 1000)
      throw new Error("federation_replay_value_invalid");
    return this.database.$transaction(async tx => {
      const now = await serviceClock(tx), expiresAt = new Date(expiresAtMs);
      if (expiresAt <= now) return false;
      // 过期项允许重新占位，但不会删除仍有效的另一个请求；行上的expiresAt是库时间核验依据。
      await tx.$executeRaw`DELETE FROM federation_replay WHERE "tenantId" = ${this.tenantId} AND "keyHash" = ${hash} AND "expiresAt" <= ${now}`;
      const count = await tx.$executeRaw`INSERT INTO federation_replay ("tenantId", "providerId", "keyHash", "value", "expiresAt")
        VALUES (${this.tenantId}, ${this.providerId}, ${hash}, ${value}, ${expiresAt}) ON CONFLICT DO NOTHING`;
      return count === 1;
    });
  }
  async getAsync(key: string): Promise<string | null> {
    const hash = this.hash(key);
    return this.database.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{ value: string }>>`SELECT "value" FROM federation_replay
        WHERE "tenantId" = ${this.tenantId} AND "keyHash" = ${hash} AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')`;
      return rows[0]?.value ?? null;
    });
  }
  async consumeAsync(key: string): Promise<string | null> {
    const hash = this.hash(key);
    return this.database.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{ value: string }>>`SELECT "value" FROM federation_replay
        WHERE "tenantId" = ${this.tenantId} AND "keyHash" = ${hash} AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') FOR UPDATE`;
      if (!rows.length) return null;
      await tx.$executeRaw`DELETE FROM federation_replay WHERE "tenantId" = ${this.tenantId} AND "keyHash" = ${hash}`;
      return rows[0].value;
    });
  }
  removeAsync(key: string | null): Promise<string | null> { return key ? this.consumeAsync(key) : Promise.resolve(null); }
}
