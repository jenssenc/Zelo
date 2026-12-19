/** 将已核交换材料交原MM20唯一生产者；桥接原执行边界的同Native上下文，不创建第二运行器或操作账。 */
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalCommunicationService } from "../../communications/service";
import { CommunicationReceipt, CreateSupportCase } from "../../communications/contracts";
import type { CommunicationContext, CommunicationSources } from "../../communications/ports";
import type { CarrierManagementContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { CarrierLogisticsOptions } from "./ports";
import { MultimodalError } from "../../contracts";
import { ExchangeMaterial, exchangeMaterial } from "./closure-contracts";
/** 中心同时装到普通MM20实例；工单受理不消除原交换待核，也不让普通order关闭来源越过该缺口。 */
export function withCarrierExchangeClosure(sources: CommunicationSources, closure?: NonNullable<CommunicationSources["closure"]>): CommunicationSources {
  return { ...sources, async closure(context, value) {
    if (exchangeMaterial(value.description)) return closure ? closure(context, value) : { complete: false, disputed: true, refundPending: false };
    try { if (String(JSON.parse(value.description)?.schema).startsWith("carrier-exchange-review-")) return { complete: false, disputed: true, refundPending: false }; } catch { /* 普通文本沿原来源 */ }
    return sources.closure ? sources.closure(context, value) : { complete: false, disputed: false, refundPending: false };
  } };
}
/** 中心须提供原执行器已经算出的完整CommunicationAccess与同一store/native，不能从本目录组装权限。 */
export function createCarrierExchangeIntake<Native extends CarrierSourceNative>(options: {
  joinIn(context: CarrierManagementContext<Native>, write: boolean): Promise<CommunicationContext & { native: Native }>;
  sources: CommunicationSources;
  closure?: NonNullable<CommunicationSources["closure"]>;
  assertDelegatedBasisIn?: ReturnType<typeof import("./support-sources").createCarrierDelegatedSupportSource<Native>>["assertBasisIn"];
}): NonNullable<CarrierLogisticsOptions<Native>["discrepancy"]> {
  const joined = async (context: CarrierManagementContext<Native>, write: boolean) => {
    const value = await options.joinIn(context, write);
    if (value.native !== context.native || !Object.is(value.store, context.store) || value.access.tenantId !== context.tenantId || value.access.userId !== context.access.userId || value.access.supervisionRead
      || value.principal.audience !== "operator" || requestFingerprint(value.principal) !== requestFingerprint(context.principal)) return fail("denied", "差异受理须原人工会话、原权限与同一Native");
    return value;
  };
  return {
    async readinessIn(context, enterpriseId, basis) {
      if (!options.sources.business) return "not_connected";
      try {
        const current = await joined(context, false);
        if (!current.access.communicationPermissions.includes("support:create") || !current.access.communicationPermissions.includes("support:read")) return "not_connected";
        if (basis.anchor.kind === "commission") {
          if (!options.assertDelegatedBasisIn) return "not_connected";
          await options.assertDelegatedBasisIn(current, enterpriseId, basis.source, basis.anchor);
        }
        await options.sources.business(current, enterpriseId, null, basis.source);
        return "available";
      } catch (error) {
        if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) return "not_connected";
        throw error;
      }
    },
    async acceptIn(context, input, review, basis) {
      const current = await joined(context, true), now = await serviceClock(context.native);
      if (!current.access.communicationPermissions.includes("support:create") || !current.access.communicationPermissions.includes("support:read")) return fail("denied", "缺少原客服受理权限");
      if (requestFingerprint(basis.anchor) !== requestFingerprint(input.anchor)) return fail("state_conflict", "原合同来源与核对范围不符");
      // 原createSupport仍核原business来源、工单/事件/收据；这里只把其执行回调加入已经打开的事务。
      const service = new MultimodalCommunicationService({ async run(request, work) {
        if (!request.write || request.permission !== "support:create" || requestFingerprint(request.principal) !== requestFingerprint(current.principal)) return fail("denied", "只允许本次原差异受理");
        return work(current.store, current.access);
      } }, withCarrierExchangeClosure(options.sources, options.closure), () => now);
      const exchange = await context.store.carriers.operation(input.exchangeOperationId);
      if (exchange.status !== "recorded" || exchange.receipt.connectionId !== review.exchange.connectionId
        || exchange.receipt.record.id !== review.exchange.id || exchange.receipt.digest !== input.expectedDigest) return fail("not_found", "原交换已不可见或依据已变化");
      if (basis.anchor.kind === "commission") {
        if (!options.assertDelegatedBasisIn) return fail("denied", "原受托客服范围尚未装配");
        await options.assertDelegatedBasisIn(current, exchange.receipt.enterpriseId, basis.source, basis.anchor);
      }
      const command = CreateSupportCase.parse({ operationId: input.operationId, enterpriseId: exchange.receipt.enterpriseId,
        customerId: null, source: basis.source, category: "complaint", severity: "ordinary", title: "承运接口历史差异核对",
        description: JSON.stringify(ExchangeMaterial.parse({ schema: "carrier-exchange-review-v2", connectionId: review.exchange.connectionId, exchangeId: review.exchange.id, exchangeOperationId: input.exchangeOperationId,
          digest: input.expectedDigest, evidenceDigest: input.evidenceDigest, anchor: input.anchor, note: input.note, originalFamily: input.original.family, intakeOperationId: input.operationId })) });
      const receipt = CommunicationReceipt.parse(await service.createSupport(context.principal, command));
      if (receipt.operationId !== input.operationId || receipt.enterpriseId !== exchange.receipt.enterpriseId || receipt.communications.action !== "create") return fail("state_conflict", "原客服收据与本次差异受理不符");
      return receipt;
    },
    async originalIn(context, operationId) {
      const current = await joined(context, false), original = await current.store.communications.operation(operationId);
      if (original.status !== "recorded") return undefined;
      const service = new MultimodalCommunicationService({ run: async () => fail("denied", "原收据读取不能另开执行") }, options.sources);
      await service.assertReceipt(current, original.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      return CommunicationReceipt.parse(receipt);
    }
  };
}
