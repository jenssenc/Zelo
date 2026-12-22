/** 从本人逐段覆盖进入原保单；共享摘要仅证明引用，完整详情仍经原合同读权，变化后须刷新。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { insuranceRoutes as routes, type InsuranceClientFactory } from "./insurance-continuation";

const Id = z.string().uuid(), Revision = z.number().int().positive();
// 完整覆盖与保单仍由原客户端解码；这里只提取引用核对所需的同源字段。
const PolicyReference = z.object({ id: Id, revision: Revision, policyNumber: z.string(), insurer: z.string(),
  scope: z.enum(["contract", "project"]), status: z.enum(["documented_scope", "pending_verification"]),
  deductible: z.string(), exclusions: z.string() });
const CoverageSource = z.object({ orderId: Id, projectId: Id.nullable(),
  segments: z.array(z.object({ cargo: z.array(z.object({ policies: z.array(PolicyReference) })) })) });
const PolicySource = z.object({ kind: z.literal("policy"), value: z.object({ id: Id, revision: Revision, tenantId: z.string(),
  enterpriseId: Id, orderId: Id, customerUserId: z.string(), projectId: Id.optional(),
  scope: z.enum(["contract", "project"]), shareCoverageWithProject: z.boolean(), state: z.enum(["draft", "documented", "cancelled", "withdrawn"]),
  policyNumber: z.string(), insurer: z.object({ legalName: z.string() }), deductible: z.string(), exclusions: z.string(),
  verification: z.object({ verifiedAt: z.string().datetime() }).nullable() }) });

export function withCustomerInsuranceCoverage(factory: InsuranceClientFactory): InsuranceClientFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    async function coverage(orderId: string, scope: ClientScope, lifetime: ClientLifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      let raw: unknown, calls = 0;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || path !== "/my/transport/insurance/coverage" || input.method !== "get"
          || input.query?.orderId !== orderId || ++calls !== 1) throw new ClientError("denied");
        raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
      } }, navigation).insuranceCoverage({ params: { id: orderId }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      if (calls !== 1) throw new ClientError("unavailable");
      const source = CoverageSource.parse(raw);
      if (source.orderId !== orderId) throw new ClientError("unavailable");
      const policies = new Map<string, z.infer<typeof PolicyReference>>();
      for (const segment of source.segments) for (const line of segment.cargo) for (const policy of line.policies) {
        const previous = policies.get(policy.id);
        if (previous && JSON.stringify(previous) !== JSON.stringify(policy)) throw new ClientError("unavailable");
        policies.set(policy.id, policy);
      }
      return { page, source, policies };
    }
    return { ...port,
      async insuranceCoverage(request, scope, lifetime) {
        const orderId = Id.parse(request.params.id), { page, policies } = await coverage(orderId, scope, lifetime);
        return { ...page, items: [...page.items, ...[...policies.values()].map(policy => ({
          id: `insurance-coverage-policy-${policy.id}`, title: `查看原保单 · ${policy.insurer} ${policy.policyNumber}`,
          detail: `${policy.scope === "project" ? "项目统一保单" : "本合同保单"}；覆盖引用修订 ${policy.revision}。进入时重新核对原保单及当前读取范围。`,
          destination: { routeId: routes.record, params: { kind: "policy", id: policy.id,
            insuranceOriginOrderId: orderId, insuranceOriginRevision: String(policy.revision) } }
        }))] };
      },
      async record(request: ClientPageRequest, scope, lifetime) {
        const hasOrigin = request.params.insuranceOriginOrderId !== undefined || request.params.insuranceOriginRevision !== undefined;
        if (!hasOrigin) return port.record(request, scope, lifetime);
        if (request.params.kind !== "policy") throw new ClientError("denied");
        const id = Id.parse(request.params.id), orderId = Id.parse(request.params.insuranceOriginOrderId),
          revision = Revision.parse(Number(request.params.insuranceOriginRevision));
        const before = await coverage(orderId, scope, lifetime), reference = before.policies.get(id);
        if (!reference || reference.revision !== revision) throw new ClientError("stale");
        let raw: unknown, calls = 0;
        const page = await factory({ async request(path, input, life) {
          lifetime.assertCurrent();
          if (life !== lifetime || path !== `/my/transport/exceptions/policy/${id}` || input.method !== "get" || ++calls !== 1)
            throw new ClientError("denied");
          raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
        } }, navigation).record({ params: { id, kind: "policy" }, search: "" }, scope, lifetime);
        lifetime.assertCurrent();
        if (calls !== 1) throw new ClientError("unavailable");
        const value = PolicySource.parse(raw).value;
        if (value.revision !== revision) throw new ClientError("stale");
        const back = page.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
        if (value.id !== id || value.tenantId !== scope.principal.tenantId || value.customerUserId !== scope.principal.subjectId
          || value.state === "withdrawn" || value.scope !== reference.scope || value.policyNumber !== reference.policyNumber
          || value.insurer.legalName !== reference.insurer || value.deductible !== reference.deductible || value.exclusions !== reference.exclusions
          || (value.verification ? "documented_scope" : "pending_verification") !== reference.status
          || back.length !== 1 || back[0].destination?.params?.id !== value.orderId) throw new ClientError("unavailable");
        if (value.scope === "contract" ? value.orderId !== orderId
          : !before.source.projectId || value.projectId !== before.source.projectId || !value.shareCoverageWithProject)
          throw new ClientError("unavailable");
        // 详情读权不替代来源合同读权，异步读取期间撤权或覆盖变化不得继续释放旧详情。
        const after = await coverage(orderId, scope, lifetime);
        if (after.source.projectId !== before.source.projectId || JSON.stringify(after.policies.get(id)) !== JSON.stringify(reference))
          throw new ClientError("stale");
        lifetime.assertCurrent();
        return { ...page, items: [...page.items, { id: "insurance-origin-coverage", title: "返回所查合同的逐段覆盖",
          detail: `本次覆盖引用修订 ${revision}；保单登记、原件核验及实际承保分别核对。`,
          destination: { routeId: routes.insuranceCoverage, params: { id: orderId } } }] };
      }
    };
  };
}
