/** 议价沿原客户与营运受众和订单权限挂载，原收据只读。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { CustomerQuoteNegotiationPage, EnterpriseQuoteNegotiationDetail, EnterpriseQuoteNegotiationPage, QuoteNegotiationLookup,
  QuoteNegotiationQuery, QuoteNegotiationReceipt, RecordQuoteNegotiationReply, RequestQuoteNegotiation } from "./contracts";

const client = { audience: "client", permission: "orders:self", purpose: "business", startsNewBusiness: false } as const;
const operator = { audience: "operator", permission: "orders:read", purpose: "business", startsNewBusiness: false } as const;
const quote = z.object({ quoteId: Id }).strict(), enterprise = z.object({ enterpriseId: Id }).strict(), scoped = enterprise.extend({ negotiationId: Id });
const customerPath = "my/transport/quotes/:quoteId/negotiations", enterprisePath = "enterprises/:enterpriseId/quote-negotiations";
export const QUOTE_NEGOTIATION_HTTP = {
  customerQuoteNegotiations: { ...client, method: "GET", path: customerPath, params: quote, query: QuoteNegotiationQuery,
    response: CustomerQuoteNegotiationPage, summary: "读取本人正式报价的议价往来" },
  requestQuoteNegotiation: { ...client, startsNewBusiness: true, method: "POST", path: customerPath, params: quote, body: RequestQuoteNegotiation,
    response: QuoteNegotiationReceipt, summary: "就准确正式报价版本提交本人议价诉求" },
  customerQuoteNegotiationReceipt: { ...client, purpose: "original_receipt", method: "GET", path: `${customerPath}/operations/:operationId`,
    params: quote.extend({ operationId: Id }), response: QuoteNegotiationLookup, summary: "按原号核对本人报价议价" },
  enterpriseQuoteNegotiations: { ...operator, method: "GET", path: enterprisePath, params: enterprise, query: QuoteNegotiationQuery,
    response: EnterpriseQuoteNegotiationPage, summary: "读取当前企业的正式报价议价" },
  enterpriseQuoteNegotiation: { ...operator, method: "GET", path: `${enterprisePath}/:negotiationId`, params: scoped,
    response: EnterpriseQuoteNegotiationDetail, summary: "读取本企业原报价、议价及可关联修订" },
  respondQuoteNegotiation: { ...operator, permission: "orders:manage", method: "POST", path: `${enterprisePath}/:negotiationId/respond`,
    params: scoped, body: RecordQuoteNegotiationReply, response: QuoteNegotiationReceipt, summary: "保存销售答复和已核对的报价草稿引用" },
  enterpriseQuoteNegotiationReceipt: { ...operator, purpose: "original_receipt", method: "GET", path: `${enterprisePath}/:negotiationId/operations/:operationId`,
    params: scoped.extend({ operationId: Id }), response: QuoteNegotiationLookup, summary: "按原号核对本人销售答复" },
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

const textInteger = z.string().max(7).regex(/^\d+$/u).transform(Number);
const httpQuery = z.object({ offset: textInteger.optional(), limit: textInteger.optional() }).strict();
export function parseQuoteNegotiationQuery(input: unknown) { return QuoteNegotiationQuery.parse(httpQuery.parse(input)); }
