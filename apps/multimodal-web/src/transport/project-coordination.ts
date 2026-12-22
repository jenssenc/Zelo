/** 本人协调授权页复用原项目的当前状态及导航；不推断企业已接受，不创建协调或撤销动作。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
const Id = z.string().uuid(), Revision = z.number().int().positive();
// 完整项目与订单仍由原客户端解码，只保留当前页往返所需的身份、原关系和版本。
const ProjectLocation = z.object({ status: z.literal("configured"), project: z.object({ id: Id, revision: Revision,
  tenantId: z.string(), requesterUserId: z.string(), sourceShareId: Id, mode: z.literal("MULTI_DIRECT"),
  contractIds: z.array(Id).max(1000), coordinator: z.object({ enterpriseId: Id }).nullable() }) });
const OrderLocation = z.object({ kind: z.literal("order"), value: z.object({ id: Id, tenantId: z.string(),
  enterpriseId: Id, customerUserId: z.string(), projectScope: z.object({ projectId: Id, sourceShareId: Id, mode: z.literal("MULTI_DIRECT") }),
  acceptedQuote: z.object({ enterpriseId: Id, seller: z.object({ id: Id }) }) }) });
const CoordinatorBasis = z.object({ id: Id, revision: Revision, orderId: Id, enterpriseId: Id }).strict();
const ProjectBasis = z.object({ kind: z.literal("customer_project"), id: Id, projectId: Id, revision: Revision }).strict();

function current(scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
}

export function withCustomerProjectCoordination(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    return { ...port, async projectCoordinator(request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) {
      current(scope, lifetime);
      const shareId = Id.parse(request.params.id), orderId = Id.parse(request.params.orderId);
      let rawInitial: unknown, initialReads = 0;
      const projectPage = await factory({ async request(path, input, life) {
        current(scope, lifetime);
        if (life !== lifetime || path !== `/my/transport/shares/${shareId}/project` || input.method !== "get" || ++initialReads !== 1)
          throw new ClientError("denied");
        rawInitial = await http.request(path, input, life); current(scope, lifetime); return rawInitial;
      } }, options).project({ params: { id: shareId }, search: "" }, scope, lifetime);
      current(scope, lifetime);
      const initial = ProjectLocation.parse(rawInitial).project,
        projectBasis = ProjectBasis.parse(JSON.parse(projectPage.actionBasis ?? "null"));
      if (initialReads !== 1 || initial.tenantId !== scope.principal.tenantId || initial.requesterUserId !== scope.principal.subjectId
        || projectBasis.id !== shareId || projectBasis.projectId !== initial.id || projectBasis.revision !== initial.revision)
        throw new ClientError("unavailable");
      // 状态取原项目页面；随后原授权页再次核同版项目，并最后读取当前本人合同，才交出企业名称及导航。
      let rawProject: unknown, rawOrder: unknown, projectReads = 0, orderReads = 0;
      const selected: OrdersClientRequest = { async request(path, input, life) {
        current(scope, lifetime);
        if (life !== lifetime || input.method !== "get") throw new ClientError("denied");
        if (path === `/my/transport/shares/${shareId}/project`) {
          if (++projectReads !== 1) throw new ClientError("unavailable");
          rawProject = await http.request(path, input, life); current(scope, lifetime); return rawProject;
        }
        if (path !== `/my/transport/records/order/${orderId}` || ++orderReads !== 1) throw new ClientError("denied");
        rawOrder = await http.request(path, input, life); current(scope, lifetime); return rawOrder;
      } };
      const page = await factory(selected, options).projectCoordinator(request, scope, lifetime);
      current(scope, lifetime);
      const { project } = ProjectLocation.parse(rawProject), { value: order } = OrderLocation.parse(rawOrder),
        basis = CoordinatorBasis.parse(JSON.parse(page.actionBasis ?? "null"));
      if (projectReads !== 1 || orderReads !== 1 || project.tenantId !== scope.principal.tenantId
        || project.requesterUserId !== scope.principal.subjectId || order.id !== orderId || order.tenantId !== project.tenantId
        || order.customerUserId !== project.requesterUserId || !project.contractIds.includes(orderId)
        || order.projectScope.projectId !== project.id || order.projectScope.sourceShareId !== project.sourceShareId
        || order.acceptedQuote.enterpriseId !== order.enterpriseId || order.acceptedQuote.seller.id !== order.enterpriseId
        || basis.id !== project.id || basis.revision !== project.revision || basis.orderId !== orderId || basis.enterpriseId !== order.enterpriseId)
        throw new ClientError("unavailable");
      if (JSON.stringify(initial) !== JSON.stringify(project)) throw new ClientError("stale");
      // 入口可能来自项目重订子份额；返回使用原项目的正式来源份额，目标页仍重新核本人读权。
      const statuses = projectPage.items.filter(item => item.id === "coordination");
      if (statuses.length !== 1 || statuses[0].destination) throw new ClientError("unavailable");
      const items = [...page.items, { ...statuses[0], id: "project-current-coordination" },
        { id: "coordination-project", title: "返回本项目与各份合同",
          destination: { routeId: "transport-project", params: { id: project.sourceShareId } } },
        { id: "coordination-contract", title: "返回所选原合同与履行",
          destination: { routeId: "transport-order", params: { id: order.id } } }];
      if (shareId !== project.sourceShareId) {
        // 原收据登记来源份额。新办理从原项目入口进入，旧的待核操作仍保留其原号与定位。
        return { ...page, actionBasis: undefined, availableActionIds: [], items: [...items,
          { id: "coordination-original-entry", title: "到原项目办理协调授权",
            destination: { routeId: "transport-project-coordinator", params: { id: project.sourceShareId, orderId: order.id } } }] };
      }
      const actions = ["authorize-project-coordinator", ...(project.coordinator ? ["revoke-project-coordinator"] : [])];
      return { ...page, availableActionIds: actions.filter(action => page.availableActionIds?.includes(action) !== false),
        items };
    } };
  };
}
