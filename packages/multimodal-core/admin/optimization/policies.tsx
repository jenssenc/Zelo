/** 企业政策模块级入口；企业选择只作定位，服务逐次复核当前成员及可授范围。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, useCoreRequest } from "@rental-os/platform-admin/core";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { PolicyPage, type CarrierPolicy } from "../../src/optimization/policy-contracts";
import { CarrierPolicyEditor } from "./policy-editor";
import { CarrierPolicyDetail } from "./policy-detail";
import { CarrierPolicyInterventions, CarrierPolicyInterventionDetail } from "./policy-interventions";
import { policyStateLabels } from "./policy-fields";
import { at, destination, permit, useOptimizationNavigation } from "./shared";
function Home() {
  const { can, navigate } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "policy-enterprises", offset, limit], query = useQuery({ queryKey: key, enabled: can("enterprise:read"),
    queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit } })) });
  return <CorePage title="有限企业政策" summary="准备、模拟、人工启停和原额度观察。">{can("enterprise:read") ? <CoreList<Enterprise> query={query} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "企业", dataIndex: "legalName" }, { title: "政策", key: "actions", render: (_, row) => <Button onClick={() => navigate("carrier-policy-list", { enterpriseId: row.id })}>查看本企业政策</Button> }
    ]} /> : <Alert type="info" title="当前需要原企业目录读取权限" />}</CorePage>;
}
function List() { const { params } = useOptimizationNavigation(); return <Policies key={params.enterpriseId} />; }
function Policies() {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "carrier-policies", enterpriseId, offset, limit], query = useQuery({ queryKey: key,
    queryFn: async ({ signal }) => PolicyPage.parse(await request(`/enterprises/${enterpriseId}/carrier-policies`, { signal, params: { offset, limit } })) });
  return <CorePage title="企业有限政策" actions={[{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("carrier-policies") },
    { id: "interventions", kind: "navigate", label: "政策人工接管", to: destination("carrier-policy-interventions", { enterpriseId }) },
    ...(can("optimization:policy-manage") ? [{ id: "create", kind: "navigate" as const, label: "新建政策草稿", to: destination("carrier-policy-create", { enterpriseId }), permissions: permit("optimization:policy-manage") }] : [])]}>
    <CoreList<CarrierPolicy> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "政策", key: "name", render: (_, row) => row.definition.name }, { title: "状态", key: "state", render: (_, row) => policyStateLabels[row.state] },
      { title: "到期时间", key: "until", render: (_, row) => at(row.definition.validUntil) }, { title: "版本", dataIndex: "version" },
      { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("carrier-policy-detail", { enterpriseId, policyId: row.id })}>范围、模拟与办理</Button> }
    ]} />
  </CorePage>;
}
export function carrierPolicyPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "carrier-policies", path: "/carrier-policies", title: "有限企业政策", menu: { order: 18 }, permissions: permit("optimization:policy-read"), component: Home },
  { id: "carrier-policy-list", path: "/carrier-policies/:enterpriseId", title: "企业政策", parent: "carrier-policies", permissions: permit("optimization:policy-read"), component: List },
  { id: "carrier-policy-create", path: "/carrier-policies/:enterpriseId/new", title: "政策草稿", parent: "carrier-policies", permissions: permit("optimization:policy-manage"), component: CarrierPolicyEditor },
  { id: "carrier-policy-detail", path: "/carrier-policies/:enterpriseId/policies/:policyId", title: "原政策", parent: "carrier-policies", permissions: permit("optimization:policy-read"), component: CarrierPolicyDetail },
  { id: "carrier-policy-edit", path: "/carrier-policies/:enterpriseId/policies/:policyId/edit", title: "政策新版本", parent: "carrier-policies", permissions: permit("optimization:policy-manage"), component: CarrierPolicyEditor },
  { id: "carrier-policy-interventions", path: "/carrier-policies/:enterpriseId/interventions", title: "政策人工接管", parent: "carrier-policies", permissions: permit("optimization:policy-read"), component: CarrierPolicyInterventions },
  { id: "carrier-policy-intervention", path: "/carrier-policies/:enterpriseId/interventions/:interventionId", title: "原接管事项", parent: "carrier-policies", permissions: permit("optimization:policy-read"), component: CarrierPolicyInterventionDetail }
]; }
