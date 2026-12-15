/** 模式与服务范围按稳定段/服务编号核互斥；同一货物跨段不相加为新托运量，协调授权不产生签约权。 */
import { MultimodalError } from "../contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import type { Demand, DemandShare, Order } from "./contracts";
import { activeOrderAllocations } from "./contract-obligations";
import { ContractProjectSnapshot, LegacyProjectView, type ProjectSegment, type ProjectServiceFields, type TransportProject } from "./project-contracts";
import { assertReleasedProjectShare } from "./project-contract-release";
import { assertTrunkReleasedShare } from "./trunk-failure-share";
function conflict(message: string): never { throw new MultimodalError("state_conflict", message); }
const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
export function validateProjectDefinition(demand: Demand, source: DemandShare, mode: TransportProject["mode"], segments: ProjectSegment[], services: ProjectServiceFields[]) {
  if (demand.payload.kind !== "transport" || source.demandId !== demand.id || !["open", "split"].includes(source.state)) conflict("联运项目须来自尚未成交的明确运输货物份额");
  if (!segments.length || new Set(segments.map(value => value.id)).size !== segments.length || new Set(services.map(value => value.id)).size !== services.length) conflict("项目段及服务编号不能为空或重复");
  const nodes = new Set<string>();
  for (let index = 0; index < segments.length; index++) {
    const value = segments[index], prior = segments[index - 1];
    if (value.from.id === value.to.id || Date.parse(value.fromAt) >= Date.parse(value.untilAt) || nodes.has(value.to.id)
      || prior && (!sameNode(prior.to, value.from) || Date.parse(prior.untilAt) > Date.parse(value.fromAt))) conflict("项目路径须按节点版本及时间连贯，无重复节点环路");
    if (!index) nodes.add(value.from.id); nodes.add(value.to.id);
  }
  const payload = demand.payload;
  if (payload.kind !== "transport") conflict("项目不是运输需求");
  if (payload.origin.node && !sameNode(payload.origin.node, segments[0].from) || payload.destination.node && !sameNode(payload.destination.node, segments.at(-1)!.to)
    || Date.parse(segments[0].fromAt) < Date.parse(payload.readyFrom) || Date.parse(segments.at(-1)!.untilAt) > Date.parse(payload.requestedArrivalAt)) conflict("项目起讫和时间须符合客户原需求");
  const keys = new Set<string>(), full = services.filter(value => value.category === "full_transport");
  if (mode === "SINGLE_LEAD" ? full.length !== 1 : full.length !== 0) conflict("单主承运须有唯一全程范围，多直接合同不得生成虚构全程销售范围");
  for (const service of services) {
    const segment = service.segmentId ? segments.find(value => value.id === service.segmentId) : null;
    if (Date.parse(service.fromAt) >= Date.parse(service.untilAt)) conflict("服务范围须有有效期间");
    if (service.category === "transport_segment") {
      if (!segment || !sameNode(service.from, segment.from) || !sameNode(service.to, segment.to) || service.fromAt !== segment.fromAt || service.untilAt !== segment.untilAt || service.serviceCode !== null)
        conflict("运输服务必须引用项目原段和准确交接时间/边界");
      if (mode === "SINGLE_LEAD" && service.includedInScopeId !== full[0].id) conflict("单主承运的各运输段须明确包含于全程价格，不能再向客户重复成交");
    } else if (service.category === "full_transport") {
      if (service.segmentId || service.serviceCode || service.includedInScopeId || !sameNode(service.from, segments[0].from) || !sameNode(service.to, segments.at(-1)!.to)
        || service.fromAt !== segments[0].fromAt || service.untilAt !== segments.at(-1)!.untilAt) conflict("全程范围须覆盖项目准确起讫、时间且不依附另一销售范围");
    } else {
      if (!service.serviceCode || !sameNode(service.from, service.to) || !nodes.has(service.from.id) || segment && ![segment.from.id, segment.to.id].includes(service.from.id)) conflict("作业或独立服务须有结构化服务代码、项目节点及可核边界");
    }
    const key = service.category === "transport_segment" ? `transport:${service.segmentId}` : service.category === "full_transport" ? "full" : `${service.category}:${service.from.id}:${service.serviceCode}`;
    // 同服务不同期间也不能用时间切片重复承诺同一货物，确需重作须以后续真实服务变更建立新依据。
    if (keys.has(key)) conflict("同项目、同段/节点、同服务范围只能定义一次，分运须拆同范围货物份额"); keys.add(key);
    if (service.includedInScopeId) {
      const parent = services.find(value => value.id === service.includedInScopeId);
      if (!parent || parent.id === service.id || parent.includedInScopeId) conflict("已包含服务须指向本项目一个独立成交范围，不得循环或重复计价");
    }
    if (mode === "SINGLE_LEAD" && service.category !== "full_transport" && service.includedInScopeId !== full[0].id) conflict("单主承运项目的服务须明确包含于唯一全程范围");
  }
  for (const segment of segments) if (services.filter(value => value.category === "transport_segment" && value.segmentId === segment.id).length !== 1)
    conflict("每个项目运输段须有且只有一个明确服务范围");
}
export function projectSnapshot(project: TransportProject, share: DemandShare): ContractProjectSnapshot {
  const reference = share.projectScope, scope = project.scopes.find(value => value.id === reference?.scopeId);
  if (!reference || reference.projectId !== project.id || reference.configurationRevision !== project.configurationRevision || !scope || scope.revision !== reference.scopeRevision
    || !scope.rootShareId || scope.includedInScopeId || project.state === "reconfigured" || share.demandId !== project.demandId) conflict("原项目或服务范围已变更，不能接受过期范围报价");
  for (const line of share.allocations) if (!scope!.cargo.some(value => value.lineId === line.lineId && value.unit === line.unit && compare(decimal(value.quantity), decimal(line.quantity)) >= 0))
    conflict("合同范围货物超出本项目服务所承接份额");
  const pick = (value: TransportProject["scopes"][number]) => {
    const { revision: _revision, rootShareId: _root, sourceShareId: _source, cargo: _cargo, ...service } = value; return service;
  };
  return ContractProjectSnapshot.parse({ ...reference, mode: project.mode, sourceShareId: project.sourceShareId, service: pick(scope!), cargo: share.allocations,
    includedServices: project.scopes.filter(value => value.includedInScopeId === scope!.id).map(pick) });
}
/** 各段各有一棵互斥份额树；只在同一范围内求和，不把相邻段的100吨相加。 */
export function validateProjectShareTree(project: TransportProject, input: readonly DemandShare[], orders: readonly Order[] = []) {
  const shares = input.filter(value => value.projectScope?.configurationRevision === project.configurationRevision);
  if (new Set(shares.map(value => value.id)).size !== shares.length) conflict("项目份额编号重复");
  const visited = new Set<string>();
  for (const child of shares.filter(value => value.releasedTrunkCondition)) {
    const parent = shares.find(value => value.id === child.parentShareId);
    if (!parent) conflict("重订份额的原成交来源缺失");
    assertTrunkReleasedShare(project, parent!, child, orders);
  }
  for (const child of shares.filter(value => value.releasedContract)) {
    const parent = shares.find(value => value.id === child.parentShareId);
    if (!parent) conflict("重订份额的原成交来源缺失");
    assertReleasedProjectShare(project, parent!, child, orders);
  }
  const sameCargo = (parent: DemandShare["allocations"], children: DemandShare["allocations"][]) => {
    for (const values of [parent, ...children]) if (new Set(values.map(value => value.lineId)).size !== values.length
      || values.some(value => compare(decimal(value.quantity), exact(0n)) <= 0)) conflict("项目份额货物行须唯一且数量大于零");
    for (const value of children.flat()) if (!parent.some(line => line.lineId === value.lineId && line.unit === value.unit)) conflict("项目子份额不能新增货源或改变单位");
    for (const line of parent) if (compare(children.flat().filter(value => value.lineId === line.lineId).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n)), decimal(line.quantity)) !== 0)
      conflict("同一项目服务的拆分份额须完整守恒，不能超卖或丢失余量");
  };
  for (const scope of project.scopes.filter(value => value.rootShareId)) {
    const root = shares.find(value => value.id === scope.rootShareId);
    if (!root || root.parentShareId !== project.sourceShareId) conflict("原项目服务的根份额来源缺失");
    sameCargo(scope.cargo, [root!.allocations]);
    const pending = [root!];
    while (pending.length) {
      const value = pending.pop()!;
      if (visited.has(value.id) || value.tenantId !== project.tenantId || value.demandId !== project.demandId || value.projectScope?.projectId !== project.id
        || value.projectScope.scopeId !== scope.id || value.projectScope.scopeRevision !== scope.revision) conflict("原项目份额树的来源、范围或版本不一致");
      visited.add(value.id);
      const children = shares.filter(child => child.parentShareId === value.id);
      if (value.state === "split") {
        if (!children.length || value.orderId || value.acceptedQuoteId) conflict("拆分后的原份额不能另行成交");
        sameCargo(value.allocations, children.map(child => child.allocations)); pending.push(...children);
      } else if (value.state === "accepted" && children.length) {
        const order = orders.find(candidate => candidate.id === value.orderId);
        if (!order || !value.acceptedQuoteId || children.some(child => !child.releasedContract && !child.releasedTrunkCondition)
          || children.length > 1 && children.some(child => child.releasedTrunkCondition))
          conflict("已成交父份额仅能延续本合同逐次有据的重订份额");
        sameCargo(value.allocations, [activeOrderAllocations(order!), ...children.map(child => child.allocations)]); pending.push(...children);
      } else if (children.length || (value.state === "accepted") !== Boolean(value.orderId && value.acceptedQuoteId)) conflict("原项目叶份额与成交关系不一致");
    }
  }
  if (visited.size !== shares.length) conflict("项目存在脱离原服务根份额的货物，不能成交或执行");
}
export function legacyProject(order: Order) {
  if (order.kind !== "transport" || order.payload.kind !== "transport" || !order.acceptedAt || !order.acceptedQuote || order.projectScope) conflict("仅无新项目关系的历史已成交运输合同可按原单映射单主承运");
  return LegacyProjectView.parse({ id: order.id, tenantId: order.tenantId, number: `MM-LEGACY-${order.id}`, mode: "SINGLE_LEAD", source: "legacy_contract",
    orderId: order.id, orderRevision: order.revision, sourceShareId: order.shareId, enterpriseId: order.enterpriseId,
    requesterUserId: order.customerUserId, cargo: order.allocations, origin: order.payload.origin.node, destination: order.payload.destination.node, createdAt: order.createdAt });
}
