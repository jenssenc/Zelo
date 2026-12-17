/** 明确选择后的原知识片段读取。须在原知识来源回调内await；不接URL、文件路径、Gateway或新事务。 */
import { isDeepStrictEqual as same } from "node:util";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { composeKnowledgeServices, KnowledgeError } from "@rental-os/ai-native-server/knowledge-persistence";
import { KnowledgeSearchInput, KnowledgeDocumentSource, KnowledgeSelection, KnowledgeSearchOutput } from "../../src/knowledge-bindings/reference-contracts";
import type { CommonKnowledgeSources, CommonReadContext } from "../common/ports";

export interface KnowledgeSourceReadOptions {
  /** 同一次withKnowledgeSourcesIn的原调用上下文及来源；宿主持有Native与读取寿命。 */
  call: CommonReadContext;
  sources: CommonKnowledgeSources | undefined;
  /** 宿主捕获的原请求、同源结果与逐条明确选择，不由当前页面重新盖上定位或授权。 */
  input: KnowledgeSearchInput;
  result: KnowledgeSearchOutput;
  source: KnowledgeDocumentSource;
}
type KnowledgeServices = ReturnType<typeof composeKnowledgeServices>;
type Selection = ReturnType<typeof KnowledgeSelection.parse>;
type DocumentRecord = Awaited<ReturnType<KnowledgeServices["documents"]["read"]>>;
type EmptyStatus = "not_connected" | "unavailable" | "not_ready" | "failed";
const unavailable = (): never => { throw new KnowledgeError("unavailable"); };
const empty = (status: EmptyStatus, missing: KnowledgeSearchOutput["missing"], selection?: Selection) => KnowledgeSearchOutput.parse({
  status, projection: selection?.projection ?? null, bindingRevision: selection?.bindingRevision ?? null, matches: [], missing,
  manualEntry: { kind: "not_connected", reason: "knowledge_entry_not_bound" }
});

export async function readKnowledgeSourceIn(options: KnowledgeSourceReadOptions): Promise<KnowledgeSearchOutput> {
  const input = KnowledgeSearchInput.parse(options.input), previous = KnowledgeSearchOutput.parse(options.result);
  const source = KnowledgeDocumentSource.parse(options.source), { call, sources } = options;
  const { principal, context, native, signal, revalidate } = call;
  const requestHash = requestFingerprint([options.input, options.result, options.source]);
  const principalHash = requestFingerprint(principal), contextHash = requestFingerprint(context);
  const ports = sources?.ports;
  // 只捕获本次实际读取参加者；端口或方法换绑不能继续释放原正文。
  const participants = () => [sources?.ports, sources?.selectIn, ports?.documents, ports?.content,
    ports?.documents?.repository, ports?.documents?.repository?.read,
    ports?.documents?.authorization, ports?.documents?.authorization?.authorize,
    ports?.documents?.clock, ports?.documents?.clock?.now, ports?.content?.chunk] as const;
  const originals = participants();
  const stable = () => {
    signal.throwIfAborted();
    if (options.call !== call || options.sources !== sources || call.principal !== principal || call.context !== context
      || call.native !== native || call.signal !== signal || call.revalidate !== revalidate
      || requestHash !== requestFingerprint([options.input, options.result, options.source])
      || principalHash !== requestFingerprint(call.principal) || contextHash !== requestFingerprint(call.context)
      || participants().some((value, index) => value !== originals[index])) unavailable();
  };
  const check = async () => { stable(); await call.revalidate(); stable(); };
  const finish = async (value: KnowledgeSearchOutput) => { await check(); return value; };
  let services: KnowledgeServices | undefined;
  try {
    await check();
    if (!sources) return await finish(empty("not_connected", ["knowledge_ports", "category_source_binding"]));
    const matches = previous.matches.filter(match => same(match.source, source));
    if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
      || context.actor.kind !== "user" || context.actor.userId !== principal.subjectId || context.audience !== principal.audience
      || context.scope.kind !== "tenant" || context.scope.tenantId !== principal.tenantId || source.scope.tenantId !== principal.tenantId
      || previous.status !== "ready" || previous.bindingRevision === null || previous.projection === null || previous.missing.length
      || previous.matches.length > input.limit
      || matches.length !== 1 || (principal.audience === "client" ? !["public", "client"].includes(previous.projection)
        : principal.audience !== "operator" || previous.projection === "client"))
      return await finish(empty("unavailable", ["current_source_access"]));
    const selected = await sources.selectIn(call, structuredClone(input));
    await check();
    if (!selected) return await finish(empty("unavailable", ["current_source_access"]));
    const selection = KnowledgeSelection.parse(selected);
    if (selection.categoryId !== input.categoryId || selection.bindingRevision !== previous.bindingRevision || selection.projection !== previous.projection
      || new Set(selection.documents.map(document => document.documentId)).size !== selection.documents.length
      || !selection.documents.some(document => document.documentId === source.documentId
        && document.documentVersion === source.documentVersion && document.aclRevision === source.aclRevision))
      return await finish(empty("unavailable", ["current_source_access"]));
    const selectionHash = requestFingerprint(selection);
    const currentSelection = async () => {
      await check();
      const current = await sources.selectIn(call, structuredClone(input));
      await check();
      if (!current || requestFingerprint(KnowledgeSelection.parse(current)) !== selectionHash) unavailable();
    };
    try { services = composeKnowledgeServices(ports!); }
    catch (error) {
      if (error instanceof KnowledgeError && error.code === "unavailable") return await finish(empty("not_connected", ["knowledge_ports"]));
      throw error;
    }
    const documentState = (record: DocumentRecord): KnowledgeSearchOutput | undefined => {
      const document = record.document, now = ports!.documents.clock.now(), until = document.validUntil;
      if (!Number.isFinite(now) || document.documentId !== source.documentId || document.documentVersion !== source.documentVersion
        || document.aclRevision !== source.aclRevision || !same(document.scope, source.scope) || document.publication !== "published"
        || !Number.isFinite(Date.parse(document.validFrom)) || Date.parse(document.validFrom) > now
        || until !== undefined && (!Number.isFinite(Date.parse(until)) || Date.parse(until) <= now || Date.parse(until) <= Date.parse(document.validFrom)))
        return empty("unavailable", ["current_source_access"]);
      if (document.parsing === "failed" || document.parsing === "rejected") return empty("failed", ["parse_failed"], selection);
      if (document.indexing === "failed") return empty("failed", ["index_failed"], selection);
      if (document.parsing !== "parsed") return empty("not_ready", ["parsing"], selection);
      if (document.indexing !== "indexed") return empty("not_ready", ["not_indexed"], selection);
    };
    const before = await services.documents.read(context, source.documentId);
    await currentSelection();
    const blocked = documentState(before);
    if (blocked) return await finish(blocked);
    // 查看原来源额外消费resolve_source及read_body ACL；原片段方法还核定位、版本与前后授权。
    const chunk = await services.sources.readChunk(context, source, "resolve_source");
    await check();
    const after = await services.documents.read(context, source.documentId);
    await check();
    const changed = documentState(after);
    if (changed) return await finish(changed);
    const originalSource = KnowledgeDocumentSource.parse({ kind: "document", documentId: chunk.documentId, documentVersion: chunk.documentVersion,
      chunkId: chunk.chunkId, aclRevision: chunk.aclRevision, scope: chunk.scope, locator: chunk.locator });
    const document = after.document, match = matches[0];
    if (!same(before, after) || !same(source, originalSource) || chunk.text !== match.excerpt
      || document.title !== match.title || document.validFrom !== match.validFrom || (document.validUntil ?? null) !== match.validUntil) unavailable();
    const result = KnowledgeSearchOutput.parse({ status: "ready", projection: selection.projection, bindingRevision: selection.bindingRevision,
      matches: [{ source: originalSource, title: document.title, excerpt: chunk.text, validFrom: document.validFrom,
        validUntil: document.validUntil ?? null, trust: "untrusted_data" }], missing: [], manualEntry: previous.manualEntry });
    await currentSelection();
    const finalState = documentState(after);
    if (finalState) return await finish(finalState);
    return result;
  } catch (error) {
    stable();
    await check();
    if (error instanceof KnowledgeError && error.code === "unavailable") return empty("unavailable", ["current_source_access"]);
    // 原主体、Native、寿命、取消及其他真实失败向原宿主传播，不用空成功或换请求再读。
    throw error;
  } finally {
    // 本次compose的局部缓存不在回调结束后保留正文或其原过期计时器。
    if (services && services.cache.stats().entries) services.cache.invalidate(source.scope, source.documentId);
  }
}
