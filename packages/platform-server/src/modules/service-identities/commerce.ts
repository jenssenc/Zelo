/** 服务身份复用经营的独立占用账；不折成人类User、不复制席位算法，legacy缺政策保持不可用。 */
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import type { PlatformCommerceRuntime, CommerceServiceIdentityAuthority } from "../commerce";
import { readCommerceSubscriptionTerm } from "../subscription/subscription-commerce-reader";
import type { ServiceIdentityEntitlements } from "./authority";
import type { ServiceIdentityTransaction } from "./store";

export const SERVICE_IDENTITY_COMMERCE_SOURCE = "platform.service-identities";
/** 交原PlatformServerModule.commerce.serviceIdentityAuthorities静态登记；不持有第二应用实例。 */
export function serviceIdentityCommerceAuthority(): CommerceServiceIdentityAuthority {
  return Object.freeze<CommerceServiceIdentityAuthority>({ source: SERVICE_IDENTITY_COMMERCE_SOURCE, async confirm(tx, input) {
    const rows = await tx.$queryRaw<Array<{ revokedAt: Date | null; expiresAt: Date }>>`SELECT "revokedAt", "expiresAt" FROM service_identities
      WHERE "tenantId" = ${input.tenantId} AND "id" = ${input.subjectId} FOR UPDATE`;
    if (rows.length !== 1 || input.active !== (rows[0].revokedAt === null && rows[0].expiresAt > new Date()))
      throw new ConflictException("服务身份占用与同事务原身份事实不一致");
  } });
}
export function createCommerceServiceIdentityEntitlements<Tx extends ServiceIdentityTransaction>(
  commerce: Pick<PlatformCommerceRuntime, "usage" | "seats">): ServiceIdentityEntitlements<Tx> {
  const current = async (tx: Tx, tenantId: string, allowOriginalResult: boolean) => {
    const term = await readCommerceSubscriptionTerm(tx, tenantId), now = new Date();
    if (!term?.commercePlanVersionId) throw new ServiceUnavailableException("此租户尚无明确服务身份经营政策");
    const occupancy = await commerce.seats.observe(tx, tenantId);
    if (!occupancy) throw new ServiceUnavailableException("当前服务身份额度不可核定");
    if (!allowOriginalResult && (!term.startAt || !term.endAt || term.startAt > now || term.endAt <= now
      || occupancy.serviceIdentities > occupancy.serviceLimit)) throw new ConflictException("当前服务身份权益受限，保留原结果读取");
  };
  return {
    async synchronize(tx, input) {
      const result = await commerce.usage.serviceIdentity(tx, { tenantId: input.tenantId,
        source: SERVICE_IDENTITY_COMMERCE_SOURCE, subjectId: input.serviceId, active: input.active });
      // 老订阅的managed:false只说明原范围，不是无限额度许可。拒绝仍在同一原事务内回滚。
      if (input.active) {
        if (!result.managed || !result.occupied) throw new ServiceUnavailableException("此租户尚无明确服务身份经营政策");
        await current(tx, input.tenantId, false);
      }
    },
    async assertUse(tx, principal, target) {
      await current(tx, principal.tenantId, target.purpose === "original_receipt");
      const rows = await tx.$queryRaw<Array<{ active: boolean | number }>>`SELECT "active" FROM commerce_service_occupancies
        WHERE "tenantId" = ${principal.tenantId} AND "source" = ${SERVICE_IDENTITY_COMMERCE_SOURCE} AND "subjectId" = ${principal.serviceId}`;
      if (rows.length !== 1 || rows[0].active !== true && rows[0].active !== 1) throw new ConflictException("原服务身份占用已释放或不可核定");
    }
  };
}
