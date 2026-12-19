/** 暂停/停止也约束原手工发送入口。唯一意图只能属于一个原委托，围栏前核原步骤而非新执行键。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
import { CrmOutreachRunStepSchema } from "./outreach-run-contracts";
import { CrmAnyOutreachRunSchema, sameCrmOutreachRunScope } from "./lead-outreach-run-contracts";
import type { CrmOutreachIntent } from "./outreach-contracts";
import type { CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import { assertCrmOutreachRuleDispatch } from "./outreach-automation-observation";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export async function assertCrmOutreachRunDispatch(tx: CoreHostSqlTransaction, tenantId: string, intent: CrmOutreachIntent | CrmLeadOutreachIntent, at: Date) {
  const rows = await tx.$queryRaw<Array<{ runId: string; sequence: number; value: unknown }>>`SELECT "run_id" AS "runId",sequence,value
    FROM "crm_outreach_run_steps" WHERE "tenant_id"=${tenantId} AND "intent_id"=${intent.id}`;
  if (!rows.length) return;
  if (rows.length !== 1) throw new CrmError("state_conflict", "原意图的持续委托关联不唯一");
  const step = CrmOutreachRunStepSchema.parse(json(rows[0].value));
  const [row] = await tx.$queryRaw<Array<{ state: string; revision: number | bigint; value: unknown }>>`SELECT state,revision,value FROM "crm_outreach_runs"
    WHERE "tenant_id"=${tenantId} AND id=${rows[0].runId} FOR UPDATE`;
  const run = row && CrmAnyOutreachRunSchema.parse(json(row.value));
  if (!run || run.id !== step.runId || run.ownerId !== intent.ownerId || run.state !== row.state || run.revision !== Number(row.revision)
    || step.sequence !== Number(rows[0].sequence) || step.intentId !== intent.id || step.contentHash !== intent.contentHash || step.finishedAt
    || !sameCrmOutreachRunScope(run, intent.snapshot) || run.confirmed + 1 !== step.sequence
    || !["running", "waiting_approval"].includes(run.state) || !run.nextAt || Date.parse(run.nextAt) > at.getTime()
    || Date.parse(run.expiresAt) <= at.getTime() || intent.snapshot.template.kind !== "published"
    || intent.snapshot.template.authorizationId !== run.authorizationId || intent.snapshot.template.publishedRevision !== run.publishedRevision
    || intent.snapshot.template.definitionHash !== run.definitionHash)
    throw new CrmError("state_conflict", "原持续委托已暂停、停止、过期或不再允许当前步骤派发");
  if ("leadId" in run) {
    if (run.source) throw new CrmError("denied", "当前线索序列未提供公共规则来源");
  } else await assertCrmOutreachRuleDispatch(tx, tenantId, run, at);
}
