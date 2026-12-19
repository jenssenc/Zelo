/** 同事务枚举全部原合同并逐项核权；只供财务分页，不把企业成员或dataScope升级成全量业务授权。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { MultimodalOrdersService } from "./orders/service";
import type { OrdersContext } from "./orders/ports";
import type { MultimodalAccess } from "./service";
import type { SettlementReadScope } from "./settlements/list-scope/contracts";
import { assertOperationsObject } from "./operations-sources";
import type { BusinessReference } from "./settlements/contracts";

export async function readFinanceBusinessScope(context: OrdersContext & { access: MultimodalAccess }, orders: MultimodalOrdersService,
  enterpriseId: string, allowUnboundMoney: boolean, procurement?: { businesses: BusinessReference[]; versions: unknown[] }): Promise<SettlementReadScope> {
  const { store, access, principal } = context;
  if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId)
    throw new MultimodalError("denied", "财务范围缺少当前原营运主体");
  const enterprise = access.operationsRead ? await store.find(enterpriseId) : await orders.workflow.enterprise(context, enterpriseId, "orders:read");
  if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("denied", "财务范围缺少当前原企业权威");
  if (access.operationsRead) assertOperationsObject(access, enterpriseId, { tenantId: enterprise.tenantId, enterpriseId: enterprise.id });

  const businesses: Array<{ kind: "transport" | "service"; id: string }> = [], versions: Array<[string, number, boolean]> = [];
  const seen = new Set<string>(); let total: number | undefined;
  for (let offset = 0; ; ) {
    const page = await store.orders.page({ kind: "order", enterpriseId, offset, limit: 100 }, { kind: "enterprise", enterpriseId });
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && page.total !== total
      || page.rows.length > 100 || offset + page.rows.length > page.total || !page.rows.length && offset < page.total)
      throw new MultimodalError("state_conflict", "原合同分页不完整或已变化，不能提供财务完整范围");
    total = page.total;
    for (const document of page.rows) {
      if (document.kind !== "order" || document.value.tenantId !== access.tenantId || document.value.enterpriseId !== enterpriseId
        || seen.has(document.value.id)) throw new MultimodalError("denied", "原合同分页包含越界或重复对象");
      const order = document.value; seen.add(order.id); let readable = true;
      try {
        if (access.operationsRead) assertOperationsObject(access, enterpriseId, order);
        else await orders.assertReadIn(context, document, "enterprise", enterpriseId);
      } catch (error) {
        if (!(error instanceof MultimodalError) || error.code !== "denied") throw error;
        readable = false;
      }
      versions.push([order.id, order.revision, readable]);
      if (readable) businesses.push({ kind: order.kind, id: order.id });
    }
    offset += page.rows.length;
    if (offset === total) break;
  }
  for (const business of procurement?.businesses ?? []) {
    if (!seen.has(business.id)) { businesses.push(business); seen.add(business.id); }
  }
  businesses.sort((left, right) => left.id.localeCompare(right.id)); versions.sort(([left], [right]) => left.localeCompare(right));
  const authority = { tenantId: access.tenantId, enterpriseId, userId: access.userId, audience: "operator" as const,
    organizationId: access.organizationId, dataScope: access.dataScope, allowUnboundMoney };
  return { ...authority, complete: true, scope: { kind: "businesses", businesses }, sourceVersion: createHash("sha256")
    .update(JSON.stringify(["finance-order-procurement-scope-v2", authority, principal, enterprise.revision, access.orderPermissions, access.planPermissions,
      access.operationsRead, access.operationsEnterpriseIds, access.supervisionRead, versions, procurement?.versions])).digest("hex") };
}
