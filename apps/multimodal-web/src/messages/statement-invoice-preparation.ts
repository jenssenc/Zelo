/** 从本人账单中复核原费用，开票额度和申请表单仍由原票据客户端处理。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { INVOICE_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-invoices";
import { createSettlementsClientPort } from "@rental-os/multimodal-core/client-settlements";
import { createCustomerBusinessPorts } from "../client-business";
import { customerStatementOrderLines } from "./statement-orders";

const StatementState = z.object({ state: z.enum(["draft", "pending", "disputed", "confirmed", "superseded"]) });

export async function readCurrentStatementInvoiceLine(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const target = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!target) throw new ClientError("denied");
  const { enterpriseId, customerId, businessKind, businessId } = target;
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/finance/statements/${request.params.id}`;
  let raw: unknown;
  const fresh = await createSettlementsClientPort({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }).statement(request, scope, lifetime);
  lifetime.assertCurrent();
  const current = customerStatementOrderLines(request, fresh).find(row => row.id === chargeId)?.target;
  if (fresh.actionBasis !== page.actionBasis || !current || current.enterpriseId !== enterpriseId || current.customerId !== customerId
    || current.businessKind !== businessKind || current.businessId !== businessId) throw new ClientError("stale");
  return { target, statementState: StatementState.parse(raw).state };
}

export async function readCustomerStatementInvoicePreparation(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<ClientDestination> {
  const { target, statementState } = await readCurrentStatementInvoiceLine(http, request, page, chargeId, scope, lifetime);
  if (statementState === "draft" || statementState === "superseded") throw new ClientError("unavailable");
  const { enterpriseId, customerId, businessKind, businessId } = target, params = { ...target, chargeId };
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/invoices/options`;
  const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get" || input.query?.kind !== businessKind || input.query.id !== businessId) throw new ClientError("denied");
    return http.request(route, input, life);
  } });
  const original = await invoices.submit({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const rows = original.items.filter(item => item.id === chargeId), choice = rows[0]?.destination;
  // 正式准备页只在该费用当前可申请时提供动作依据；合同余额和账单金额不能替代开票额度。
  if (!original.actionBasis || rows.length !== 1 || choice?.routeId !== INVOICE_CLIENT_ROUTES.submit || choice.params?.chargeId !== chargeId
    || choice.params.enterpriseId !== enterpriseId || choice.params.customerId !== customerId || choice.params.businessKind !== businessKind
    || choice.params.businessId !== businessId) throw new ClientError("unavailable");
  return { routeId: INVOICE_CLIENT_ROUTES.submit, params };
}
