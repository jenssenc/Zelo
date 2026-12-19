/** 原C06只读核验；缺正式范围/导入证据即不可用，不建索引或替换C06权限适配。 */
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { BindingEvidence, type KnowledgeBinding } from "./contracts";
import type { BindingContext } from "./ports";
import { publishedSourceIn, same } from "./source";

export async function bindingEvidenceIn(context: BindingContext, binding: KnowledgeBinding, clock: () => Date) {
  const k = context.knowledge;
  if (!k || k.context.scope.kind !== "tenant") return { status: "not_connected", reason: "knowledge_scope_not_connected", evidence: null } as const;
  if (!k.provenance) return { status: "not_connected", reason: "source_evidence_not_connected", evidence: null } as const;
  const missing = { status: "unavailable", reason: "current_source_unavailable", evidence: null } as const;
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, k.context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || k.context.scope.tenantId !== context.access.tenantId || k.context.actor.kind !== "user"
    || k.context.actor.userId !== context.principal.subjectId || k.context.audience !== context.principal.audience) return missing;
  // 普通草稿与原号恢复不要求选装C06；只有真实知识宿主就绪后才加载原公共服务。
  const { composeKnowledgeServices, KnowledgeError } = await import("@rental-os/ai-native-server/knowledge-persistence");
  try {
    const { source, content } = await publishedSourceIn(context, binding.source.contentId, clock);
    if (!same(source, binding.source)) return missing;
    const original = composeKnowledgeServices(k.ports), before = structuredClone(k.context);
    const { document } = await original.documents.read(k.context, binding.document.documentId);
    const ref = { documentId: document.documentId, documentVersion: document.documentVersion, aclRevision: document.aclRevision };
    const now = clock().getTime();
    if (!same(document.scope, k.context.scope) || !same(ref, binding.document) || document.publication !== "published"
      || document.parsing !== "parsed" || document.indexing !== "indexed" || !Number.isFinite(Date.parse(document.validFrom))
      || Date.parse(document.validFrom) > now || document.validUntil && (!Number.isFinite(Date.parse(document.validUntil)) || Date.parse(document.validUntil) <= now)) return missing;
    const grant = await k.ports.documents.authorization.authorize(k.context, { action: "search", scope: k.context.scope, document, aclRevision: document.aclRevision });
    if (!grant || !same(grant.scope, k.context.scope) || grant.actor.actorKind !== "user" || grant.actor.actorId !== context.principal.subjectId
      || grant.audience !== context.principal.audience || !grant.accessKey) return missing;
    const proof = await k.provenance.readIn(context, source, ref);
    if (!proof?.revision || !same(before, k.context)) return missing;
    const after = await original.documents.read(k.context, document.documentId);
    const latestGrant = await k.ports.documents.authorization.authorize(k.context, { action: "search", scope: k.context.scope, document: after.document, aclRevision: document.aclRevision });
    if (!same(document, after.document) || !same(grant, latestGrant) || !same(proof, await k.provenance.readIn(context, source, ref))) return missing;
    const validFrom = new Date(Math.max(Date.parse(content.publishAt), Date.parse(document.validFrom))).toISOString();
    const ends = [content.expiresAt, document.validUntil].filter((v): v is string => Boolean(v));
    const validUntil = ends.length ? new Date(Math.min(...ends.map(Date.parse))).toISOString() : null;
    return { status: "ready", reason: "ready", evidence: BindingEvidence.parse({ source, document: ref, sourceEvidenceRevision: proof.revision, validFrom, validUntil }) } as const;
  } catch (error) {
    if (error instanceof KnowledgeError || error instanceof Error && "code" in error && ["denied", "not_found"].includes(String(error.code))) return missing;
    throw error;
  }
}
