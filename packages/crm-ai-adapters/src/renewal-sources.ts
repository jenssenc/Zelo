/** 将原客户/显式订单与已发布知识放入服务器来源快照；不持久化正文、不生成模型结论或授予派发权。 */
import type { Prisma } from '@prisma/client';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { createPublicAiKnowledgeSourceReader } from '@rental-os/ai-native-server/knowledge-persistence';
import { createCrmRenewalMappingReader } from '@rental-os/crm-core/collaboration';
import { CrmError, CrmIdSchema } from '@rental-os/crm-core/contracts';

type Tx = Prisma.TransactionClient;
type Principal = { tenantId: string; subjectId: string; audience: 'operator' };
export function createCrmRenewalSources(input: {
  mapping: Parameters<typeof createCrmRenewalMappingReader<Tx>>[0];
  knowledge: Parameters<typeof createPublicAiKnowledgeSourceReader>[0];
}) {
  const mapping = createCrmRenewalMappingReader(input.mapping), knowledge = createPublicAiKnowledgeSourceReader(input.knowledge);
  const readOn = async (native: Tx, principal: Principal, customerId: string, selection: unknown) => {
    principal = structuredClone(principal); customerId = CrmIdSchema.parse(customerId);
    const objects = await mapping.readOn(native, principal, customerId);
    const documents = await knowledge.readOn(native, { tenantId: principal.tenantId, actorId: principal.subjectId }, selection);
    // 知识读取期间也可能失权，交付前核回原客户及全部映射字段，不拼接不同版本。
    await mapping.revalidateOn(native, principal, objects);
    const snapshot = { contractVersion: 'crm-renewal-sources-v1' as const, tenantId: principal.tenantId,
      ownerId: principal.subjectId, customerId, objects, documents,
      coverage: { orders: objects.mappingCoverage, knowledge: documents.selection.length ? 'selected_chunks' as const : 'no_selection' as const } };
    if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 65536) throw new CrmError('state_conflict', '续租来源超过本次有界容量');
    return { ...snapshot, hash: requestFingerprint(snapshot) };
  };
  return Object.freeze({ readOn, async revalidateOn(native: Tx, principal: Principal, original: Awaited<ReturnType<typeof readOn>>) {
    original = structuredClone(original);
    const current = await readOn(native, principal, original.customerId, original.documents.selection);
    if (requestFingerprint(current) !== requestFingerprint(original)) throw new CrmError('revision_conflict', '续租来源或当前权限已变化');
    return current;
  } });
}
