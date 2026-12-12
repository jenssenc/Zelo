/** 同Native原成本与归零操作读取；原号仅证明不可变结果，当前查询人的业务读权另核。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { CostAllocationSchema, type CostAllocation } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import { activeDirectCosts, settlementConflict } from "../ledger";
import { ReverseCost } from "./contracts";
import { isZeroCostReplacement } from "./zero";

export const costHistoryFingerprint = (history: readonly CostAllocation[]) => requestFingerprint(history);
export function costReversalOperationFingerprint(actorId: string, enterpriseId: string, costId: string, input: ReverseCost): string {
  return createHash("sha256").update(JSON.stringify([actorId, enterpriseId, "settlements:cost", `direct-cost-reverse:${costId}`, ReverseCost.parse(input)])).digest("hex");
}
export async function assertCostReadIn(context: SettlementContext, runner: SettlementContextRunner, input: CostAllocation): Promise<void> {
  const value = CostAllocationSchema.parse(input);
  if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id)
    throw new MultimodalError("denied", "原成本不属于当前企业及租户");
  await runner.authorize(context, "settlements:read");
  for (const item of value.items) {
    const current = await runner.sources.business?.(context.store, context.access, context.enterprise.id, item.business);
    if (!current || current.tenantId !== context.access.tenantId || current.enterpriseId !== context.enterprise.id
      || current.business.kind !== item.business.kind || current.business.id !== item.business.id)
      throw new MultimodalError("denied", "当前无权读取原成本的全部分摊业务");
  }
}
/** 原cost表与原操作账共同证明归零；不调用统一原号execution，不借保存时的办理人。 */
export async function readCostHistoryIn(context: SettlementContext, runner: SettlementContextRunner, costId: string): Promise<CostAllocation[]> {
  const values: CostAllocation[] = [], seen = new Set<string>();
  let id: string | null = costId;
  while (id !== null) {
    if (seen.has(id)) settlementConflict("原成本替代历史存在循环");
    seen.add(id);
    const raw = await context.store.settlements.cost(context.enterprise.id, id);
    if (!raw) settlementConflict("原成本历史缺少前版，不能按零额或当前金额补齐");
    const value = CostAllocationSchema.parse(raw);
    if (value.id !== id) settlementConflict("原成本历史索引与正文不一致");
    await assertCostReadIn(context, runner, value); values.push(value); id = value.replacesId;
  }
  const history = values.reverse();
  for (const [index, value] of history.entries()) {
    if (value.amount !== "0.00") continue;
    const previous = history[index - 1];
    if (!previous || !isZeroCostReplacement(previous, value)) settlementConflict("零额成本缺少完整原版或改变了原分摊依据");
    const stored = await context.store.receipt(value.sourceId);
    const command = ReverseCost.parse({ operationId: value.sourceId, expectedRevision: previous.revision,
      sourceFingerprint: costHistoryFingerprint(history.slice(0, index)), evidence: value.evidence });
    if (!stored || stored.operationId !== value.sourceId || stored.actorId !== value.createdBy
      || stored.enterprise.tenantId !== value.tenantId || stored.enterprise.id !== value.enterpriseId
      || stored.fingerprint !== costReversalOperationFingerprint(stored.actorId, value.enterpriseId, previous.id, command)
      || stored.settlement?.kind !== "cost" || requestFingerprint(stored.settlement.value) !== requestFingerprint(value))
      return settlementConflict("成本归零缺少同Native准确原操作及不可变收据");
    await runner.assertReceipt(context.store, context.access, stored);
  }
  // 原读取算法也须支持此历史；不能让新写入先提交、旧消费者以后才报错。
  if (activeDirectCosts(history).length !== 1) settlementConflict("原成本历史没有唯一当前版本");
  return history;
}
/** 原核准费用只允许追加有原操作证明的归零后继，其他外部替代仍拒绝。 */
export async function completeCostReversalsIn(context: SettlementContext, runner: SettlementContextRunner,
  original: readonly CostAllocation[]): Promise<CostAllocation[]> {
  const result = [...original], known = new Set(original.map(value => value.id));
  for (let index = 0; index < result.length; index++) {
    const value = result[index], successor = await context.store.settlements.costReplacement(context.enterprise.id, value.id);
    if (!successor) continue;
    if (successor.replacesId !== value.id || successor.tenantId !== value.tenantId || successor.enterpriseId !== value.enterpriseId)
      settlementConflict("原成本后继索引与本方原记录不一致");
    if (known.has(successor.id)) {
      if (requestFingerprint(result.find(record => record.id === successor.id)) !== requestFingerprint(successor))
        settlementConflict("原成本后继与已读不可变版本不一致");
      continue;
    }
    const zero = CostAllocationSchema.parse(successor);
    if (!isZeroCostReplacement(value, zero)) settlementConflict("原成本被核准费用范围之外的版本替代");
    await readCostHistoryIn(context, runner, zero.id);
    known.add(zero.id); result.push(zero);
  }
  activeDirectCosts(result);
  return result;
}
