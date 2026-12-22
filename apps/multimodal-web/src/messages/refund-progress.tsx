/** 从本人原操作取退款申请；原申请与该退款当前资金状态分别读取。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientOperationReference, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createRefundApplicationsClientPort, REFUND_APPLICATION_CLIENT_ROUTE as submitRoute, REFUND_APPLICATION_DETAIL_ROUTE as detailRoute } from "@rental-os/multimodal-core/client-refund-applications";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES as settlementRoutes } from "@rental-os/multimodal-core/client-settlements";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const Target = Parties.extend({ kind: z.literal("movement"), id: Id, relatedId: Id }).strict();
const DraftTarget = Target.omit({ relatedId: true });
const SavedDraft = z.object({ status: z.literal("recorded"), receipt: Parties.extend({ operationId: Id, kind: z.literal("refund"),
  recordId: Id, movementId: Id, revision: z.number().int().positive(), state: z.literal("draft"), sourceUpdatedAt: z.string().datetime().nullable() }) });
const DraftBasis = Parties.extend({ refundId: Id, movementId: Id, expectedRevision: z.number().int().positive(), sourceUpdatedAt: z.string().datetime() });
const Application = Parties.extend({ id: Id, movementId: Id, refundId: Id });
const OriginalReceipt = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), application: Application }) });
const Business = z.object({ kind: z.enum(["transport", "service"]), id: Id });
const Movement = z.object({ id: Id, state: z.string(), business: Business.nullable() });
const Refund = z.object({ id: Id, movementId: Id, amount: z.string(), resultAt: z.string().datetime().nullable(),
  state: z.enum(["draft", "reserved", "unknown", "succeeded", "failed", "cancelled"]) });
const submitAction = "submit-refund-application";
const draftAction = "create-refund-draft";
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
const financePath = ({ enterpriseId, customerId }: z.infer<typeof Parties>) => `/enterprises/${enterpriseId}/customers/${customerId}/finance`;
const matches = (app: z.infer<typeof Application>, target: z.infer<typeof Target>) => app.enterpriseId === target.enterpriseId
  && app.customerId === target.customerId && app.movementId === target.id && app.refundId === target.relatedId;

/** 草稿保存后只回读原号及该草稿的当前材料，申请提交仍由原准备页办理。 */
export async function readCustomerSavedRefundDraft(http: OrdersClientRequest, request: ClientPageRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== settlementRoutes.refund
    || reference.actionId !== draftAction) throw new ClientError("denied");
  let target: z.infer<typeof DraftTarget>;
  try { target = DraftTarget.parse(JSON.parse(reference.targetId)); } catch { throw new ClientError("denied"); }
  const { enterpriseId, customerId, id: movementId } = target, operationId = Id.parse(reference.operationKey);
  if (enterpriseId !== request.params.enterpriseId || customerId !== request.params.customerId || movementId !== request.params.id) throw new ClientError("denied");
  const path = `${financePath(target)}/operations/${operationId}`;
  let raw: unknown;
  const outcome = await createSettlementsClientPort({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }).readSettlementReceipt({ ...reference, routeId: settlementRoutes.refund }, scope, lifetime);
  lifetime.assertCurrent();
  if (outcome.status === "unknown") return { status: "unknown" } as const;
  if (outcome.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = SavedDraft.parse(raw);
  if (receipt.operationId !== operationId || receipt.enterpriseId !== enterpriseId || receipt.customerId !== customerId || receipt.movementId !== movementId)
    throw new ClientError("denied");
  const params = { enterpriseId, customerId, refundId: receipt.recordId, mode: "submit" };
  const current = await createRefundApplicationsClientPort(http).load({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const basis = DraftBasis.parse(JSON.parse(current.actionBasis ?? "null"));
  if (basis.enterpriseId !== enterpriseId || basis.customerId !== customerId || basis.refundId !== receipt.recordId || basis.movementId !== movementId
    || basis.expectedRevision !== receipt.revision || receipt.sourceUpdatedAt !== null && basis.sourceUpdatedAt !== receipt.sourceUpdatedAt)
    throw new ClientError("stale");
  return { status: "recorded", params } as const;
}

export async function readCustomerSubmittedRefundApplication(http: OrdersClientRequest, request: ClientPageRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== submitRoute || reference.actionId !== submitAction)
    throw new ClientError("denied");
  let target: z.infer<typeof Target>;
  try { target = Target.parse(JSON.parse(reference.targetId)); } catch { throw new ClientError("denied"); }
  const { enterpriseId, customerId, relatedId } = target, operationId = Id.parse(reference.operationKey);
  if (enterpriseId !== request.params.enterpriseId || customerId !== request.params.customerId || relatedId !== request.params.refundId) throw new ClientError("denied");
  const path = `${financePath(target)}/refund-applications/operations/${operationId}`;
  let raw: unknown;
  const outcome = await createRefundApplicationsClientPort({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }).readReceipt({ ...reference, routeId: submitRoute }, scope, lifetime);
  lifetime.assertCurrent();
  if (outcome.status === "unknown") return { status: "unknown" } as const;
  if (outcome.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = OriginalReceipt.parse(raw);
  if (receipt.tenantId !== scope.principal.tenantId || receipt.operationId !== operationId || !matches(receipt.application, target)) throw new ClientError("denied");
  const params = { enterpriseId, customerId, id: receipt.application.id };
  const current = await createRefundApplicationsClientPort(http).loadApplication({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const app = Application.parse(JSON.parse(current.actionBasis ?? "null"));
  if (app.id !== params.id || !matches(app, target)) throw new ClientError("stale");
  return { status: "recorded", params } as const;
}

export async function readCustomerRefundApplicationOutcome(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const { enterpriseId, customerId } = Parties.parse(request.params), id = Id.parse(request.params.id);
  const current = await createRefundApplicationsClientPort(http).loadApplication(request, scope, lifetime);
  lifetime.assertCurrent();
  if (current.actionBasis !== page.actionBasis) throw new ClientError("stale");
  const app = Application.parse(JSON.parse(current.actionBasis ?? "null"));
  if (app.id !== id || app.enterpriseId !== enterpriseId || app.customerId !== customerId) throw new ClientError("denied");

  const root = financePath(app), movementPath = `${root}/movements/${app.movementId}`;
  let rawMovement: unknown;
  await createSettlementsClientPort({ async request(route, input, life) {
    if (route !== movementPath || input.method !== "get") throw new ClientError("denied");
    rawMovement = await http.request(route, input, life); return rawMovement;
  } }).movement({ params: { enterpriseId, customerId, id: app.movementId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const movement = Movement.parse(rawMovement);
  if (movement.id !== app.movementId || movement.state !== "confirmed" || !movement.business) return { status: "missing_source" } as const;

  let raw: unknown;
  const { kind: businessKind, id: businessId } = movement.business;
  await createSettlementsClientPort({ async request(route, input, life) {
    if (route !== root || input.method !== "get" || input.query?.kind !== businessKind || input.query.id !== businessId) throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }).business({ params: { enterpriseId, customerId, businessKind, businessId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const refunds = z.object({ refunds: z.array(Refund) }).parse(raw).refunds.filter(refund => refund.id === app.refundId);
  if (!refunds.length) return { status: "missing_result" } as const;
  if (refunds.length !== 1 || refunds[0].movementId !== app.movementId) throw new ClientError("unavailable");
  return { status: "found", refund: refunds[0] } as const;
}

type Outcome = Awaited<ReturnType<typeof readCustomerRefundApplicationOutcome>>;
const moneyStates = { draft: ["原退款仍为草稿", "Original refund remains a draft"], reserved: ["已占用待退款", "Reserved, pending refund"],
  unknown: ["原退款结果待核", "Original refund outcome pending"], succeeded: ["原退款已核实", "Refund confirmed"],
  failed: ["原退款确定失败", "Refund failed"], cancelled: ["原退款已取消", "Refund cancelled"] } as const;

function CustomerRefundProgress({ context, http, mode }: { context: ClientPageSupplementContext; http: OrdersClientRequest; mode: "draft" | "receipt" | "outcome" }) {
  const { view, routeId, generation, request, page, disabled, locale } = context, { session, feedback } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", slot = `customer-refund-progress:${generation}:${mode}`;
  const actionId = mode === "draft" ? draftAction : submitAction;
  const reference = mode !== "outcome" && feedback?.status === "recorded" && feedback.reference.routeId === routeId
    && feedback.reference.actionId === actionId ? feedback.reference : undefined;
  const appRoute = `${routeId.startsWith("multimodal.") ? "multimodal." : ""}${mode === "draft" ? submitRoute : detailRoute}`;
  const registered = view.runtime.routes.some(route => route.id === appRoute);
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined), [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; operationId?: string; output: Outcome | "unknown" | "unavailable" }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner
      && (mode === "outcome" || Boolean(reference && now.feedback?.status === "recorded" && now.feedback.reference.routeId === routeId
        && now.feedback.reference.coreId === reference.coreId && now.feedback.reference.actionId === actionId
        && now.feedback.reference.operationKey === reference.operationKey && now.feedback.reference.targetId === reference.targetId));
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read() {
    if (!scope || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setPending(true); setResult(undefined);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const still = () => running.current === attempt && current();
    const record = (output: Outcome | "unknown" | "unavailable") => { if (still()) setResult({ page, owner, operationId: reference?.operationKey, output }); };
    try {
      if (reference) {
        const resolution = await (mode === "draft" ? readCustomerSavedRefundDraft : readCustomerSubmittedRefundApplication)(http, request, reference, scope, life);
        if (resolution.status === "unknown") record("unknown");
        else if (still()) {
          view.runtime.find(appRoute);
          window.location.hash = clientHash({ routeId: appRoute, params: resolution.params });
        }
      } else record(await readCustomerRefundApplicationOutcome(http, request, page, scope, life));
    } catch { record("unavailable"); }
    finally { stop(); if (running.current === attempt) { running.current = undefined; setPending(false); } }
  }
  if (!scope || (mode !== "outcome" && (!reference || !registered)) || (mode === "outcome" && !page.actionBasis)) return null;
  const en = locale === "en-US";
  const output = result?.page === page && result.owner === owner && result.operationId === reference?.operationKey && current() ? result.output : undefined;
  const refund = typeof output === "object" && output.status === "found" ? output.refund : undefined;
  return <div><button type="button" disabled={disabled || pending} onClick={() => void read()}>
    {pending ? en ? "Checking…" : "正在核对…" : mode === "draft" ? en ? "Review this draft for a refund application" : "核对草稿并准备退款申请"
      : mode === "receipt" ? en ? "View this refund application" : "查看这次退款申请"
      : en ? "Check the current refund result" : "核对本笔退款的当前资金结果"}
  </button>
  {output && <p role="status">{output === "unknown" ? en ? "The original operation is still pending." : "原操作结果仍待核，只能按原号读取。"
    : output === "unavailable" ? en ? "The original record is unavailable. Refresh or try again." : "暂时无法核对原记录，请刷新或重试。"
    : refund ? <>{refund.state === "succeeded" && !refund.resultAt ? en ? "Refund result time unavailable" : "原退款结果时间待核" : moneyStates[refund.state][en ? 1 : 0]}
        {` · ${refund.amount} ${en ? "CNY" : "元"}`}{refund.resultAt ? ` · ${refund.resultAt}` : ""}</>
      : output.status === "missing_source" ? en ? "The original receipt has no verified business source for this lookup." : "原款项缺少可用于核对本笔退款的当前业务来源。"
        : en ? "No readable result was found for this refund." : "未读到这笔退款的当前结果；申请进度不表示资金已退。"}</p>}
  </div>;
}

export function renderCustomerRefundProgress(context: ClientPageSupplementContext, http: OrdersClientRequest) {
  const route = local(context.routeId);
  if (route === settlementRoutes.refund) return <CustomerRefundProgress context={context} http={http} mode="draft" />;
  if (route === submitRoute) return <CustomerRefundProgress context={context} http={http} mode="receipt" />;
  if (route === detailRoute) return <CustomerRefundProgress context={context} http={http} mode="outcome" />;
  return undefined;
}
