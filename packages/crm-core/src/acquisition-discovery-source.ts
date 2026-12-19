/** 只注册静态宿主供给的真实来源；原ServiceIdentity连接核范围，供应商查询与原结果核对在事务外。 */
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import type { ServiceIdentitiesApplication, ServiceIdentityTransaction } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CRM_ACQUISITION_SERVICE_FIELDS } from "./acquisition-contracts";
import { CrmDiscoverySourceDescriptorSchema, CrmDiscoverySourceReferenceSchema,
  type CrmDiscoverySourceReference, type CrmDiscoveryQueryRequest, type CrmDiscoveryPage } from "./acquisition-discovery-contracts";
import type { z } from "zod";

export type CrmDiscoveryContext = { tenantId: string; ownerId: string; planId: string; fields: readonly string[];
  purpose: "business" | "original_receipt"; reference?: CrmDiscoverySourceReference };
export interface CrmDiscoveryConnection<Tx> {
  reference: CrmDiscoverySourceReference;
  /** 按实际持久连接、提供者配置和来源额度核版本，不能由请求或恒真适配授予。 */
  assertCurrent(tx: Tx): Promise<void>;
  discover(request: CrmDiscoveryQueryRequest, signal?: AbortSignal): Promise<CrmDiscoveryPage>;
  reconcile(request: CrmDiscoveryQueryRequest, signal?: AbortSignal): Promise<CrmDiscoveryPage>;
}
export interface CrmPreparedDiscoverySource<Tx> extends CrmDiscoveryConnection<Tx> {
  withIdentity<T>(tx: Tx, work: (lease: ServiceIdentityLease) => Promise<T>): Promise<T>;
}
export interface CrmAcquisitionDiscoverySource<Tx> {
  readonly descriptor: z.infer<typeof CrmDiscoverySourceDescriptorSchema>;
  prepare(tx: Tx, context: CrmDiscoveryContext): Promise<CrmPreparedDiscoverySource<Tx> | undefined>;
}
const registered = new WeakSet<object>();
export function requireCrmDiscoverySource<Tx>(source: CrmAcquisitionDiscoverySource<Tx>) {
  if (!registered.has(source)) throw new Error("crm_discovery_requires_registered_identity_source");
  return source;
}
export function createCrmAcquisitionDiscoverySource<Tx extends ServiceIdentityTransaction>(input: {
  descriptor: z.infer<typeof CrmDiscoverySourceDescriptorSchema>;
  identities(): Pick<ServiceIdentitiesApplication<Tx>, "withConnection">;
  connection(tx: Tx, context: CrmDiscoveryContext): Promise<CrmDiscoveryConnection<Tx> | undefined>;
}): CrmAcquisitionDiscoverySource<Tx> {
  const descriptor = CrmDiscoverySourceDescriptorSchema.parse(input.descriptor);
  Object.freeze(descriptor.fields);
  const source: CrmAcquisitionDiscoverySource<Tx> = Object.freeze({ descriptor: Object.freeze(descriptor), async prepare(tx: Tx, context: CrmDiscoveryContext) {
    if (!context.fields.length || context.fields.some(field => !descriptor.fields.includes(field as typeof descriptor.fields[number])))
      throw new CrmError("denied", "来源未登记这次查询字段");
    const connection = await input.connection(tx, context); if (!connection) return;
    const reference = CrmDiscoverySourceReferenceSchema.parse(connection.reference);
    if (reference.sourceId !== descriptor.id || reference.sourceVersion !== descriptor.version
      || context.reference && requestFingerprint(context.reference) !== requestFingerprint(reference))
      throw new CrmError("denied", "原发现来源或持久连接版本已变化");
    await connection.assertCurrent(tx);
    const prepared: CrmPreparedDiscoverySource<Tx> = { reference, assertCurrent: transaction => connection.assertCurrent(transaction),
      discover: (request, signal) => connection.discover(request, signal), reconcile: (request, signal) => connection.reconcile(request, signal),
      withIdentity: (transaction, work) => input.identities().withConnection(transaction, {
        tenantId: context.tenantId, serviceId: reference.serviceId, connectionId: reference.connectionId, version: reference.connectionVersion
      }, { coreId: "crm", operation: "acquisition.candidate", version: 1, objectId: context.planId,
        fields: [...CRM_ACQUISITION_SERVICE_FIELDS.slice(0,4), ...context.fields], purpose: context.purpose },
      current => connection.assertCurrent(current), async lease => {
        if (lease.principal.ownerUserId !== context.ownerId || lease.principal.serviceId !== reference.serviceId
          || lease.principal.authentication.kind !== "connection" || lease.principal.authentication.id !== reference.connectionId
          || lease.principal.authentication.version !== reference.connectionVersion)
          throw new CrmError("denied", "原发现连接不属于该计划负责人及服务");
        return work(lease);
      }) };
    return prepared;
  } });
  registered.add(source); return source;
}
