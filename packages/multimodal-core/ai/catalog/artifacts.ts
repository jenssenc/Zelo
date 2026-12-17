/** 只释放原Artifact投影；每个派生来源和收据均复权，不从模型正文推导业务完成。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { ArtifactEnvelope, ArtifactSource, CatalogError, Key, type CatalogPlan } from "./contracts";
import { assertCatalogIdentity } from "./authority";
import { validateCatalogPlan } from "./validation";
import type { ArtifactReleaseSources } from "./ports";
const fingerprint = requestFingerprint;
/** 必须传原依赖链来源；更严格的同字节保留使field/purpose缩写也不能偷渡受限来源。 */
export function validateArtifactLineage(plan: CatalogPlan, raw: unknown, inherited: readonly ArtifactSource[]) {
  const artifact = ArtifactEnvelope.parse(raw), node = plan.nodes.find(value => value.taskId === artifact.taskId);
  if (!node || artifact.definitionCode !== node.definitionCode || !same(artifact.subject, node.subject)) throw new CatalogError("denied", "成果与原节点/主体不符");
  const sources = z.array(ArtifactSource).max(64).parse(inherited), keys = artifact.sources.map(fingerprint);
  if (new Set(keys).size !== keys.length || sources.some(source => !keys.includes(fingerprint(source)))) throw new CatalogError("denied", "成果缺少原派生来源");
  for (const source of artifact.sources) {
    if (source.projection !== plan.subject.businessScope.projection || !source.purposes.includes(artifact.purpose)
      || new Set(source.fields).size !== source.fields.length || new Set(source.purposes).size !== source.purposes.length)
      throw new CatalogError("denied", "成果用途或字段投影超出当前主体");
    if (source.kind === "business" && source.reference.tenantId !== plan.subject.tenantId
      || source.kind === "knowledge" && source.reference.scope.kind !== "platform"
      && (source.reference.scope.kind !== "tenant" || source.reference.scope.tenantId !== plan.subject.tenantId))
      throw new CatalogError("denied", "来源必须属于原同租户范围，跨主体沿原事项事件");
    // 平台公共政策仍须source()原ACL/有效期/外发许可；scope=platform自身不授读取权。
  }
  if (new Set(artifact.receiptReferences.map(value => value.operationId)).size !== artifact.receiptReferences.length)
    throw new CatalogError("invalid", "成果原操作引用重复");
  for (const receipt of artifact.receiptReferences) {
    if (receipt.state === "recorded" ? receipt.receiptReference !== `multimodal:operation:${receipt.operationId}` : receipt.receiptReference !== null)
      throw new CatalogError("invalid", "原收据状态与定位不符");
  }
  return artifact;
}
const same = (left: unknown, right: unknown) => fingerprint(left) === fingerprint(right);
export function createCatalogArtifactConsumer(authority: PublicAccountTaskAuthority, sources: ArtifactReleaseSources) {
  if (!sources?.plan || !sources.original || !sources.inherited || !sources.source || !sources.receipt || !sources.revalidate)
    throw new CatalogError("not_connected", "缺原成果/来源ACL/正文发布门禁");
  return Object.freeze({ async read(raw: unknown) {
    const query = z.object({ taskId: Key.max(36), resultId: Key }).strict().parse(raw);
    authority.assertCurrent(); const context = await authority.actions.resolve(query.taskId, "read_step_terminal");
    const saved = await sources.plan(context, query.taskId), checked = validateCatalogPlan(saved.plan, saved.sceneCode);
    if (checked.plan.nodes.length > 1) throw new CatalogError("not_connected", "多Agent原成果委托与根子授权出口未接通");
    const identity = assertCatalogIdentity(context, checked.plan.subject, checked.template.ownerCode);
    await sources.revalidate(context, checked.plan.subject);
    const inherited = await sources.inherited(context, query.taskId, query.resultId);
    const artifact = validateArtifactLineage(checked.plan, await sources.original(context, query.taskId, query.resultId), inherited);
    if (artifact.taskId !== query.taskId || artifact.resultId !== query.resultId) throw new CatalogError("denied", "原成果定位不符");
    for (const source of artifact.sources) await sources.source(context, artifact.subject, source, artifact.purpose);
    for (const receipt of artifact.receiptReferences)
      if (!same(receipt, await sources.receipt(context, artifact.subject, receipt.operationId))) throw new CatalogError("changed", "原业务结果已变化");
    const after = await sources.original(context, query.taskId, query.resultId), inheritedAfter = await sources.inherited(context, query.taskId, query.resultId);
    if (!same(artifact, after) || !same(inherited, inheritedAfter) || !same(saved, await sources.plan(context, query.taskId)))
      throw new CatalogError("changed", "原成果/受限来源或原计划已变化");
    for (const source of artifact.sources) await sources.source(context, artifact.subject, source, artifact.purpose);
    await sources.revalidate(context, artifact.subject); authority.assertCurrent();
    if (identity !== assertCatalogIdentity(await authority.actions.resolve(query.taskId, "read_step_terminal"), artifact.subject, checked.template.ownerCode))
      throw new CatalogError("denied", "成果交付前主体已变化");
    return artifact;
  } });
}
