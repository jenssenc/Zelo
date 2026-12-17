/** CustomerWebsite原路由/操作消费者，无聊天Shell。确认用原表单；结构化编辑数据待公共预填槽接入。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../../src/orders/client";
import type { AiTaskStatusDraft } from "@rental-os/platform-contracts/ai-task";
import { AssistantHash, AssistantId, CustomerBusinessObservation, CustomerConfirmationReview, CustomerDecision, CustomerDecisionReceipt, CustomerDemandEdit,
  CustomerProposalReference, CustomerReviewCard, CustomerSourceReference, CustomerTaskQuery } from "./contracts";
import { customerDecisionsCodec, customerResultCodec, customerTaskPageCodec, customerTaskViewCodec } from "./client-codecs";

export const CUSTOMER_ASSISTANT_ROUTES = { tasks: "multimodal.customer-assistant-tasks", task: "multimodal.customer-assistant-task", source: "multimodal.customer-assistant-source",
  review: "multimodal.customer-assistant-review", receipt: "multimodal.customer-assistant-receipt", result: "multimodal.customer-assistant-result" } as const;
const routes = CUSTOMER_ASSISTANT_ROUTES, label = (value: string) => ({ "zh-CN": value, "en-US": value });
const state: Record<AiTaskStatusDraft, string> = { queued: "待处理", running: "处理中", waiting_input: "待本人补充", waiting_confirmation: "待本人确认",
  waiting_external: "待外部处理", cancel_requested: "取消请求待核", succeeded: "任务处理完成", partially_succeeded: "任务部分完成", failed: "任务处理失败", cancelled: "任务已取消" };
const proposal = (params: Readonly<Record<string, string>>) => CustomerProposalReference.parse({ taskId: params.taskId, proposalId: params.proposalId, proposalRevision: Number(params.proposalRevision) });
const paramsOf = (value: CustomerProposalReference) => ({ taskId: value.taskId, proposalId: value.proposalId, proposalRevision: String(value.proposalRevision) });
function cardItems(card: CustomerReviewCard, prefix = "card"): ClientItem[] {
  return [{ id: prefix, title: card.title, status: card.state, detail: card.meaning }, ...card.fields.map(field => ({ id: `${prefix}:${field.name}`,
    title: field.label, detail: field.value === null ? "待核实／未提供" : field.value })),
  { id: `${prefix}:original`, title: "打开原业务办理入口", destination: card.destination }];
}
export function createCustomerAssistantClient(http: OrdersClientRequest, sceneCode: string) {
  AssistantId.parse(sceneCode);
  const current = (scope: ClientScope, life: ClientLifetime) => { life.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); };
  const call = async (action: string, body: unknown, scope: ClientScope, life: ClientLifetime, write = false) => {
    current(scope, life);
    const result = await http.request(`/my/assistant/${action}`, { method: "post", body, ...(write ? { retryAuthentication: false as const } : {}) }, life);
    current(scope, life); return result;
  };
  const decisionReference = (reference: ClientOperationReference) => {
    if (reference.coreId !== "multimodal" || reference.routeId !== routes.review || !["approve-original", "reject-original"].includes(reference.actionId)) throw new ClientError("denied");
    const [taskId, proposalId, proposalRevision, reviewedPayloadHash] = z.tuple([AssistantId, AssistantId, z.number().int().positive(), AssistantHash]).parse(JSON.parse(reference.targetId));
    const saved = { taskId, proposalId, proposalRevision, reviewedPayloadHash, decision: reference.actionId === "approve-original" ? "approved" : "rejected" };
    if (reference.operationKey !== `approval:${saved.proposalId}:${saved.proposalRevision}`) throw new ClientError("denied");
    return saved;
  };
  const decisionResult = (value: CustomerDecisionReceipt, reference: ClientOperationReference): ClientOperationResult => {
    const original = decisionReference(reference);
    if (value.taskId !== original.taskId || value.proposalId !== original.proposalId || value.proposalRevision !== original.proposalRevision || value.payloadHash !== original.reviewedPayloadHash) throw new ClientError("unavailable");
    if (value.status !== "recorded") return { status: "unknown", reference };
    if (value.decision !== original.decision) return { status: "rejected", reference, message: "原确认记录了不同决定，请核对原任务。" };
    return { status: "recorded", reference, message: value.decision === "rejected" ? "已记录拒绝；原业务状态请核对原结果。"
      : `已记录本人批准。${value.business.meaning}` };
  };
  const readDecision: ClientAction["readReceipt"] = async (reference, scope, life) => {
    const saved = decisionReference(reference);
    return decisionResult(CustomerDecisionReceipt.parse(await call("decisionReceipt", { taskId: saved.taskId, proposalId: saved.proposalId, proposalRevision: saved.proposalRevision }, scope, life)), reference);
  };
  const decide = (decision: "approved" | "rejected"): ClientAction => ({ id: decision === "approved" ? "approve-original" : "reject-original",
    label: label(decision === "approved" ? "确认此项原办理" : "拒绝此项原办理"),
    async prepare(request, _values, scope, life) {
      current(scope, life);
      if (!request.actionBasis) throw new ClientError("unavailable");
      const reviewed = CustomerConfirmationReview.parse(JSON.parse(request.actionBasis)), ref = proposal(request.params);
      if (!reviewed.canDecide || reviewed.taskId !== ref.taskId || reviewed.proposalId !== ref.proposalId || reviewed.proposalRevision !== ref.proposalRevision) throw new ClientError("unavailable");
      const command = CustomerDecision.parse({ ...ref, reviewedPayloadHash: reviewed.payloadHash, reviewedSourceHash: reviewed.reviewHash, decision });
      const reference: ClientOperationReference = { coreId: "multimodal", routeId: routes.review, actionId: decision === "approved" ? "approve-original" : "reject-original",
        operationKey: `approval:${ref.proposalId}:${ref.proposalRevision}`, targetId: JSON.stringify([ref.taskId, ref.proposalId, ref.proposalRevision, command.reviewedPayloadHash]) };
      if (reference.operationKey.length > 256 || reference.targetId.length > 256) throw new ClientError("unavailable");
      return { reference, async execute(lifetime) {
        try { return decisionResult(CustomerDecisionReceipt.parse(await call("decide", command, scope, lifetime, true)), reference); }
        catch (error) {
          lifetime.assertCurrent();
          if (error instanceof ClientError && ["stale", "denied", "anonymous"].includes(error.code)) throw error;
          try { return await readDecision(reference, scope, lifetime); } catch { lifetime.assertCurrent(); return { status: "unknown", reference }; }
        }
      } };
    }, readReceipt: readDecision });
  const contributed: ClientRoute[] = [
    { id: routes.tasks, label: label("我的助手任务"), navigation: true, async load(request, scope, life) {
      const query = CustomerTaskQuery.parse({ sceneCode, limit: 20, ...(request.params.cursor ? { cursor: request.params.cursor } : {}) });
      const page = customerTaskPageCodec.parse(await call("listTasks", query, scope, life));
      if (page.items.some(item => item.sceneCode !== sceneCode)) throw new ClientError("unavailable");
      const items: ClientItem[] = page.items.map(item => ({ id: item.taskId, title: item.taskId, status: state[item.status], detail: `最近更新 ${item.updatedAt}`,
        destination: { routeId: routes.task, params: { taskId: item.taskId } } }));
      if (page.nextCursor) items.push({ id: "next", title: "下一页", destination: { routeId: routes.tasks, params: { cursor: page.nextCursor } } });
      return { title: "我的助手任务", description: "读取本人的原任务、确认卡和业务结果。普通办理可继续使用原订单与客服入口。", items, emptyText: "当前没有可见的本人任务。" };
    } },
    { id: routes.task, label: label("助手任务详情"), async load(request, scope, life) {
      const taskId = AssistantId.parse(request.params.taskId), value = customerTaskViewCodec.parse(await call("task", { taskId }, scope, life));
      if (value.snapshot.taskId !== taskId || value.snapshot.sceneCode !== sceneCode) throw new ClientError("unavailable");
      const confirmations = z.array(CustomerProposalReference).max(20).parse(await call("listProposals", { taskId }, scope, life));
      if (confirmations.some(ref => ref.taskId !== taskId)) throw new ClientError("unavailable");
      const decisions = confirmations.length ? customerDecisionsCodec.parse(await call("decisions", { taskId,
        proposals: confirmations.map(({ taskId: _task, ...ref }) => ref) }, scope, life)).rows : [];
      if (decisions.length !== confirmations.length || decisions.some((row, index) => row.reference.taskId !== taskId
        || row.reference.proposalId !== confirmations[index].proposalId || row.reference.proposalRevision !== confirmations[index].proposalRevision)) throw new ClientError("unavailable");
      const items: ClientItem[] = [
        { id: "state", title: state[value.snapshot.status], detail: "任务状态与原合同、签收、申请及资金状态分别核实。" },
        ...value.cards.map((card, index) => ({ id: `source:${index}`, title: card.title, status: card.state, detail: card.meaning,
          destination: { routeId: routes.source, params: { source: JSON.stringify(card.source) } } })),
        ...decisions.map(row => ({ id: `state:${row.reference.proposalId}`, title: row.observation === "available" ? row.receipt.business.state ?? "原业务结果待核" : "此项原结果暂不可用",
          detail: row.observation === "available" ? `${row.receipt.status === "recorded" ? row.receipt.decision === "approved" ? "已批准。" : "已拒绝。" : "批准待核。"}${row.receipt.business.meaning}` : "保留本项原定位；其他项目的原结果独立展示。" })),
        ...confirmations.flatMap(ref => [{ id: `review:${ref.proposalId}`, title: "核对一项原办理", destination: { routeId: routes.review, params: paramsOf(ref) } },
          { id: `receipt:${ref.proposalId}`, title: "读取此项原批准与业务结果", destination: { routeId: routes.receipt, params: paramsOf(ref) } }]),
        ...value.snapshot.steps.filter(step => step.resultId).map(step => ({ id: `result:${step.stepId}`, title: "读取原步骤结果", status: step.status,
          destination: { routeId: routes.result, params: { taskId, resultId: step.resultId! } } }))
      ];
      if (value.sourceStatus === "not_connected") items.push({ id: "sources", title: "原任务业务来源尚未接通", detail: "保留原任务，不以空卡片表示已办理。" });
      return { title: "助手任务详情", items, emptyText: "暂无原任务内容。" };
    } },
    { id: routes.source, label: label("核对已准备内容"), async load(request, scope, life) {
      const source = CustomerSourceReference.parse(JSON.parse(request.params.source ?? "null")), card = CustomerReviewCard.parse(await call("source", source, scope, life));
      if (JSON.stringify(card.source) !== JSON.stringify(source)) throw new ClientError("unavailable");
      return { title: card.title, description: card.meaning, items: cardItems(card), emptyText: "原字段尚未齐备。" };
    } },
    { id: routes.review, label: label("逐项确认原办理"), actions: [decide("approved"), decide("rejected")], async load(request, scope, life) {
      const reference = proposal(request.params), value = CustomerConfirmationReview.parse(await call("review", reference, scope, life));
      if (value.taskId !== reference.taskId || value.proposalId !== reference.proposalId || value.proposalRevision !== reference.proposalRevision) throw new ClientError("unavailable");
      return { title: value.card.title, description: `原版本 ${value.proposalRevision}；有效至 ${value.expiresAt}。批准记录与实际业务结果分开。`,
        actionBasis: JSON.stringify(value), items: cardItems(value.card), emptyText: "原确认内容不可用。" };
    } },
    { id: routes.receipt, label: label("原批准与业务结果"), async load(request, scope, life) {
      const reference = proposal(request.params), value = CustomerDecisionReceipt.parse(await call("decisionReceipt", reference, scope, life));
      if (value.taskId !== reference.taskId || value.proposalId !== reference.proposalId || value.proposalRevision !== reference.proposalRevision) throw new ClientError("unavailable");
      return { title: "原批准与业务结果", emptyText: "", items: [
        { id: "approval", title: value.status === "recorded" ? value.decision === "approved" ? "已记录本人批准" : "已记录本人拒绝" : "原批准结果待核", detail: value.approvalId ?? "继续读取同一原确认，不另起批准。" },
        { id: value.business.operationId, title: value.business.state ?? "原业务结果待核", detail: `${value.business.meaning} 原操作：${value.business.operationId}` }
      ] };
    } },
    { id: routes.result, label: label("原任务成果"), async load(request, scope, life) {
      const query = { taskId: AssistantId.parse(request.params.taskId), resultId: AssistantId.parse(request.params.resultId) }, value = customerResultCodec.parse(await call("result", query, scope, life));
      if (value.status === "not_connected") return { title: "原任务成果", items: [], emptyText: "原成果发布与来源复权尚未接通，请沿原业务入口办理。" };
      if (value.status === "not_ready") {
        if (value.taskId !== query.taskId || value.resultId !== query.resultId) throw new ClientError("unavailable");
        return { title: "原任务成果待核", items: [{ id: query.resultId, title: value.originalStatus === "failed" ? "原步骤失败" : "原结果或计量待核",
          detail: "继续读取同一原结果；不重新启动模型或业务动作。" }], emptyText: "" };
      }
      if (value.result.taskId !== query.taskId || value.result.resultId !== query.resultId) throw new ClientError("unavailable");
      return { title: "原任务成果", description: "解释文字不代替原业务收据。", emptyText: "", items: [{ id: query.resultId, title: "助手说明", detail: value.result.text },
        ...value.result.business.map(row => ({ id: row.operationId, title: row.state ?? "原结果待核", detail: row.meaning })),
        ...value.result.sources.map((source, index) => ({ id: `source:${index}`, title: "打开当前获权原来源", destination: { routeId: routes.source, params: { source: JSON.stringify(source) } } }))] };
    } }
  ];
  const readDemandEdit: ClientAction["readReceipt"] = async (reference, scope, life) => {
    if (reference.coreId !== "multimodal" || reference.routeId !== routes.source || reference.actionId !== "edit-prepared-demand") throw new ClientError("denied");
    const value = CustomerBusinessObservation.parse(await call("demandReceipt", { operationId: z.string().uuid().parse(reference.operationKey), demandId: z.string().uuid().parse(reference.targetId) }, scope, life));
    if (value.operationId !== reference.operationKey) throw new ClientError("unavailable");
    return value.status === "recorded" ? { status: "recorded", reference, message: value.meaning } : { status: "unknown", reference };
  };
  return { routes: contributed, readDemandEdit,
    /** 接公共结构化表单时使用原payload初始化；不把它挂成CustomerWebsite当前空白fields。 */
    async prepareDemandEdit(cardInput: unknown, input: Pick<CustomerDemandEdit, "patch" | "evidence" | "addressSelections">, scope: ClientScope, life: ClientLifetime) {
      current(scope, life); const card = CustomerReviewCard.parse(cardInput);
      if (!card.demand || card.source.kind !== "demand" || card.source.id !== card.demand.id) throw new ClientError("unavailable");
      const command = CustomerDemandEdit.parse({ ...input, operationId: globalThis.crypto.randomUUID(), id: card.demand.id, expectedRevision: card.demand.expectedRevision, reviewedSourceHash: card.sourceHash });
      const reference: ClientOperationReference = { coreId: "multimodal", routeId: routes.source, actionId: "edit-prepared-demand", operationKey: command.operationId, targetId: command.id };
      return { reference, prepared: structuredClone(card.demand), input: structuredClone(command), async execute(lifetime: ClientLifetime): Promise<ClientOperationResult> {
        try {
          const result = CustomerBusinessObservation.parse(await call("editDemand", command, scope, lifetime, true));
          if (result.operationId !== command.operationId) throw new ClientError("unavailable");
          return result.status === "recorded" ? { status: "recorded", reference, message: result.meaning } : { status: "unknown", reference };
        } catch (error) {
          lifetime.assertCurrent();
          if (error instanceof ClientError && ["stale", "denied", "anonymous"].includes(error.code)) throw error;
          try { return await readDemandEdit(reference, scope, lifetime); } catch { lifetime.assertCurrent(); return { status: "unknown", reference }; }
        }
      } };
    }
  };
}
