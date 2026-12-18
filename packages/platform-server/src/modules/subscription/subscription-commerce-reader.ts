/** 原订阅的商业绑定窄读口，供只有参数化SQL的原成员/邀请事务复用。
 * 同一projectSubscriptionState裁定已到期排期，读取不激活排期、不写授权。 */
import { projectSubscriptionState } from "./subscription-state";
import type { SubscriptionTransaction } from "./subscription-store";

interface BoundTerm {
  revision: number; commercePlanVersionId: string | null; plan: string;
  startAt: Date | null; endAt: Date | null; billingAnniversary: Date | null;
}
interface BoundSegment extends Omit<BoundTerm, "revision"> { id: string; status: string; }
export async function readCommerceSubscriptionTerm(tx: Pick<SubscriptionTransaction, "$queryRaw">, tenantId: string, at = new Date()) {
  const current = (await tx.$queryRaw<BoundTerm[]>`SELECT "revision", "commercePlanVersionId", "plan"::text AS "plan", "startAt", "endAt", "billingAnniversary"
    FROM tenant_subscriptions WHERE "tenantId" = ${tenantId}`)[0];
  if (!current) return null;
  const segments = await tx.$queryRaw<BoundSegment[]>`SELECT "id", "status"::text AS "status", "commercePlanVersionId", "plan"::text AS "plan", "startAt", "endAt", "billingAnniversary"
    FROM tenant_subscription_segments WHERE "tenantId" = ${tenantId} AND "status"::text = 'scheduled' ORDER BY "startAt", "id"`;
  return projectSubscriptionState({ ...current, plan: current.plan.toUpperCase() }, segments.map(row => ({ ...row,
    status: row.status.toUpperCase(), plan: row.plan.toUpperCase() })), at,
    segment => ({ commercePlanVersionId: segment.commercePlanVersionId, plan: segment.plan, startAt: segment.startAt, endAt: segment.endAt,
      billingAnniversary: segment.billingAnniversary })).current;
}
