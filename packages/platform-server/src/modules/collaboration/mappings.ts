/** 显式关系用例。修改和原操作同事务保存；同名资料不会生成关联，修正也不重写既有协作引用。 */
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { coreObjectKey } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CollaborationCandidateQuerySchema, CollaborationCandidateSchema, CollaborationIdSchema, CollaborationReferenceSchema,
  CollaborationMappingSchema, SaveCollaborationMappingSchema,
  type CollaborationDefinition, type CollaborationMapping, type CollaborationObjectObservation, type CollaborationReference,
  type CollaborationRegistry } from "@rental-os/core-contracts/collaboration";
import type { AutomationActor, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import { CollaborationMappingRejectionSchema } from "@rental-os/core-contracts/collaboration/http";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { AutomationManagementAuthority } from "../automation/authority";
import { AUTOMATION_TRANSACTION_OPTIONS, type AutomationDatabase, type AutomationTransaction } from "../automation/store";
import { CollaborationObjects } from "./objects";
import { COLLABORATION_HISTORY_PAGE_SIZE, COLLABORATION_MAPPING_PAGE_SIZE, PostgresCollaborationStore } from "./store";

function candidateId(actor: AutomationActor, definition: CollaborationDefinition,
  pair: { source: CollaborationObjectObservation; target: CollaborationObjectObservation }) {
  return requestFingerprint({ actor, definition, source: pair.source, target: pair.target });
}

export class CollaborationMappings<Tx extends AutomationTransaction> {
  constructor(private readonly database: AutomationDatabase<Tx>, private readonly authority: AutomationManagementAuthority<Tx>,
    readonly registry: CollaborationRegistry, readonly objects: CollaborationObjects<Tx>, private readonly clock: () => Date = () => new Date()) {}
  definition(id: string, version: number): CollaborationDefinition {
    const value = this.registry.resolve(id, version);
    if (!value) throw new NotFoundException("所选协作版本未装配");
    return value;
  }
  private actor(user: SystemUserRow): AutomationActor { return { tenantId: user.tenantId, userId: user.id, audience: "operator" }; }
  private run<T>(work: (transaction: Tx, store: PostgresCollaborationStore<Tx>, actor: AutomationActor) => Promise<T>): Promise<T> {
    return this.database.$transaction(transaction => this.authority.withCurrent(transaction,
      user => work(transaction, new PostgresCollaborationStore(transaction, user.tenantId), this.actor(user))), AUTOMATION_TRANSACTION_OPTIONS);
  }
  /** 只按用户选定的两个对象查询，禁止用模糊业务字段拼接关系。 */
  candidate(input: unknown) {
    const query = CollaborationCandidateQuerySchema.parse(input);
    const { definitionId, definitionVersion } = query;
    const definition = this.definition(definitionId, definitionVersion);
    const references = { source: { ...query.source, revision: query.source.revision ?? "current" },
      target: { ...query.target, revision: query.target.revision ?? "current" } };
    return this.run((tx, store, actor) => this.objects.withPair(tx, definition, actor, references, "business", "read", async pair => {
      if (query.source.revision && query.source.revision !== pair.source.reference.revision
        || query.target.revision && query.target.revision !== pair.target.reference.revision) throw new ConflictException("所选对象已变化");
      const active = await store.bySource({ definitionId, definitionVersion, source: pair.source.reference, activeOnly: true });
      if (active.length) throw new ConflictException("请在原关联中核对来源状态");
      return CollaborationCandidateSchema.parse({ candidateId: candidateId(actor, definition, pair), status: "unverified_candidate",
        definitionId, definitionVersion, ...pair, observedAt: this.clock().toISOString() });
    }, true));
  }
  save(input: unknown): Promise<CollaborationMapping> {
    const command = SaveCollaborationMappingSchema.parse(input), definition = this.definition(command.definitionId, command.definitionVersion);
    let rejection: ConflictException | ForbiddenException | NotFoundException | undefined;
    return this.run(async (transaction, store, actor) => {
      const fingerprint = requestFingerprint({ actor, command }), previous = await store.receipt(command.operationId);
      if (previous) {
        if (previous.actorId !== actor.userId || previous.fingerprint !== fingerprint) throw new ConflictException("原关联操作键已用于其他输入");
        return this.objects.withPair(transaction, definition, actor, previous.mapping, "original_receipt", "read", async () => previous.mapping);
      }
      let writing = false;
      try {
        const current = command.id ? await store.mapping(command.id) : null;
        if (command.id && !current) throw new NotFoundException("原关联不存在");
        if (current && (current.revision !== command.expectedRevision || current.definitionId !== command.definitionId
          || current.definitionVersion !== command.definitionVersion || coreObjectKey(current.source) !== coreObjectKey(command.source)))
          throw new ConflictException("来源、协作版本或原修订变化，不能覆盖已有关系");
        const save = () => this.objects.withPair(transaction, definition, actor, command, "business", "link", async pair => {
          // 先查原收据，再在同一租户和对象锁下比对成员看到的依据。并行窗口不得建立第二条有效关系。
          if (command.candidateId) {
            if (command.candidateId !== candidateId(actor, definition, pair)
              || (await store.bySource({ ...command, activeOnly: true })).length) throw new ConflictException("候选依据或来源关系已变化");
          }
          const now = this.clock().toISOString();
          const mapping = CollaborationMappingSchema.parse({ id: current?.id ?? `link_${randomUUID()}`, tenantId: actor.tenantId,
            definitionId: command.definitionId, definitionVersion: command.definitionVersion, revision: command.expectedRevision + 1,
            source: command.source, target: command.target, active: command.active, reason: command.reason,
            createdBy: current?.createdBy ?? actor.userId, updatedBy: actor.userId, createdAt: current?.createdAt ?? now, updatedAt: now });
          writing = true;
          await store.save(mapping, command.expectedRevision, { operationId: command.operationId, actorId: actor.userId, fingerprint });
          return mapping;
        }, !!command.candidateId);
        // 修正必须同时有权处置旧关系；不能借新目标覆盖当前无权的旧对象。
        return await (current ? this.objects.withPair(transaction, definition, actor, current, "business", "read", observations =>
          this.objects.withPair(transaction, definition, actor,
            { source: observations.source.reference, target: observations.target.reference }, "business", "link", save)) : save());
      } catch (error) {
        // 原收据检查在同租户锁内；只标记尚未调用存储的确定拒绝。已用原键、写入/提交异常保持unknown。
        if (!writing && (error instanceof ConflictException || error instanceof ForbiddenException || error instanceof NotFoundException)) rejection = error;
        throw error;
      }
    }).catch(error => {
      // 必须等原事务拒绝原错误；提交失败或被其他错误替换时不能给出未提交证明。
      if (!rejection || error !== rejection) throw error;
      const body = CollaborationMappingRejectionSchema.parse({ code: "collaboration_mapping_not_submitted", state: "not_submitted",
        operationId: command.operationId, statusCode: rejection.getStatus(), message: "本次关联未提交，请读取当前对象和映射后修正。" });
      if (body.statusCode === 403) throw new ForbiddenException(body);
      if (body.statusCode === 404) throw new NotFoundException(body);
      throw new ConflictException(body);
    });
  }
  read(id: string, purpose: AutomationObservationPurpose = "business") {
    CollaborationIdSchema.parse(id);
    return this.run(async (transaction, store, actor) => {
      const mapping = await store.mapping(id);
      if (!mapping) throw new NotFoundException("关联不存在或不可读");
      return this.objects.withPair(transaction, this.definition(mapping.definitionId, mapping.definitionVersion), actor, mapping,
        purpose, "read", async observations => ({ mapping, observations }), true);
    });
  }
  receipt(operationId: string) {
    CollaborationIdSchema.parse(operationId);
    return this.run(async (transaction, store, actor) => {
      const result = await store.receipt(operationId);
      if (!result || result.actorId !== actor.userId) return { state: "unknown" as const, operationId };
      const definition = this.definition(result.mapping.definitionId, result.mapping.definitionVersion);
      return this.objects.withPair(transaction, definition, actor, result.mapping, "original_receipt", "read",
        async () => ({ state: "recorded" as const, operationId, mapping: result.mapping }));
    });
  }
  list(input: { definitionId: string; definitionVersion: number; source: CollaborationReference; cursor?: string }) {
    const definition = this.definition(input.definitionId, input.definitionVersion), source = CollaborationReferenceSchema.parse(input.source);
    if (input.cursor) CollaborationIdSchema.parse(input.cursor);
    return this.run((transaction, store, actor) => this.objects.withObject(transaction, definition.source,
      { actor, reference: source, purpose: "business", intent: "read", fields: [] }, async () => {
        const candidates = await store.bySource({ ...input, source }), rows: CollaborationMapping[] = [];
        for (const mapping of candidates.slice(0, COLLABORATION_MAPPING_PAGE_SIZE)) {
          try {
            const visible = await this.objects.withPair(transaction, definition, actor, mapping, "business", "read", async () => mapping);
            rows.push(visible);
          }
          catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
        }
        return { rows, nextCursor: candidates.length > COLLABORATION_MAPPING_PAGE_SIZE ? candidates[COLLABORATION_MAPPING_PAGE_SIZE - 1].id : null,
          conflict: rows.filter(value => value.active).length > 1 };
      }));
  }
  history(id: string, beforeRevision = 2_000_000_001) {
    CollaborationIdSchema.parse(id);
    if (!Number.isSafeInteger(beforeRevision) || beforeRevision < 1 || beforeRevision > 2_000_000_001)
      throw new ConflictException("历史修订游标无效");
    return this.run(async (transaction, store, actor) => {
      const current = await store.mapping(id);
      if (!current) throw new NotFoundException("关联不存在或不可读");
      const definition = this.definition(current.definitionId, current.definitionVersion);
      return this.objects.withPair(transaction, definition, actor, current, "business", "read", async () => {
        const candidates = await store.history(id, beforeRevision), rows: CollaborationMapping[] = [];
        const currentReferences = requestFingerprint({ source: current.source, target: current.target });
        for (const mapping of candidates.slice(0, COLLABORATION_HISTORY_PAGE_SIZE)) {
          // 完全相同的双端版本已在本次外层授权回调中持锁，回调退出仍由原参加者复验。
          // 仅原因/开关变化无需递归重进同一授权；历史引用有任何变化则逐版重新核对。
          if (requestFingerprint({ source: mapping.source, target: mapping.target }) === currentReferences) {
            rows.push(mapping); continue;
          }
          try {
            const visible = await this.objects.withPair(transaction, definition, actor, mapping, "business", "read", async () => mapping);
            rows.push(visible);
          }
          catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
        }
        return { rows, nextRevision: candidates.length > COLLABORATION_HISTORY_PAGE_SIZE ? candidates[COLLABORATION_HISTORY_PAGE_SIZE - 1].revision : null };
      });
    });
  }
}
