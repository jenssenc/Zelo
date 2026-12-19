/** 分库协作只以旧事件定位当前映射。平台读口核当前委托，目标在自己的事务核原操作及提交前租约。
 * 不把平台 transaction 交给 Core，不在目标数据库读取 collaboration_*，不替换原 eventId/operationId。 */
import { z } from 'zod';
import { coreObjectKey } from '@rental-os/core-contracts';
import { CollaborationMappingSchema, CollaborationDefinitionSchema,
  type CollaborationMapping, type CollaborationDefinition, type CollaborationObjectRequest,
  type CollaborationObjectObservation, type CollaborationRegistry } from '@rental-os/core-contracts/collaboration';
import { PlatformBridgeError, CoreExecutionLeaseRequestSchema, platformBridgeSha256,
  assertPlatformFactObservation, type PlatformFactRequest, type PlatformFactObservation,
  type PlatformExecutionBridge, type CoreExecutionLease } from '@rental-os/core-contracts/platform-bridge';
import type { CoreExecutionLeaseRequest, PlatformBridgePrincipalKind, PlatformBridgeAudience } from '@rental-os/core-contracts/platform-bridge';
import type { PlatformLocalLeaseVerifier } from './platform-local-leases';
import type { SystemUserRow } from '@rental-os/platform-contracts';
import { PostgresCollaborationStore } from '@rental-os/platform-server/collaboration';
import type { AutomationTransaction } from '@rental-os/platform-server/automation';
import type { PlatformCoreTransaction } from './ports';
import type { RegisteredPlatformBridgeFact } from './platform-bridge-data';
import type { PostgresCoreOutboxDatabase, PostgresCoreOutboxEvent, PostgresCoreOutboxDeliveryReceipt,
  PostgresCoreOutboxDispatcherBridge } from '@rental-os/core-host/postgres-outbox';
import type { CoreHostSqlTransaction } from '@rental-os/core-host/postgres';

const fact = 'platform.collaboration.current';
const contextSchema = z.object({ mapping: CollaborationMappingSchema.nullable(), definition: CollaborationDefinitionSchema.nullable(),
  subjectId: z.string().min(1).max(191), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable() }).strict();
export interface CoreCollaborationObjectReadPort {
  readonly coreId: string;
  /** Allocates its own Core pool/transaction and uses the original Core object/field authority. */
  read(request: CollaborationObjectRequest): Promise<CollaborationObjectObservation>;
}
export function createPlatformCollaborationFact<Tx extends PlatformCoreTransaction & AutomationTransaction>(input: {
  coreId: string; targetVersion: string; permissionCodes: readonly string[]; definitions: CollaborationRegistry;
  sources: ReadonlyMap<string, CoreCollaborationObjectReadPort>;
  requireDelegateIn(transaction: Tx, user: SystemUserRow, mapping: CollaborationMapping,
    definition: CollaborationDefinition, stepId: string): Promise<void>;
}): RegisteredPlatformBridgeFact<Tx> {
  return { coreId: input.coreId, targetVersion: input.targetVersion, fact, permissionCodes: input.permissionCodes,
    async read(transaction, request, user) {
      if (request.parameters.length !== 4 || request.parameters[0] !== request.tenantId
        || request.parameters[3] !== user.id || request.tenantId !== user.tenantId)
        throw new PlatformBridgeError('denied', '协作定位不属于当前委托人');
      const mappingId = z.string().min(1).max(128).parse(request.parameters[1]);
      const stepId = z.string().min(1).max(80).parse(request.parameters[2]);
      const mapping = await new PostgresCollaborationStore(transaction, request.tenantId).mapping(mappingId);
      if (!mapping) return { mapping: null, definition: null, subjectId: user.id, sourceSha256: null };
      const definition = input.definitions.resolve(mapping.definitionId, mapping.definitionVersion);
      const step = definition?.steps.find(value => value.id === stepId);
      if (!definition || !step || step.action.coreId !== request.coreId || definition.target.coreId !== request.coreId
        || definition.target.implementationVersion !== request.targetVersion || mapping.target.coreId !== request.coreId)
        throw new PlatformBridgeError('version_conflict', '当前协作定义或目标版本不一致');
      await input.requireDelegateIn(transaction, user, mapping, definition, stepId);
      return { mapping, definition, subjectId: user.id, sourceSha256: null };
    },
    async enrich(_request, nativeValue, user) {
      const current = contextSchema.parse(nativeValue), { mapping, definition } = current;
      if (!mapping?.active || !definition) return current;
      const source = input.sources.get(mapping.source.coreId);
      if (!source || source.coreId !== mapping.source.coreId) throw new PlatformBridgeError('unavailable', '当前来源Core读口不可用');
      const observed = await source.read({ actor: { tenantId: user.tenantId, userId: user.id, audience: 'operator' },
        reference: mapping.source, fields: definition.source.fields, purpose: 'business', intent: 'read' });
      if (coreObjectKey(observed.reference) !== coreObjectKey(mapping.source) || observed.reference.revision !== mapping.source.revision
        || Object.keys(observed.fields).some(key => !definition.source.fields.includes(key))
        || definition.source.fields.some(key => !Object.hasOwn(observed.fields, key)))
        throw new PlatformBridgeError('version_conflict', '当前来源对象或字段投影不匹配');
      return { mapping, definition, subjectId: user.id, sourceSha256: platformBridgeSha256(observed) };
    } };
}

export interface PlatformCollaborationLocator {
  mappingId: string; stepId: string; subjectId: string; targetCoreId: string; targetImplementationVersion: string;
  sourceObject: CollaborationMapping['source']; sourceSha256: string; targetPayloadHash: string;
  principalKind?: PlatformBridgePrincipalKind; audience?: PlatformBridgeAudience;
  authorityReference?: CoreExecutionLeaseRequest['authorityReference'];
}
export interface PlatformCollaborationContext {
  request: PlatformFactRequest; observation: PlatformFactObservation<unknown>; mapping: CollaborationMapping;
  definition: CollaborationDefinition; stepId: string; lease: CoreExecutionLease; bridge: PlatformExecutionBridge;
  leaseRequest: CoreExecutionLeaseRequest;
}
export interface PlatformCollaborationTarget {
  commit(event: Readonly<PostgresCoreOutboxEvent>, context: PlatformCollaborationContext, signal: AbortSignal): Promise<PostgresCoreOutboxDeliveryReceipt>;
  /** The target retains its original CURRENT receipt-read authority, including when the mapping is later disabled. */
  readOriginal(event: Readonly<PostgresCoreOutboxEvent>, bridge: PlatformExecutionBridge,
    signal: AbortSignal): Promise<PostgresCoreOutboxDeliveryReceipt | undefined>;
}

function knownRefusalBeforeSend(error: unknown) {
  if (error instanceof PlatformBridgeError) {
    if (error.code === 'denied') return { state: 'rejected' as const, code: error.code };
    if (error.code === 'version_conflict' || error.code === 'lease_expired') return { state: 'pending' as const, code: error.code };
  }
  throw error;
}

export function createPlatformCollaborationOutboxBridge(input: {
  locate(event: Readonly<PostgresCoreOutboxEvent>): PlatformCollaborationLocator;
  bridgeForEvent(event: Readonly<PostgresCoreOutboxEvent>): PlatformExecutionBridge;
  target: PlatformCollaborationTarget;
}): PostgresCoreOutboxDispatcherBridge<PlatformCollaborationContext> {
  const prepare: PostgresCoreOutboxDispatcherBridge<PlatformCollaborationContext>['prepare'] = async (event, signal) => {
    if (signal.aborted) return { state: 'pending', code: 'bridge_cancelled_before_dispatch' };
    const locator = input.locate(event), bridge = input.bridgeForEvent(event);
    const request = { tenantId: event.tenantId, coreId: locator.targetCoreId,
      targetVersion: locator.targetImplementationVersion, fact,
      parameters: [event.tenantId, locator.mappingId, locator.stepId, locator.subjectId] };
    const observation = assertPlatformFactObservation(request, await bridge.read(request));
    const current = contextSchema.parse(observation.value), { mapping, definition } = current;
    if (!mapping || !definition) return { state: 'unknown', code: 'current_mapping_not_observed' };
    if (!mapping.active) return { state: 'rejected', code: 'current_mapping_disabled' };
    const step = definition.steps.find(value => value.id === locator.stepId);
    if (mapping.id !== locator.mappingId || current.subjectId !== locator.subjectId || mapping.tenantId !== event.tenantId
      || mapping.source.coreId !== event.coreId || coreObjectKey(mapping.source) !== coreObjectKey(locator.sourceObject)
      || mapping.source.revision !== locator.sourceObject.revision || current.sourceSha256 !== locator.sourceSha256
      || !step || step.action.coreId !== locator.targetCoreId || definition.target.implementationVersion !== locator.targetImplementationVersion)
      return { state: 'unknown', code: 'current_mapping_or_source_changed' };
    const leaseRequest = CoreExecutionLeaseRequestSchema.parse({ tenantId: event.tenantId, subjectId: locator.subjectId,
      principalKind: locator.principalKind ?? 'operator', audience: locator.audience ?? 'operator',
      coreId: locator.targetCoreId, operationId: event.operationId, itemKey: event.itemKey, kind: step.action.id,
      targetVersion: definition.target.implementationVersion, payloadHash: locator.targetPayloadHash,
      scope: { tenantId: mapping.tenantId, coreId: mapping.target.coreId, ...(mapping.target.container ? { container: mapping.target.container } : {}) },
      object: mapping.target, authorityReference: { ...locator.authorityReference, sourceKey: observation.sha256,
        eventId: event.eventId, stepId: locator.stepId }, startsNewBusiness: true });
    const lease = await bridge.issueLease(leaseRequest);
    return { state: 'ready', lease: { request, observation, mapping, definition, stepId: locator.stepId, lease, leaseRequest, bridge } };
  };
  async function revalidateBeforeSend(context: PlatformCollaborationContext) {
    try {
      await context.bridge.revalidate(context.request, context.observation);
      await context.bridge.revalidateLease(context.lease);
    } catch (error) {
      return knownRefusalBeforeSend(error);
    }
  }
  return {
    async prepare(event, signal) {
      try { return await prepare(event, signal); }
      catch (error) { return knownRefusalBeforeSend(error); }
    },
    async revalidate(_event, context, signal) {
      if (signal.aborted) return { state: 'pending', code: 'bridge_cancelled_before_dispatch' };
      return revalidateBeforeSend(context);
    },
    async send(event, context, signal) {
      if (signal.aborted) return { state: 'not_dispatched', code: 'bridge_cancelled_before_send' };
      const refusal = await revalidateBeforeSend(context);
      if (refusal) return { state: refusal.state === 'pending' ? 'not_dispatched' : 'rejected', code: refusal.code };
      if (signal.aborted) return { state: 'not_dispatched', code: 'bridge_cancelled_before_send' };
      // Once the target is invoked, its failure must go through original receipt reconciliation.
      const receipt = await input.target.commit(event, context, signal);
      return { state: 'delivered', receipt };
    },
    async readOriginal(event, signal) {
      const receipt = await input.target.readOriginal(event, input.bridgeForEvent(event), signal);
      return receipt ? { state: 'recorded', receipt } : { state: 'not_observed' };
    }
  };
}

/** Target reads remote facts before taking Core locks; its transaction checks only signed local watermarks and original receipts. */
export function createPlatformCollaborationTarget<Tx extends CoreHostSqlTransaction>(input: {
  coreId: string; database: PostgresCoreOutboxDatabase<Tx>;
  local: PlatformLocalLeaseVerifier<Tx>;
  readOriginalIn(tx: Tx, event: Readonly<PostgresCoreOutboxEvent>, stepId: string): Promise<PostgresCoreOutboxDeliveryReceipt | undefined>;
  writeIn(tx: Tx, event: Readonly<PostgresCoreOutboxEvent>, context: PlatformCollaborationContext): Promise<void>;
  readOriginal(event: Readonly<PostgresCoreOutboxEvent>, bridge: PlatformExecutionBridge, signal: AbortSignal): Promise<PostgresCoreOutboxDeliveryReceipt | undefined>;
}): PlatformCollaborationTarget {
  const boundContext = (event: Readonly<PostgresCoreOutboxEvent>, context: PlatformCollaborationContext) => {
    assertPlatformFactObservation(context.request, context.observation);
    const current = contextSchema.parse(context.observation.value), request = CoreExecutionLeaseRequestSchema.parse(context.leaseRequest);
    const step = current.definition?.steps.find(value => value.id === context.stepId);
    if (!current.mapping?.active || !current.definition || !step
      || platformBridgeSha256(current.mapping) !== platformBridgeSha256(context.mapping)
      || platformBridgeSha256(current.definition) !== platformBridgeSha256(context.definition)
      || current.subjectId !== request.subjectId || current.mapping.tenantId !== event.tenantId
      || current.mapping.source.coreId !== event.coreId || current.mapping.target.coreId !== input.coreId
      || step.action.coreId !== input.coreId || request.coreId !== input.coreId || request.tenantId !== event.tenantId
      || request.operationId !== event.operationId || request.itemKey !== event.itemKey || context.lease.itemKey !== event.itemKey
      || request.kind !== step.action.id
      || request.targetVersion !== current.definition.target.implementationVersion
      || !request.object || platformBridgeSha256(request.object) !== platformBridgeSha256(current.mapping.target)
      || platformBridgeSha256(request.scope) !== platformBridgeSha256({ tenantId: current.mapping.tenantId, coreId: input.coreId,
        ...(current.mapping.target.container ? { container: current.mapping.target.container } : {}) })
      || request.authorityReference?.sourceKey !== context.observation.sha256
      || request.authorityReference?.eventId !== event.eventId || request.authorityReference?.stepId !== context.stepId
      || context.request.fact !== fact || context.request.coreId !== input.coreId
      || context.request.targetVersion !== request.targetVersion
      || platformBridgeSha256(context.request.parameters) !== platformBridgeSha256([event.tenantId, current.mapping.id, context.stepId, current.subjectId]))
      throw new PlatformBridgeError('version_conflict', '目标上下文须绑定当前映射、步骤与签名租约材料');
    return platformBridgeSha256({ request: context.request, observation: context.observation, mapping: context.mapping,
      definition: context.definition, stepId: context.stepId, lease: context.lease, leaseRequest: context.leaseRequest,
      event: { eventId: event.eventId, tenantId: event.tenantId, coreId: event.coreId, operationId: event.operationId,
        kind: event.kind, itemKey: event.itemKey, payloadHash: event.payloadHash } });
  };
  return { readOriginal: input.readOriginal,
    async commit(event, context, signal) {
      if (context.mapping.target.coreId !== input.coreId || context.lease.coreId !== input.coreId
        || context.lease.operationId !== event.operationId || context.mapping.tenantId !== event.tenantId)
        throw new PlatformBridgeError('denied', '目标Core或原操作不一致');
      const contextSha256 = boundContext(event, context);
      await context.bridge.revalidate(context.request, context.observation);
      await context.bridge.revalidateLease(context.lease);
      await input.local.prepare(context.lease);
      return input.database.$transaction(async tx => {
        if (signal.aborted) throw new PlatformBridgeError('unknown', '目标消费已中断');
        if (boundContext(event, context) !== contextSha256) throw new PlatformBridgeError('version_conflict', '目标提交材料在持锁前变化');
        await input.local.checkIn(tx, context.leaseRequest, context.lease);
        let receipt = await input.readOriginalIn(tx, event, context.stepId);
        if (!receipt) { await input.writeIn(tx, event, context); receipt = await input.readOriginalIn(tx, event, context.stepId); }
        if (!receipt || receipt.eventId !== event.eventId || receipt.operationId !== event.operationId
          || receipt.tenantId !== event.tenantId || receipt.coreId !== event.coreId || receipt.kind !== event.kind
          || receipt.itemKey !== event.itemKey || receipt.payloadHash !== event.payloadHash || !receipt.receiptReference)
          throw new PlatformBridgeError('unknown', '目标原收据尚未核定');
        if (boundContext(event, context) !== contextSha256) throw new PlatformBridgeError('version_conflict', '目标提交材料在事务内变化');
        await input.local.checkIn(tx, context.leaseRequest, context.lease);
        return receipt;
      }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
    } };
}
