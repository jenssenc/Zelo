/** 客户与线索共用提交后运输流程。提交失应答不进入发送，重入只回原结果，运输异常保持unknown。 */
import { ServiceUnavailableException } from "@nestjs/common";
import { CrmError } from "./contracts";
import type { CrmOutreachSnapshot } from "./outreach-contracts";
import type { CrmLeadOutreachSnapshot } from "./lead-outreach-contracts";
import type { CrmOutreachChannel, CrmPreparedOutreachChannel } from "./outreach-delivery-service";

export type CrmOutreachTransportSnapshot = CrmOutreachSnapshot | CrmLeadOutreachSnapshot;
type Preflight<R> = { original: R; snapshot?: never } | { original?: never; snapshot: CrmOutreachTransportSnapshot };
type Fence<D, R> = { original: R; value?: never; snapshot?: never; result?: never }
  | { original?: never; value: D; snapshot: CrmOutreachTransportSnapshot; result: R };

export async function dispatchCrmOutreachOnce<Tx, D extends { messageId: string }, R extends { operationId: string }>(input: {
  tenantId: string; channel?: CrmOutreachChannel<Tx>;
  preflight(): Promise<Preflight<R>>;
  fence(prepared: CrmPreparedOutreachChannel<Tx>): Promise<Fence<D, R>>;
  complete(value: D, outcome: "accepted" | "not_accepted" | "unknown", at: string): Promise<void>;
  now(): Date;
}): Promise<R> {
  const first = await input.preflight();
  if (first.original !== undefined) return first.original;
  if (!first.snapshot) throw new CrmError("state_conflict", "原触达准备未返回固定快照");
  // 读取原账户在事务外进行，不能持公共身份行锁等待网络或另借数据库连接。
  const prepared = await input.channel?.prepare(input.tenantId, first.snapshot);
  if (!prepared) throw new ServiceUnavailableException("当前CRM没有可用的真实触达通道");
  const pending = await input.fence(prepared);
  if (pending.original !== undefined) return pending.original;
  const { value, snapshot, result } = pending;
  if (!value || !snapshot || !result) throw new CrmError("state_conflict", "原派发提交未返回完整围栏和收据");
  // fence抛出（包括提交失应答）时不会到达运输；持久围栏不能以新键补投。
  let outcome: "accepted" | "not_accepted" | "unknown";
  try { outcome = await prepared.send({ snapshot, messageId: value.messageId }); }
  catch { outcome = "unknown"; }
  await input.complete(value, outcome, input.now().toISOString());
  return result;
}
