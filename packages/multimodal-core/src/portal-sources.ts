/** 官网受众沿当前客户成员与企业原对象复核；不从前端名单或地址簿授权，不读取财务资料。 */
import { MultimodalError } from "./contracts";
import type { MultimodalPortalService } from "./portal/service";
import type { PortalContext, PortalSources } from "./portal/ports";
const denied = (): never => { throw new MultimodalError("denied", "官网受众的当前客户关系不可用"); };
export async function currentPortalCustomers(context: PortalContext) {
  const { principal, access, store } = context;
  if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || !access.portalPermissions.includes("portal:self")) denied();
  const result: Array<{ enterpriseId: string; customerId: string }> = [];
  for (const pair of await store.portal.customerCandidates(access.userId)) {
    const enterprise = await store.find(pair.enterpriseId), customer = await store.directory.party(pair.enterpriseId, pair.customerId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || enterprise.state !== "active" || !customer
      || customer.tenantId !== access.tenantId || customer.enterpriseId !== enterprise.id || customer.kind !== "customer" || customer.state !== "active") continue;
    if ((await store.directory.customerMembers(enterprise.id, customer.id)).some(row => row.active && row.userId === access.userId)) result.push(pair);
  }
  return result;
}
export function createMultimodalPortalSources(service: () => MultimodalPortalService): Pick<PortalSources, "customers" | "audiences"> {
  return { customers: { currentIn: currentPortalCustomers }, audiences: { async assertIn(context, audience) {
    if (context.principal.audience !== "operator") denied();
    const enterprise = await context.store.find(audience.enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active") denied();
    const publicPublisher = context.access.dataScope === "all" && ["portal:review", "portal:publish"].some(p => context.access.portalPermissions.includes(p as "portal:review" | "portal:publish"));
    if (!publicPublisher) await service().runtime.enterprise(context, audience.enterpriseId, true);
    if (new Set(audience.customerIds).size !== audience.customerIds.length) denied();
    for (const id of audience.customerIds) {
      const customer = await context.store.directory.party(audience.enterpriseId, id);
      if (!customer || customer.tenantId !== context.access.tenantId || customer.enterpriseId !== audience.enterpriseId || customer.kind !== "customer" || customer.state !== "active") denied();
    }
  } } };
}
