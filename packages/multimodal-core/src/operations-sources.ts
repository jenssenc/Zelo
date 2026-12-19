/** 独立运营读权只投影已登记原对象。租户范围来自当前宿主，金额和时间来自原记录，不进入企业经营写入口。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalRepository } from "./service";
import { readOperationsDirectory } from "./reporting/operations/enterprise-directory";
import { MetricId } from "./reporting/contracts";
import { OperationsField, OperationsRow, OperationsSourcePage, type OperationsDataset, type OperationsQuery } from "./reporting/operations/contracts";
import type { OperationsAccess, OperationsSources } from "./reporting/operations/service";
import { FINANCE_OPERATIONS_DATASETS } from "./reporting/operations/finance";
export const CORE_OPERATIONS_DATASETS: readonly OperationsDataset[] = ["enterprises", "customers", "relationships", "contracts", "waybills", "support", ...FINANCE_OPERATIONS_DATASETS];
export function requirePlatformOperations(access: OperationsAccess) {
  if (!access.operationsRead || !access.operationsPermissions?.includes("platform-operations:read") || access.dataScope !== "all"
    || !access.principal || access.principal.audience !== "operator" || access.principal.tenantId !== access.tenantId || access.principal.subjectId !== access.userId)
    throw new MultimodalError("denied", "当前身份没有独立运营全平台读取权限");
}
/** 仅供同事务原事实读取；显式运营集合仍须与每份对象的真实归属相交，不用于任何经营写入。 */
export function assertOperationsObject(access: OperationsAccess, enterpriseId: string, value: { tenantId: string; enterpriseId: string; operatorEnterpriseId?: string }) {
  requirePlatformOperations(access);
  if (!access.operationsEnterpriseIds?.includes(enterpriseId) || value.tenantId !== access.tenantId
    || value.enterpriseId !== enterpriseId && value.operatorEnterpriseId !== enterpriseId)
    throw new MultimodalError("denied", "原对象不在当前独立运营企业范围");
}
export const platformOperationsAuthority: OperationsSources["authority"] = async (store, access) => {
  requirePlatformOperations(access);
  const all = store.operationsDirectory ? await store.operationsDirectory(access) : await readOperationsDirectory(store, access);
  const allowed = access.operationsEnterpriseIds && new Set(access.operationsEnterpriseIds);
  const directory = allowed ? all.filter(row => allowed.has(row.id)) : all;
  if (directory.some(row => row.tenantId !== access.tenantId) || new Set(directory.map(row => row.id)).size !== directory.length
    || allowed && allowed.size !== directory.length) throw new MultimodalError("denied", "运营企业目录超出授权或缺失");
  const enterprises = directory.map(({ id, revision }) => ({ id, revision }));
  const datasets = [...CORE_OPERATIONS_DATASETS], fields = [...OperationsField.options], metrics = [...MetricId.options];
  return { tenantId: access.tenantId, userId: access.userId, directory, enterpriseIds: enterprises.map(value => value.id), datasets, fields, metrics,
    version: requestFingerprint({ tenantId: access.tenantId, userId: access.userId, scope: "all", permission: "platform-operations:read", enterprises, datasets, fields, metrics }) };
};
export const coreOperationsPage: OperationsSources["page"] = async (original, access, enterpriseId, query) => {
  requirePlatformOperations(access);
  if (!access.operationsEnterpriseIds?.includes(enterpriseId)) throw new MultimodalError("denied", "企业不在当前独立运营授权集合");
  return readCoreOperationsPage(original as MultimodalRepository, enterpriseId, query);
};
/** 只投影当前原记录；调用者必须已按运营权或原对象读权核验。共享材料也消费同一字段定义。 */
export async function readCoreOperationsPage(store: MultimodalRepository, enterpriseId: string, query: OperationsQuery): Promise<OperationsSourcePage> {
  const { dataset, recordId, offset, limit } = query;
  const enterprise = await store.find(enterpriseId);
  if (!enterprise) throw new MultimodalError("not_found", "原企业不存在");
  type Stamp = { id: string; tenantId: string; revision: number; createdAt: string; updatedAt: string };
  const row = (value: Stamp, state: string, fields: Partial<Record<OperationsField, string | null>>) => {
    if (value.tenantId !== enterprise.tenantId) throw new MultimodalError("denied", "原运营对象租户不符");
    return OperationsRow.parse({ enterpriseId, dataset, id: value.id, revision: value.revision, state, sourceUpdatedAt: value.updatedAt,
      sourceVersion: requestFingerprint(value), fields: Object.entries({ created_at: value.createdAt, ...fields }).map(([code, value]) => ({ code, value })) });
  };
  const page = (rows: OperationsRow[], total: number) => OperationsSourcePage.parse({ rows, total,
    sourceVersion: requestFingerprint({ enterpriseId, query, rows, total }), sourceUpdatedAt: rows.length ? rows.map(value => value.sourceUpdatedAt!).sort().at(-1)! : null, missing: [] });
  const select = (rows: OperationsRow[]) => { const values = recordId ? rows.filter(value => value.id === recordId) : rows; return page(values.slice(offset, offset + limit), values.length); };
  if (dataset === "enterprises") return select([row(enterprise, enterprise.state, { name: enterprise.legalName })]);
  if (dataset === "customers" || dataset === "relationships") {
    const kind = dataset === "customers" ? "customer" : "carrier";
    const value = recordId ? await store.directory.party(enterpriseId, recordId) : undefined;
    const values = recordId ? { rows: value && value.kind === kind && value.state !== "deleted" && offset === 0 ? [value] : [], total: value && value.kind === kind && value.state !== "deleted" ? 1 : 0 }
      : await store.directory.page(enterpriseId, { kind, offset, limit });
    return page(values.rows.map(value => row(value, value.state, { name: value.legalName, relationship: value.kind, owner_enterprise_id: value.linkedEnterpriseId })), values.total);
  }
  if (dataset === "contracts") {
    const value = recordId ? await store.orders.get("order", recordId) : undefined;
    const values = recordId ? { rows: value && value.enterpriseId === enterpriseId && offset === 0 ? [{ kind: "order" as const, value }] : [], total: value?.enterpriseId === enterpriseId ? 1 : 0 }
      : await store.orders.page({ kind: "order", enterpriseId, offset, limit }, { kind: "enterprise", enterpriseId });
    return page(values.rows.map(record => {
      if (record.kind !== "order" || record.value.enterpriseId !== enterpriseId) throw new MultimodalError("state_conflict", "原合同分页范围不符");
      const value = record.value; return row(value, value.state, { name: value.internalNumber, business_kind: value.kind, business_id: value.id,
        currency: value.currency, counterparty_id: value.customerId, occurred_at: value.acceptedAt });
    }), values.total);
  }
  if (dataset === "waybills") {
    const value = recordId ? await store.waybills.get("waybill", recordId) : undefined;
    const owned = value && (value.enterpriseId === enterpriseId || value.operatorEnterpriseId === enterpriseId);
    const values = recordId ? { rows: owned && offset === 0 ? [{ kind: "waybill" as const, value }] : [], total: owned ? 1 : 0 }
      : await store.waybills.page(enterpriseId, { kind: "waybill", offset, limit });
    return page(values.rows.map(record => {
      if (record.kind !== "waybill" || record.value.enterpriseId !== enterpriseId && record.value.operatorEnterpriseId !== enterpriseId) throw new MultimodalError("state_conflict", "原运单分页范围不符");
      const value = record.value; return row(value, value.state, { name: value.number, business_kind: "transport", business_id: value.orderId,
        owner_enterprise_id: value.enterpriseId, mode: value.mode, occurred_at: value.departedAt, item_count: String(value.cargo.length) });
    }), values.total);
  }
  if (dataset === "support") {
    const value = recordId ? await store.communications.support(recordId) : undefined;
    const values = recordId ? value ? [value] : [] : await store.communications.supportCandidates({ enterpriseId, offset: 0, limit: 100 });
    return select(values.filter(value => value.enterpriseId === enterpriseId).map(value => row(value, value.state, { name: value.title,
      business_kind: value.source?.kind ?? null, business_id: value.source?.id ?? null, due_at: value.dueAt })));
  }
  throw new MultimodalError("state_conflict", "该数据集的原领域投影尚未登记，不能将未提供来源当作空记录");
}
