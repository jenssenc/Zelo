/** 稳定业务定义含输入/成果、字段/知识与执行限制；定义名不产生业务角色。 */
import { ArtifactEnvelope, OriginalInput, OwnerCode, SpecialistCode, deepFreeze, type Projection } from "./contracts";
import { definitionTools } from "./tools";
export const OWNER_PROJECTIONS: Readonly<Record<OwnerCode, Projection>> = deepFreeze({
  "multimodal.agent.shipper": "customer_self", "multimodal.agent.carrier": "enterprise_current",
  "multimodal.agent.regulator": "regulatory_current", "multimodal.agent.operator": "operations_current"
});
/** 这些是原领域投影用途，具体字段仍由原对象/文件ACL读口给出，不能从role名推导字段许可。 */
export const PROJECTION_POLICIES = deepFreeze({
  customer_self: { version: "1", fields: ["本人需求与联系资料", "对客正式报价及逐合同条件", "获权物流/签收", "本人账票/申请及公开客服回复"],
    exclude: ["他人资料", "企业采购价/成本/利润", "内部客服回复", "凭据"], knowledge: ["公开服务/政策", "本人获权合同/附件"] },
  enterprise_current: { version: "1", fields: ["本企业岗位获权业务", "当前合同销售或采购投影", "原资源/安全", "本企业岗位账票"],
    exclude: ["他企私有成本", "未授权客户联系人", "私人会话", "凭据"], knowledge: ["有效公共政策", "本企业岗位SOP", "本合同获权材料"] },
  regulatory_current: { version: "1", fields: ["独立监管指标/范围/水位", "当前获权业务明细", "监管事项及回复证据"],
    exclude: ["私人会话", "凭据", "未获权附件", "企业经营写入"], knowledge: ["有效监管政策/指标定义", "当前监管用途获权材料"] },
  operations_current: { version: "1", fields: ["独立运营业务/关系投影", "接口与数据质量", "责任方事项及结果", "权限差异只读材料"],
    exclude: ["私人会话", "凭据", "未获权附件", "借监管身份取得的字段"], knowledge: ["公共内容/SOP", "当前治理用途获权材料"] }
});
const ownerDetails: Record<OwnerCode, [string, string]> = {
  "multimodal.agent.shipper": ["货主负责人", "澄清本人需求、逐合同确认和原结果接续；待承运、签署、付款分别展示"],
  "multimodal.agent.carrier": ["承运商负责人", "在当前企业岗位内组织报价、受理、调度和履约；对方接受由对方办理"],
  "multimodal.agent.regulator": ["政府监管负责人", "独立监管投影、指标追溯、说明与复核；不得代企业经营或作行政处罚"],
  "multimodal.agent.operator": ["运营管理负责人", "独立运营投影、关系和数据治理；权限差异转原人工管理入口"]
};
const specialistDetails: Record<SpecialistCode, [string, string]> = {
  "multimodal.specialist.quotation": ["服务与报价", "以原Core候选和正式价格解释销售/采购条件并准备材料"],
  "multimodal.specialist.dispatch": ["运力与调度", "以原容量、安全和分配校验准备方案，不自行补量或改资格"],
  "multimodal.specialist.fulfillment": ["履约与异常", "引用真实节点、交接和异常证据，不推定发运/签收或责任"],
  "multimodal.specialist.finance": ["账务与票据", "解释原金额、账票并准备申请，金融R3保持原人工入口"],
  "multimodal.specialist.analytics": ["业务数据分析", "消费登记指标、时间水位、单位、完整性及当前范围，禁止任意SQL"],
  "multimodal.specialist.governance": ["资料与治理", "引用有效政策和当前ACL，准备事项/内容/有限通知及权限差异"]
};
const constraints = deepFreeze({ contractVersion: "multimodal-definition-policy-1", inputVersion: "multimodal-original-input-1",
  outputVersion: "multimodal-agent-output-1", input: "original_immutable_reference", output: "original_artifact_with_all_sources",
  fields: "current_projection_intersection", knowledge: "current_acl_and_validity_each_read_and_release", textTrust: "untrusted_data",
  budgets: "published_original_root_and_node_limits", modelAccounting: "one_gateway_one_financial_ledger",
  unknown: "observe_original_only", crossSubject: "original_business_events_only", r3: "manual_only" } as const);
export const MULTIMODAL_AGENT_DEFINITIONS = deepFreeze([
  ...OwnerCode.options.map(code => ({ code, version: "1" as const, kind: "owner" as const, title: ownerDetails[code][0], responsibility: ownerDetails[code][1],
    audiences: [code === "multimodal.agent.shipper" ? "client" as const : "operator" as const],
    roles: [{ ownerCode: code, projection: OWNER_PROJECTIONS[code], fieldPolicy: PROJECTION_POLICIES[OWNER_PROJECTIONS[code]],
      tools: definitionTools(code).map(tool => ({ code: tool.code, version: tool.version })) }],
    maxSpecialists: 3, execution: "original_approval_owner_only" as const, constraints })),
  ...SpecialistCode.options.map(code => ({ code, version: "1" as const, kind: "specialist" as const, title: specialistDetails[code][0], responsibility: specialistDetails[code][1],
    audiences: ["operator" as const, "client" as const], roles: OwnerCode.options.map(ownerCode => ({ ownerCode, projection: OWNER_PROJECTIONS[ownerCode],
      fieldPolicy: PROJECTION_POLICIES[OWNER_PROJECTIONS[ownerCode]],
      tools: definitionTools(ownerCode, code).map(tool => ({ code: tool.code, version: tool.version })) })),
    maxSpecialists: 0, execution: "analysis_or_draft_only" as const, constraints }))
]);
/** schema单独返回，避免冻结外部Zod实例；这是Core输入/成果适配，不是公共定义注册API。 */
export const definitionSchemas = () => ({ input: OriginalInput, output: ArtifactEnvelope });
