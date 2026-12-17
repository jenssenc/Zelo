/** 固定普通业务入口；页面登记与页面权限由公共Router再次核对，不包含模型URL。 */
import { WorkEntry, type Selection } from "./contracts";
import { OperatorProposalReference } from "./proposal-contracts";
/** 本组真实原批准页定位；原来源/页权限仍由work.authorize及Router在跳转时复核。 */
export function operatorProposalWorkEntry(raw: OperatorProposalReference): WorkEntry {
  const value = OperatorProposalReference.parse(raw), { selection, taskId, proposalId, proposalRevision } = value;
  return WorkEntry.parse({ reference: `proposal:${proposalId}:${proposalRevision}`, kind: "approval", label: "核对原提案与决定",
    location: { coreId: "multimodal", pageId: `assistant-${selection.role}-proposal`, params: {
      taskId, proposalId, proposalRevision: String(proposalRevision), ...(selection.role === "carrier" ? { enterpriseId: selection.enterpriseId } : {})
    } } });
}
export function operatorManualEntries(selection: Selection): WorkEntry[] {
  const rows: Array<[string, string, Record<string, string>]> = selection.role === "carrier"
    ? [["orders-enterprise", "订单与询价", { enterpriseId: selection.enterpriseId, kind: "inquiry" }],
      ["transport-plans-enterprise", "运输计划", { enterpriseId: selection.enterpriseId }], ["messages", "本人消息", {}],
      ["settlements-enterprise", "企业账款", { enterpriseId: selection.enterpriseId }]]
    : selection.role === "regulator" ? [["reporting", "统计与监管", {}], ["messages", "监管事项消息", {}]]
      : [["reporting-operations", "运营业务核查", {}], ["enterprises", "企业关系", {}], ["messages", "治理事项消息", {}]];
  return rows.map(([pageId, label, params]) => ({ reference: `manual:${pageId}`, kind: "business", label,
    location: { coreId: "multimodal", pageId, params } }));
}
