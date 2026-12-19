/** 唯一operations中的原动作回读；原动作已记录不代表整单签收、外部接受或资金完成。 */
import type { CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import { LogisticsOriginal, LogisticsOriginalQuery, type LogisticsField, type LogisticsKind, type LogisticsRecord } from "./contracts";
import type { LogisticsAuthority } from "./authority";
import { originalRecordIn } from "./records";
import { pageLogisticsRows, projectLogisticsRows } from "./projections";
import { trackingSourcesIn } from "./tracking";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { MultimodalRepository } from "../../service";
import { readOriginalCommissionResponseIn } from "./commission-response-original";
export function createLogisticsOriginalReader<Native extends CarrierSourceNative>(authority: LogisticsAuthority<Native>) {
  return async (context: CarrierContext<Native>, connections: readonly [CarrierConnection, CarrierConnection], userId: string, fields: readonly LogisticsField[], input: unknown) => {
    const query = LogisticsOriginalQuery.parse(input), facts = await authority.anchorIn(context, connections[1], query.anchor);
    await authority.memberIn(context, connections[1].enterpriseId, userId, query.family === "waybills" ? "waybill" : ["handovers", "containers"].includes(query.family) ? "handover" : "plan");
    assertConnectionScope(connections[0], facts.scope);
    const source = facts.source, repository = query.family === "project_plans" ? source.plans.projects : source[query.family];
    const operation = await repository.operation(query.operationId);
    const unavailable = () => LogisticsOriginal.parse({ operationId: query.operationId, status: "unavailable", technical: "unavailable", business: "unavailable",
      action: null, recordedAt: null, rows: [], total: 0, nextOffset: null });
    if (operation.status !== "recorded") return unavailable();
    const receipt = operation.receipt;
    if (receipt.tenantId !== context.tenantId || receipt.operationId !== query.operationId) return fail("denied", "原结果租户或操作号不符");
    const rows: LogisticsRecord[] = [], dates: string[] = [];
    for (const reference of receipt.records) {
      const record = await originalRecordIn(source, query.family, reference.kind, reference.id, reference.revision, facts);
      if (!record) return fail("state_conflict", "原办理收据缺少准确持久版本");
      // 一份收据可能含handover+stay及其他合同运单，逐对象授权后投影，不释放整张原收据。
      if (record.family === "containers" && record.record.kind === "tracking") {
        const page = await trackingSourcesIn(context, facts, authority, { anchor: query.anchor, kind: "tracking", mode: "history",
          id: record.record.value.id, limit: 99, cutoffAt: (await serviceClock(context.native)).toISOString() });
        if (!page.complete) return fail("state_conflict", "原轨迹保管依据超过有界范围，暂不能释放原结果");
        if (!page.records.some(value => value.record.value.id === reference.id && value.record.value.revision === reference.revision)) continue;
      } else if (!await authority.recordAllowedIn(facts, record)) continue;
      const kind = record.record.kind as LogisticsKind;
      await authority.memberIn(context, connections[1].enterpriseId, userId, kind);
      if ("state" in reference && "state" in record.record.value && reference.state !== record.record.value.state) return fail("state_conflict", "原收据状态与持久版本不符");
      if (connections.some(connection => connection.historyFrom && Date.parse(record.record.value.updatedAt) < Date.parse(connection.historyFrom))) return fail("denied", "原动作早于当前获准历史起点");
      if (query.family === "plans" && receipt.action === "respond_commission") {
        if (record.family !== "plans" || record.record.kind !== "commission") return unavailable();
        const store = context.store as MultimodalRepository, native = context.native, tenantId = context.tenantId;
        const proof = await readOriginalCommissionResponseIn({ native, store, tenantId,
          reference: { contractId: facts.order.id, commissionId: record.record.value.id, operationId: query.operationId },
          assertCurrent() {
            if (context.native !== native || source.native !== native || context.store !== store || context.tenantId !== tenantId || source.plans !== store.transportPlans)
              return fail("denied", "委托应答只允许读取本次原合同仓储和Native");
          },
          async authorizeVersionsIn(previous, historical) {
            for (const value of [previous, historical]) if (!await authority.recordAllowedIn(facts, { family: "plans", record: { kind: "commission", value } }))
              return fail("denied", "委托应答前后版本不属于已获权合同或委托");
            await authority.memberIn(context, connections[1].enterpriseId, userId, "commission", "plans");
          }
        });
        if (proof.availability !== "available" || requestFingerprint(proof.historical) !== requestFingerprint(record.record.value)) return unavailable();
      }
      dates.push(record.record.value.updatedAt);
      // 先按完整收据逐对象复权，再展开获权明细；分页不能裁掉尚未核权的原对象。
      for (const row of await projectLogisticsRows(record, fields, facts)) rows.push(row);
    }
    if (!rows.length) return fail("denied", "此原动作没有当前合同或受托段可释放的结果");
    await authority.anchorIn(context, connections[1], query.anchor);
    return LogisticsOriginal.parse({ operationId: query.operationId, status: "recorded", technical: "recorded", business: "original_action_recorded", action: receipt.action,
      recordedAt: dates.sort().at(-1), ...pageLogisticsRows(rows, { offset: query.offset, limit: query.limit }) });
  };
}
