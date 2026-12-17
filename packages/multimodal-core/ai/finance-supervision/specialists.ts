/** 财务、分析和治理的业务消费者；只收窄原工具，不登记协作Runtime或从Agent名称推导权限。 */
import { MultimodalError } from "../../src/contracts";
import type { FinanceToolCode } from "./contracts";
import type { FinanceSupervisionIntegration, FinanceToolCall } from "./ports";
import { createFinanceSupervisionContribution } from "./contribution";

export type FinanceOwnerCode = "multimodal.agent.shipper" | "multimodal.agent.carrier" | "multimodal.agent.regulator" | "multimodal.agent.operator";
export type FinanceSpecialistCode = "multimodal.specialist.finance" | "multimodal.specialist.analytics" | "multimodal.specialist.governance";
type PreparationTool = Exclude<FinanceToolCode, "multimodal.notification.send" | "multimodal.invoice.request.submit" | "multimodal.refund.request.submit"
  | "multimodal.supervision.request.submit" | "multimodal.supervision.review.submit" | "multimodal.operations.case.submit">;
const explain = "multimodal.finance.explain", invoice = "multimodal.invoice.check";
const owners: readonly FinanceOwnerCode[] = ["multimodal.agent.shipper", "multimodal.agent.carrier", "multimodal.agent.regulator", "multimodal.agent.operator"];
const definitions: ReadonlyArray<{ code: FinanceSpecialistCode; title: string; roleTools: Readonly<Record<FinanceOwnerCode, readonly PreparationTool[]>> }> = [
  { code: "multimodal.specialist.finance", title: "账务与票据", roleTools: {
    "multimodal.agent.shipper": [explain, invoice, "multimodal.invoice.request.draft.save", "multimodal.refund.request.draft.save"],
    "multimodal.agent.carrier": [explain, invoice, "multimodal.reconciliation.propose", "multimodal.invoice.request.draft.save", "multimodal.refund.request.draft.save"],
    "multimodal.agent.regulator": [explain, invoice], "multimodal.agent.operator": [explain, invoice]
  } },
  { code: "multimodal.specialist.analytics", title: "业务数据分析", roleTools: {
    "multimodal.agent.shipper": [explain, invoice], "multimodal.agent.carrier": [explain, invoice],
    "multimodal.agent.regulator": [explain, invoice, "multimodal.supervision.analyze"],
    "multimodal.agent.operator": [explain, invoice, "multimodal.operations.analyze"]
  } },
  { code: "multimodal.specialist.governance", title: "资料与治理", roleTools: {
    // 货主/监管的知识和原收据来自MM21；正式说明/复核仍由负责人原批准节点提交。
    "multimodal.agent.shipper": [], "multimodal.agent.regulator": [],
    "multimodal.agent.carrier": ["multimodal.enterprise.onboarding.check", "multimodal.content.draft.save", "multimodal.notification.draft.save"],
    "multimodal.agent.operator": ["multimodal.enterprise.onboarding.check", "multimodal.content.draft.save", "multimodal.notification.draft.save", "multimodal.operations.case.draft.save"]
  } }
];

export interface FinanceSpecialistAssignmentRequest {
  ownerCode: FinanceOwnerCode; specialistCode: FinanceSpecialistCode; definitionVersion: "1"; toolCode: PreparationTool; toolVersion: "1";
}
export interface FinanceSpecialistAssignment {
  /** 原Task/协作委托、工具版本、当前来源与唯一草稿意图在调用及外发前复核。 */
  revalidate(): Promise<void>;
  /** 沿公共成果来源门禁投影；保留原对象/修订、来源时间、缺项及完整受限来源集合。 */
  release(value: unknown): Promise<unknown>;
}
export interface FinanceSpecialistAssignments {
  /** 由MM21原任务定位单层专业分派；同主体/tenant/AiScope、版本和单次委托必须一致。
   * 此处的code来自受信静态贡献，不能当作授权；无真实分派时不得调用work。 */
  withAssignment<Result>(request: FinanceSpecialistAssignmentRequest, call: FinanceToolCall,
    work: (assignment: FinanceSpecialistAssignment) => Promise<Result>): Promise<Result>;
}

/** 四角色共用实现，按原定义/模板取本线子集；不返回R2执行器，原批准节点仍由负责人独占。 */
export function createFinanceSpecialistConsumers(integration: FinanceSupervisionIntegration, assignments: FinanceSpecialistAssignments) {
  if (!assignments || typeof assignments.withAssignment !== "function") throw new Error("缺少原专业任务分派权威");
  return definitions.map(definition => ({
    code: definition.code, version: "1" as const, title: definition.title,
    owners: owners.map(ownerCode => {
      const allowed = new Set<FinanceToolCode>(definition.roleTools[ownerCode]);
      const contribution = createFinanceSupervisionContribution({ ...integration, authority: {
        withCall: (request, work) => {
          if (!allowed.has(request.tool)) throw new MultimodalError("denied", "工具不属于该专业及负责人角色的原白名单");
          return integration.authority.withCall(request, call => {
            if (call.principal.audience !== (ownerCode === "multimodal.agent.shipper" ? "client" : "operator"))
              throw new MultimodalError("denied", "原任务受众与负责人角色不一致");
            return assignments.withAssignment({ ownerCode, specialistCode: definition.code, definitionVersion: "1", toolCode: request.tool as PreparationTool, toolVersion: request.version }, call, async assignment => {
              if (!assignment || typeof assignment.revalidate !== "function" || typeof assignment.release !== "function")
                throw new MultimodalError("denied", "原专业分派或成果来源门禁不可用");
              return work({ ...call,
                revalidate: async () => { await call.revalidate(); await assignment.revalidate(); },
                release: async value => call.release(await assignment.release(value))
              });
            });
          });
        }
      } });
      return { ownerCode, audience: ownerCode === "multimodal.agent.shipper" ? "client" as const : "operator" as const,
        tools: contribution.tools.filter(tool => allowed.has(tool.code)), execution: "analysis_or_draft_only" as const };
    })
  }));
}
