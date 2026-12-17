/** 仅输出原普通入口的具名定位；页面准入仍由宿主核定，不接受模型URL或脚本。 */
import type { CorePageLocation, CorePrincipal } from "@rental-os/core-contracts";
import type { ClientDestination } from "@rental-os/platform-client-contracts";
import { z } from "zod";
import { Id } from "../../src/enterprise-contracts";
import { CapacityCheckInput, ChangePreviewInput, IncidentDraftInput, ExtendedOrderExplainInput, OrderSearchInput, PlanProposalInput,
  PolicyDraftInput, PolicyPreviewInput, PolicyReadInput, QuoteDraftInput, QuotePreviewInput, RouteCompareInput, ExtendedTransportTrackInput, TransportEventDraftInput, type TransportToolCode } from "./contracts";
export type TransportManualEntry = { audience: "operator"; location: CorePageLocation }
  | { audience: "client"; coreId: "multimodal"; destination: ClientDestination };
const admin = (pageId: string, params: Record<string, string>): TransportManualEntry => ({ audience: "operator", location: { coreId: "multimodal", pageId, params } });
const client = (routeId: string, params: Record<string, string>): TransportManualEntry => ({ audience: "client", coreId: "multimodal", destination: { routeId, params } });
const saved = (result: unknown) => z.object({ recordId: Id }).passthrough().parse(result).recordId;
export function transportManualEntry(code: TransportToolCode, principal: CorePrincipal, input: unknown, result: unknown): TransportManualEntry {
  switch (code) {
    case "multimodal.order.search": {
      const { query } = OrderSearchInput.parse(input);
      if (principal.audience === "client") return client(query.kind === "quote" ? "transport-quotes" : query.kind === "order" ? "transport-orders" : "transport-demands", {});
      return admin("orders-enterprise", { enterpriseId: query.enterpriseId!, kind: query.kind });
    }
    case "multimodal.order.explain": {
      const value = ExtendedOrderExplainInput.parse(input);
      if (value.kind === "customer_project") {
        if (principal.audience !== "client") throw new Error("本人项目说明不能向企业提供客户入口");
        return client("transport-project", { id: value.shareId });
      }
      if (principal.audience === "client") return client("transport-order", { id: value.id });
      if (value.kind === "project") return admin("transport-project-plans", { enterpriseId: value.enterpriseId, projectId: value.id });
      if (value.kind === "commission") return admin("transport-plans-received", { enterpriseId: value.enterpriseId, recordId: value.id });
      return admin("orders-detail", { enterpriseId: value.enterpriseId!, kind: "order", recordId: value.id });
    }
    case "multimodal.transport.track": {
      const value = ExtendedTransportTrackInput.parse(input);
      if ("kind" in value) {
        if (principal.audience !== "client") throw new Error("客户合同进度不能向企业提供本人入口");
        return client("transport-order", { id: value.orderId });
      }
      return principal.audience === "client" ? client("transport-tracking", { orderId: value.query.orderId })
        : admin("containers-enterprise", { enterpriseId: value.enterpriseId! });
    }
    case "multimodal.capacity.check": {
      const value = CapacityCheckInput.parse(input);
      return "query" in value ? admin("capacity-observation-query", { enterpriseId: value.enterpriseId }) : admin("waybills", {});
    }
    case "multimodal.route.compare": {
      if (principal.audience !== "operator") throw new Error("企业线路观察不能向客户暴露采购入口");
      const value = RouteCompareInput.parse(input); return admin("route-search-create", { enterpriseId: value.enterpriseId, orderId: value.query.orderId });
    }
    case "multimodal.quote.preview": {
      if (principal.audience !== "operator") throw new Error("企业试价不能向客户提供内部报价入口");
      const value = QuotePreviewInput.parse(input);
      return admin("orders-detail", { enterpriseId: value.enterpriseId, kind: value.kind, recordId: value.id });
    }
    case "multimodal.demand.draft.save": return client("transport-demand", { id: saved(result) });
    case "multimodal.quote.draft.save": {
      const value = QuoteDraftInput.parse(input); return admin("orders-detail", { enterpriseId: value.enterpriseId, kind: "quote", recordId: saved(result) });
    }
    case "multimodal.transport.plan.propose": {
      const value = PlanProposalInput.parse(input);
      return value.kind === "project" ? admin("transport-project-plans", { enterpriseId: value.enterpriseId, projectId: value.command.projectId })
        : admin("transport-plans-detail", { enterpriseId: value.enterpriseId, kind: "plan", recordId: saved(result) });
    }
    case "multimodal.change.preview": {
      const value = ChangePreviewInput.parse(input);
      return principal.audience === "client" ? client("transport-order", { id: value.command.orderId })
        : admin("orders-detail", { enterpriseId: value.enterpriseId!, kind: "order", recordId: value.command.orderId });
    }
    case "multimodal.exception.draft.save": {
      const value = IncidentDraftInput.parse(input);
      return principal.audience === "client" ? client("transport-exception", { kind: "incident_draft", id: saved(result) })
        : admin("exceptions-detail", { enterpriseId: value.enterpriseId!, kind: "incident_draft", recordId: saved(result) });
    }
    case "multimodal.transport.event.draft.save": {
      if (principal.audience !== "operator") throw new Error("物流草稿只向原获权承运人员开放");
      const value = TransportEventDraftInput.parse(input); return admin("transport-event-draft-detail", { enterpriseId: value.enterpriseId, draftId: saved(result) });
    }
    case "multimodal.automation.policy.preview": {
      const value = PolicyPreviewInput.parse(input); return admin("carrier-policy-detail", { enterpriseId: value.enterpriseId, policyId: value.id });
    }
    case "multimodal.automation.policy.draft.save": {
      const value = PolicyDraftInput.parse(input); return admin("carrier-policy-detail", { enterpriseId: value.enterpriseId, policyId: saved(result) });
    }
    case "multimodal.automation.status.read": {
      const value = PolicyReadInput.parse(input); return admin("carrier-policy-detail", { enterpriseId: value.enterpriseId, policyId: value.id });
    }
    // R2人工入口及精确预览由其原批准参加者提供，本调用层不执行它们。
    default: throw new Error("运输正式动作须经原批准入口定位");
  }
}
