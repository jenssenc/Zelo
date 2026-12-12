/** 从已核本人账单指向原合同的收款账户；只读取原财务来源。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { customerStatementOrderLines } from "./statement-orders";

const Id = z.string().uuid();
export const TransferParties = z.object({ enterpriseId: Id, customerId: Id });
export const TransferBusiness = z.object({ kind: z.enum(["transport", "service"]), id: Id });
const Account = z.object({ id: Id, revision: z.number().int().positive(), accountName: z.string(), bankName: z.string(), accountNumber: z.string() });
const Finance = z.object({ charges: z.array(z.object({ id: Id, business: TransferBusiness })), accounts: z.array(Account) });
const StatementState = z.object({ state: z.string() });
export type StatementTransferAccount = { id: string; revision: number; accountName: string; bankName: string; suffix: string };
type Port = ReturnType<typeof createSettlementsClientPort>;
export const transferFinancePath = ({ enterpriseId, customerId }: z.infer<typeof TransferParties>) => `/enterprises/${enterpriseId}/customers/${customerId}/finance`;

export async function readOriginalTransferSource<T>(http: OrdersClientRequest, expected: string, read: (port: Port) => Promise<T>, business?: z.infer<typeof TransferBusiness>) {
  let raw: unknown;
  const value = await read(createSettlementsClientPort({ async request(path, input, life) {
    if (path !== expected || input.method !== "get" || business && (input.query?.kind !== business.kind || input.query.id !== business.id)) throw new ClientError("denied");
    raw = await http.request(path, input, life); return raw;
  } }));
  return { value, raw };
}

export async function readCustomerStatementTransferAccounts(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const line = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!line) throw new ClientError("denied");
  const path = transferFinancePath(line), { enterpriseId, customerId, businessKind, businessId } = line;
  const statement = await readOriginalTransferSource(http, `${path}/statements/${request.params.id}`, port => port.statement(request, scope, lifetime));
  lifetime.assertCurrent();
  const current = customerStatementOrderLines(request, statement.value).find(row => row.id === chargeId)?.target;
  if (statement.value.actionBasis !== page.actionBasis || !current || current.enterpriseId !== enterpriseId || current.customerId !== customerId
    || current.businessKind !== businessKind || current.businessId !== businessId) throw new ClientError("stale");
  if (["draft", "superseded"].includes(StatementState.parse(statement.raw).state)) throw new ClientError("unavailable");

  const business = { kind: businessKind, id: businessId };
  const finance = await readOriginalTransferSource(http, path, port => port.business({ params: line, search: "" }, scope, lifetime), business);
  lifetime.assertCurrent();
  const source = Finance.parse(finance.raw), fees = source.charges.filter(row => row.id === chargeId);
  if (fees.length !== 1 || fees[0].business.kind !== businessKind || fees[0].business.id !== businessId) throw new ClientError("stale");
  if (new Set(source.accounts.map(account => account.id)).size !== source.accounts.length) throw new ClientError("unavailable");
  const accounts: StatementTransferAccount[] = source.accounts.flatMap(account => {
    const item = finance.value.items.find(row => row.id === `account-${account.id}`), destination = item?.destination, params = destination?.params;
    if (destination?.routeId !== SETTLEMENT_CLIENT_ROUTES.transfer || params?.accountId !== account.id || params.enterpriseId !== enterpriseId
      || params.customerId !== customerId || params.businessKind !== businessKind || params.businessId !== businessId) return [];
    return [{ id: account.id, revision: account.revision, accountName: account.accountName, bankName: account.bankName, suffix: account.accountNumber.slice(-4) }];
  });
  return { line, accounts };
}

export async function readCustomerStatementTransfer(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, chosen: StatementTransferAccount, scope: ClientScope, lifetime: ClientLifetime) {
  const { line, accounts } = await readCustomerStatementTransferAccounts(http, request, page, chargeId, scope, lifetime);
  const account = accounts.find(candidate => candidate.id === chosen.id && candidate.revision === chosen.revision);
  if (!account || account.accountName !== chosen.accountName || account.bankName !== chosen.bankName || account.suffix !== chosen.suffix) throw new ClientError("stale");
  const params = { ...line, accountId: account.id }, business = { kind: line.businessKind, id: line.businessId };
  const landing = await readOriginalTransferSource(http, transferFinancePath(line), port => port.transfer({ params, search: "" }, scope, lifetime), business);
  lifetime.assertCurrent();
  const accountsAtEntry = Finance.parse(landing.raw).accounts.filter(value => value.id === account.id);
  if (!landing.value.actionBasis || accountsAtEntry.length !== 1 || accountsAtEntry[0].revision !== chosen.revision) throw new ClientError("stale");
  // 只传原合同和收款账户定位；金额、实际付款人、发生时间及凭证由原表单明确提交。
  return { routeId: SETTLEMENT_CLIENT_ROUTES.transfer, params } as const;
}
