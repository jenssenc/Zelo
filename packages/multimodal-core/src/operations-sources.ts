/** 独立运营读权只投影已登记原对象。租户范围来自当前宿主，金额和时间来自原记录，不进入企业经营写入口。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalRepository } from "./service";
import { readOperationsDirectory } from "./reporting/operations/enterprise-directory";
import { MetricId } from "./reporting/contracts";
import { OperationsField, OperationsRow, OperationsSourcePage, type OperationsDataset, type OperationsQuery } from "./reporting/operations/contracts";
import type { OperationsAccess, OperationsSources } from "./reporting/operations/service";
import { FINANCE_OPERATIONS_DATASETS } from "./reporting/operations/finance";
export const CORE_OPERATIONS_DATASETS: readonly OperationsDataset[] = ["enterprises", "customers", "relationships", "projects", "contracts",
  "waybills", "cargo", "exceptions", "support", "integrations", "automation", ...FINANCE_OPERATIONS_DATASETS];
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
  return readCoreOperationsPage(original as MultimodalRepository, enterpriseId, query, access.tenantId);
};
/** 只投影当前原记录；调用者必须已按运营权或原对象读权核验。共享材料也消费同一字段定义。 */
export async function readCoreOperationsPage(store: MultimodalRepository, enterpriseId: string, query: OperationsQuery, tenantId?: string): Promise<OperationsSourcePage> {
  const { dataset, recordId, offset, limit, filter } = query;
  const bounds = { recordId, offset, limit };
  const enterprise = await store.find(enterpriseId);
  if (!enterprise) throw new MultimodalError("not_found", "原企业不存在");
  if (enterprise.id !== enterpriseId || tenantId && tenantId !== enterprise.tenantId || query.enterpriseId && query.enterpriseId !== enterpriseId)
    throw new MultimodalError("denied", "运营查询企业与原租户范围不符");
  type Stamp = { id: string; tenantId: string; revision: number; createdAt: string; updatedAt: string };
  const row = (value: Stamp, state: string, fields: Partial<Record<OperationsField, string | null>>) => {
    if (value.tenantId !== enterprise.tenantId || recordId && value.id !== recordId) throw new MultimodalError("denied", "原运营对象租户或编号不符");
    return OperationsRow.parse({ enterpriseId, dataset, id: value.id, revision: value.revision, state, sourceUpdatedAt: new Date(value.updatedAt).toISOString(),
      sourceVersion: requestFingerprint(value), fields: Object.entries({ created_at: value.createdAt, ...fields }).map(([code, value]) => ({ code, value })) });
  };
  const page = (rows: OperationsRow[], total: number) => OperationsSourcePage.parse({ rows, total,
    sourceVersion: requestFingerprint({ enterpriseId, query, rows, total }), sourceUpdatedAt: rows.length ? rows.map(value => value.sourceUpdatedAt!).sort().at(-1)! : null, missing: [] });
  const select = (rows: OperationsRow[]) => { const values = recordId ? rows.filter(value => value.id === recordId) : rows; return page(values.slice(offset, offset + limit), values.length); };
  if (dataset === "enterprises") return select(recordId && recordId !== enterpriseId ? [] : [row(enterprise, enterprise.state, { name: enterprise.legalName })]);
  if (dataset === "customers" || dataset === "relationships") {
    const kind = dataset === "customers" ? "customer" : "carrier";
    const value = recordId ? await store.directory.party(enterpriseId, recordId) : undefined;
    const values = recordId ? { rows: value && value.kind === kind && value.state !== "deleted" && offset === 0 ? [value] : [], total: value && value.kind === kind && value.state !== "deleted" ? 1 : 0 }
      : await store.directory.page(enterpriseId, { kind, offset, limit });
    return page(values.rows.map(value => {
      if (value.enterpriseId !== enterpriseId || value.kind !== kind) throw new MultimodalError("denied", "往来主体不属于原运营查询范围");
      return row(value, value.state, { name: value.legalName, relationship: value.kind, owner_enterprise_id: value.linkedEnterpriseId });
    }), values.total);
  }
  if (dataset === "projects") {
    // 目录按企业关系展示，同一项目可在多家签约企业出现，只返回本方的成立合同数。
    const conditions = filter?.dataset === "projects" ? filter : undefined;
    const projects = await store.orders.projectPage(enterpriseId, { relation: "all", ...bounds, ...conditions }, new Date());
    const rows: OperationsRow[] = [];
    for (const project of projects.rows) {
      const recipient = project.mode === "MULTI_DIRECT" && project.coordinator?.enterpriseId === enterpriseId;
      const contracts = (await store.orders.projectOrders(project.id)).filter(order => order.enterpriseId === enterpriseId && project.contractIds.includes(order.id));
      if (!recipient && !contracts.length || contracts.some(order => order.tenantId !== project.tenantId || order.kind !== "transport" || !order.acceptedQuote
        || !["customer_confirmed", "cancelled"].includes(order.state) || order.projectScope?.projectId !== project.id || order.projectScope.mode !== project.mode))
        throw new MultimodalError("state_conflict", "原项目目录与本企业合同关系不一致");
      const relationship = recipient ? contracts.length ? "recipient_and_seller" : "coordination_recipient" : "seller";
      rows.push(row(project, project.state, { name: project.number, project_id: project.id, transaction_mode: project.mode,
        relationship, item_count: String(contracts.length), occurred_at: project.modeLockedAt }));
    }
    return page(rows, projects.total);
  }
  if (dataset === "contracts") {
    const conditions = filter?.dataset === "contracts" ? filter : undefined;
    const values = await store.orders.page({ kind: "order", enterpriseId, ...bounds, ...conditions }, { kind: "enterprise", enterpriseId });
    return page(values.rows.map(record => {
      if (record.kind !== "order" || record.value.enterpriseId !== enterpriseId) throw new MultimodalError("state_conflict", "原合同分页范围不符");
      const value = record.value, quote = value.acceptedQuote;
      if (quote && (quote.tenantId !== value.tenantId || quote.enterpriseId !== enterpriseId || quote.id !== value.quoteId || quote.version !== value.quoteVersion
        || quote.customerId !== value.customerId || quote.customerUserId !== value.customerUserId))
        throw new MultimodalError("state_conflict", "成交报价与原合同来源不符");
      return row(value, value.state, { name: value.internalNumber, business_kind: value.kind, business_id: value.id,
        project_id: value.projectScope?.projectId ?? null, transaction_mode: value.projectScope?.mode ?? null,
        ...(value.payload.kind === "transport" ? { origin: value.payload.origin.region, destination: value.payload.destination.region } : {}),
        amount: quote && value.acceptedAt ? value.benefitReservation?.snapshot.discounted.gross ?? quote.calculation?.totals?.gross ?? null : null,
        currency: value.currency, counterparty_id: value.customerId, occurred_at: value.acceptedAt });
    }), values.total);
  }
  if (dataset === "waybills") {
    // 编号回查与列表必须同范围：委托方只能看已发出的原运单，已删除记录对双方都不可见。
    const { search, ...conditions } = filter?.dataset === "waybills" ? filter : { search: undefined };
    const values = await store.waybills.page(enterpriseId, { kind: "waybill", ...bounds, ...conditions, numberContains: search });
    return page(values.rows.map(record => {
      if (record.kind !== "waybill" || record.value.state === "deleted" || record.value.operatorEnterpriseId !== enterpriseId
        && (record.value.enterpriseId !== enterpriseId || record.value.state === "draft")) throw new MultimodalError("state_conflict", "原运单分页范围不符");
      const value = record.value; return row(value, value.state, { name: value.number, business_kind: "transport", business_id: value.orderId,
        project_id: value.projectExecution?.projectId ?? null, origin: value.sender.region, destination: value.receiver.region,
        owner_enterprise_id: value.enterpriseId, mode: value.mode, occurred_at: value.departedAt, item_count: String(value.cargo.length) });
    }), values.total);
  }
  if (dataset === "cargo") {
    if (!store.transportPlans.operationsPositions) throw new MultimodalError("state_conflict", "原货位分页尚未接入");
    const positions = await store.transportPlans.operationsPositions(enterpriseId, bounds);
    return page(positions.rows.map(value => {
      const project = "projectId" in value;
      if ((project ? value.custodianEnterpriseId : value.enterpriseId) !== enterpriseId)
        throw new MultimodalError("denied", "原货位不属于当前企业");
      const location = value.location;
      const locationId = location.kind === "node" ? location.node.id : location.kind === "waybill" ? location.waybillId : location.evidenceId;
      return row(value, location.kind === "waybill" ? location.phase : location.kind, {
        business_id: project ? value.contractId : value.orderId, project_id: project ? value.projectId : null,
        business_kind: location.kind, document_id: locationId, quantity: value.quantity, quantity_unit: value.unit
      });
    }), positions.total);
  }
  if (dataset === "exceptions") {
    if (!store.exceptions.operationsIncidents) throw new MultimodalError("state_conflict", "原异常分页尚未接入");
    const conditions = filter?.dataset === "exceptions" ? filter : undefined;
    const incidents = await store.exceptions.operationsIncidents(enterpriseId, { ...bounds, ...conditions });
    return page(incidents.rows.map(value => {
      if (value.enterpriseId !== enterpriseId && value.operatorEnterpriseId !== enterpriseId)
        throw new MultimodalError("denied", "原异常不属于当前合同或执行企业");
      return row(value, value.state, { business_kind: value.category, business_id: value.orderId, project_id: value.projectId ?? null,
        document_id: value.waybillId, owner_enterprise_id: value.enterpriseId, item_count: String(value.affected.length), occurred_at: value.occurredAt });
    }), incidents.total);
  }
  if (dataset === "integrations" || dataset === "automation") {
    // 沿原配置的可用状态读取。连接凭据、回调目标和政策的价格、人员及授权内容均不在运营投影中。
    const result = dataset === "integrations" ? await configuredPage(store.carriers.page.bind(store.carriers), id => store.carriers.connection(id))
      : await configuredPage(store.carrierPolicies.page.bind(store.carrierPolicies), id => store.carrierPolicies.get(id));
    return page(result.rows.map(value => {
      if (value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "原配置不属于当前运营企业");
      if ("definition" in value) return row(value, value.state, { name: value.definition.name, source_version: String(value.version),
        item_count: String(value.definition.actions.length), due_at: value.definition.validUntil, occurred_at: value.approval?.at ?? null });
      return row(value, value.state, { name: value.name, direction: value.direction, channel_status: value.environment,
        source_version: value.apiVersion, item_count: String(value.capabilities.length), occurred_at: value.enabledAt });
    }), result.total);
  }
  async function configuredPage<T extends Stamp & { enterpriseId: string }>(
    list: (owner: string, bounds: { offset: number; limit: number }) => Promise<{ rows: T[]; total: number }>,
    find: (id: string) => Promise<T | undefined>) {
    if (!recordId) return list(enterpriseId, { offset, limit });
    const value = await find(recordId);
    if (!value || value.enterpriseId !== enterpriseId) return { rows: [], total: 0 };
    return { rows: offset === 0 ? [value] : [], total: 1 };
  }
  if (dataset === "support") {
    const value = recordId ? await store.communications.support(recordId) : undefined;
    const values = recordId ? value ? [value] : [] : await store.communications.supportCandidates({ enterpriseId, offset: 0, limit: 100 });
    return select(values.filter(value => value.enterpriseId === enterpriseId).map(value => row(value, value.state, { name: value.title,
      business_kind: value.source?.kind ?? null, business_id: value.source?.id ?? null, due_at: value.dueAt })));
  }
  throw new MultimodalError("state_conflict", "该数据集的原领域投影尚未登记，不能将未提供来源当作空记录");
}
