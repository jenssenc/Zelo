/** 普通读取的企业范围围栏；只消费原已授权连接范围，不从请求/owner/名称推定企业，不新增Core权威或账。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { CoreServiceOperationScopeSchema } from "@rental-os/core-contracts/service-identities";
import { WebhookIdSchema } from "@rental-os/core-contracts/external-webhooks";
import { Id, PlatformId } from "../../enterprise-contracts";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { createCarrierWebhookResultStorage } from "../carrier-webhook-results/storage";
import { CarrierWebhookManagementRequest } from "./contracts";
import type { CarrierWebhookManagementOptions } from "./ports";
import { createCarrierWebhookManagement } from "./service";

const version = z.number().int().positive().safe();
const scope = z.object({ version, enterpriseIds: z.array(Id).min(1).max(100)
  .refine(values => new Set(values).size === values.length, "原受权企业不能重复"),
  grant: CoreServiceOperationScopeSchema }).strict();
export const CarrierWebhookConnectionReadScope = z.object({ tenantId: PlatformId, connectionId: WebhookIdSchema,
  serviceId: WebhookIdSchema, current: scope, original: scope }).strict();
export type CarrierWebhookConnectionReadScope = z.infer<typeof CarrierWebhookConnectionReadScope>;
export interface CarrierWebhookConnectionScopeSource<Native> {
  /** 仅按真实连接/服务/历史版回读原登记或批准，不接请求enterpriseId作为源企业。
   * current企业集合表达现在仍可读的范围；必要历史保留也须有这份真实当前授权。 */
  readIn(native: Native, input: Readonly<{ tenantId: string; connectionId: string; serviceId: string; targetVersion: number }>):
    Promise<CarrierWebhookConnectionReadScope | undefined>;
}

export function createEnterpriseScopedCarrierWebhookManagement<Native extends CarrierSourceNative>(
  options: CarrierWebhookManagementOptions<Native> & { connectionScopes: CarrierWebhookConnectionScopeSource<Native> }
) {
  const scopeSource = options.connectionScopes, withConnection = options.services.withConnection.bind(options.services);
  const currentPrincipal = options.principals.current.bind(options.principals);
  return {
    async readIn(native: Native, input: unknown) {
      const request = CarrierWebhookManagementRequest.parse(input);
      const frame = () => ({ input, request, principal: currentPrincipal(), identity: getRequestIdentity() });
      const frameFingerprint = requestFingerprint(frame());
      const assertFrame = () => {
        if (requestFingerprint(frame()) !== frameFingerprint) return fail("denied", "原人类主体、会话或固定读取输入变化");
      };
      let scopeFingerprint: string | undefined;
      let scopeValue: unknown;
      let revalidateService: (() => Promise<void>) | undefined;
      const assertScope = () => {
        if (scopeFingerprint !== undefined && requestFingerprint(scopeValue) !== scopeFingerprint)
          return fail("revision_conflict", "原连接企业授权在读取中变化");
      };
      const services: CarrierWebhookManagementOptions<Native>["services"] = {
        withConnection(tx, connection, target, assertBinding, work) {
          if (tx !== native) return fail("denied", "企业范围核验须保留原Native");
          return withConnection(tx, connection, target, async original => {
            // 原参加者在此之前已核真实人类、原合同/委托及字段；先保留它的再次复权。
            assertScope();
            await assertBinding(original);
            assertScope();
            if (original !== native || !scopeSource || typeof scopeSource.readIn !== "function")
              return fail("state_conflict", "原已授权连接的企业读取范围尚未接通");
            const raw = await scopeSource.readIn(original, { tenantId: connection.tenantId, connectionId: connection.connectionId,
              serviceId: connection.serviceId, targetVersion: connection.version });
            if (!raw) return fail("state_conflict", "原连接当前及历史企业授权依据缺失");
            const parsed = CarrierWebhookConnectionReadScope.safeParse(raw);
            if (!parsed.success) return fail("state_conflict", "原连接企业授权来源不符合正式读取合同");
            const value = parsed.data, fixed = requestFingerprint(value);
            const current = await createCarrierWebhookResultStorage(original, connection.tenantId).connection(connection.connectionId);
            if (value.tenantId !== connection.tenantId || value.connectionId !== connection.connectionId || value.serviceId !== connection.serviceId
              || current.serviceId !== connection.serviceId || value.current.version !== current.version || value.original.version !== connection.version)
              return fail("denied", "企业授权来源不属于当前原连接/服务/目标版本");
            if (!("coreId" in target) || target.coreId !== "multimodal" || target.operation !== "commission.issued" || target.version !== 1
              || target.purpose !== "original_receipt" || target.objectId !== request.contractId
              || requestFingerprint(target.fields) !== requestFingerprint(request.fields)) return fail("denied", "企业读取目标与原合同字段不符");
            for (const selected of [value.current, value.original]) {
              const grant = selected.grant;
              if (!selected.enterpriseIds.includes(request.enterpriseId) || grant.coreId !== "multimodal" || grant.operation !== target.operation
                || grant.version !== target.version || grant.objects.mode !== "selected" || !grant.objects.ids.includes(request.contractId)
                || new Set(grant.fields).size !== grant.fields.length || new Set(grant.objects.ids).size !== grant.objects.ids.length
                || target.fields.some(field => !grant.fields.includes(field))) return fail("denied", "当前及历史已授权连接没有本企业/合同/字段读权");
            }
            if (requestFingerprint(raw) !== fixed || scopeFingerprint !== undefined && scopeFingerprint !== fixed)
              return fail("revision_conflict", "原连接企业授权在读取中变化");
            scopeFingerprint = fixed;
            scopeValue = raw;
            // 真实来源回读也可能等待；再次核人类及原连接后才进入/返回公共服务租约。
            await assertBinding(original);
            assertScope();
          }, lease => {
            revalidateService = lease.revalidate.bind(lease);
            return work(lease);
          });
        }
      };
      const result = await createCarrierWebhookManagement({ ...options, services }).readIn(native, input);
      // 原参加者返回前还有异步人类复权；释放结果前再核原租约及当前连接企业来源，不能只比较旧快照。
      assertFrame();
      if (result.availability === "available" && !revalidateService) return fail("state_conflict", "原公共服务租约未接通");
      if (revalidateService) await revalidateService();
      assertFrame();
      assertScope();
      return result;
    }
  };
}
