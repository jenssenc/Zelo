/** 企业只收窄销售助手的只读巡检。独立于模型设置和本人原委托，沿租户配置事务按版本保存。 */
import type { Prisma } from '@prisma/client';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import { CrmError, CrmRenewalWatchPolicySchema, type CrmRenewalWatchPolicy,
  type CrmRenewalWatchPolicyChange } from '@rental-os/crm-core/contracts';

type Tx = Prisma.TransactionClient;
const parameter = 'ai-delegation-limits:crm:renewal-review:1';
const conflict = () => new CrmError('revision_conflict', '企业巡检限制已有变化，请重新核对');

/** 只有确实没有企业覆盖记录时才沿用原模板。原始记录损坏不能被解释为取消限制。 */
export async function readWatchPolicyOn(tx: Tx, tenantId: string): Promise<CrmRenewalWatchPolicy> {
  const row = await tx.systemParameterSet.findFirst({ where: { tenantId, module: parameter }, orderBy: { versionNo: 'desc' },
    select: { versionNo: true, status: true, content: true } });
  if (!row) return { revision: 0, limits: { schedule: true, settlement: true,
    periodCalls: { hourly: 200, daily: 200, weekly: 200, monthly: 200 } } };
  const parsed = CrmRenewalWatchPolicySchema.safeParse(row.content);
  if (row.status !== 'EFFECTIVE' || !parsed.success || !row.versionNo || parsed.data.revision !== row.versionNo)
    throw new CrmError('state_conflict', '企业巡检限制暂时无法核对');
  return parsed.data;
}

export async function saveWatchPolicyOn(tx: Tx, context: { tenantId: string; actorId: string },
  command: CrmRenewalWatchPolicyChange) {
  const { tenantId, actorId } = context;
  const { expectedRevision, limits } = command;
  const current = await readWatchPolicyOn(tx, tenantId);
  const revision = expectedRevision + 1;
  const content = CrmRenewalWatchPolicySchema.parse({ revision, limits });
  if (current.revision === revision && hash(current) === hash(content)) return { revision, replayed: true };
  if (expectedRevision !== current.revision) throw conflict();
  if (expectedRevision) {
    const archived = await tx.systemParameterSet.updateMany({
      where: { tenantId, module: parameter, versionNo: expectedRevision, status: 'EFFECTIVE' }, data: { status: 'ARCHIVED' } });
    if (archived.count !== 1) throw conflict();
  }
  await tx.systemParameterSet.create({ data: { tenantId, module: parameter, versionNo: revision,
    status: 'EFFECTIVE', operator: actorId, content } });
  return { revision, replayed: false };
}

export function watchCallLimit({ limits }: CrmRenewalWatchPolicy,
  mandate: Pick<AiDelegationMandateDraft, 'triggerAllowlist' | 'budget'>) {
  const trigger = mandate.triggerAllowlist[0];
  if (mandate.triggerAllowlist.length !== 1 || !(trigger.kind === 'schedule' ? limits.schedule : limits.settlement)) return 0;
  return Math.min(mandate.budget.period.maxCalls, limits.periodCalls[mandate.budget.periodWindow]);
}
