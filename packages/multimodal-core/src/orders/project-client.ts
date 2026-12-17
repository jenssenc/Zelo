/** 客户只从原公共线路和本人货物准备模式确认；不在浏览器生成节点身份或合同结果。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { AuthorizeProjectCoordinator, ConfigureTransportProject, ProjectLookup, ProjectPreparation, ProjectPreparationQuery, ProjectRouteChoices, type ProjectMode } from "./project-contracts";
import { CustomerOrderDocument } from "./projections";
import { projectCoordinationStatus } from "./project-coordination-rules";
import { CUSTOMER_PROJECT_TRACKING_ROUTE } from "./customer-transport/project-progress-contracts";
export const projectCargoUnit = (unit: string) => ({
  tonne: "吨", kg: "千克", m3: "立方米", piece: "件", container: "箱", vehicle: "车"
} as Record<string, string>)[unit] ?? unit;
const localTime = (at: string) => new Date(at).toLocaleString("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
});
export const PROJECT_CLIENT_ROUTES = { project: "transport-project", projectRoutes: "transport-project-routes", projectConfirm: "transport-project-confirm", projectCoordinator: "transport-project-coordinator" } as const;
export type OrdersClientBuild = (request: ClientPageRequest, values: Readonly<Record<string, string>>, operationId: string, scope: ClientScope, lifetime: ClientLifetime) => { path: string; body: unknown } | Promise<{ path: string; body: unknown }>;
export interface ProjectClientDependencies {
  read(path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>): Promise<unknown>;
  prepare(routeId: string, actionId: string, build: OrdersClientBuild): ClientAction["prepare"];
}
export function createOrdersProjectClient({ read, prepare }: ProjectClientDependencies) {
  const ids = PROJECT_CLIENT_ROUTES, shareId = (request: ClientPageRequest) => z.string().uuid().parse(request.params.id);
  const selectedRoute = (request: ClientPageRequest) => ProjectPreparationQuery.parse({ routeId: request.params.routeId, routeVersion: Number(request.params.routeVersion) });
  const preparation = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = shareId(request), route = selectedRoute(request);
    const value = ProjectPreparation.parse(await read(`/my/transport/shares/${id}/project-preparation`, scope, lifetime, route));
    if (value.sourceShareId !== id || value.routeId !== route.routeId || value.routeVersion !== route.routeVersion) throw new ClientError("unavailable");
    return value;
  };
  const missingLeg = (match: z.infer<typeof ProjectPreparation>["endpointMatch"]) =>
    !match || match.origin && match.destination ? "" : !match.origin && !match.destination ? "首末段" : !match.origin ? "首段" : "末段";
  const basis = (value: z.infer<typeof ProjectPreparation>) => JSON.stringify({ sourceShareId: value.sourceShareId, demandRevision: value.expectedDemandRevision,
    shareRevision: value.expectedShareRevision, projectRevision: value.expectedProjectRevision, routeId: value.routeId, routeVersion: value.routeVersion });
  const project: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = shareId(request), lookup = ProjectLookup.parse(await read(`/my/transport/shares/${id}/project`, scope, lifetime)), items: ClientItem[] = [];
    if (lookup.status === "legacy") {
      items.push({ id: "mode", title: "历史单主承运项目", detail: "沿原已成交合同读取，全程货物及账务保持原关系。" },
        { id: lookup.project.orderId, title: "原全程合同", destination: { routeId: "transport-order", params: { id: lookup.project.orderId } } });
    } else if (lookup.status === "configured") {
      const value = lookup.project;
      items.push({ id: "mode", title: value.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同", detail: value.modeLockedAt ? "模式已由首次成交锁定；各合同独立生效和办理。" : "尚未成交，可以重新确认模式和范围。" });
      if (value.contractIds.length) items.push({ id: "project-tracking", title: "查看项目运踪", destination: { routeId: CUSTOMER_PROJECT_TRACKING_ROUTE, params: { id: value.id } } });
      for (const line of value.cargo) items.push({ id: `cargo-${line.lineId}`, title: "项目原货物", detail: `${line.quantity} ${projectCargoUnit(line.unit)}` });
      for (const service of value.scopes) {
        const leg = value.segments.find(segment => segment.id === service.segmentId);
        const mode = leg && ({ road: "公路", rail: "铁路", water: "水运", air: "航空" })[leg.mode];
        const relation = service.includedInScopeId ? "包含在合同内" : value.mode === "SINGLE_LEAD" ? "全程合同范围" : "独立签约范围";
        const reference = service.rootShareId ? " · 份额 " + service.rootShareId.slice(0, 8) : "";
        items.push({ id: service.id, title: mode ? mode + " · " + service.title : service.title,
          detail: localTime(service.fromAt) + " 至 " + localTime(service.untilAt) + "（北京时间） · " + relation + reference });
      }
      for (const orderId of value.contractIds) items.push({ id: orderId, title: "查看合同与生效条件", destination: { routeId: "transport-order", params: { id: orderId } } });
      if (lookup.rebookings?.status === "unavailable") items.push({ id: "rebookings-unavailable", title: "重订份额待核对", detail: "暂不能确认原解除依据或后继合同，请按原合同核对。" });
      for (const entry of lookup.rebookings?.status === "available" ? lookup.rebookings.rows : []) {
        const title = value.scopes.find(service => service.id === entry.scopeId)?.title;
        if (!title) throw new ClientError("unavailable");
        items.push({ id: `rebooking-${entry.shareId}`, title: `${title}：查看原解除合同`,
          detail: `${entry.release.at}；${entry.release.kind === "trunk_failure" ? "按原成团条件解除" : "双方确认减量后释放"}；原合同结果版本 ${entry.release.orderRevision}。`,
          destination: { routeId: "transport-order", params: { id: entry.release.orderId } } },
        { id: `original-quote-${entry.shareId}`, title: "查看原成交报价", destination: { routeId: "transport-quote", params: { id: entry.release.quoteId } } });
        for (const share of entry.currentShares) {
          items.push({ id: `rebooking-share-${entry.shareId}-${share.id}`, title: `${title}：重订份额`,
            detail: `${share.cargo.map(line => `${line.quantity} ${line.unit}`).join("；")}${share.state === "open" ? "；等待原分派与企业报价，可进入原需求查看正式报价，接受前核对本份额。" : ""}`,
            status: { open: "待重新成交", accepted: "已形成后继合同", withdrawn: "已撤回" }[share.state],
            ...(share.trade ? { destination: { routeId: "transport-order", params: { id: share.trade.orderId } } }
              : share.state === "open" ? { destination: { routeId: "transport-demand", params: { id: value.demandId } } } : {}) });
          if (share.trade) items.push({ id: `rebooking-quote-${entry.shareId}-${share.id}`, title: "查看后继成交报价",
            destination: { routeId: "transport-quote", params: { id: share.trade.quoteId } } });
        }
      }
      if (value.mode === "MULTI_DIRECT") {
        const status = value.coordinator && projectCoordinationStatus(value.coordinator, new Date());
        items.push({ id: "coordination", title: "当前协调授权", detail: value.coordinator
          ? `${({ unverified: "原接受依据待核，须重新授权", pending: "待企业确认接受", accepted: "企业已接受，按有效期办理", declined: "企业已拒绝，请重新落实协调方", withdrawn: "企业已退出，请指定接手方", expired: "授权已过期，请重新落实协调方" })[status!] }；有效期 ${value.coordinator.validFrom} 至 ${value.coordinator.validUntil}。`
          : "尚未落实协调企业，请指定协调方并由该企业确认接受。" });
        for (const orderId of value.contractIds) items.push({ id: `coordinate-${orderId}`, title: "选择该合同企业协调项目", destination: { routeId: ids.projectCoordinator, params: { id, orderId } } });
      }
      if (!value.modeLockedAt) items.push({ id: "configure", title: "重新选择线路并确认模式", destination: { routeId: ids.projectRoutes, params: { id } } });
    } else items.push({ id: "configure", title: "选择项目线路与交易模式", detail: "首次接受运输报价前，请明确全程主合同或逐段直接合同。", destination: { routeId: ids.projectRoutes, params: { id } } });
    return { title: "运输项目", items, emptyText: "当前项目资料不可用。",
      ...(lookup.status === "configured" ? { actionBasis: JSON.stringify({ kind: "customer_project", id, projectId: lookup.project.id, revision: lookup.project.revision }) } : {}) };
  };
  const projectRoutes: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = shareId(request), offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const page = ProjectRouteChoices.parse(await read(`/my/transport/shares/${id}/project-routes`, scope, lifetime, { offset, limit: 20 }));
    const items: ClientItem[] = page.rows.map(value => ({ id: value.id, title: value.title, detail: `${value.segmentCount} 段；发布版本 ${value.version}`,
      destination: { routeId: ids.projectConfirm, params: { id, routeId: value.id, routeVersion: String(value.version) } } }));
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: ids.projectRoutes, params: { id, offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: ids.projectRoutes, params: { id, offset: String(offset + 20) } } });
    return { title: "选择公共参考线路", description: "参考线路提供节点和方式；实际时间、合同企业及运力仍须分别确认。", items, emptyText: "尚无当前已发布的参考线路，请由原运营人员补齐。" };
  };
  const projectConfirm: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await preparation(request, scope, lifetime);
    const gap = missingLeg(value.endpointMatch);
    if (gap) return { title: value.routeTitle, description: gap + "与需求地址不符，请改选覆盖原地址的线路或先补齐接驳段。",
      items: [{ id: "routes", title: "重新选择线路", destination: { routeId: ids.projectRoutes, params: { id: value.sourceShareId } } }],
      availableActionIds: [], emptyText: "暂无匹配线路" };
    return { title: value.routeTitle, description: `请按下面段序填写每段出发及到达时间。原备货起点 ${value.readyFrom}，要求到达 ${value.requestedArrivalAt}。`,
      items: value.segments.map((segment, index) => ({ id: segment.id, title: `${index + 1}. ${segment.fromTitle} → ${segment.toTitle}`,
        detail: `${({ road: "公路", rail: "铁路", water: "水路", air: "航空" })[segment.mode]}；参考运行时间 ${segment.travelMinutes === null ? "待核" : `${segment.travelMinutes} 分钟`}；交接准备 ${segment.handlingMinutes === null ? "待核" : `${segment.handlingMinutes} 分钟`}` })),
      emptyText: "线路原段资料不可用。", actionBasis: basis(value) };
  };
  const coordinatorSource = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = shareId(request), lookup = ProjectLookup.parse(await read(`/my/transport/shares/${id}/project`, scope, lifetime)), orderId = z.string().uuid().parse(request.params.orderId);
    if (lookup.status !== "configured" || lookup.project.mode !== "MULTI_DIRECT" || !lookup.project.contractIds.includes(orderId)) throw new ClientError("denied");
    const document = CustomerOrderDocument.parse(await read(`/my/transport/records/order/${orderId}`, scope, lifetime));
    if (document.kind !== "order" || document.value.projectScope?.projectId !== lookup.project.id || !document.value.acceptedQuote) throw new ClientError("unavailable");
    return { project: lookup.project, order: document.value };
  };
  const projectCoordinator: ClientRoute["load"] = async (request, scope, lifetime) => {
    const { project, order } = await coordinatorSource(request, scope, lifetime);
    return { title: "项目协调授权", description: "授权经该企业确认接受后生效，只覆盖共同计划和进度；各企业仍独立签约、收款、开票。", items: [{ id: order.id, title: order.acceptedQuote!.seller.legalName, detail: order.internalNumber }],
      emptyText: "所选合同企业资料不可用。", actionBasis: JSON.stringify({ id: project.id, revision: project.revision, orderId: order.id, enterpriseId: order.enterpriseId }) };
  };
  const coordinate = (revoke: boolean) => prepare(ids.projectCoordinator, revoke ? "revoke-project-coordinator" : "authorize-project-coordinator", async (request, values, operationId, scope, lifetime) => {
    const { project, order } = await coordinatorSource(request, scope, lifetime);
    if (request.actionBasis !== JSON.stringify({ id: project.id, revision: project.revision, orderId: order.id, enterpriseId: order.enterpriseId })) throw new ClientError("unavailable");
    return { path: "/my/transport/project-coordinator", body: AuthorizeProjectCoordinator.parse({ operationId, projectId: project.id, expectedRevision: project.revision,
      coordinator: revoke ? null : { enterpriseId: order.enterpriseId, scope: "plan_and_progress", validFrom: values.validFrom, validUntil: values.validUntil, evidence: values.evidence }, evidence: values.evidence }) };
  });
  const mode = (mode: ProjectMode, actionId: string) => prepare(ids.projectConfirm, actionId, async (request, values, operationId, scope, lifetime) => {
    const value = await preparation(request, scope, lifetime);
    if (missingLeg(value.endpointMatch) || request.actionBasis !== basis(value)) throw new ClientError("unavailable");
    const dates = values.schedule?.trim().split(/\r?\n/).map(row => row.split("|").map(item => item.trim())) ?? [];
    if (dates.length !== value.segments.length || dates.some(row => row.length !== 2)) throw new Error("请按段序每行填写出发时间 | 到达时间");
    const at = (text: string) => { if (!/(Z|[+-]\d{2}:\d{2})$/.test(text) || !Number.isFinite(Date.parse(text))) throw new Error("请填写含时区的真实时间"); return new Date(text).toISOString(); };
    const segments = value.segments.map((segment, index) => ({ id: segment.id, title: segment.title, from: segment.from, to: segment.to, mode: segment.mode,
      fromAt: at(dates[index][0]), untilAt: at(dates[index][1]), boundaryEvidence: values.evidence }));
    const fullId = mode === "SINGLE_LEAD" ? crypto.randomUUID() : null;
    const services = segments.map(segment => ({ id: crypto.randomUUID(), title: segment.title, category: "transport_segment" as const, segmentId: segment.id, serviceCode: null,
      from: segment.from, to: segment.to, fromAt: segment.fromAt, untilAt: segment.untilAt, boundaryEvidence: values.evidence, includedInScopeId: fullId }));
    return { path: "/my/transport/projects", body: ConfigureTransportProject.parse({ operationId, demandId: value.demandId, sourceShareId: value.sourceShareId,
      expectedDemandRevision: value.expectedDemandRevision, expectedShareRevision: value.expectedShareRevision, expectedProjectRevision: value.expectedProjectRevision,
      mode, segments, services: fullId ? [{ id: fullId, title: "全程运输", category: "full_transport", segmentId: null, serviceCode: null,
        from: segments[0].from, to: segments.at(-1)!.to, fromAt: segments[0].fromAt, untilAt: segments.at(-1)!.untilAt, boundaryEvidence: values.evidence, includedInScopeId: null }, ...services] : services,
      coordinator: null, evidence: values.evidence }) };
  });
  return { project, projectRoutes, projectConfirm, projectCoordinator, prepareProjectCoordinator: coordinate(false), prepareRevokeProjectCoordinator: coordinate(true),
    prepareSingleLeadProject: mode("SINGLE_LEAD", "configure-single-lead"), prepareMultiDirectProject: mode("MULTI_DIRECT", "configure-multi-direct") };
}
