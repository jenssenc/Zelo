/** T01当前来源选择，消费原MM04/C06与绑定版本；不建Task、索引、身份或模型调用。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { KnowledgeSearchInput, KnowledgeSelection } from "../common/contracts";
import type { CommonKnowledgeSources, CommonReadContext } from "../common/ports";
import { withMultimodalNative } from "../../src/postgres";
import { BindingProjection, type KnowledgeBinding } from "../../src/knowledge-bindings/contracts";
import type { BindingContext } from "../../src/knowledge-bindings/ports";
import { bindingEvidenceIn } from "../../src/knowledge-bindings/knowledge";
import { denied, readableSourceIn, same } from "../../src/knowledge-bindings/source";
import { knowledgeReadGuard } from "./read-context";
import type { KnowledgeReferenceSources } from "./references";
export { withKnowledgeReferenceSourcesIn, type KnowledgeReferenceOptions, type KnowledgeReferenceSources } from "./references";
export { readKnowledgeSourceIn, type KnowledgeSourceReadOptions } from "./source-read";

export interface KnowledgeSourceOptions {
  context: BindingContext;
  /** 由原场景/Task权威选定，模型和HTTP不得提供或改成另一类角色。 */
  projection: KnowledgeBinding["projection"];
  /** 非内容/所属企业引用须消费原订单/关系读权，缺失时拒绝，不能按ID猜测关联。 */
  references?: KnowledgeReferenceSources;
  clock?: () => Date;
}
export async function withKnowledgeSourcesIn<T>(options: KnowledgeSourceOptions,
  work: (source: CommonKnowledgeSources | undefined) => Promise<T>): Promise<T> {
  const { context } = options, k = context.knowledge, clock = options.clock ?? (() => new Date());
  const projection = BindingProjection.parse(options.projection);
  // 此处不把workspace知识适配到tenant；未接正式范围不提供假空知识源。
  if (!k || k.context.scope.kind !== "tenant" || !k.provenance) return work(undefined);
  return withMultimodalNative(context.store, async native => {
    if (context.native !== native) denied("知识选择须参加原Core事务");
    let active = true, accepting = true;
    const assertCall = knowledgeReadGuard(context, native, () => active, projection);
    const completed = new Map<CommonReadContext, { references: KnowledgeSearchInput["references"]; bindings: KnowledgeBinding[] }>();
    const assertReferences = async (call: CommonReadContext, references: KnowledgeSearchInput["references"], bindings: readonly KnowledgeBinding[]) => {
      try { await options.references!.assertIn(call, references, bindings); return true; }
      catch (error) {
        if (error instanceof Error && "code" in error && ["denied", "not_found"].includes(String(error.code))) return false;
        throw error;
      }
    };
    const source: CommonKnowledgeSources = { ports: k.ports, async selectIn(call, input) {
      if (!accepting) denied("原知识来源读取已结束");
      const parsed = KnowledgeSearchInput.parse(input);
      await assertCall(call);
      const rows = await context.bindings.candidates(parsed.categoryId, projection);
      await assertCall(call);
      if (!rows.length) return null;
      if (rows.length > 50 || new Set(rows.map(row => row.id)).size !== rows.length) denied();
      let selected = rows.filter(row => !parsed.references.length || parsed.references.some(ref =>
        ref.kind === "content" ? row.source.contentId === ref.id && row.source.contentRevision === ref.revision
          : ref.kind === "enterprise" ? row.source.enterpriseId === ref.id : true));
      if (!selected.length) return null;
      const managed = parsed.references.filter(ref => ref.kind === "order" || ref.kind === "party");
      if (managed.length && !options.references) return null;
      if (managed.length && options.references?.selectIn) {
        let scoped: readonly KnowledgeBinding[];
        try { scoped = await options.references.selectIn(call, managed, selected); }
        catch (error) {
          if (error instanceof Error && "code" in error && ["denied", "not_found"].includes(String(error.code))) return null;
          throw error;
        }
        await assertCall(call);
        if (scoped.length > selected.length || new Set(scoped.map(row => row.id)).size !== scoped.length
          || scoped.some(row => !selected.some(original => same(row, original)))) denied("引用读权只能缩窄原知识候选");
        selected = [...scoped];
        if (!selected.length) return null;
      }
      const proofs = [];
      for (const row of selected) {
        if (row.tenantId !== context.access.tenantId || row.source.categoryId !== parsed.categoryId || row.projection !== projection
          || row.state !== "active" || !row.evidence) return null;
        try {
          await readableSourceIn(context, row, clock);
          const proof = await bindingEvidenceIn(context, row, clock);
          if (proof.status !== "ready" || !same(row.evidence, proof.evidence)) return null;
          proofs.push(proof.evidence);
        } catch (error) {
          if (error instanceof Error && "code" in error && ["denied", "not_found"].includes(String(error.code))) return null;
          throw error;
        }
      }
      if (managed.length && !await assertReferences(call, managed, selected)) return null;
      // 明确给出的内容/企业引用必须全部命中，不静默忽略陈旧或跨范围引用。
      if (parsed.references.some(ref => ref.kind === "content" ? !selected.some(row => row.source.contentId === ref.id && row.source.contentRevision === ref.revision)
        : ref.kind === "enterprise" ? !selected.some(row => row.source.enterpriseId === ref.id) : false)) return null;
      if (new Set(selected.map(row => row.document.documentId)).size !== selected.length) return null;
      if (!same(rows, await context.bindings.candidates(parsed.categoryId, projection))) return null;
      for (const row of selected) {
        await readableSourceIn(context, row, clock);
        if (!same(row.evidence, (await bindingEvidenceIn(context, row, clock)).evidence)) return null;
      }
      if (managed.length && !await assertReferences(call, managed, selected)) return null;
      await assertCall(call);
      const read = { references: structuredClone(managed), bindings: structuredClone(selected) }, previous = completed.get(call);
      if (previous && !same(previous, read)) denied("同一次知识读取不能替换来源版本");
      completed.set(call, read);
      return KnowledgeSelection.parse({ categoryId: parsed.categoryId, projection,
        bindingRevision: requestFingerprint({ bindings: selected, proofs }), documents: selected.map(row => row.document) });
    } };
    try {
      const result = await work(source);
      accepting = false;
      for (const [call, read] of completed) {
        await assertCall(call);
        if (read.references.length && !await assertReferences(call, read.references, read.bindings)) denied("知识引用在来源释放前已不可用");
        for (const row of read.bindings) {
          if (!same(row, await context.bindings.get(row.id))) denied("知识绑定在来源释放前已换版");
          await readableSourceIn(context, row, clock);
          const proof = await bindingEvidenceIn(context, row, clock);
          if (proof.status !== "ready" || !same(row.evidence, proof.evidence)) denied("知识来源在释放前已不可用");
        }
        await assertCall(call);
      }
      await context.revalidate();
      for (const call of completed.keys()) await assertCall(call);
      return result;
    } finally { active = false; completed.clear(); }
  });
}
