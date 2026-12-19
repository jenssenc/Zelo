/** 原成员的受限关系读取。使用当前主体与双方 Core 读参加者；不授予映射管理权或自动化执行权。
 * 调用者提供原短事务；无权、歧义和超出扫描范围统一标覆盖不足，不泄露隐藏对象定位。 */
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { coreObjectKey } from "@rental-os/core-contracts";
import { CollaborationDefinitionSchema, CollaborationIdSchema, CollaborationReferenceSchema,
  type CollaborationDefinition, type CollaborationMapping, type CollaborationObjectObservation,
  type CollaborationObjectParticipant, type CollaborationReference } from "@rental-os/core-contracts/collaboration";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PlatformPrincipal } from "@rental-os/platform-contracts";
import type { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import type { AutomationIdentityTransaction } from "../automation/authority";
import { CollaborationObjects } from "./objects";
import { COLLABORATION_MAPPING_PAGE_SIZE, PostgresCollaborationStore } from "./store";

export interface CollaborationMemberSource {
  mapping: { id: string; revision: number; definitionId: string; definitionVersion: number };
  source: CollaborationObjectObservation;
  target: CollaborationObjectObservation;
  /** 当前版本和全部服务器字段的摘要，模型不得自行删字段或换引用。 */
  hash: string;
}
export type CollaborationMemberProjection = Readonly<Omit<CollaborationDefinition["source"], "fields">>
  & { readonly fields: readonly string[] };
const denied = () => new ForbiddenException("当前关联来源不可用");
const sameObject = (left: CollaborationDefinition["source"], right: CollaborationDefinition["source"]) =>
  left.coreId === right.coreId && left.implementationVersion === right.implementationVersion
  && left.objectType === right.objectType && left.containerType === right.containerType;

export class CollaborationMemberReads<Tx extends AutomationIdentityTransaction> {
  private readonly definition: CollaborationDefinition;
  private readonly projection: CollaborationDefinition;
  private readonly objects: CollaborationObjects<Tx>;
  constructor(private readonly principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">, input: {
    definition: CollaborationDefinition;
    /** 由服务端所选 Core 登记的只读字段；不修改原映射或自动化定义版本。 */
    sourceProjection?: CollaborationMemberProjection; targetProjection?: CollaborationMemberProjection;
    memberObjects: readonly CollaborationObjectParticipant<Tx>[];
  }) {
    this.definition = CollaborationDefinitionSchema.parse(input.definition);
    this.projection = CollaborationDefinitionSchema.parse({ ...this.definition,
      source: input.sourceProjection ?? this.definition.source, target: input.targetProjection ?? this.definition.target });
    for (const side of ["source", "target"] as const) {
      if (!sameObject(this.definition[side], this.projection[side])
        || new Set(this.projection[side].fields).size !== this.projection[side].fields.length) throw denied();
    }
    this.objects = new CollaborationObjects(input.memberObjects);
  }
  private async withMember<T>(tx: Tx, principal: PlatformPrincipal, work: () => Promise<T>): Promise<T> {
    const lease = await this.principals.lock(tx, principal, principal.tenantId);
    if (principal.audience !== "operator" || lease.user.isSaasAdmin || lease.user.id !== principal.subjectId
      || lease.user.tenantId !== principal.tenantId) throw denied();
    const result = await work();
    await lease.revalidate();
    return result;
  }
  private actor(principal: PlatformPrincipal) {
    return { tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator" as const };
  }
  private async observe(tx: Tx, principal: PlatformPrincipal, store: PostgresCollaborationStore<Tx>, mapping: CollaborationMapping) {
    if (!mapping.active || mapping.tenantId !== principal.tenantId || mapping.definitionId !== this.definition.id
      || mapping.definitionVersion !== this.definition.version) throw denied();
    const unique = await store.uniqueActiveSource({ ...mapping, source: mapping.source });
    if (!unique || requestFingerprint(unique) !== requestFingerprint(mapping)) throw denied();
    return this.objects.withPair(tx, this.projection, this.actor(principal), mapping, "business", "read", async observations => {
      const value = { mapping: { id: mapping.id, revision: mapping.revision, definitionId: mapping.definitionId,
        definitionVersion: mapping.definitionVersion }, ...observations };
      return { ...value, hash: requestFingerprint(value) } satisfies CollaborationMemberSource;
    }, true);
  }
  /** 最多10条显式映射。complete只指本次有限关系集，不表示客户的全量订单或全部业务事实。 */
  readTargetOn(tx: Tx, principal: PlatformPrincipal, reference: CollaborationReference) {
    principal = structuredClone(principal);
    const target = CollaborationReferenceSchema.parse(reference);
    return this.withMember(tx, principal, () => this.objects.withObject(tx, this.projection.target,
      { actor: this.actor(principal), reference: target, purpose: "business", intent: "read", fields: this.projection.target.fields },
      async current => {
        const store = new PostgresCollaborationStore(tx, principal.tenantId);
        const candidates = await store.byTarget({ definitionId: this.definition.id, definitionVersion: this.definition.version, target });
        const sources: CollaborationMemberSource[] = [];
        let complete = candidates.length <= COLLABORATION_MAPPING_PAGE_SIZE;
        for (const candidate of candidates.slice(0, COLLABORATION_MAPPING_PAGE_SIZE)) {
          if (coreObjectKey(candidate.target) !== coreObjectKey(target)) throw denied();
          try { sources.push(await this.observe(tx, principal, store, candidate)); }
          catch (error) {
            if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error;
            complete = false;
          }
        }
        return { target: current, sources, mappingCoverage: complete ? "complete" as const : "partial" as const };
      }));
  }
  /** 交接、送模和批准前按原映射/对象版本重核；旧摘要本身不授予读权。 */
  revalidateOn(tx: Tx, principal: PlatformPrincipal, original: CollaborationMemberSource) {
    principal = structuredClone(principal); original = structuredClone(original);
    CollaborationIdSchema.parse(original.mapping.id);
    return this.withMember(tx, principal, async () => {
      const store = new PostgresCollaborationStore(tx, principal.tenantId), mapping = await store.mapping(original.mapping.id);
      if (!mapping) throw denied();
      const current = await this.observe(tx, principal, store, mapping);
      if (current.hash !== original.hash || requestFingerprint(current) !== requestFingerprint(original)) throw denied();
      return current;
    });
  }
}
