/** 独立 Core 池的提交接点：先取得平台短时租约，再原子保存原业务收据和本地 Outbox。
 * 不执行平台 SQL，不重做已有操作，不把本地提交显示为目标投递完成；失应答只沿原键核对。 */
import {
  CoreExecutionLeaseRequestSchema, PlatformBridgeError, type CoreExecutionLeaseRequest,
  type CoreExecutionLease, type PlatformExecutionBridge
} from '@rental-os/core-contracts/platform-bridge';
import type { CoreHostSqlTransaction } from '@rental-os/core-host/postgres';
import type { PostgresCoreOutbox, PostgresCoreOutboxInput, PostgresCoreOutboxDatabase } from '@rental-os/core-host/postgres-outbox';
import { assertCoreExecutionLease } from './platform-bridge';
import type { PlatformLocalLeaseVerifier } from './platform-local-leases';

export interface CoreLocalOperationProof<T> {
  tenantId: string; coreId: string; operationId: string; payloadHash: string; targetVersion: string;
  /** The actual Core-owned immutable operation receipt, with its authorized safe projection. */
  receiptReference: string; receipt: T;
}
export function createPlatformIsolatedCoreExecution<Tx extends CoreHostSqlTransaction, Result>(input: {
  coreId: string; database: PostgresCoreOutboxDatabase<Tx>; bridge: PlatformExecutionBridge; outbox: PostgresCoreOutbox<Tx>;
  local: PlatformLocalLeaseVerifier<Tx>;
  readOriginalIn(tx: Tx, request: CoreExecutionLeaseRequest): Promise<CoreLocalOperationProof<Result> | undefined>;
  outboxForOriginal(proof: CoreLocalOperationProof<Result>): PostgresCoreOutboxInput;
  now?: () => number;
}) {
  const now = input.now ?? Date.now;
  const alive = (lease: CoreExecutionLease) => {
    if (Date.parse(lease.issuedAt) > now() || Date.parse(lease.expiresAt) <= now())
      throw new PlatformBridgeError('lease_expired', '原执行租约已过期，不重新派发');
  };
  const original = (request: CoreExecutionLeaseRequest, proof: CoreLocalOperationProof<Result> | undefined) => {
    if (!proof || !proof.receiptReference || proof.tenantId !== request.tenantId || proof.coreId !== request.coreId
      || proof.operationId !== request.operationId || proof.payloadHash !== request.payloadHash || proof.targetVersion !== request.targetVersion)
      throw new PlatformBridgeError('operation_conflict', '原Core收据与本次批准材料不一致');
    return proof;
  };
  return { async run(request: CoreExecutionLeaseRequest, work: (tx: Tx, lease: CoreExecutionLease) => Promise<void>) {
    const parsed = CoreExecutionLeaseRequestSchema.parse(request);
    if (parsed.coreId !== input.coreId) throw new PlatformBridgeError('denied', '独立Core池与原请求不一致');
    const lease = assertCoreExecutionLease(parsed, await input.bridge.issueLease(parsed)); alive(lease);
    await input.local.prepare(lease);
    let callbackEntered = false, callbackFailed = false, callbackFailure: unknown;
    try {
      const result = await input.database.$transaction(async tx => {
        callbackEntered = true;
        try {
          alive(lease);
          await input.local.checkIn(tx, parsed, lease);
          let proof = await input.readOriginalIn(tx, parsed), duplicate = proof !== undefined;
          if (proof) original(parsed, proof);
          else { await work(tx, lease); proof = await input.readOriginalIn(tx, parsed); }
          proof = original(parsed, proof);
          const event = input.outboxForOriginal(proof);
          if (event.tenantId !== parsed.tenantId || event.coreId !== parsed.coreId || event.operationId !== parsed.operationId
            || event.itemKey !== parsed.itemKey)
            throw new PlatformBridgeError('operation_conflict', '本地Outbox不属于同一原Core操作');
          const appended = await input.outbox.appendIn(tx, event);
          if (appended.event.operationReceiptReference !== proof.receiptReference)
            throw new PlatformBridgeError('operation_conflict', '本地Outbox与原业务收据引用不一致');
          // Core locks/transaction pool connection never wait for a platform RPC.
          await input.local.checkIn(tx, parsed, lease); alive(lease);
          return { receipt: proof.receipt, duplicate, eventId: appended.event.eventId,
            delivery: appended.event.state === 'delivered' ? 'delivered' as const
              : appended.event.state === 'unknown' ? 'unknown' as const
                : appended.event.state === 'rejected' ? 'rejected' as const : 'pending' as const };
        } catch (error) { callbackFailed = true; callbackFailure = error; throw error; }
      }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
      return { state: 'committed' as const, ...result };
    } catch (error) {
      if (callbackFailed) throw callbackFailure;
      throw new PlatformBridgeError(callbackEntered ? 'unknown' : 'unavailable',
        callbackEntered ? 'Core提交应答待核，只读取原操作与Outbox' : 'Core独立连接池暂不可用');
    }
  } };
}
