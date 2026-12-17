/** 四个静态模板只生成可校验候选；原协作委托/持久计划尚未接，不在这里调度子任务。 */
import { deepFreeze, type OwnerCode, type SpecialistCode } from "./contracts";
export interface TemplateNode { nodeId: string; definitionCode: SpecialistCode; dependsOn: readonly string[]; required: boolean }
export interface BusinessTemplate {
  code: string; version: "1"; ownerCode: OwnerCode; title: string;
  variants: Readonly<Record<string, readonly TemplateNode[]>>; completion: readonly string[];
  ownerPhases: readonly ["clarify_and_plan", "collect_bounded_specialists", "synthesize_and_confirm"];
  delegation: { depth: 1; maxSpecialists: 3; identity: "same_subject_scope_and_current_delegation";
    executor: "owner_only"; crossSubject: "original_event_only"; resourceVersion: "multimodal-root-node-budget-1" };
}
const n = (nodeId: string, dependsOn: readonly string[] = [], required = true): TemplateNode => ({ nodeId,
  definitionCode: `multimodal.specialist.${nodeId}` as SpecialistCode, dependsOn, required });
const delegation = { depth: 1, maxSpecialists: 3, identity: "same_subject_scope_and_current_delegation",
  executor: "owner_only", crossSubject: "original_event_only", resourceVersion: "multimodal-root-node-budget-1" } as const;
const ownerPhases = ["clarify_and_plan", "collect_bounded_specialists", "synthesize_and_confirm"] as const;
export const MULTIMODAL_AGENT_TEMPLATES: readonly BusinessTemplate[] = deepFreeze<BusinessTemplate[]>([
  { code: "multimodal.template.shipper", version: "1", ownerCode: "multimodal.agent.shipper", title: "货主发货与订单服务", delegation, ownerPhases,
    variants: { simple: [], shipment: [n("quotation"), n("fulfillment", ["quotation"]), n("finance", ["quotation"], false)],
      policy: [n("quotation"), n("fulfillment", ["quotation"]), n("governance", [], false)],
      aftersales: [n("fulfillment"), n("finance", ["fulfillment"], false), n("governance", ["fulfillment"], false)] },
    completion: ["缺项已答或明确待补", "每个正式需求/合同/申请分别读原收据", "待承运/签署/付款分别显示", "同一项目货物不按合同数量重复累计"] },
  { code: "multimodal.template.carrier", version: "1", ownerCode: "multimodal.agent.carrier", title: "承运商业务办理", delegation, ownerPhases,
    variants: { simple: [], inquiry_dispatch: [n("quotation"), n("dispatch", ["quotation"]), n("fulfillment", ["dispatch"], false)],
      finance: [n("quotation"), n("dispatch", ["quotation"]), n("finance", ["quotation"], false)],
      fulfillment_finance: [n("dispatch"), n("fulfillment", ["dispatch"]), n("finance", ["fulfillment"], false)] },
    completion: ["当前企业每个动作有唯一执行方和原收据", "需客户/他企接受继续待对方", "资源变化停止相关后继", "自动化只引用原政策及意图归属"] },
  { code: "multimodal.template.regulator", version: "1", ownerCode: "multimodal.agent.regulator", title: "政府监管核查", delegation, ownerPhases,
    variants: { simple: [], statistics: [n("analytics"), n("governance", ["analytics"])],
      finance: [n("analytics"), n("governance", ["analytics"]), n("finance", ["analytics"], false)] },
    completion: ["指标/单位/水位/范围和完整性可核", "来源与明细当前可读", "说明/回复/复核沿原事项", "企业待更正不得称已办结"] },
  { code: "multimodal.template.operator", version: "1", ownerCode: "multimodal.agent.operator", title: "运营业务治理", delegation, ownerPhases,
    variants: { simple: [], governance: [n("analytics"), n("governance", ["analytics"])],
      fulfillment: [n("analytics"), n("fulfillment", ["analytics"], false), n("governance", ["analytics", "fulfillment"])],
      finance: [n("analytics"), n("finance", ["analytics"], false), n("governance", ["analytics", "finance"])] },
    completion: ["获权原业务与影响可追溯", "原问题有责任方及结果", "unknown只核原事项/操作", "权限变更转原人工组件"] }
]);
export function templateFor(code: string, version: string) {
  return MULTIMODAL_AGENT_TEMPLATES.find(value => value.code === code && value.version === version);
}
