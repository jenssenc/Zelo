/** 人类席位直接观察原User及有效邀请；不建重复账。所有正式写入持有同一Tenant父锁。
 * 未绑定commerce的旧租户保持原规则；绑定缺版本或期限未知时拒绝新增，不当无限配额。 */
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import type { CommerceOccupancy } from "@rental-os/platform-contracts/commerce";
import { readCommerceSubscriptionTerm } from "../subscription/subscription-commerce-reader";
import type { CommerceSql } from "./commerce-store";
import { readCommercePlan } from "./commerce-store";
import { CommerceUsage } from "./commerce-usage";
import { memberInvitationUsageAuthority, MEMBER_INVITATION_METER } from "./commerce-membership-usage";

/** 只有宿主显式装配此参加者，普通管理/邀请构造保持原行为。 */
export interface CommerceMemberSeats {
  beforeMemberWrite(tx: CommerceSql, tenantId: string, input: { userId?: string; account: string; active: boolean }): Promise<void>;
  beforeInvitation(tx: CommerceSql, tenantId: string, email: string): Promise<void>;
  invitationCreated(tx: CommerceSql, tenantId: string, id: string, createdAt: Date): Promise<void>;
}
export const COMMERCE_MEMBER_SEATS = Symbol("platform.commerce.member-seats");
type CountRow = { count: number | bigint | string };
function count(rows: CountRow[]): number {
  const n = rows.length === 1 ? Number(rows[0].count) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new ServiceUnavailableException("原席位占用无法核对");
  return n;
}

export class CommerceSeats implements CommerceMemberSeats {
  constructor(readonly usage = new CommerceUsage([memberInvitationUsageAuthority()])) {}
  async observe(tx: CommerceSql, tenantId: string, at?: Date): Promise<CommerceOccupancy | null> {
    await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
    // 新字段只能由所选正式schema供给。旧宿主根本不装配本参加者，不能查询失败后假装legacy。
    const current = await readCommerceSubscriptionTerm(tx, tenantId, at);
    if (!current?.commercePlanVersionId) return null;
    const plan = await readCommercePlan(tx, current.commercePlanVersionId);
    if (!plan || current.plan !== "STANDARD") throw new ServiceUnavailableException("原商业目录版本或映射不可用");
    const members = count(await tx.$queryRaw<CountRow[]>`SELECT COUNT(*) AS "count" FROM "User"
      WHERE "tenantId" = ${tenantId} AND "isActive" = TRUE AND "isSaasAdmin" = FALSE`);
    // 旧导入的邀请若已有原成员，不重复预留；原接受入口仍拒绝已有账号。
    const reserved = count(await tx.$queryRaw<CountRow[]>`SELECT COUNT(DISTINCT i."email") AS "count" FROM tenant_operator_invitations i
      WHERE i."tenantId" = ${tenantId} AND i."status" = 'pending' AND i."expiresAt" > COALESCE(CAST(${at ?? null} AS TIMESTAMP(3)), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
      AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = i."tenantId" AND u."account" = i."email")`);
    const services = count(await tx.$queryRaw<CountRow[]>`SELECT COUNT(*) AS "count" FROM commerce_service_occupancies
      WHERE "tenantId" = ${tenantId} AND "active" = TRUE`);
    return { activeMembers: members, reservedInvitations: reserved, humanLimit: plan.policy.humanSeats,
      serviceIdentities: services, serviceLimit: plan.policy.serviceIdentities,
      overLimit: members + reserved > plan.policy.humanSeats || services > plan.policy.serviceIdentities };
  }

  private async requireTerm(tx: CommerceSql, tenantId: string) {
    const current = await readCommerceSubscriptionTerm(tx, tenantId);
    const now = new Date();
    if (!current?.startAt || !current.endAt || current.startAt > now || current.endAt <= now)
      throw new ConflictException("商业订阅尚未生效或已到期，保留原结果与续费入口，当前不能新增占用");
  }

  async beforeMemberWrite(tx: CommerceSql, tenantId: string, input: { userId?: string; account: string; active: boolean }) {
    const occupancy = await this.observe(tx, tenantId);
    if (!occupancy || !input.active) return;
    const rows = input.userId ? await tx.$queryRaw<Array<{ account: string; isActive: boolean | number; isSaasAdmin: boolean | number }>>`
      SELECT "account", "isActive", "isSaasAdmin" FROM "User" WHERE "id" = ${input.userId} AND "tenantId" = ${tenantId}` : [];
    if (rows[0]?.isSaasAdmin) throw new ConflictException("SaaS经营者身份不属于租户人类席位");
    const wasActive = rows[0]?.isActive === true || rows[0]?.isActive === 1;
    if (wasActive && rows[0].account === input.account) return;
    await this.requireTerm(tx, tenantId);
    // 同邮箱有效邀请转正式成员净占用不增加；停用成员的旧邀请不算预留。
    const reservation = input.userId ? 0 : count(await tx.$queryRaw<CountRow[]>`SELECT COUNT(*) AS "count" FROM tenant_operator_invitations
      WHERE "tenantId" = ${tenantId} AND "email" = ${input.account} AND "status" = 'pending' AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')`);
    // 已有人改账号可能使旧邀请重新变成有效预留，必须一起计算，不利用改名绕过容量。
    const releasedAccount = wasActive && rows[0].account !== input.account
      ? count(await tx.$queryRaw<CountRow[]>`SELECT COUNT(*) AS "count" FROM tenant_operator_invitations
          WHERE "tenantId" = ${tenantId} AND "email" = ${rows[0].account} AND "status" = 'pending' AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')`) : 0;
    const projected = occupancy.activeMembers + occupancy.reservedInvitations + (wasActive ? 0 : 1) - Math.min(1, reservation) + Math.min(1, releasedAccount);
    if (projected > occupancy.humanLimit && projected > occupancy.activeMembers + occupancy.reservedInvitations)
      throw new ConflictException("人类席位已满（含管理员与有效邀请预留）；请先调整套餐或释放原占用");
  }

  async beforeInvitation(tx: CommerceSql, tenantId: string, email: string) {
    const occupancy = await this.observe(tx, tenantId);
    if (!occupancy) return;
    await this.requireTerm(tx, tenantId);
    const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "User" WHERE "tenantId" = ${tenantId} AND "account" = ${email} LIMIT 1`;
    if (existing.length) throw new ConflictException("该邮箱已有原成员，不能重复预留席位");
    if (occupancy.activeMembers + occupancy.reservedInvitations >= occupancy.humanLimit)
      throw new ConflictException("人类席位已满，不能创建新的邀请预留");
  }

  /** 原邀请已插入但尚未提交；计量拒绝时邀请/通知/预留一起回滚，没有出站。 */
  async invitationCreated(tx: CommerceSql, tenantId: string, id: string, createdAt: Date) {
    const current = await readCommerceSubscriptionTerm(tx, tenantId);
    if (!current?.commercePlanVersionId) return;
    const plan = await readCommercePlan(tx, current.commercePlanVersionId);
    if (!plan) throw new ServiceUnavailableException("原商业目录不可用");
    if (plan.policy.usage.some(row => row.code === MEMBER_INVITATION_METER))
      await this.usage.record(tx, { tenantId, meterCode: MEMBER_INVITATION_METER, sourceId: id, quantity: "1", occurredAt: createdAt });
  }
}
