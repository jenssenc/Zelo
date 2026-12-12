/** 普通选择目录沿原Core执行器与当前人工读权；服务租约不能复用成该入口的登录身份。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id } from "../../enterprise-contracts";
import { OrderSchema } from "../../orders/contracts";
import type { CarrierExecution } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { CarrierSourceKind, CarrierSourcePage, CarrierSourceQuery, CarrierSourceReference } from "./contracts";
import { carrierRepositoriesIn, type CarrierSourceNative, type CarrierSourceOptions } from "./ports";
import type { createCarrierSources } from "./source";

export function createCarrierSourceManagement<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>, execution: CarrierExecution<Native>,
  source: Pick<ReturnType<typeof createCarrierSources<Native>>, "identity" | "objects">) {
  return { choices(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    Id.parse(enterpriseId); const query = CarrierSourceQuery.parse(input);
    return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      if (context.principal.audience !== principal.audience || context.principal.subjectId !== principal.subjectId || principal.audience !== "operator" || principal.tenantId !== context.tenantId || principal.subjectId !== context.access.userId
        || !context.access.carrierPermissions.includes("carrier-integrations:read")) return fail("denied", "当前管理会话或范围不符");
      await source.identity.memberIn(context, enterpriseId, context.access.userId, query.kind === "customer" ? "parties:read" : "orders:read");
      const repositories = await carrierRepositoriesIn(options, context);
      let rows: CarrierSourceReference[], total: number;
      if (query.kind === "customer") {
        const page = await repositories.directory.page(enterpriseId, { offset: query.offset, limit: query.limit, kind: "customer", state: "active" });
        total = page.total; rows = page.rows.map(value => {
          if (value.tenantId !== context.tenantId || value.enterpriseId !== enterpriseId || value.kind !== "customer" || value.state !== "active") return fail("denied", "原客户目录返回范围不符");
          return CarrierSourceReference.parse({ type: "customer", id: value.id, revision: value.revision, title: value.legalName, state: value.state, mode: null });
        });
      } else if (query.kind === "order") {
        const page = await repositories.orders.page({ kind: "order", enterpriseId, offset: query.offset, limit: query.limit, state: "customer_confirmed" }, { kind: "enterprise", enterpriseId });
        total = page.total; rows = await Promise.all(page.rows.map(async document => {
          if (document.kind !== "order") return fail("state_conflict", "原合同目录类型不符");
          const order = OrderSchema.parse(document.value);
          if (order.tenantId !== context.tenantId || order.enterpriseId !== enterpriseId || order.state !== "customer_confirmed") return fail("denied", "原合同目录返回范围不符");
          // 目录保持原计数；未具项目模式的服务合同明确为空，选择不授予映射或服务读取资格。
          const mode = order.projectScope?.mode ?? (order.kind === "transport" ? (await source.objects.orderIn(context, enterpriseId, order.id, order.revision)).scope.transactionMode : null);
          return CarrierSourceReference.parse({ type: "order", id: order.id, revision: order.revision, title: order.internalNumber, state: order.state, mode });
        }));
      } else {
        const page = await repositories.orders.projectPage(enterpriseId, { offset: query.offset, limit: query.limit, relation: "contract" }, await serviceClock(context.native));
        total = page.total; rows = await Promise.all(page.rows.map(async project => {
          const facts = await source.objects.projectIn(context, enterpriseId, project.id, project.revision);
          return CarrierSourceReference.parse({ type: "project", id: project.id, revision: project.revision, title: facts.project.number, state: project.state, mode: project.mode });
        }));
      }
      await source.identity.memberIn(context, enterpriseId, context.access.userId, query.kind === "customer" ? "parties:read" : "orders:read");
      return CarrierSourcePage.parse({ enterpriseId, rows, total });
    });
  }, reference(principal: CorePrincipal, enterpriseId: string, kind: CarrierSourceKind, id: string) {
    Id.parse(enterpriseId); Id.parse(id); CarrierSourceKind.parse(kind);
    return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      if (context.principal.audience !== "operator" || context.principal.subjectId !== principal.subjectId || principal.tenantId !== context.tenantId
        || principal.subjectId !== context.access.userId || !context.access.carrierPermissions.includes("carrier-integrations:read")) return fail("denied", "当前管理范围不符");
      await source.identity.memberIn(context, enterpriseId, context.access.userId, kind === "customer" ? "parties:read" : "orders:read");
      let reference: CarrierSourceReference;
      if (kind === "order") {
        const facts = await source.objects.orderIn(context, enterpriseId, id);
        reference = { type: kind, id, revision: facts.order.revision, title: facts.order.internalNumber, state: facts.order.state, mode: facts.scope.transactionMode };
      } else if (kind === "project") {
        const { project } = await source.objects.projectIn(context, enterpriseId, id);
        reference = { type: kind, id, revision: project.revision, title: project.number, state: project.state, mode: project.mode };
      } else {
        const repositories = await carrierRepositoriesIn(options, context), party = await repositories.directory.party(enterpriseId, id);
        if (!party || party.tenantId !== context.tenantId || party.enterpriseId !== enterpriseId || party.kind !== "customer" || party.state === "deleted") return fail("denied", "原客户不可见");
        reference = { type: kind, id, revision: party.revision, title: party.legalName, state: party.state, mode: null };
      }
      await source.identity.memberIn(context, enterpriseId, context.access.userId, kind === "customer" ? "parties:read" : "orders:read");
      return CarrierSourceReference.parse(reference);
    });
  } };
}
