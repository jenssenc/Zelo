/** 公共邀请是一个真实周期计量来源：每个已持久接受的邀请请求计一次。
 * 撤销、过期和SMTP未知不抹除已发生请求；人类席位预留由CommerceSeats另算。 */
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import type { CommerceUsageAuthority } from "./commerce-usage";
export const MEMBER_INVITATION_METER = "membership.invitations";
export function memberInvitationUsageAuthority(): CommerceUsageAuthority {
  return {
    meterCode: MEMBER_INVITATION_METER, unit: "count", kind: "period_total", periodObservation: "raw_occurrences",
    async confirm(tx, fact) {
      if (fact.quantity !== "1" || fact.adjustment) throw new ConflictException("已创建原邀请请求只计一次，不因撤销或投递状态减计");
      const rows = await tx.$queryRaw<Array<{ createdAt: Date }>>`SELECT "createdAt" FROM tenant_operator_invitations
        WHERE "tenantId" = ${fact.tenantId} AND "id" = ${fact.sourceId}`;
      if (rows.length !== 1 || rows[0].createdAt.getTime() !== fact.occurredAt.getTime()) throw new ConflictException("缺少同事务原邀请事实");
    },
    async observe(tx, scope) {
      const rows = await tx.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS "count" FROM tenant_operator_invitations
        WHERE "tenantId" = ${scope.tenantId} AND "createdAt" >= ${scope.start} AND "createdAt" < ${scope.end}`;
      if (rows.length !== 1) throw new ServiceUnavailableException("原邀请周期用量无法核对");
      return String(rows[0].count);
    }
  };
}
