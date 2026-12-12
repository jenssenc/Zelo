/** 在原运输计划上下文中只读完整委托范围；企业及往来方读权由原调用方核定。 */
import { MultimodalError } from "./contracts";
import type { Commission } from "./transport-plans/contracts";
import type { PlansContext } from "./transport-plans/ports";

const pageSize = 100;

function originalPlans(context: PlansContext) {
  const { principal, access, store } = context;
  const { tenantId, userId } = access;
  const plans = store.transportPlans;
  const assertCurrent = () => {
    if (!tenantId || !userId || principal.audience !== "operator" || principal.tenantId !== tenantId || principal.subjectId !== userId
      || context.principal !== principal || context.access !== access || context.store !== store || store.transportPlans !== plans
      || access.tenantId !== tenantId || access.userId !== userId)
      throw new MultimodalError("denied", "采购委托读取须保留当前人员、租户及原仓储");
  };
  assertCurrent();
  return { plans, tenantId, assertCurrent };
}

export async function procurementCommissionsIn(context: PlansContext, enterpriseId: string, side: "owner" | "supplier",
  orderId?: string): Promise<Commission[]> {
  const { plans, tenantId, assertCurrent } = originalPlans(context);
  if (!enterpriseId || (side !== "owner" && side !== "supplier") || (orderId !== undefined && !orderId))
    throw new MultimodalError("denied", "采购委托读取缺少准确企业、归属方向或合同引用");

  const commissions: Commission[] = [], ids = new Set<string>();
  let total: number | undefined;
  while (total === undefined || commissions.length < total) {
    const offset = commissions.length;
    const page = await plans.page(enterpriseId, { kind: "commission", orderId, offset, limit: pageSize }, side);
    assertCurrent();
    if (!Number.isSafeInteger(page.total) || page.total < 0)
      throw new MultimodalError("state_conflict", "采购委托分页总数不合法");
    if (total !== undefined && page.total !== total)
      throw new MultimodalError("revision_conflict", "采购委托分页期间总数变化");
    total = page.total;
    // 原仓储同页给出总数；短页也必须符合该页的准确余量。
    if (page.rows.length !== Math.min(pageSize, total - offset))
      throw new MultimodalError("state_conflict", "采购委托分页不完整或越界");
    for (const row of page.rows) {
      if (row.kind !== "commission" || row.value.tenantId !== tenantId || (orderId !== undefined && row.value.orderId !== orderId)
        || (side === "owner" ? row.value.enterpriseId !== enterpriseId : row.value.supplierEnterpriseId !== enterpriseId || !row.value.issuedAt))
        throw new MultimodalError("denied", "分页原记录不属于当前采购企业或所选合同");
      const { id } = row.value;
      if (ids.has(id)) throw new MultimodalError("state_conflict", "采购委托分页返回重复原委托");
      ids.add(id);
      commissions.push(row.value);
    }
  }
  return commissions;
}

type SupplierScopeVersion = [commissionId: string, commissionRevision: number, readable: boolean,
  matches: [counterpartyId: string, counterpartyRevision: number][]];

export async function supplierFinanceScopeIn(context: PlansContext, enterpriseId: string,
  relationshipIn: (commission: Commission) => Promise<{ counterpartyId: string; revision: number } | undefined>) {
  const { assertCurrent } = originalPlans(context);
  const commissions = await procurementCommissionsIn(context, enterpriseId, "supplier");
  assertCurrent();
  const orderIds = new Set<string>(), versions: SupplierScopeVersion[] = [];
  // 版本依据按原号排序，不受原列表按更新时间分页的顺序影响。
  commissions.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const commission of commissions) {
    const { id, revision, orderId } = commission;
    let readable = true;
    let relationship: Awaited<ReturnType<typeof relationshipIn>> = undefined;
    try { relationship = await relationshipIn(commission); }
    catch (error) {
      if (!(error instanceof MultimodalError) || error.code !== "denied") throw error;
      readable = false;
    }
    assertCurrent();
    const matches: SupplierScopeVersion[3] = [];
    if (relationship !== undefined) {
      if (!relationship.counterpartyId || !Number.isSafeInteger(relationship.revision) || relationship.revision < 1)
        throw new MultimodalError("state_conflict", "供应商本企业往来方缺少有效原号或修订");
      matches.push([relationship.counterpartyId, relationship.revision]);
      orderIds.add(orderId);
    }
    versions.push([id, revision, readable, matches]);
  }
  return { businesses: [...orderIds].sort().map(id => ({ kind: "transport" as const, id })), versions };
}
