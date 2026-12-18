/** 只从原SDK公共持久行取得连接、目标版及服务已选grant；不从请求、owner或企业名称推定授权。 */
import { CoreServiceOperationScopeSchema } from "@rental-os/core-contracts/service-identities";
import { serviceClock, serviceIdentityRow, serviceScopes } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { fail } from "../../carriers/rules";
import type { CarrierSourceNative } from "../../carrier-sources/ports";
import { carrierWebhookScope, CARRIER_WEBHOOK_SUBSCRIPTION } from "../../carrier-webhooks/contracts";
import { createCarrierWebhookResultStorage } from "../../carrier-webhook-results/storage";
import { PlatformId } from "../../../enterprise-contracts";

export function createCarrierConnectionScopeSdk<Native extends CarrierSourceNative>(native: Native, tenantId: string) {
  PlatformId.parse(tenantId);
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    return fail("denied", "企业范围只读取原Native配置");
  const query = native.$queryRaw, execute = native.$executeRaw;
  const assert = () => {
    if ("$transaction" in native || query !== native.$queryRaw || execute !== native.$executeRaw)
      return fail("denied", "原配置读取的Native变化");
  };
  const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
  const storage = createCarrierWebhookResultStorage(native, tenantId);
  const binding = async (connectionId: string, targetVersion: number) => {
    const connection = await read(() => storage.connection(connectionId)), version = await read(() => storage.version(connectionId, targetVersion, []));
    return { connection, version, bindingHash: requestFingerprint({ connection, version }) };
  };
  return { binding, async read(connectionId: string, targetVersion: number) {
    const bound = await binding(connectionId, targetVersion), { connection, version } = bound;
    if (version.definition.serviceId !== connection.serviceId) return fail("denied", "目标版与当前连接不是同一真实服务");
    const service = await read(() => serviceIdentityRow(native, tenantId, connection.serviceId)), now = await read(() => serviceClock(native));
    if (service.id !== connection.serviceId || service.tenantId !== tenantId || !Number.isSafeInteger(service.revision) || service.revision < 1
      || service.revokedAt !== null || !(service.expiresAt instanceof Date) || !Number.isFinite(service.expiresAt.getTime()) || service.expiresAt <= now)
      return fail("denied", "原服务身份或范围不可用");
    const scopes = serviceScopes(service).filter(value => "coreId" in value && value.coreId === "multimodal"
      && value.operation === CARRIER_WEBHOOK_SUBSCRIPTION.type && value.version === 1);
    if (scopes.length !== 1) return fail("denied", "原服务没有唯一已选委托事件grant");
    const original = carrierWebhookScope(CoreServiceOperationScopeSchema.parse(scopes[0]));
    const selected = version.definition.subscriptions.find(value => "coreId" in value && value.coreId === "multimodal"
      && value.type === CARRIER_WEBHOOK_SUBSCRIPTION.type && value.version === 1);
    if (!selected || selected.fields.some(field => !original.fields.includes(field))) return fail("denied", "原配置字段超出当前服务grant");
    const grant = carrierWebhookScope({ ...original, fields: [...selected.fields], objects: { mode: "selected", ids: [...original.objects.ids] } });
    const configurationHash = version.row.configurationHash, serviceScopeHash = requestFingerprint(original);
    const authorityHash = requestFingerprint({ tenantId, connectionId, targetVersion, serviceId: service.id, configurationHash, serviceScopeHash, grant });
    // 数据库时钟只检查有效期；每次PostgreSQL UTC 时钟不同不能让同一授权证明永远冲突。
    const proofHash = requestFingerprint({ bindingHash: bound.bindingHash, authorityHash, serviceId: service.id,
      serviceRevision: service.revision, expiresAt: service.expiresAt.toISOString(), revokedAt: service.revokedAt });
    return { ...bound, service, now, grant, configurationHash, serviceScopeHash, authorityHash, proofHash };
  } };
}
