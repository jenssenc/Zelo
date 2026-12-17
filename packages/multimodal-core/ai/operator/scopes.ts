/** 三类后台范围独立取原Core当前权威；政府读权不补企业成员，运营与政府不互作fallback。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { MultimodalAccess, MultimodalExecution, MultimodalService } from "../../src/service";
import { assertOperationsEnterprises } from "../../src/reporting/operations/access";
import { CarrierScopePage, CarrierScopeQuery, Selection, ScopeProof, denied } from "./contracts";
import type { OperatorScopes } from "./ports";
/** 原withCall/同Native服务构造时消费，防止兼任角色的另一投影混入本次工具。
 * 只缩窄旗标；企业成员、每个对象/字段、写入岗位和批准仍须原领域服务及原Task复核。 */
export function projectOperatorBusinessAccess(access: MultimodalAccess, scope: ScopeProof): MultimodalAccess {
  if (access.tenantId !== scope.tenantId || access.userId !== scope.userId) denied();
  if (scope.selection.role === "operator") {
    assertOperationsEnterprises(access, []);
    return { ...access, globalRead: false, supervisionRead: false };
  }
  if (scope.selection.role === "regulator") {
    if (!access.supervisionRead || !access.globalRead || access.dataScope !== "all") denied();
    return { ...access, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
  }
  return { ...access, globalRead: false, supervisionRead: false, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
}
export function createOperatorBusinessScopes(execution: MultimodalExecution, enterprise: Pick<MultimodalService, "assertEnterpriseReadIn">): OperatorScopes {
  return { async enterprises(principal, raw) {
    const query = CarrierScopeQuery.parse(raw);
    if (principal.audience !== "operator") denied();
    return execution.run({ principal, permission: "enterprise:read", purpose: "business", targetAudience: "operator" }, async (store, access) => {
      if (access.userId !== principal.subjectId || access.tenantId !== principal.tenantId || !access.enterpriseRead) denied();
      const scoped = { ...access, globalRead: false, supervisionRead: false, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
      const page = await store.page(query, scoped), rows: CarrierScopePage["rows"] = [];
      for (const row of page.rows) {
        if (row.tenantId !== access.tenantId) denied();
        if (!["active", "suspended"].includes(row.state)) continue;
        const member = (await store.members(row.id)).find(value => value.userId === access.userId && value.active);
        if (!member) continue;
        await enterprise.assertEnterpriseReadIn(store, scoped, row.id);
        rows.push({ enterpriseId: row.id, title: row.legalName, memberRole: member.role, memberRevision: member.revision });
      }
      // 原页包含本人创建但无当前岗位的候选；不能把候选总数冒充可经营企业数。
      return CarrierScopePage.parse({ rows, nextOffset: query.offset + query.limit < page.total ? query.offset + query.limit : null });
    });
  }, async read(principal, raw) {
    const selection = Selection.parse(raw);
    if (principal.audience !== "operator") denied();
    const permission = selection.role === "carrier" ? "enterprise:read" : selection.role === "regulator" ? "reporting:read" : "platform-operations:read";
    return execution.run({ principal, permission, purpose: "business", targetAudience: "operator" }, async (store, access) => {
      if (access.userId !== principal.subjectId || access.tenantId !== principal.tenantId) denied();
      let title: string, memberRole: string | null = null, memberRevision: number | null = null, proof: unknown;
      const projection = selection.role === "carrier" ? "enterprise_current" : selection.role === "regulator" ? "regulatory_current" : "operations_current";
      if (selection.role === "carrier") {
        // 不因兼任监管或运营而借其全局读权选择一家无成员关系的企业。
        await enterprise.assertEnterpriseReadIn(store, { ...access, globalRead: false, supervisionRead: false }, selection.enterpriseId);
        const row = await store.find(selection.enterpriseId), member = (await store.members(selection.enterpriseId)).find(value => value.userId === access.userId && value.active);
        if (!row || row.tenantId !== access.tenantId || !member || !["active", "suspended"].includes(row.state)) denied();
        title = row.legalName; memberRole = member.role; memberRevision = member.revision;
        proof = { enterpriseId: row.id, enterpriseRevision: row.revision, state: row.state, memberRole, memberRevision,
          dataScope: access.dataScope, organizationId: access.organizationId, enterpriseRead: access.enterpriseRead };
      } else if (selection.role === "regulator") {
        if (!access.supervisionRead || !access.globalRead || access.dataScope !== "all" || !access.reportingPermissions.includes("reporting:read")) denied();
        title = "当前政府监管范围";
        proof = { dataScope: access.dataScope, supervisionRead: true, reportingPermissions: [...access.reportingPermissions].sort() };
      } else {
        assertOperationsEnterprises(access, []);
        title = "当前平台运营范围";
        proof = { dataScope: access.dataScope, operationsRead: true, enterprises: [...access.operationsEnterpriseIds!].sort(),
          permissions: [...access.operationsPermissions!].sort() };
      }
      return ScopeProof.parse({ selection, tenantId: access.tenantId, userId: access.userId, title, projection, memberRole, memberRevision,
        authorityHash: requestFingerprint({ principal, selection, proof }) });
    });
  } };
}
