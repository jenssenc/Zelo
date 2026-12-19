/** 只从原订单/项目版本建立读取范围，复用原项目份额校验；不计算合同门槛、货量或财务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id } from "../../enterprise-contracts";
import { OrderSchema, DemandShareSchema } from "../../orders/contracts";
import { TransportProjectSchema } from "../../orders/project-contracts";
import { legacyProject, projectSnapshot, validateProjectShareTree } from "../../orders/project-rules";
import { CarrierDomainScope, type CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import { fail, unavailable } from "../carriers/rules";
import { carrierRepositoriesIn, type CarrierSourceNative, type CarrierSourceOptions } from "./ports";

export function assertConnectionScope(connection: CarrierConnection, scope: CarrierDomainScope) {
  if (connection.tenantId !== scope.tenantId || connection.enterpriseId !== scope.enterpriseId || connection.scope.mode === "selected"
    && !(scope.customerId && connection.scope.customers.includes(scope.customerId) || scope.projectId && connection.scope.projects.includes(scope.projectId)
      || scope.contractId && connection.scope.contracts.includes(scope.contractId))) fail("denied", "原对象不在此连接的企业、客户、项目或合同范围");
}
export function createCarrierObjectSource<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>) {
  const orderIn = async (context: CarrierContext<Native>, enterpriseId: string, id: string, revision?: number) => {
    const source = await carrierRepositoriesIn(options, context), raw = await source.orders.get("order", Id.parse(id));
    if (!raw) return fail("not_found", "本企业原合同不存在或不可见");
    const order = OrderSchema.parse(raw);
    if (order.id !== id || order.tenantId !== context.tenantId || order.enterpriseId !== enterpriseId) return fail("denied", "原合同不属于连接企业");
    if (revision !== undefined && order.revision !== revision) return fail("revision_conflict", "原合同版本已变化");
    const saved = await source.orders.version("order", id, order.revision);
    if (!saved || requestFingerprint(OrderSchema.parse(saved)) !== requestFingerprint(order)) return fail("state_conflict", "原合同缺少准确持久版本");
    const customer = await source.directory.party(enterpriseId, order.customerId);
    if (!customer || customer.tenantId !== context.tenantId || customer.enterpriseId !== enterpriseId || customer.id !== order.customerId
      || customer.kind !== "customer" || customer.state === "deleted") return fail("denied", "原合同客户关系已不可见");
    let project: ReturnType<typeof TransportProjectSchema.parse> | null = null;
    if (order.projectScope) {
      const snapshot = order.projectScope, rawProject = await source.orders.project(snapshot.projectId);
      if (!rawProject) return fail("state_conflict", "原合同项目缺失");
      project = TransportProjectSchema.parse(rawProject);
      if (project.tenantId !== context.tenantId || project.id !== snapshot.projectId || project.requesterUserId !== order.customerUserId
        || !project.contractIds.includes(order.id) || project.mode !== snapshot.mode || project.configurationRevision !== snapshot.configurationRevision)
        return fail("state_conflict", "原合同项目及模式不一致");
      const version = await source.orders.projectVersion(project.id, project.revision);
      if (!version || requestFingerprint(version) !== requestFingerprint(project)) return fail("state_conflict", "原项目版本缺失");
      const rawShare = await source.orders.get("share", order.shareId);
      if (!rawShare) return fail("state_conflict", "原合同份额缺失");
      const share = DemandShareSchema.parse(rawShare);
      validateProjectShareTree(project, await source.orders.projectShares(project.id));
      if (share.tenantId !== context.tenantId || share.orderId !== order.id || share.state !== "accepted"
        || requestFingerprint(projectSnapshot(project, share)) !== requestFingerprint(snapshot)
        || requestFingerprint(order.acceptedQuote?.projectScope ?? null) !== requestFingerprint(snapshot)) return fail("state_conflict", "原合同成交范围与项目份额不符");
    } else if (order.kind === "transport") legacyProject(order);
    else return unavailable("独立服务合同的原交易模式范围合同，不能默认为SINGLE_LEAD");
    const scope = CarrierDomainScope.parse({ tenantId: context.tenantId, enterpriseId, customerId: order.customerId,
      projectId: project?.id ?? null, contractId: order.id, serviceScopeId: order.projectScope?.scopeId ?? null,
      transactionMode: order.projectScope?.mode ?? "SINGLE_LEAD", source: { type: "order", id: order.id, revision: order.revision } });
    return { source, order, project, scope };
  };
  return { orderIn,
    async projectIn(context: CarrierContext<Native>, enterpriseId: string, id: string, revision?: number) {
      const source = await carrierRepositoriesIn(options, context), raw = await source.orders.project(Id.parse(id));
      if (!raw || raw.tenantId !== context.tenantId) return fail("not_found", "原项目不存在或不可见");
      if (revision !== undefined && raw.revision !== revision) return fail("revision_conflict", "原项目版本已变化");
      const own = (await source.orders.projectOrders(id)).filter(order => order.enterpriseId === enterpriseId && raw.contractIds.includes(order.id));
      if (!own.length) return fail("denied", "项目协调权不能代替本企业原合同范围");
      const facts = await Promise.all(own.map(order => orderIn(context, enterpriseId, order.id)));
      if (facts.some(value => value.project?.id !== id)) return fail("state_conflict", "本企业合同不属于当前项目");
      return { project: TransportProjectSchema.parse(raw), contracts: facts };
    }
  };
}
export type CarrierObjectSource<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierObjectSource<Native>>;
