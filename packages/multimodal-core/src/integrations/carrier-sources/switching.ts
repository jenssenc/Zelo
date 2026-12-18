/** 原租户锁内核完整交换引用、唯一operations及原AsyncJob；不另记在途账，不因超时解除责任。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { readAutomationExecution } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { CarrierSwitchReadiness, type CarrierConnection, type CarrierInbox } from "../carriers/contracts";
import type { CarrierContext, StoredCarrierReceipt } from "../carriers/ports";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


const inventoryLimit = 1000;
export async function readCarrierSwitchingIn<Native extends CarrierSourceNative>(context: CarrierContext<Native>, connection: CarrierConnection,
  originalIn?: (context: CarrierContext<Native>, connection: CarrierConnection, inbox: CarrierInbox, receipt: StoredCarrierReceipt) => Promise<unknown>) {
  if (connection.tenantId !== context.tenantId || "$transaction" in context.native) return fail("denied", "在途核对须参加原租户Native");
  const checkedAt = (await serviceClock(context.native)).toISOString();
  const counts = await context.native.$queryRaw<Array<{ incoming: number | bigint; outgoing: number | bigint; operations: number | bigint }>>(mmSql`
    SELECT (SELECT COUNT(*)::int FROM "multimodal_carrier_inbox" WHERE tenant_id=${context.tenantId} AND connection_id=${connection.id}) AS incoming,
      (SELECT COUNT(*)::int FROM "multimodal_carrier_outbox" WHERE tenant_id=${context.tenantId} AND connection_id=${connection.id}) AS outgoing,
      (SELECT COUNT(*)::int FROM "multimodal_operations" WHERE tenant_id=${context.tenantId}
        AND COALESCE((carrier_result #>> '{receipt,connectionId}'), jsonb_typeof((carrier_result #> '{receipt,connectionId}')))=${connection.id}) AS operations`);
  if (counts.length !== 1) return fail("state_conflict", "原交换完整性数量不可用");
  const count = { incoming: Number(counts[0].incoming), outgoing: Number(counts[0].outgoing), operations: Number(counts[0].operations) };
  if (Object.values(count).some(value => !Number.isSafeInteger(value) || value < 0)) return fail("state_conflict", "原交换完整性数量无效");
  if (Object.values(count).some(value => value > inventoryLimit)) return CarrierSwitchReadiness.parse({ checkedAt, watermark: null, complete: false,
    pending: [{ operationId: connection.id, reason: "原交换记录超过本次完整核对上限，须原账分页核对参加者" }] });
  const incoming = await context.store.carriers.inbox(connection.id, inventoryLimit + 1), outgoing = await context.store.carriers.outbox(connection.id, inventoryLimit + 1);
  const operations = await context.native.$queryRaw<Array<{ operationId: string }>>(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_operations"
    WHERE tenant_id=${context.tenantId} AND COALESCE((carrier_result #>> '{receipt,connectionId}'), jsonb_typeof((carrier_result #> '{receipt,connectionId}')))=${connection.id} ORDER BY operation_id LIMIT 1001`);
  const versions = await context.native.$queryRaw<Array<{ revision: number | bigint }>>(mmSql`SELECT revision FROM "multimodal_carrier_connection_versions"
    WHERE tenant_id=${context.tenantId} AND enterprise_id=${connection.enterpriseId} AND id=${connection.id} ORDER BY revision LIMIT 1001`);
  let complete = incoming.length === count.incoming && outgoing.length === count.outgoing && operations.length === count.operations
    && new Set(operations.map(value => value.operationId)).size === count.operations;
  const pending: { operationId: string; reason: string }[] = [], evidence: unknown[] = [];
  const add = (operationId: string, reason: string) => { if (!pending.some(row => row.operationId === operationId && row.reason === reason)) pending.push({ operationId, reason }); };
  // 只看发件表不能证明直接automation命令不存在。首组仅对完整的纯入站查询历史闭合；
  // 曾开放外发/命令的连接仍需原动作注册方枚举全部AsyncJob（包括尚未生成发件引用的任务）。
  if (!versions.length || versions.length !== connection.revision || versions.length > inventoryLimit
    || versions.some((row, index) => Number(row.revision) !== index + 1)) {
    complete = false; add(connection.id, "原连接完整版本链不可用，不能证明历史作业范围");
  } else for (const row of versions) {
    const version = await context.store.carriers.version(connection.id, Number(row.revision));
    if (!version || version.id !== connection.id || version.tenantId !== context.tenantId || version.enterpriseId !== connection.enterpriseId || version.revision !== Number(row.revision)) {
      complete = false; add(connection.id, "原连接历史版本与索引不符"); continue;
    }
    evidence.push(version);
    if (version.state === "active" && (version.direction !== "inbound" || version.capabilities.some(cap => cap.kind !== "query"))) {
      complete = false; add(connection.id, "曾启用命令或出站，尚缺原动作注册方的完整AsyncJob范围证明");
    }
  }
  const receipts = new Map<string, Awaited<ReturnType<typeof context.store.carriers.operation>>>();
  for (const row of operations) {
    const value = await context.store.carriers.operation(row.operationId); receipts.set(row.operationId, value);
    if (value.status !== "recorded" || value.receipt.tenantId !== context.tenantId || value.receipt.enterpriseId !== connection.enterpriseId || value.receipt.connectionId !== connection.id) {
      complete = false; add(row.operationId, "原唯一操作收据缺失或范围不符"); continue;
    }
    evidence.push(value.receipt);
    if (value.receipt.action === "carrier_command" && !incoming.some(item => item.operationId === row.operationId)) { complete = false; add(row.operationId, "原命令缺少收件依据"); }
  }
  for (const row of incoming) {
    const receipt = receipts.get(row.operationId), original = await context.store.carriers.version(connection.id, row.connectionRevision);
    if (row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId || row.connectionId !== connection.id || !original
      || original.enterpriseId !== connection.enterpriseId || original.mappingVersion !== row.mappingVersion || receipt?.status !== "recorded"
      || receipt.receipt.action !== "carrier_command" || receipt.receipt.record.id !== row.id || receipt.receipt.digest !== row.digest
      || receipt.receipt.externalRequestId !== row.externalRequestId || receipt.receipt.connectionRevision !== row.connectionRevision) {
      complete = false; add(row.operationId, "原命令、收件或绑定版本不一致"); continue;
    }
    evidence.push(row);
    // 已保存的交换结果可能停留在accepted；没有原领域当前终态证明时仍保留未决。
    if (row.disposition !== "applied") add(row.operationId, "原差异或防循环事项尚缺已关闭的责任来源");
    else if (originalIn) {
      try { evidence.push(await originalIn(context, original, row, receipt.receipt)); }
      catch (error) {
        if (!(error instanceof Error) || !("code" in error) || !["state_conflict", "denied", "not_found", "revision_conflict"].includes(String(error.code))) throw error;
        complete = false; add(row.operationId, "原领域当前终态证据缺失或仍未接通，保持原号核对");
      }
    } else { complete = false; add(row.operationId, "须原领域同Native未决/终态来源，不以交换缓存作为切换依据"); }
  }
  for (const row of outgoing) {
    evidence.push(row);
    if (row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId || row.connectionId !== connection.id) return fail("denied", "原发件引用范围不符");
    if (!row.executionId || !row.jobId || !row.actionKey) { add(row.id, "原事件尚未关联可核原作业，保持待核"); continue; }
    const job = await readAutomationExecution(context.native, context.tenantId, row.executionId, true);
    if (!job || job.id !== row.jobId || job.tenantId !== context.tenantId || job.actionKey !== row.actionKey || job.eventId !== row.eventId) {
      complete = false; add(row.executionId, "原AsyncJob与发件引用不一致或缺失"); continue;
    }
    // 公共fingerprint不会替Date调用toJSON，先明确保留原作业时间，避免不同派发水位得到同摘要。
    evidence.push({ ...job, scheduledFor: job.scheduledFor?.toISOString() ?? null, leaseUntil: job.leaseUntil?.toISOString() ?? null,
      dispatchedAt: job.dispatchedAt?.toISOString() ?? null, scheduledAt: job.scheduledAt?.toISOString() ?? null,
      startedAt: job.startedAt?.toISOString() ?? null, finishedAt: job.finishedAt?.toISOString() ?? null, createdAt: job.createdAt.toISOString() });
    if (job.dispatchedAt === null && ["cancelled", "denied", "skipped"].includes(job.status) && job.finishedAt !== null) continue;
    // success/failed仅是作业状态；派发过的业务仍须原领域与对方原号的核对证明。
    add(job.id, job.dispatchedAt ? "原作业曾派发，须原目标原号和领域终态核对" : "原作业尚在途或缺少明确未派发终止依据");
  }
  if (pending.length > 100) complete = false;
  const watermark = complete ? requestFingerprint({ connection: { id: connection.id, revision: connection.revision, governingRevision: connection.governingRevision },
    count, evidence }) : null;
  return CarrierSwitchReadiness.parse({ checkedAt, watermark, complete, pending: pending.slice(0, 100) });
}
