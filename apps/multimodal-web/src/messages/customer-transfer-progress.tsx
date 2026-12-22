/** 待核转账凭证沿同一原操作读取该款项；不会将凭证连成付款子项或账单核销。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientDestination, type ClientLifetime, type ClientOperationReference, type ClientPageData,
  type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { SETTLEMENT_CLIENT_ROUTES as routes } from "@rental-os/multimodal-core/client-settlements";
import { customerStatementOrderLines } from "./statement-orders";
import { readCustomerStatementTransfer, readCustomerStatementTransferAccounts, readOriginalTransferSource, transferFinancePath,
  TransferBusiness, TransferParties, type StatementTransferAccount } from "./statement-transfer";

const Id = z.string().uuid(), submitAction = "submit-transfer";
const TransferPage = TransferParties.extend({ businessKind: TransferBusiness.shape.kind, businessId: Id, accountId: Id });
const Target = TransferParties.extend({ kind: z.literal("business"), id: Id, businessKind: TransferBusiness.shape.kind.optional() }).strict();
const OriginalReceipt = z.object({ status: z.literal("recorded"), receipt: TransferParties.extend({ operationId: Id, kind: z.literal("movement"),
  recordId: Id, movementId: Id, business: TransferBusiness, revision: z.number().int().positive(), state: z.literal("pending") }) });
const Movement = z.object({ id: Id, revision: z.number().int().positive(), business: TransferBusiness.nullable(), account: z.object({ id: Id }) });
const local = (id: string) => id.startsWith("multimodal.") ? id.slice("multimodal.".length) : id;

export async function readCustomerSubmittedTransfer(http: OrdersClientRequest, request: ClientPageRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.transfer || reference.actionId !== submitAction)
    throw new ClientError("denied");
  const selected = TransferPage.parse(request.params), { enterpriseId, customerId, businessKind, businessId, accountId } = selected;
  let target: z.infer<typeof Target>;
  try { target = Target.parse(JSON.parse(reference.targetId)); } catch { throw new ClientError("denied"); }
  if (target.enterpriseId !== enterpriseId || target.customerId !== customerId || target.id !== businessId || target.businessKind && target.businessKind !== businessKind)
    throw new ClientError("denied");
  const path = transferFinancePath(selected), operationId = Id.parse(reference.operationKey);
  const original = await readOriginalTransferSource(http, `${path}/operations/${operationId}`,
    port => port.readSettlementReceipt({ ...reference, routeId: routes.transfer }, scope, lifetime));
  lifetime.assertCurrent();
  if (original.value.status === "unknown") return { status: "unknown" } as const;
  if (original.value.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = OriginalReceipt.parse(original.raw), id = receipt.recordId;
  if (receipt.operationId !== operationId || receipt.enterpriseId !== enterpriseId || receipt.customerId !== customerId || receipt.movementId !== id
    || receipt.business.kind !== businessKind || receipt.business.id !== businessId) throw new ClientError("unavailable");
  const params = { enterpriseId, customerId, id };
  const current = await readOriginalTransferSource(http, `${path}/movements/${id}`, port => port.movement({ params, search: "" }, scope, lifetime));
  lifetime.assertCurrent();
  const movement = Movement.parse(current.raw);
  if (movement.id !== id || movement.revision < receipt.revision || movement.account.id !== accountId
    || movement.business?.kind !== businessKind || movement.business.id !== businessId) throw new ClientError("unavailable");
  return { status: "recorded", destination: { routeId: routes.movement, params } } as const;
}

function CustomerTransferProgress({ context, http, mode }: { context: ClientPageSupplementContext; http: OrdersClientRequest; mode: "statement" | "receipt" }) {
  const { view, routeId, generation, request, page, disabled, locale } = context, { session, feedback } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `customer-transfer:${generation}:${mode}`;
  const heading = useId(), field = useId();
  const reference = mode === "receipt" && feedback?.status === "recorded" && feedback.reference.routeId === routeId && feedback.reference.actionId === submitAction
    ? feedback.reference : undefined;
  const [selection, setSelection] = useState<{ page: ClientPageData; owner: string; id: string }>();
  const rows = mode === "statement" ? customerStatementOrderLines(request, page).filter(row => row.target) : [];
  const chargeId = selection?.page === page && selection.owner === owner && rows.some(row => row.id === selection.id) ? selection.id : "";
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; chargeId: string; accounts: StatementTransferAccount[] }>();
  const [issue, setIssue] = useState<{ page: ClientPageData; owner: string; chargeId: string; operationKey?: string; kind: "unknown" | "stale" | "unavailable" }>();
  const [pending, setPending] = useState(false), attempt = useRef<symbol | undefined>(undefined);
  const live = useRef({ page, disabled, chargeId }); live.current = { page, disabled, chargeId };
  const canTransfer = view.runtime.routes.some(route => route.id === `${prefix}${routes.transfer}` && route.actions?.some(action => action.id === submitAction));
  const hasMovement = view.runtime.routes.some(route => route.id === `${prefix}${routes.movement}`);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && live.current.chargeId === chargeId && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner
      && (mode === "statement" || Boolean(reference && now.feedback?.status === "recorded" && now.feedback.reference.routeId === routeId
        && now.feedback.reference.actionId === submitAction && now.feedback.reference.operationKey === reference.operationKey && now.feedback.reference.targetId === reference.targetId));
  };
  useEffect(() => () => { attempt.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read(account?: StatementTransferAccount) {
    if (!scope || !current() || attempt.current || (mode === "statement" && (!chargeId || !canTransfer))) return;
    const running = Symbol(); attempt.current = running; setPending(true); setIssue(undefined);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => attempt.current === running && current();
    const fail = (kind: "unknown" | "stale" | "unavailable") => { if (active()) setIssue({ page, owner, chargeId, operationKey: reference?.operationKey, kind }); };
    const open = (destination: ClientDestination) => {
      const target = `${prefix}${destination.routeId}`;
      view.runtime.find(target);
      // 保留外壳未保存表单的离开确认和目标页准入。
      window.location.hash = clientHash({ ...destination, routeId: target });
    };
    try {
      if (reference) {
        const original = await readCustomerSubmittedTransfer(http, request, reference, scope, life);
        if (original.status === "unknown") fail("unknown");
        else if (active() && hasMovement) open(original.destination);
      } else if (account) {
        const destination = await readCustomerStatementTransfer(http, request, page, chargeId, account, scope, life);
        if (active()) open(destination);
      } else {
        const { accounts } = await readCustomerStatementTransferAccounts(http, request, page, chargeId, scope, life);
        if (active()) setResult({ page, owner, chargeId, accounts });
      }
    } catch (error) {
      if (active() && mode === "statement") setResult(undefined);
      fail(error instanceof ClientError && error.code === "stale" ? "stale" : "unavailable");
    } finally { stop(); if (attempt.current === running) { attempt.current = undefined; setPending(false); } }
  }

  if (!scope) return null;
  const en = locale === "en-US", activeIssue = issue?.page === page && issue.owner === owner && issue.chargeId === chargeId
    && issue.operationKey === reference?.operationKey && current() ? issue.kind : undefined;
  const notice = activeIssue && <p role="status">{activeIssue === "unknown" ? en ? "The original submission is still pending. Read the same operation again."
    : "提交结果仍待核，请继续按同一原号读取。" : activeIssue === "stale" ? en ? "The statement or receipt account changed. Refresh and check again."
      : "账单或收款账户已变化，请刷新后再核对。" : en ? "The original transfer record is unavailable." : "暂时无法核对原转账资料。"}</p>;
  if (mode === "receipt") return <div>
    <p>{en ? "This evidence covers the contract. Finance verifies receipt and allocations separately." : "这份凭证只记录到原合同。实际到账及费用核销由财务分别核实。"}</p>
    {reference && hasMovement && <button type="button" disabled={disabled || pending} onClick={() => void read()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "View the original receipt record" : "查看这次提交的原款项"}
    </button>}{notice}
  </div>;
  if (!rows.length || !canTransfer) return null;
  const accounts = result?.page === page && result.owner === owner && result.chargeId === chargeId && current() ? result.accounts : undefined;
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Submit contract transfer evidence" : "提交原合同转账凭证"}</h2>
    <label htmlFor={field}>{en ? "Statement line" : "选择费用行"}</label>{" "}
    <select id={field} value={chargeId} disabled={disabled || pending} onChange={event => { setSelection({ page, owner, id: event.target.value }); setResult(undefined); setIssue(undefined); }}>
      <option value="">{en ? "Choose a line" : "请选择原费用行"}</option>
      {rows.map(row => <option key={row.id} value={row.id}>{en ? `Line ${row.position}` : `第 ${row.position} 行`} · {row.title}</option>)}
    </select>{" "}
    <button type="button" disabled={!chargeId || disabled || pending} onClick={() => void read()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "Find verified receiving accounts" : "核对原收款账户"}
    </button>
    {accounts && (accounts.length ? <ul className="zc-items">{accounts.map(account => <li key={account.id}><span>
      {account.accountName} · {account.bankName}{account.suffix ? ` · ••••${account.suffix}` : ""}
    </span><button type="button" disabled={disabled || pending} onClick={() => void read(account)}>
      {en ? "Open original evidence form" : "进入原凭证表单"}
    </button></li>)}</ul> : <p role="status">{en ? "No verified receiving account is available." : "未找到该合同当前已核实的收款账户。"}</p>)}
    {notice}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerTransferProgressSlots(http: OrdersClientRequest, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), route = local(context.routeId);
    if (route === routes.statement || route === routes.transfer) return <>{existing}
      <CustomerTransferProgress context={context} http={http} mode={route === routes.statement ? "statement" : "receipt"} />
    </>;
    // 原付款明细已经按人工子项提供入口；沿用它的原销售企业、合同与收款账户。
    return existing;
  };
}
