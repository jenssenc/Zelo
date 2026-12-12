/** 仅凭原开票收据和当前申请读权打开同一申请。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientOperationReference, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { INVOICE_CLIENT_ROUTES as routes } from "@rental-os/multimodal-core/client-invoices";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { createCustomerBusinessPorts } from "../client-business";
import { withCustomerInvoiceOriginSlot } from "./invoice-origins";
import { InvoicePreparationStatements } from "./invoice-preparation-statements";

const Id = z.string().uuid();
const Parties = z.object({ enterpriseId: Id, customerId: Id });
const InvoiceCharge = Parties.extend({ kind: z.literal("invoice-charge"), id: Id }).strict();
const RecordedSubmission = z.object({ status: z.literal("recorded"), receipt: Parties.extend({ operationId: Id, kind: z.literal("request"),
  state: z.literal("submitted"), bookId: z.null(), recordId: Id, chargeIds: z.array(Id) }) });
const local = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;

export async function readCustomerSubmittedInvoice(http: OrdersClientRequest, request: ClientPageRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.submit
    || reference.actionId !== "submit-invoice") throw new ClientError("denied");
  let target: z.infer<typeof InvoiceCharge>;
  try { target = InvoiceCharge.parse(JSON.parse(reference.targetId)); } catch { throw new ClientError("denied"); }
  const operationId = Id.parse(reference.operationKey), { enterpriseId, customerId } = target;
  if (enterpriseId !== request.params.enterpriseId || customerId !== request.params.customerId || target.id !== request.params.chargeId)
    throw new ClientError("denied");
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/invoices/operations/${operationId}`;
  let raw: unknown;
  const result = await createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }).invoices.readReceipt({ ...reference, routeId: routes.submit }, scope, lifetime);
  lifetime.assertCurrent();
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = RecordedSubmission.parse(raw);
  if (receipt.operationId !== operationId || receipt.enterpriseId !== enterpriseId || receipt.customerId !== customerId || !receipt.chargeIds.includes(target.id))
    throw new ClientError("unavailable");
  const params = { enterpriseId, customerId, id: receipt.recordId };
  await createCustomerBusinessPorts(http).invoices.request({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  return params;
}

function CustomerInvoiceSubmissionResult({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, locale, disabled } = context;
  const { session, feedback } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "";
  const reference = feedback?.status === "recorded" && feedback.reference.routeId === routeId && feedback.reference.actionId === "submit-invoice" ? feedback.reference : undefined;
  const key = JSON.stringify([owner, generation, routeId, request.params, reference?.operationKey, reference?.targetId]);
  const live = useRef({ key, page, disabled }); live.current = { key, page, disabled };
  const [result, setResult] = useState<{ key: string; page: typeof page; params?: Awaited<ReturnType<typeof readCustomerSubmittedInvoice>> }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.key === key && live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner && now.feedback?.status === "recorded"
      && now.feedback.reference.routeId === routeId && now.feedback.reference.actionId === "submit-invoice"
      && now.feedback.reference.operationKey === reference?.operationKey && now.feedback.reference.targetId === reference?.targetId;
  };
  const targetRoute = routeId.startsWith("multimodal.") ? `multimodal.${routes.request}` : routes.request;
  const registered = view.runtime.routes.some(route => route.id === targetRoute);
  useEffect(() => {
    if (!scope || !reference || !current() || !registered) return;
    let active = true;
    const slot = `invoice-submission-result:${generation}`;
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    void readCustomerSubmittedInvoice(http, request, reference, scope, life).then(params => {
      if (active && current()) setResult({ key, page, params });
    }).catch(() => { if (active && current()) setResult({ key, page }); }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [key, page, disabled, registered, view, http]);
  if (!reference || !registered || !current()) return null;
  const en = locale === "en-US", observed = result?.key === key && result.page === page ? result : undefined, params = observed?.params;
  return params ? <p><a href={clientHash({ routeId: targetRoute, params })} onClick={event => { if (!current()) event.preventDefault(); }}>
    {en ? "View this invoice request" : "查看这次开票申请"}
  </a></p> : <p role="status">{observed
    ? en ? "This invoice request is unavailable." : "暂时无法打开这次开票申请。"
    : en ? "Checking the recorded request…" : "正在核对这次开票申请…"}</p>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
/** 合并票据进度和账单回查，原文件与其他页面的槽继续沿宿主渲染。 */
export function withCustomerInvoiceProgressSlots(http: OrdersClientRequest, previous: Supplement): Supplement {
  const renderOrigins = withCustomerInvoiceOriginSlot(http, previous);
  return context => {
    const existing = renderOrigins(context);
    return local(context.routeId) === routes.submit ? <>{existing}<CustomerInvoiceSubmissionResult context={context} http={http} />
      <InvoicePreparationStatements context={context} http={http} /></> : existing;
  };
}
