/** 客户评价网页贡献：原交付读权、明确评分与同号结果；不推导完成、责任、退款或奖励。 */
import { ClientError, type ClientAction, type ClientDestination, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { CustomerEvaluation, CustomerEvaluationDeliveryInput, CustomerEvaluationHistory, CustomerEvaluationHistoryQuery, CustomerEvaluationLookup, CustomerEvaluationPreparation, CustomerEvaluationReceipt,
  CustomerEvaluationSourceInput, SubmitCustomerEvaluation } from "./evaluation-contracts";
import { current, label, type CustomerCommunicationClientRequest } from "./client-common";

export const CUSTOMER_EVALUATION_ROUTES = { create: "customer-service-evaluation-create", record: "customer-service-evaluation", history: "customer-service-evaluations" } as const;
export const CUSTOMER_EVALUATION_ACTION = "submit-service-evaluation";
export const customerEvaluationScoreLabels = { cargoCondition: "货况", delivery: "时效／配送", packaging: "包装", service: "服务" } as const;
export function customerEvaluationDestination(input: CustomerEvaluationSourceInput): ClientDestination {
  const value = CustomerEvaluationSourceInput.parse(input);
  return { routeId: CUSTOMER_EVALUATION_ROUTES.create, params: { kind: value.kind, orderId: value.orderId,
    orderRevision: String(value.orderRevision), deliveryId: value.deliveryId, deliveryRevision: String(value.deliveryRevision) } };
}
export function customerEvaluationHistoryDestination(input: CustomerEvaluationDeliveryInput): ClientDestination {
  const value = CustomerEvaluationDeliveryInput.parse({ kind: input.kind, orderId: input.orderId, deliveryId: input.deliveryId });
  return { routeId: CUSTOMER_EVALUATION_ROUTES.history, params: value };
}
function selected(request: ClientPageRequest) {
  const { kind, orderId, orderRevision, deliveryId, deliveryRevision } = request.params;
  return CustomerEvaluationSourceInput.parse({ kind, orderId, orderRevision: /^[1-9]\d*$/u.test(orderRevision ?? "") ? Number(orderRevision) : orderRevision,
    deliveryId, deliveryRevision: /^[1-9]\d*$/u.test(deliveryRevision ?? "") ? Number(deliveryRevision) : deliveryRevision });
}
function sameSource(left: CustomerEvaluationSourceInput, right: CustomerEvaluationSourceInput) {
  return left.kind === right.kind && left.orderId === right.orderId && left.orderRevision === right.orderRevision
    && left.deliveryId === right.deliveryId && left.deliveryRevision === right.deliveryRevision;
}
function local(routeId: string) { return routeId.startsWith("multimodal.") ? routeId.slice(11) : routeId; }
function referenceSource(reference: ClientOperationReference) {
  if (reference.coreId !== "multimodal" || local(reference.routeId) !== CUSTOMER_EVALUATION_ROUTES.create
    || reference.actionId !== CUSTOMER_EVALUATION_ACTION) throw new ClientError("denied");
  CustomerEvaluationReceipt.shape.operationId.parse(reference.operationKey);
  CustomerEvaluationSourceInput.shape.deliveryId.parse(reference.targetId);
}
export function createCustomerEvaluationClientPort(http: CustomerCommunicationClientRequest) {
  const read = async (path: string, scope: ClientScope, life: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, life);
    const raw = await http.request(path, { method: "get", query }, life);
    current(scope, life); return raw;
  };
  const preparation = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const source = selected(request), value = CustomerEvaluationPreparation.parse(await read("/my/service-evaluation-preparation", scope, life, source));
    if (!sameSource(value, source) || value.tenantId !== scope.principal.tenantId || value.userId !== scope.principal.subjectId)
      throw new ClientError("denied");
    return value;
  };
  const accept = (input: unknown, reference: ClientOperationReference, scope: ClientScope,
    expected?: CustomerEvaluationPreparation): ClientOperationResult => {
    referenceSource(reference);
    const receipt = CustomerEvaluationReceipt.parse(input);
    if (receipt.operationId !== reference.operationKey || receipt.evaluationId !== reference.operationKey
      || receipt.source.deliveryId !== reference.targetId || receipt.tenantId !== scope.principal.tenantId || receipt.userId !== scope.principal.subjectId
      || expected && (!sameSource(receipt.source, expected) || receipt.enterpriseId !== expected.enterpriseId || receipt.customerId !== expected.customerId))
      throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "评价已记录，可查看本次原评价。评分不代表责任认定、退款或奖励。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, life) => {
    current(scope, life); referenceSource(reference);
    const result = CustomerEvaluationLookup.parse(await read(`/my/service-evaluation-operations/${reference.operationKey}`, scope, life));
    return result.status === "recorded" ? accept(result.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare: ClientAction["prepare"] = async (request, values, scope, life) => {
    const source = await preparation(request, scope, life), seen = CustomerEvaluationPreparation.parse(JSON.parse(request.actionBasis ?? "null"));
    if (JSON.stringify(source) !== JSON.stringify(seen)) throw new ClientError("stale");
    const score = (name: keyof typeof customerEvaluationScoreLabels) => {
      const value = values[name];
      if (value === "na" || value === "不适用") return null;
      if (!/^(?:[1-9]|10)$/u.test(value ?? "")) throw new ClientError("unavailable");
      return Number(value);
    };
    const command = SubmitCustomerEvaluation.parse({ operationId: crypto.randomUUID(), source: selected(request),
      scores: { cargoCondition: score("cargoCondition"), delivery: score("delivery"), packaging: score("packaging"), service: score("service") },
      explanation: values.explanation });
    if (Object.values(command.scores).every(value => value === null)) throw new ClientError("unavailable");
    const reference: ClientOperationReference = Object.freeze({ operationKey: command.operationId, coreId: "multimodal",
      routeId: CUSTOMER_EVALUATION_ROUTES.create, actionId: CUSTOMER_EVALUATION_ACTION, targetId: source.deliveryId });
    let dispatched = false;
    return { reference, async execute(nextLife) {
      current(scope, nextLife);
      if (dispatched) return readReceipt(reference, scope, nextLife);
      dispatched = true;
      try {
        const result = await http.request("/my/service-evaluations", { method: "post", body: command, retryAuthentication: false }, nextLife);
        current(scope, nextLife); return accept(result, reference, scope, source);
      } catch (error) {
        current(scope, nextLife);
        const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
        const known = response?.status === 400 && response.data?.code === "input_invalid"
          || response?.status === 403 && response.data?.code === "denied"
          || response?.status === 404 && response.data?.code === "not_found"
          || response?.status === 409 && ["state_conflict", "revision_conflict"].includes(response.data?.code ?? "");
        return known ? { status: "rejected", reference, message: "评价未保存，请核对当前交付版本与权限后重新准备。" }
          : { status: "unknown", reference };
      }
    } };
  };
  const routes: ClientRoute[] = [
    { id: CUSTOMER_EVALUATION_ROUTES.history, label: label("本次交付的评价记录"), async load(request, scope, life) {
      const query = CustomerEvaluationHistoryQuery.parse({ kind: request.params.kind, orderId: request.params.orderId, deliveryId: request.params.deliveryId,
        offset: request.params.offset === undefined ? 0 : /^\d+$/u.test(request.params.offset) ? Number(request.params.offset) : request.params.offset, limit: 20 });
      const page = CustomerEvaluationHistory.parse(await read("/my/service-evaluations", scope, life, query));
      if (page.source.kind !== query.kind || page.source.orderId !== query.orderId || page.source.deliveryId !== query.deliveryId
        || page.total < page.rows.length || new Set(page.rows.map(value => value.id)).size !== page.rows.length
        || page.rows.some(value => value.tenantId !== scope.principal.tenantId || value.userId !== scope.principal.subjectId
          || value.source.kind !== query.kind || value.source.orderId !== query.orderId || value.source.deliveryId !== query.deliveryId))
        throw new ClientError("denied");
      const target = customerEvaluationHistoryDestination(query);
      const items = page.rows.map(value => ({ id: value.id, title: `原评价 · ${value.recordedAt}`, detail: value.explanation,
        destination: { routeId: CUSTOMER_EVALUATION_ROUTES.record, params: { id: value.id } } }));
      const links = [{ id: "prepare-current", title: "核对当前交付并评价", destination: customerEvaluationDestination(page.source) }];
      if (query.offset) links.push({ id: "previous", title: "上一页", destination: { ...target, params: { ...target.params, offset: String(Math.max(0, query.offset - 20)) } } });
      if (query.offset + page.rows.length < page.total) links.push({ id: "next", title: "下一页", destination: { ...target, params: { ...target.params, offset: String(query.offset + 20) } } });
      return { title: "本次交付的评价记录", description: "只查看本人原评价；新增评价先核当前合同与实际交付。", items: [...items, ...links],
        emptyText: "本次交付还没有本人评价记录。" };
    } },
    { id: CUSTOMER_EVALUATION_ROUTES.create, label: label("评价已交付服务"), async load(request, scope, life) {
      const value = await preparation(request, scope, life);
      return { title: "评价已交付服务", description: "每项明确选择 1～10 分或不适用，至少评价一个适用维度，并填写说明。评价关联原交付，不改变签收、责任或资金结果。",
        actionBasis: JSON.stringify(value), availableActionIds: [CUSTOMER_EVALUATION_ACTION], emptyText: "当前没有可评价的原交付。",
        items: [{ id: "order", title: "原合同", detail: `${value.orderId} · 版本 ${value.orderRevision}` },
          { id: "delivery", title: value.kind === "transport" ? "已交付批次" : "服务交付回执", detail: `${value.deliveryId} · 版本 ${value.deliveryRevision}` },
          { id: "deliveredAt", title: "原交付时间", detail: value.deliveredAt },
          { id: "history", title: "查看本次交付的原评价", destination: customerEvaluationHistoryDestination(value) }] };
    }, actions: [{ id: CUSTOMER_EVALUATION_ACTION, label: label("提交本次评价"), prepare, readReceipt,
      fields: [...Object.entries(customerEvaluationScoreLabels).map(([name, title]) => ({ name, label: label(`${title}（1～10，或不适用）`), kind: "text" as const, required: true, maxLength: 3 })),
        { name: "explanation", label: label("评价说明"), kind: "textarea", required: true, maxLength: 2000 }] }] },
    { id: CUSTOMER_EVALUATION_ROUTES.record, label: label("原服务评价"), async load(request, scope, life) {
      const id = CustomerEvaluation.shape.id.parse(request.params.id), value = CustomerEvaluation.parse(await read(`/my/service-evaluations/${id}`, scope, life));
      if (value.id !== id || value.operationId !== id || value.tenantId !== scope.principal.tenantId || value.userId !== scope.principal.subjectId)
        throw new ClientError("denied");
      return { title: "原服务评价", description: "显示原评分与交付版本；当前合同后续变化不会替换原评价依据。", emptyText: "原评价当前不可读。",
        items: [{ id: "order", title: "原合同及版本", detail: `${value.source.orderId} · ${value.source.orderRevision}` },
          { id: "delivery", title: "原交付及版本", detail: `${value.source.deliveryId} · ${value.source.deliveryRevision}` },
          ...Object.entries(customerEvaluationScoreLabels).map(([key, title]) => ({ id: key, title,
            detail: value.scores[key as keyof typeof value.scores] === null ? "不适用" : `${value.scores[key as keyof typeof value.scores]} / 10` })),
          { id: "explanation", title: "原评价说明", detail: value.explanation }, { id: "recordedAt", title: "记录时间", detail: value.recordedAt },
          { id: "history", title: "返回本次交付的评价记录", destination: customerEvaluationHistoryDestination(value.source) }] };
    } }
  ];
  return { routes, preparation, prepare, readReceipt };
}
