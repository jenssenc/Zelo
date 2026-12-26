/** 当前运营读权、原企业集合与字段许可在每次查询事务内核实；不借supervisionRead，不赋予企业写权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { EnterpriseAccess, ExecutionRequest } from "../../service";
import type { ReportingStore } from "../ports";
import { ReportOutputSchema, type ReportMetric, type ReportQuery, type ReportOutput } from "../contracts";
import type { PlatformOperationsReadAccess } from "./access";
import { enterpriseDirectoryPage, type DirectoryEntry } from "./enterprise-directory";
import { assertOperationsFields, OperationsQuery, OperationsResult, OperationsSourcePage, OperationsStatisticsQuery, OperationsStatisticsResult,
  type OperationsDataset, type OperationsField, type OperationsStatisticRow } from "./contracts";
export type OperationsAccess = EnterpriseAccess & PlatformOperationsReadAccess & { revalidate?(): Promise<void> };
export interface OperationsExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: "platform-operations:read" }, work: (store: ReportingStore, access: OperationsAccess) => Promise<T>): Promise<T>;
}
export interface OperationsAuthority {
  /** 与当前授权集合在同一事务读出的企业登记投影，仅用于目录分页。 */
  directory?: readonly DirectoryEntry[];
  tenantId: string; userId: string; version: string; enterpriseIds: readonly string[];
  datasets: readonly OperationsDataset[]; fields: readonly OperationsField[];
  /** 期间指标须由当前运营授权明确释放；数据集查询权不能自动扩大为所有统计口径。 */
  metrics?: readonly ReportMetric["id"][];
}
export interface OperationsSources {
  /** MM02原角色/授权与本市平台登记企业；不能由工具参数或监管身份推导。 */
  authority(store: ReportingStore, access: OperationsAccess): Promise<OperationsAuthority>;
  /** 原域按当前运营目的投影；不返回自由对象、原配置JSON或附件正文。 */
  page(store: ReportingStore, access: OperationsAccess, enterpriseId: string, query: OperationsQuery): Promise<OperationsSourcePage>;
  /** 同Native调用MM13原计算服务，仍由原业务生产者逐对象复权和读取历史截止。 */
  statisticsIn?(context: { principal: CorePrincipal; store: ReportingStore; access: OperationsAccess }, enterpriseIds: readonly string[], query: ReportQuery): Promise<ReportOutput>;
}
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
// 筛选本身也能披露字段是否命中，须在统计总数之前核对投影权限。
function requireFilterFields(filter: NonNullable<OperationsQuery["filter"]>, fields: readonly OperationsField[]) {
  const required: Record<string, OperationsField[]> = {
    search: ["name"], mode: [filter.dataset === "waybills" ? "mode" : "transaction_mode"], region: ["origin", "destination"],
    customerId: ["counterparty_id"], projectId: ["project_id"], orderId: ["business_id"], category: ["business_kind"], waybillId: ["document_id"]
  };
  for (const [key, value] of Object.entries(filter)) {
    if (value && required[key]?.some(field => !fields.includes(field))) return denied("筛选条件超出当前运营字段许可");
  }
}
export class MultimodalOperationsReadService {
  constructor(private readonly execution: OperationsExecution, private readonly sources: OperationsSources, private readonly clock: () => Date = () => new Date()) {}
  statistics(principal: CorePrincipal, input: unknown): Promise<OperationsStatisticsResult> {
    const query = OperationsStatisticsQuery.parse(input);
    if (principal.audience !== "operator") return denied("运营期间统计须经当前后台运营身份");
    return this.execution.run({ principal, permission: "platform-operations:read", purpose: "business" }, async (store, access) => {
      const authorize = async () => {
        if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.operationsRead
          || !access.operationsPermissions?.includes("platform-operations:read") || access.dataScope !== "all") return denied("缺少独立运营统计读权");
        const authority = await this.sources.authority(store, access);
        if (authority.tenantId !== access.tenantId || authority.userId !== access.userId || !authority.version || authority.version.length > 191
          || !authority.metrics?.includes(query.metric) || new Set(authority.enterpriseIds).size !== authority.enterpriseIds.length
          || query.enterpriseId && !authority.enterpriseIds.includes(query.enterpriseId)) return denied("当前运营指标或企业范围未授权");
        return authority;
      };
      const authority = await authorize(), enterpriseIds = (query.enterpriseId ? [query.enterpriseId] : [...authority.enterpriseIds]).sort();
      if (!enterpriseIds.length || enterpriseIds.length > 1000) throw new MultimodalError("state_conflict", "当前统计企业范围为空或过大，请核原登记范围");
      if (!this.sources.statisticsIn) throw new MultimodalError("state_conflict", "原MM13同事务期间统计生产者尚未装配");
      const output = ReportOutputSchema.parse(await this.sources.statisticsIn({ principal, store, access: { ...access, operationsEnterpriseIds: authority.enterpriseIds } }, enterpriseIds, query.report));
      if (output.scope.tenantId !== access.tenantId || output.scope.supervision || requestFingerprint([...output.scope.enterpriseIds].sort()) !== requestFingerprint(enterpriseIds)
        || requestFingerprint(output.query) !== requestFingerprint(query.report)) throw new MultimodalError("state_conflict", "原统计结果与独立运营范围或期间不符");
      const selected = output.metrics.filter(metric => metric.id === query.metric);
      if (selected.length !== 1) throw new MultimodalError("state_conflict", "原统计未提供唯一登记指标");
      const { rows: sourceRows, ...metric } = selected[0];
      const groups = output.aggregates.filter(group => group.metricId === query.metric);
      if ([...sourceRows, ...groups].some(row => row.references.some(reference => !enterpriseIds.includes(reference.enterpriseId))))
        throw new MultimodalError("state_conflict", "原统计完整来源引用越出当前企业");
      // 企业报表可带往来方和场站等专用信息。运营只投影登记字段，避免扩展报表时改变授权范围。
      const detail: OperationsStatisticRow[] = query.section === "groups" ? groups.map(group => ({
        key: group.key, label: group.label, value: group.value, unit: group.unit, at: null, region: null, samples: group.samples,
        references: group.references.slice(0, 50), referenceCount: group.references.length, facts: [], factCount: 0, missing: group.missing
      })) : sourceRows.map(row => ({ key: row.key, label: row.label, value: row.value, unit: row.unit, at: row.at, region: row.region,
        references: row.references.slice(0, 50), referenceCount: row.references.length,
        facts: row.facts.slice(0, 50), factCount: row.facts.length, samples: null, missing: [] }));
      detail.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      if (new Set(detail.map(row => row.key)).size !== detail.length || detail.some(row => row.references.some(reference => !enterpriseIds.includes(reference.enterpriseId))))
        throw new MultimodalError("state_conflict", "原统计明细重复或越出当前企业");
      await access.revalidate?.();
      if (requestFingerprint(await authorize()) !== requestFingerprint(authority)) return denied("读取期间运营授权已变化，请重新核原范围");
      const rows = detail.slice(query.offset, query.offset + query.limit), observedAt = this.clock().toISOString();
      return OperationsStatisticsResult.parse({ query, scope: { tenantId: access.tenantId, role: "operations", authorityVersion: authority.version,
        enterpriseCount: enterpriseIds.length, observedAt }, definitionVersion: output.definitionVersion, metric, rows, total: detail.length,
        nextOffset: query.offset + rows.length < detail.length ? query.offset + rows.length : null,
        sourceFingerprint: requestFingerprint({ authorityVersion: authority.version, output: { ...output, generatedAt: undefined } }),
        sourceUpdatedAt: null, missing: [...new Set([...output.missing, ...metric.missing])], timeBasis: "original_reporting_period_and_cutoff" });
    });
  }
  analyze(principal: CorePrincipal, input: unknown): Promise<OperationsResult> {
    const query = OperationsQuery.parse(input);
    if (principal.audience !== "operator") return denied("运营查询须经当前后台运营身份");
    const filter = query.filter;
    if (filter && (filter.dataset !== query.dataset || filter.from && filter.until && Date.parse(filter.from) >= Date.parse(filter.until)))
      throw new MultimodalError("state_conflict", "筛选条件须匹配登记数据集，结束时间须晚于开始时间");
    return this.execution.run({ principal, permission: "platform-operations:read", purpose: "business" }, async (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.operationsRead
        || !access.operationsPermissions?.includes("platform-operations:read") || access.dataScope !== "all") return denied("缺少独立运营全平台业务读权");
      const authority = await this.sources.authority(store, access);
      if (authority.tenantId !== access.tenantId || authority.userId !== access.userId || !authority.version || authority.version.length > 191
        || !authority.datasets.includes(query.dataset) || new Set(authority.enterpriseIds).size !== authority.enterpriseIds.length)
        return denied("当前运营授权或登记数据集不可用");
      if (query.enterpriseId && !authority.enterpriseIds.includes(query.enterpriseId)) return denied("企业不在当前平台运营范围");
      if (filter) requireFilterFields(filter, authority.fields);
      const names = authority.datasets.includes("enterprises") && authority.fields.includes("name");
      if (query.enterpriseSearch && (!names || query.dataset !== "enterprises"))
        return denied("企业名称检索仅供获权运营企业目录使用");
      if (query.dataset === "enterprises" && authority.directory) {
        const result = await enterpriseDirectoryPage(store, access, authority, authority.directory, query, this.sources.page.bind(this.sources), this.clock);
        if (requestFingerprint(await this.sources.authority(store, access)) !== requestFingerprint(authority)) return denied("读取期间企业目录或运营权限已变化");
        return result;
      }
      const enterprises = (query.enterpriseId ? [query.enterpriseId] : [...authority.enterpriseIds]).sort();
      // 用有限企业过滤缩小大范围，不能截断授权集合后声称全量。
      if (enterprises.length > 1000) throw new MultimodalError("state_conflict", "当前范围过大，请指定企业后分页");
      const rows: OperationsResult["rows"] = [], fingerprints: unknown[] = [], times: Array<string | null> = [], missing = new Set<string>();
      let total = 0, remainingOffset = query.offset;
      for (const enterpriseId of enterprises) {
        const enterprise = await store.find(enterpriseId);
        if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== access.tenantId) return denied("原运营企业集合已失效");
        // 在独立运营授权集合内先筛企业再累计页偏移，不能只在第一页内搜索。
        if (query.enterpriseSearch && !enterprise.legalName.toLowerCase().includes(query.enterpriseSearch.toLowerCase())) continue;
        // 每家都回读原计数；不把第一页汇总当作平台总数。排序为企业ID、各域原稳定行序。
        const limit = Math.max(1, query.limit - rows.length), page = OperationsSourcePage.parse(await this.sources.page(store, { ...access, operationsEnterpriseIds: authority.enterpriseIds }, enterpriseId,
          { ...query, enterpriseId, offset: remainingOffset, limit }));
        if (page.rows.length > limit || page.rows.length !== Math.min(limit, Math.max(0, page.total - remainingOffset)))
          throw new MultimodalError("state_conflict", "运营来源总数与分页范围不一致");
        for (const row of page.rows) {
          assertOperationsFields(row);
          if (row.enterpriseId !== enterpriseId || row.dataset !== query.dataset || query.recordId && row.id !== query.recordId)
            return denied("运营结果越出登记对象或企业范围");
          if (rows.length < query.limit) rows.push({ ...row, ...(names ? { enterpriseName: enterprise.legalName } : {}),
            fields: row.fields.filter(field => authority.fields.includes(field.code)) });
        }
        for (const item of page.missing) missing.add(item);
        fingerprints.push({ enterpriseId, sourceVersion: page.sourceVersion, total: page.total }); times.push(page.sourceUpdatedAt);
        total += page.total;
        if (!Number.isSafeInteger(total)) throw new MultimodalError("state_conflict", "原来源计数超出可核精度");
        remainingOffset = Math.max(0, remainingOffset - page.total);
      }
      if (new Set(rows.map(row => `${row.enterpriseId}:${row.dataset}:${row.id}`)).size !== rows.length) throw new MultimodalError("state_conflict", "运营来源返回重复原对象");
      await access.revalidate?.();
      if (requestFingerprint(await this.sources.authority(store, access)) !== requestFingerprint(authority)) return denied("读取期间运营来源或授权已变化");
      const observedAt = this.clock().toISOString();
      if (rows.some(row => row.sourceUpdatedAt && Date.parse(row.sourceUpdatedAt) > Date.parse(observedAt))) throw new MultimodalError("state_conflict", "原来源时间晚于本次读取");
      return OperationsResult.parse({ query, scope: { tenantId: access.tenantId, role: "operations", authorityVersion: authority.version, enterpriseCount: enterprises.length, observedAt },
        rows, total, nextOffset: query.offset + rows.length < total ? query.offset + rows.length : null,
        sourceFingerprint: requestFingerprint({ query, authorityVersion: authority.version, sources: fingerprints, rows }),
        sourceUpdatedAt: times.length && times.every((time): time is string => time !== null) ? times.sort().at(-1)! : null, missing: [...missing],
        timeBasis: "current_original_records", meaning: "当前原记录分页；查询时间不代替来源时间，金额不代表已确认收入或净到账" });
    });
  }
}
