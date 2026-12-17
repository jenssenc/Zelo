/** T01～T51只有一份作者归属；这里登记准入上界，不实现/注册工具或宣称已发布。 */
import { FINANCE_SUPERVISION_TOOLS } from "../finance-supervision/contracts";
import { deepFreeze, fail, type OwnerCode, type SpecialistCode } from "./contracts";

const transport = [
  [3, "order.search", "R0"], [4, "order.explain", "R0"], [5, "transport.track", "R0"], [6, "route.compare", "R0"], [7, "capacity.check", "R0"],
  [8, "quote.preview", "R0"], [9, "demand.draft.save", "R1"], [10, "quote.draft.save", "R1"], [11, "transport.plan.propose", "R1"],
  [12, "change.preview", "R0"], [13, "exception.draft.save", "R1"], [14, "inspection.draft.extract", "R1"], [25, "demand.submit", "R2"],
  [26, "plan.confirm", "R2"], [27, "commission.issue", "R2"], [28, "waybill.create", "R2"], [29, "exception.submit", "R2"],
  [31, "quote.issue", "R2"], [32, "quote.accept", "R2"], [33, "order.accept", "R2"], [34, "commission.accept", "R2"], [35, "waybill.assign", "R2"],
  [36, "change.request.submit", "R2"], [44, "automation.policy.preview", "R0"], [45, "automation.policy.draft.save", "R1"],
  [46, "automation.status.read", "R0"], [47, "automation.pause", "R2"], [49, "transport.event.draft.save", "R1"], [50, "transport.event.submit", "R2"],
  [51, "delivery.receipt.submit", "R2"]
] as const;
const central = [[1, "knowledge.search", "R0"], [2, "party.resolve", "R0"], [24, "operation.receipt", "R0"], [48, "permission.change.prepare", "R0"]] as const;
export interface CatalogTool {
  task: string; number: number; code: string; version: "1"; risk: "R0" | "R1" | "R2";
  implementationOwner: "MM21" | "MM22" | "MM23"; effect: "none" | "draft" | "approved_business";
  implementation: "original_contribution" | "participant_required";
}
const row = (number: number, suffix: string, risk: CatalogTool["risk"], implementationOwner: CatalogTool["implementationOwner"]): CatalogTool => ({
  task: `MM-T${String(number).padStart(2, "0")}`, number, code: `multimodal.${suffix}`, version: "1", risk, implementationOwner,
  effect: risk === "R0" ? "none" : risk === "R1" ? "draft" : "approved_business", implementation: "participant_required"
});
export const MULTIMODAL_TOOL_OWNERSHIP = deepFreeze([
  ...central.map(([number, code, risk]) => row(number, code, risk, "MM21")),
  ...transport.map(([number, code, risk]) => row(number, code, risk, "MM22")),
  ...FINANCE_SUPERVISION_TOOLS.map(tool => ({ task: tool.task, number: Number(tool.task.slice(4)), code: tool.code, version: tool.version,
    risk: tool.risk, effect: tool.risk === "R0" ? "none" as const : tool.risk === "R1" ? "draft" as const : "approved_business" as const,
    implementationOwner: "MM23" as const, implementation: "original_contribution" as const }))
].sort((left, right) => left.number - right.number));
if (MULTIMODAL_TOOL_OWNERSHIP.length !== 51 || MULTIMODAL_TOOL_OWNERSHIP.some((tool, index) => tool.number !== index + 1)
  || new Set(MULTIMODAL_TOOL_OWNERSHIP.map(tool => tool.code)).size !== 51) fail("工具编号或唯一归属不完整");
export function catalogTool(code: string, version = "1"): CatalogTool {
  const tool = MULTIMODAL_TOOL_OWNERSHIP.find(value => value.code === code && value.version === version);
  return tool ?? fail("工具或版本未在T01～T51唯一目录登记");
}
const allReads = [1, 2, 3, 4, 5, 15, 17, 24];
export const OWNER_TOOL_NUMBERS: Readonly<Record<OwnerCode, readonly number[]>> = deepFreeze({
  "multimodal.agent.shipper": [...allReads, 6, 8, 9, 12, 13, 18, 19, 25, 29, 32, 36, 37, 38, 51],
  "multimodal.agent.carrier": [...allReads, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 19, 20, 22, 23, 25, 26, 27, 28, 29, 30, 31, 33, 34, 35, 36, 37, 38, 44, 45, 46, 47, 48, 49, 50],
  "multimodal.agent.regulator": [...allReads, 7, 21, 39, 40],
  "multimodal.agent.operator": [...allReads, 20, 22, 23, 30, 41, 42, 43, 46, 48]
});
export const SPECIALIST_TOOL_NUMBERS: Readonly<Record<SpecialistCode, readonly number[]>> = deepFreeze({
  "multimodal.specialist.quotation": [2, 6, 8, 9, 10, 31, 32, 33, 34],
  "multimodal.specialist.dispatch": [7, 11, 26, 27, 28, 35, 44, 45, 46, 47],
  "multimodal.specialist.fulfillment": [3, 4, 5, 12, 13, 14, 29, 36, 49, 50, 51],
  "multimodal.specialist.finance": [15, 16, 17, 18, 19, 37, 38],
  "multimodal.specialist.analytics": [3, 4, 5, 15, 17, 21, 41],
  "multimodal.specialist.governance": [1, 20, 22, 23, 24, 30, 39, 40, 42, 43, 48]
});
/** 专业节点默认只有R0/R1；R2一律交负责人原批准节点，不因典型工具表包括某项而下放。 */
export function definitionTools(owner: OwnerCode, specialist?: SpecialistCode): readonly CatalogTool[] {
  return MULTIMODAL_TOOL_OWNERSHIP.filter(tool => OWNER_TOOL_NUMBERS[owner].includes(tool.number)
    && (!specialist || tool.risk !== "R2" && SPECIALIST_TOOL_NUMBERS[specialist].includes(tool.number)));
}
