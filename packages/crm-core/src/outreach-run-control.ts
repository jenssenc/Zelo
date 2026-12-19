/** 客户/线索共用有限委托控制；只计算原步骤去向，当前身份、主关联与事务由调用者持有。 */
import { CrmError } from "./contracts";
import type { CrmAnyOutreachRun } from "./lead-outreach-run-contracts";
import type { CrmOutreachRunStep } from "./outreach-run-contracts";

export type CrmOutreachRunControlAction = "pause" | "resume" | "stop" | "reconcile";
export type CrmOutreachRunChanges = Partial<Pick<CrmAnyOutreachRun, "state" | "notice" | "confirmed" | "nextAt" | "delegationHash">>;
export async function controlCrmOutreachRun(input: {
  run: CrmAnyOutreachRun; action: CrmOutreachRunControlAction; firstAt?: string; now: Date; delegationHash?: string;
  step(): Promise<CrmOutreachRunStep | undefined>;
  template(): Promise<{ eligibility: string; authorization: { revision: number; definitionHash: string } }>;
  intent(step: CrmOutreachRunStep): Promise<{ state: string; snapshot: { expiresAt: string } } | undefined>;
  delivery(step: CrmOutreachRunStep): Promise<{ state: "dispatch_fenced" | "accepted" | "not_accepted" | "unknown"; finishedAt: string | null } | undefined>;
  saveStep(step: CrmOutreachRunStep): Promise<void>;
}): Promise<CrmOutreachRunChanges> {
  const { run, action } = input;
  if (action === "resume") {
    if (run.state !== "paused" || run.confirmed >= run.occurrences || !input.firstAt || !input.delegationHash)
      throw new CrmError("state_conflict", "仅未结束、已暂停且明确给出新时间的委托可继续，unknown不能重派");
    const step = await input.step(), detail = await input.template();
    if (detail.eligibility !== "eligible" && !(step && detail.eligibility === "quota_exhausted")
      || detail.authorization.revision !== run.publishedRevision || detail.authorization.definitionHash !== run.definitionHash)
      throw new CrmError("state_conflict", "原授权或关系已失效，不能续跑");
    if (!Number.isFinite(input.now.getTime()) || Date.parse(input.firstAt) < input.now.getTime()
      || Date.parse(input.firstAt) + (run.occurrences - run.confirmed - 1) * run.intervalHours * 3600000 >= Date.parse(run.expiresAt))
      throw new CrmError("state_conflict", "新的剩余排期须在当前时刻及原授权期限内，不能补发积压");
    if (step) {
      if (await input.delivery(step)) throw new CrmError("state_conflict", "当前步骤已跨派发围栏，先核原结果");
      const intent = await input.intent(step);
      if (!intent || intent.state === "cancelled" || Date.parse(intent.snapshot.expiresAt) <= Date.parse(input.firstAt))
        throw new CrmError("state_conflict", "原已准备内容已取消或过期，不能换键补发");
    }
    return { state: "running", notice: "none", nextAt: input.firstAt, delegationHash: input.delegationHash };
  }
  if (action === "reconcile") {
    if (!["requires_review", "paused", "stopped"].includes(run.state))
      throw new CrmError("state_conflict", "仅原待核对、暂停或停止委托可办理结果核定");
    const stopped = run.state === "stopped", step = await input.step(), delivery = step && await input.delivery(step);
    if (!step || !delivery) throw new CrmError("state_conflict", "没有可核对的原派发围栏");
    if (delivery.state !== "accepted" && delivery.state !== "not_accepted")
      return { state: stopped ? "stopped" : "requires_review", notice: stopped ? run.notice : "original_result_unknown", nextAt: null };
    await input.saveStep({ ...step, finishedAt: delivery.finishedAt, outcome: delivery.state });
    const confirmed = run.confirmed + (delivery.state === "accepted" ? 1 : 0);
    return stopped ? { confirmed, state: "stopped", notice: run.notice, nextAt: null }
      : delivery.state === "accepted" ? { confirmed, state: confirmed === run.occurrences ? "completed" : "paused",
        notice: confirmed === run.occurrences ? "none" : "manually_paused", nextAt: null }
        : { state: "failed", notice: "not_accepted", nextAt: null };
  }
  if (["completed", "stopped", "failed"].includes(run.state)) throw new CrmError("state_conflict", "原委托已经终止");
  if (action === "pause" && run.state === "requires_review")
    throw new CrmError("state_conflict", "待核对不能通过暂停再继续变成可重派");
  return { state: action === "pause" ? "paused" : "stopped", notice: action === "pause" ? "manually_paused" : "manually_stopped", nextAt: null };
}
