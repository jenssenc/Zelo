/** 将原客户/显式订单与已发布知识放入服务器来源快照；不持久化正文、不生成模型结论或授予派发权。 */
import type { Prisma } from '@prisma/client';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { createPublicAiKnowledgeSourceReader, unselectedAiKnowledgeSources, type AiKnowledgeSourceSnapshot } from '@rental-os/ai-native-server/knowledge-persistence';
import { createCrmRenewalMappingReader, selectCrmRenewalOrders } from '@rental-os/crm-core/collaboration';
import { CrmError, CrmIdSchema, CrmRenewalSelectionSchema, type CrmRenewalSelection } from '@rental-os/crm-core/contracts';

type Tx = Prisma.TransactionClient;
type Principal = { tenantId: string; subjectId: string; audience: 'operator' };

/** 仅用于当前有原文读取权的审阅响应。正文不写入提案、操作回执或目录。 */
export function projectRenewalExcerpts(documents: AiKnowledgeSourceSnapshot) {
  return documents.chunks.map(({ scope, documentId, documentVersion, chunkId, locator, text }) => {
    if (scope.kind !== 'workspace') throw new CrmError('state_conflict', '知识所属空间已变化');
    return { workspaceId: scope.workspaceId, documentId, documentVersion, chunkId, locator, excerpt: text };
  });
}

export function createCrmRenewalSources(input: {
  mapping: Parameters<typeof createCrmRenewalMappingReader<Tx>>[0] | ReturnType<typeof createCrmRenewalMappingReader<Tx>>;
  knowledge?: Parameters<typeof createPublicAiKnowledgeSourceReader>[0];
}) {
  const mapping = 'readOn' in input.mapping ? input.mapping : createCrmRenewalMappingReader(input.mapping);
  const knowledge = input.knowledge && createPublicAiKnowledgeSourceReader(input.knowledge);
  const readOn = async (native: Tx, principal: Principal, customerId: string, selection: unknown, orders?: CrmRenewalSelection,
    observeDeadline?: (until: number) => void) => {
    principal = structuredClone(principal); customerId = CrmIdSchema.parse(customerId);
    const orderSelection = CrmRenewalSelectionSchema.optional().parse(orders);
    const knowledgeSelection = structuredClone(selection);
    const window = await mapping.readOn(native, principal, customerId);
    const objects = orderSelection ? selectCrmRenewalOrders(window, orderSelection) : window;
    const documents = knowledge
      ? await knowledge.readOn(native, { tenantId: principal.tenantId, actorId: principal.subjectId }, knowledgeSelection, observeDeadline)
      : unselectedAiKnowledgeSources(knowledgeSelection);
    // 知识读取期间也可能失权，交付前核回原客户及全部映射字段，不拼接不同版本。
    await mapping.revalidateOn(native, principal, window);
    // 老版本快照按原窗口复验。用户已选范围时，未选订单只参与窗口校验，不能进入后续模型输入。
    const snapshot = { contractVersion: 'crm-renewal-sources-v1' as const, tenantId: principal.tenantId,
      ownerId: principal.subjectId, customerId, objects, documents, ...(orderSelection ? { orderSelection } : {}),
      coverage: { orders: objects.mappingCoverage, knowledge: documents.selection.length ? 'selected_chunks' as const : 'no_selection' as const } };
    if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 65536) throw new CrmError('state_conflict', '续租来源超过本次有界容量');
    return { ...snapshot, hash: requestFingerprint(snapshot) };
  };
  return Object.freeze({ readOn, async revalidateOn(native: Tx, principal: Principal, original: Awaited<ReturnType<typeof readOn>>,
    observeDeadline?: (until: number) => void) {
    original = structuredClone(original);
    const current = await readOn(native, principal, original.customerId, original.documents.selection, original.orderSelection, observeDeadline);
    if (requestFingerprint(current) !== requestFingerprint(original)) throw new CrmError('revision_conflict', '续租来源或当前权限已变化');
    return current;
  } });
}
