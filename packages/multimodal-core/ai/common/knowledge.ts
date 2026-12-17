/** T01复用C06检索、逐文档/片段ACL和原版本；分类绑定缺失时不检索其他知识库凑候选。 */
import { isDeepStrictEqual } from "node:util";
import { composeKnowledgeServices } from "@rental-os/ai-native-server/knowledge-persistence";
import { AI_KNOWLEDGE_DRAFT_SCHEMAS } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { KnowledgeSearchOutput, KnowledgeSelection, type KnowledgeSearchInput } from "./contracts";
import type { CommonToolCall, CommonToolLimits } from "./ports";

export async function searchKnowledge(input: KnowledgeSearchInput, call: CommonToolCall, limits: CommonToolLimits) {
  const base = { projection: null, bindingRevision: null, matches: [], manualEntry: { kind: "not_connected", reason: "knowledge_entry_not_bound" } } as const;
  const result = (value: unknown) => KnowledgeSearchOutput.parse(value);
  if (!call.knowledge) return result({ ...base, status: "not_connected", missing: ["knowledge_ports", "category_source_binding"] });
  const sources = call.knowledge, selected = await sources.selectIn(call, input);
  call.signal.throwIfAborted();
  if (!selected) return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
  const selection = KnowledgeSelection.parse(selected);
  if (selection.categoryId !== input.categoryId || selection.documents.length > limits.maxSourceRows
    || new Set(selection.documents.map(item => item.documentId)).size !== selection.documents.length
    || call.principal.audience === "client" && !["public", "client"].includes(selection.projection)
    || call.principal.audience === "operator" && selection.projection === "client")
    return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
  // 仅替换原C06的获权候选选择：实际search、repository、authorization、content、cache仍取原公开端口。
  // C06随后对每个版本执行search/read_body/snippet/resolve_source复权；不调用context.invoke/Gateway。
  const original = composeKnowledgeServices({ ...sources.ports, selection: { async select(context, after) {
    if (after || !isDeepStrictEqual(context, call.context)) return null;
    call.signal.throwIfAborted();
    const grant = await sources.ports.documents.authorization.authorize(context, { action: "search", scope: context.scope });
    if (!grant) return null;
    return { grant, documents: structuredClone(selection.documents) };
  } } });
  const recall = await original.retrieval.recall(call.context, { requestId: call.context.requestId, query: input.question,
    limit: Math.min(input.limit, limits.maxSourceRows, 20) });
  call.signal.throwIfAborted();
  const schemas = { ...AI_EXECUTION_CONTEXT_SCHEMAS, ...AI_KNOWLEDGE_DRAFT_SCHEMAS };
  if (!validateAiLeafSchemaValue(AI_KNOWLEDGE_DRAFT_SCHEMAS.AiKnowledgeRecallDraft, recall, schemas))
    return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
  if (recall.status === "unavailable") return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
  const projected = { ...base, projection: selection.projection, bindingRevision: selection.bindingRevision };
  if (recall.status === "not_ready" || recall.status === "failed") return result({ ...projected, status: recall.status, missing: [recall.reason] });
  const matches = [];
  if (recall.status === "ready") for (const match of recall.matches) {
    call.signal.throwIfAborted();
    const source = match.source;
    if (source.kind !== "document" || !selection.documents.some(ref => ref.documentId === source.documentId
      && ref.documentVersion === source.documentVersion && ref.aclRevision === source.aclRevision))
      return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
    const { document } = await original.documents.read(call.context, source.documentId);
    const now = sources.ports.documents.clock.now();
    if (document.documentVersion !== source.documentVersion || document.aclRevision !== source.aclRevision || document.publication !== "published"
      || document.parsing !== "parsed" || document.indexing !== "indexed" || !Number.isFinite(Date.parse(document.validFrom))
      || Date.parse(document.validFrom) > now || document.validUntil && (!Number.isFinite(Date.parse(document.validUntil)) || Date.parse(document.validUntil) <= now))
      return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
    // 元数据读取与片段之间也可能撤权/换版；末次来源复权不能用先前缓存代替。
    const current = await original.sources.readChunk(call.context, source);
    if (current.text !== match.excerpt) return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
    matches.push({ source, title: document.title, excerpt: current.text, validFrom: document.validFrom,
      validUntil: document.validUntil ?? null, trust: "untrusted_data" as const });
  }
  if (!isDeepStrictEqual(selection, await sources.selectIn(call, input))) return result({ ...base, status: "unavailable", missing: ["current_source_access"] });
  return result({ ...projected, status: matches.length ? "ready" : "no_results", matches, missing: matches.length ? [] : ["matching_excerpt"] });
}
