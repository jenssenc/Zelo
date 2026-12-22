/** 客户余款消费者：读取本方原来源、准备草稿与双签，不执行结转、核销或支付。失应答只读原号。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientDestination, type ClientItem, type ClientOperationReference,
  type ClientOperationResult, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { BusinessReference } from "../contracts";
import { CustomerBusinessFinanceSchema, CustomerMovementSchema, CustomerSettlementReceiptLookupSchema, CustomerSettlementReceiptSchema } from "../customer-contracts";
import { ClientRecordId, customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance,
  sameFinanceScope, type FinanceClientRequest } from "../client-shared";
import { REFUND_APPLICATION_CLIENT_ROUTE } from "../refund-applications/client";
import { PreparePrepaidCarryover, PreparePrepaidRefund, PrepaidCommand } from "./contracts";
import { CustomerPrepaidAssessment, CustomerPrepaidHistory, CustomerPrepaidLookup, CustomerPrepaidPage, CustomerPrepaidReceipt, CustomerPrepaidView } from "./customer-contracts";

export const PREPAID_CLIENT_ROUTES = { surplus: "finance-prepaid-surplus", proposal: "finance-prepaid-proposal", refund: "finance-prepaid-refund",
  records: "finance-prepaid-carryovers", record: "finance-prepaid-carryover", confirm: "finance-prepaid-confirm", cancel: "finance-prepaid-cancel" } as const;
export const PREPAID_CLIENT_ACTIONS = { prepare: "prepare-prepaid-carryover", refund: "prepare-prepaid-refund",
  confirm: "confirm-prepaid-carryover", cancel: "cancel-prepaid-carryover" } as const;
const routes = PREPAID_CLIENT_ROUTES, actions = PREPAID_CLIENT_ACTIONS;
const states = { proposed: "待双方确认", ready: "双方已确认，待财务执行", carried: "已转为同主体通用预收", cancelled: "原方案已撤回" };
const historyActions = { prepare: "准备原方案", confirm: "追加一方确认", cancel: "撤回原方案", carry: "财务执行结转", use: "后续订单核销" };
const path = (target: { enterpriseId: string; customerId: string }) => `${customerPath(target)}/finance/prepaid-balances`;
const sameBusiness = (a: { kind: string; id: string } | null, b: { kind: string; id: string }) => a?.kind === b.kind && a.id === b.id;
const businessFor = (request: ClientPageRequest) => BusinessReference.parse({ kind: request.params.businessKind, id: request.params.businessId });
const selectionFor = (request: ClientPageRequest) => ({ ...financeScope(request), business: businessFor(request), movementId: ClientRecordId.parse(request.params.movementId) });
const paramsFor = (target: { enterpriseId: string; customerId: string }, business: { kind: string; id: string }) => ({ enterpriseId: target.enterpriseId, customerId: target.customerId, businessKind: business.kind, businessId: business.id });
function moneyInput(raw: string) {
  if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(raw) || /^0(?:\.0{1,2})?$/.test(raw)) throw new Error("填写正金额，最多两位小数");
  const [whole, fraction = ""] = raw.split("."); return `${whole}.${fraction.padEnd(2, "0")}`;
}
export function prepaidSurplusDestination(target: { enterpriseId: string; customerId: string }, business: { kind: "transport" | "service"; id: string }, movementId: string): ClientDestination {
  return { routeId: routes.surplus, params: { ...paramsFor(target, business), movementId } };
}
export function prepaidCarryoversDestination(target: { enterpriseId: string; customerId: string }, business: { kind: "transport" | "service"; id: string }): ClientDestination {
  return { routeId: routes.records, params: paramsFor(target, business) };
}

export function createPrepaidBalancesClientPort(http: FinanceClientRequest) {
  const surplusFor = (mode: "view" | "carry" | "refund"): ClientRoute["load"] => async (request, scope, lifetime) => {
    const selection = selectionFor(request), params = { ...paramsFor(selection, selection.business), movementId: selection.movementId };
    const basis = CustomerPrepaidAssessment.parse(await readFinance(http, `${path(selection)}/surplus`, scope, lifetime,
      { kind: selection.business.kind, businessId: selection.business.id, movementId: selection.movementId }));
    sameFinanceScope(basis, selection);
    if (!sameBusiness(basis.business, selection.business) || basis.movementId !== selection.movementId) throw new ClientError("unavailable");
    const ready = basis.status === "ready" && basis.maximumAmount !== null, canPrepareRefund = ready && basis.refundReady;
    if (mode === "carry" && !ready) throw new ClientError("unavailable");
    const items: ClientItem[] = [{ id: "final", title: "已确认最终费用", detail: basis.finalGross === null ? "来源尚待核实" : `${basis.finalGross} 元` },
      { id: "surplus", title: "当前可处置余款", detail: basis.maximumAmount === null ? "范围不完整，金额待核" : `${basis.maximumAmount} 元`, status: { ready: "可准备", blocked: "尚有未完事项", incomplete: "来源不完整" }[basis.status] },
      { id: "source", title: "原来源更新", detail: basis.sourceUpdatedAt ?? "尚未记录" },
      ...basis.reasons.map((reason, index) => ({ id: `reason-${index}`, title: "本笔未完事项", detail: reason })),
      { id: "movement", title: "核对原款项与当前退款", destination: { routeId: "finance-movement", params: { enterpriseId: selection.enterpriseId, customerId: selection.customerId, id: selection.movementId } } },
      { id: "records", title: "读取本合同已有结转方案", destination: prepaidCarryoversDestination(selection, selection.business) }];
    if (mode !== "carry" && !ready) {
      // 保存草稿会阻止再准备一笔。继续办理应从同一原款项已读到的草稿进入原申请。
      const finance = CustomerBusinessFinanceSchema.parse(await readFinance(http, `${customerPath(selection)}/finance`, scope, lifetime, selection.business));
      sameFinanceScope(finance, selection);
      if (!sameBusiness(finance.business, selection.business)) throw new ClientError("unavailable");
      if (finance.movements.some(movement => movement.id === selection.movementId && sameBusiness(movement.business, selection.business))) {
        for (const draft of finance.refunds.filter(refund => refund.movementId === selection.movementId && refund.state === "draft")) {
          items.push({ id: `draft-${draft.id}`, title: `继续办理退款草稿 · ${draft.amount} 元`, detail: draft.reason,
            destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE,
              params: { enterpriseId: selection.enterpriseId, customerId: selection.customerId, refundId: draft.id } } });
        }
      }
    }
    if (mode === "view" && ready) {
      if (canPrepareRefund) items.push({ id: "refund", title: "按原款项准备退还余款", destination: { routeId: routes.refund, params } });
      else items.push({ id: "refund-pending", title: "原路退还依据尚待核实", detail: "可准备双方确认的结转方案；退还须先补齐原退款依据。" });
      items.push({ id: "proposal", title: "准备双签结转方案", destination: { routeId: routes.proposal, params } });
    } else if (mode !== "view") items.push({ id: "back", title: "返回本笔余款核对", destination: { routeId: routes.surplus, params } });
    return { title: mode === "view" ? "本合同预收余款" : mode === "refund" ? canPrepareRefund ? "准备原路退余款" : "本合同余款退款" : "准备双签结转方案",
      description: mode === "refund" ? canPrepareRefund ? "保存草稿后仍须提交企业审核，以实际退款结果为准。" : "当前不能新建余款退款草稿。已有草稿可继续核对原申请。"
        : "客户与销售财务须确认同一原方案，随后由财务执行；准备和确认不改变银行收款。",
      emptyText: "", items, ...(mode === "view" ? {} : mode === "refund" && !canPrepareRefund ? { availableActionIds: [] } : { actionBasis: JSON.stringify(basis) }) };
  };
  const loadCarryovers: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), business = businessFor(request), params = paramsFor(target, business);
    const offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const page = CustomerPrepaidPage.parse(await readFinance(http, path(target), scope, lifetime, { kind: business.kind, businessId: business.id, offset, limit: 20 }));
    if (page.rows.length !== Math.min(20, Math.max(0, page.total - offset)) || new Set(page.rows.map(row => row.id)).size !== page.rows.length) throw new ClientError("unavailable");
    for (const row of page.rows) { sameFinanceScope(row, target); if (!sameBusiness(row.business, business)) throw new ClientError("unavailable"); }
    return { title: "本合同预收结转方案", description: `当前获权共 ${page.total} 份方案；可用余额请打开原方案读取，不把双方确认当作执行完成。`, emptyText: "当前页没有结转方案。",
      items: [...page.rows.map(row => ({ id: row.id, title: `原方案 ${row.amount} 元`, status: states[row.state], detail: `版本 ${row.revision}；更新 ${row.updatedAt}`,
        destination: { routeId: routes.record, params: { ...target, id: row.id } } })),
      ...(offset ? [{ id: "previous", title: "上一页", destination: { routeId: routes.records, params: { ...params, offset: String(Math.max(0, offset - 20)) } } }] : []),
      ...(offset + page.rows.length < page.total ? [{ id: "next", title: "下一页", destination: { routeId: routes.records, params: { ...params, offset: String(offset + 20) } } }] : []),
      { id: "business", title: "返回原合同账务", destination: { routeId: "finance-business", params } }] };
  };
  const recordFor = (mode: "view" | "confirm" | "cancel"): ClientRoute["load"] => async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const recordPath = `${path(target)}/records/${id}`;
    const [raw, rawHistory] = await Promise.all([readFinance(http, recordPath, scope, lifetime), readFinance(http, `${recordPath}/history`, scope, lifetime)]);
    const view = CustomerPrepaidView.parse(raw), history = CustomerPrepaidHistory.parse(rawHistory), value = view.record;
    sameFinanceScope(value, target);
    if (value.id !== id || history.length !== value.revision || history.some((event, index) => event.revision !== index + 1 || event.record.id !== id
      || event.record.enterpriseId !== target.enterpriseId || event.record.customerId !== target.customerId || event.at !== event.record.updatedAt
      || !sameBusiness(event.record.business, value.business) || event.record.movementId !== value.movementId)
      || JSON.stringify(history.at(-1)?.record) !== JSON.stringify(value)) throw new ClientError("unavailable");
    const balance = view.balance;
    if ((value.state === "carried") !== (balance !== null) || balance && (balance.carryoverId !== id || balance.movementId !== value.movementId || balance.amount !== value.amount)) throw new ClientError("unavailable");
    if (mode !== "view" && (!["proposed", "ready"].includes(value.state) || mode === "confirm" && (value.customerConfirmation !== null || view.sourceChanged !== false))) throw new ClientError("unavailable");
    const items: ClientItem[] = [{ id: "record", title: `原方案 ${value.amount} 元`, status: states[value.state], detail: `版本 ${value.revision}；更新 ${value.updatedAt}` },
      { id: "available", title: "当前可用预收", detail: balance ? `${balance.availableAmount} 元` : "尚未执行结转" },
      { id: "customer", title: "客户本方确认", detail: value.customerConfirmation ? `${value.customerConfirmation.at}；${value.customerConfirmation.evidence}` : "尚未确认" },
      { id: "seller", title: "销售财务确认", detail: value.sellerConfirmation ? `${value.sellerConfirmation.at}；${value.sellerConfirmation.evidence}` : "尚未确认" },
      ...(view.sourceChanged ? [{ id: "changed", title: "原最终义务或资金来源已变化", detail: "旧确认不能直接执行；撤回原方案后重新核对准备，历史仍保留。" }] : []),
      ...value.uses.map(use => ({ id: `use-${use.allocationId}`, title: `后续订单原核销 ${use.amount} 元`, detail: `${use.at}；原费用 ${use.chargeId}`,
        destination: { routeId: "finance-business", params: paramsFor(target, use.business) } })),
      ...history.map(event => ({ id: `history-${event.revision}`, title: `历史版本 ${event.revision} · ${historyActions[event.action]}`, detail: `${event.at}；${event.evidence}` })),
      { id: "movement", title: "核对原银行款项", destination: { routeId: "finance-movement", params: { ...target, id: value.movementId } } },
      { id: "records", title: "返回本合同结转方案", destination: prepaidCarryoversDestination(target, value.business) }];
    if (mode === "view" && ["proposed", "ready"].includes(value.state)) {
      if (!value.customerConfirmation && view.sourceChanged === false) items.push({ id: "confirm", title: "确认本方同一方案", destination: { routeId: routes.confirm, params: { ...target, id } } });
      items.push({ id: "cancel", title: "撤回尚未执行的原方案", destination: { routeId: routes.cancel, params: { ...target, id } } });
    } else if (mode !== "view") items.push({ id: "back", title: "返回原方案核对", destination: { routeId: routes.record, params: { ...target, id } } });
    return { title: mode === "view" ? "原预收结转" : mode === "confirm" ? "确认本方结转方案" : "撤回未执行方案",
      description: "结转和后续核销不新增银行到账；本笔处置不替代原合同票据、争议及其他未完事项检查。", emptyText: "", items,
      ...(mode === "view" ? {} : { actionBasis: JSON.stringify(view) }) };
  };
  const prepareTarget = (reference: ClientOperationReference, refund = false) => {
    const target = financeTarget(reference);
    if (reference.routeId !== (refund ? routes.refund : routes.proposal) || reference.actionId !== (refund ? actions.refund : actions.prepare)
      || target.kind !== "movement" || !target.relatedId || !target.businessKind) throw new ClientError("denied");
    return target;
  };
  const changeTarget = (reference: ClientOperationReference, action: "confirm" | "cancel") => {
    const target = financeTarget(reference);
    if (reference.routeId !== routes[action] || reference.actionId !== actions[action] || target.kind !== "business" || !target.relatedId || !target.businessKind) throw new ClientError("denied");
    return target;
  };
  const projectPrepaid = (raw: unknown, reference: ClientOperationReference, scope: ClientScope, action: "prepare" | "confirm" | "cancel"): ClientOperationResult => {
    const target = action === "prepare" ? prepareTarget(reference) : changeTarget(reference, action), receipt = CustomerPrepaidReceipt.parse(raw), record = receipt.prepaid.record;
    sameFinanceScope(record, target);
    const business = { kind: target.businessKind!, id: action === "prepare" ? target.relatedId! : target.id };
    if (receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || receipt.enterpriseId !== target.enterpriseId
      || receipt.prepaid.action !== action || !sameBusiness(record.business, business)
      || (action === "prepare" ? record.movementId !== target.id || record.state !== "proposed" || record.revision !== 1 : record.id !== target.relatedId)
      || action === "confirm" && (!record.customerConfirmation || !["proposed", "ready"].includes(record.state))
      || action === "cancel" && record.state !== "cancelled") throw new ClientError("unavailable");
    return { status: "recorded", reference, message: action === "prepare" ? "原结转方案已保存；双方仍须各自确认，未执行资金。"
      : action === "confirm" ? "本方确认已追加；销售财务仍须确认同一方案并执行结转。" : "未执行的原方案已撤回；原确认和历史保留，银行收款未变。" };
  };
  const readPrepaidReceipt = (action: "prepare" | "confirm" | "cancel"): ClientAction["readReceipt"] => async (reference, scope, lifetime) => {
    const target = action === "prepare" ? prepareTarget(reference) : changeTarget(reference, action);
    const result = CustomerPrepaidLookup.parse(await readFinance(http, `${path(target)}/operations/${reference.operationKey}`, scope, lifetime));
    return result.status === "recorded" ? projectPrepaid(result.receipt, reference, scope, action) : { status: "unknown", reference };
  };
  const projectRefund = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = prepareTarget(reference, true), receipt = CustomerSettlementReceiptSchema.parse(raw); sameFinanceScope(receipt, target);
    if (receipt.operationId !== reference.operationKey || receipt.kind !== "refund" || receipt.state !== "draft" || receipt.movementId !== target.id
      || receipt.business !== null && !sameBusiness(receipt.business, { kind: target.businessKind!, id: target.relatedId! })) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "原余款退款草稿已保存；仍须提交企业审核和原财务批准，未占执行额度、未执行退还。" };
  };
  const readRefundReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = prepareTarget(reference, true), result = CustomerSettlementReceiptLookupSchema.parse(await readFinance(http,
      `${customerPath(target)}/finance/operations/${reference.operationKey}`, scope, lifetime));
    if (result.status !== "recorded") return { status: "unknown", reference };
    // 原客户退款收据没有合同字段；当前原款项读口继续复权并核目标，不向历史收据补当前金额。
    if (result.receipt.business === null) {
      const movement = CustomerMovementSchema.parse(await readFinance(http, `${customerPath(target)}/finance/movements/${target.id}`, scope, lifetime));
      if (movement.id !== target.id || !sameBusiness(movement.business, { kind: target.businessKind!, id: target.relatedId! })) throw new ClientError("unavailable");
    }
    return projectRefund(result.receipt, reference);
  };
  const readCarryoverReceipt = readPrepaidReceipt("prepare"), readConfirmationReceipt = readPrepaidReceipt("confirm"), readCancellationReceipt = readPrepaidReceipt("cancel");
  const buildSurplus = (request: ClientPageRequest) => {
    const selection = selectionFor(request), basis = observedFinance(request, CustomerPrepaidAssessment); sameFinanceScope(basis, selection);
    if (!sameBusiness(basis.business, selection.business) || basis.movementId !== selection.movementId || basis.status !== "ready") throw new ClientError("unavailable");
    return { selection, basis };
  };
  const change = (action: "confirm" | "cancel", readReceipt: ClientAction["readReceipt"]) => prepareFinance(http, routes[action], actions[action], (request, values, operationId) => {
    const target = financeScope(request), view = observedFinance(request, CustomerPrepaidView), record = view.record; sameFinanceScope(record, target);
    if (record.id !== request.params.id || !["proposed", "ready"].includes(record.state) || action === "confirm" && (record.customerConfirmation || view.sourceChanged !== false)) throw new ClientError("unavailable");
    return { target: { ...target, kind: "business", id: record.business.id, relatedId: record.id, businessKind: record.business.kind }, path: `${path(target)}/${record.id}/${action}`,
      body: PrepaidCommand.parse({ operationId, expectedRevision: record.revision, proposalFingerprint: record.proposalFingerprint, evidence: values.evidence }) };
  }, (raw, reference, scope) => projectPrepaid(raw, reference, scope, action), readReceipt);
  return { routes, actions, loadSurplus: surplusFor("view"), loadProposal: surplusFor("carry"), loadRefund: surplusFor("refund"), loadCarryovers,
    loadRecord: recordFor("view"), loadConfirmation: recordFor("confirm"), loadCancellation: recordFor("cancel"),
    readCarryoverReceipt, readRefundReceipt, readConfirmationReceipt, readCancellationReceipt,
    prepareCarryover: prepareFinance(http, routes.proposal, actions.prepare, (request, values, operationId) => {
      const { selection, basis } = buildSurplus(request);
      return { target: { enterpriseId: selection.enterpriseId, customerId: selection.customerId, kind: "movement", id: selection.movementId, relatedId: selection.business.id, businessKind: selection.business.kind },
        path: path(selection), body: PreparePrepaidCarryover.parse({ ...selection, operationId, amount: moneyInput(values.amount), sourceFingerprint: basis.sourceFingerprint, evidence: values.evidence }) };
    }, (raw, reference, scope) => projectPrepaid(raw, reference, scope, "prepare"), readCarryoverReceipt),
    prepareRefund: prepareFinance(http, routes.refund, actions.refund, (request, values, operationId) => {
      const { selection, basis } = buildSurplus(request); if (!basis.refundReady) throw new ClientError("unavailable");
      return { target: { enterpriseId: selection.enterpriseId, customerId: selection.customerId, kind: "movement", id: selection.movementId, relatedId: selection.business.id, businessKind: selection.business.kind },
        path: `${path(selection)}/refund-drafts`, body: PreparePrepaidRefund.parse({ ...selection, operationId, accountId: basis.accountId,
          amount: moneyInput(values.amount), sourceFingerprint: basis.sourceFingerprint, reason: values.reason, evidence: values.evidence }) };
    }, projectRefund, readRefundReceipt),
    prepareConfirmation: change("confirm", readConfirmationReceipt), prepareCancellation: change("cancel", readCancellationReceipt) };
}
export type PrepaidBalancesClientPort = ReturnType<typeof createPrepaidBalancesClientPort>;
