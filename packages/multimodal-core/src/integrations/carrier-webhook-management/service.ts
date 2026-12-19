/** 普通operator先核自身会话/合同/字段，再进入原公共服务租约；不把服务owner变成人类或触发外发。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { multimodalNative } from "../../postgres";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierWebhookResultReference, CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "../carrier-webhook-results/contracts";
import { createCarrierWebhookResultStorage, PendingCarrierWebhookAuthority } from "../carrier-webhook-results/storage";
import { CarrierWebhookManagementRequest } from "./contracts";
import type { CarrierWebhookManagementOptions } from "./ports";
import { createCarrierWebhookOperatorSource } from "./source";

export function createCarrierWebhookManagement<Native extends CarrierSourceNative>(options: CarrierWebhookManagementOptions<Native>) {
  const source = createCarrierWebhookOperatorSource(options), currentPrincipal = options.principals.current.bind(options.principals);
  const lockHuman = options.principals.lock.bind(options.principals), contextIn = options.contextIn;
  const withConnection = options.services.withConnection.bind(options.services), originalResult = options.results.readIn.bind(options.results);
  const identityScope = () => {
    const value = getRequestIdentity();
    return { kind: value?.kind ?? "human", tenantId: value?.tenantId, userId: value?.userId, audience: value?.audience,
      accessSession: value?.accessSession, workspaceId: value?.workspaceId, dataScope: value?.dataScope,
      organizationId: value?.organizationId, locationScope: value?.locationScope, isSaasAdmin: value?.isSaasAdmin };
  };
  return {
    async readIn(native: Native, input: unknown): Promise<CarrierWebhookOriginalResult> {
      if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
        return fail("denied", "普通原结果读取必须参加原Native事务");
      const request = CarrierWebhookManagementRequest.parse(input), { enterpriseId: _enterpriseId, commissionId: _commissionId, ...rawQuery } = request;
      const query = CarrierWebhookResultRequest.parse(rawQuery), reference = CarrierWebhookResultReference.parse({
        deliveryId: query.deliveryId, eventId: query.eventId, connectionId: query.connectionId, targetVersion: query.targetVersion });
      const principal = currentPrincipal();
      if (principal.audience !== "operator" || identityScope().kind !== "human") return fail("denied", "只接受当前普通operator原会话");
      const fixed = requestFingerprint({ input, request, principal, identity: identityScope() });
      const assert = () => {
        if ("$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
          || requestFingerprint({ input, request, principal, identity: identityScope() }) !== fixed
          || requestFingerprint(currentPrincipal()) !== requestFingerprint(principal)) return fail("denied", "原人类会话、固定调用或Native变化");
      };
      assert();
      const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const result = await work(); assert(); return result; };
      // withConnection沿原SDK持有排他锁并写公共身份审计；从原lock进入，避免共享读取锁中途升级。
      const human = await read(() => lockHuman(native, principal, principal.tenantId));
      const storage = createCarrierWebhookResultStorage(native, principal.tenantId);
      const humanProof = async (event?: Awaited<ReturnType<typeof storage.event>>["envelope"]) => {
        const user = await read(() => human.revalidate());
        if (user.id !== principal.subjectId || user.tenantId !== principal.tenantId || user.isSaasAdmin) return fail("denied", "当前人类主体不符");
        const context = await read(() => contextIn(native, principal));
        if (context.native !== native || !Object.is(multimodalNative(context.store), native)
          || requestFingerprint(context.principal) !== requestFingerprint(principal)) return fail("denied", "原人类Core上下文未参加同Native");
        const facts = await source.baseIn(context, request, read);
        if (event) await source.fieldsIn(context, request, event, read);
        return facts;
      };
      await humanProof();
      try {
        const connection = await read(() => storage.connection(query.connectionId));
        const currentVersion = await read(() => storage.version(connection.id, connection.version, query.fields));
        const originalVersion = connection.version === query.targetVersion ? currentVersion : await read(() => storage.version(connection.id, query.targetVersion, query.fields));
        if (currentVersion.definition.serviceId !== connection.serviceId || originalVersion.definition.serviceId !== connection.serviceId)
          return fail("denied", "当前及历史目标不属于原连接的真实服务身份");
        const event = await read(() => storage.event(query.eventId));
        await humanProof(event.envelope);
        const snapshot = requestFingerprint({ connection, currentHash: currentVersion.row.configurationHash,
          originalHash: originalVersion.row.configurationHash, event: event.envelope, receiptReference: event.row.receiptReference });
        const assertBinding = async (tx: Native) => {
          if (tx !== native) return fail("denied", "公共服务租约离开原Native");
          const latest = await read(() => storage.connection(connection.id));
          const current = await read(() => storage.version(latest.id, latest.version, query.fields));
          const original = latest.version === query.targetVersion ? current : await read(() => storage.version(latest.id, query.targetVersion, query.fields));
          const freshEvent = await read(() => storage.event(query.eventId));
          if (latest.serviceId !== connection.serviceId || current.definition.serviceId !== connection.serviceId || original.definition.serviceId !== connection.serviceId
            || requestFingerprint({ connection: latest, currentHash: current.row.configurationHash, originalHash: original.row.configurationHash,
              event: freshEvent.envelope, receiptReference: freshEvent.row.receiptReference }) !== snapshot)
            return fail("revision_conflict", "原连接、目标或源事件在读取中变化");
          await humanProof(freshEvent.envelope);
        };
        const result = CarrierWebhookOriginalResult.parse(await read(() => withConnection(native, {
          tenantId: principal.tenantId, serviceId: connection.serviceId, connectionId: connection.id, version: query.targetVersion
        }, { coreId: "multimodal", operation: "commission.issued", version: 1, objectId: query.contractId, fields: query.fields, purpose: "original_receipt" },
        assertBinding, async lease => {
          await humanProof(event.envelope);
          const value = await read(() => originalResult(native, lease, query));
          await read(() => lease.revalidate()); await humanProof(event.envelope); return value;
        })));
        if (result.availability === "available" && (requestFingerprint(result.reference) !== requestFingerprint(reference)
          || result.source.object.id !== request.commissionId || Object.keys(result.source.values).some(field => !request.fields.includes(field))))
          return fail("state_conflict", "原结果返回离开当前人类的获权引用或字段");
        await assertBinding(native); await humanProof(event.envelope); assert(); return result;
      } catch (error) {
        if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
        await humanProof(); assert();
        return CarrierWebhookOriginalResult.parse({ availability: "pending_authority", requested: reference, reason: error.reason });
      }
    }
  };
}
