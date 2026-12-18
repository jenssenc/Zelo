/** 客服对象选择只读原MM02关系、MM05订单与MM08本人对账单；候选不授权，提交仍由原客服事务逐对象核验。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import type { CustomerProfileRepository } from "../../customer-profile/ports";
import { CustomerOrderDocument, CustomerOrdersPage } from "../../orders/projections";
import type { MultimodalOrdersService } from "../../orders/service";
import type { SettlementCustomerService } from "../../settlements/customer";
import { CustomerBusinessFinanceSchema, CustomerStatementSchema } from "../../settlements/customer-contracts";
import type { CommunicationContext } from "../ports";
import type { CustomerSuggestionRewards, CustomerSuggestionRewardScope } from "../../benefits/customer-rewards/contracts";
import { CustomerSubject, CustomerSubjectQuery, CustomerSupportSubject } from "./contracts";
import type { z } from "zod";

export interface CustomerCommunicationSources {
  /** 使用根已有customerSuggestionRewards.getIn及同一store/access，不另起权益或客服事务。 */
  suggestionRewardsIn?(context: CommunicationContext, target: CustomerSuggestionRewardScope): Promise<CustomerSuggestionRewards>;
  /** 绑定同一个原CommunicationExecution的Native事务；仅返回原关系候选。 */
  organizationsIn?(context: CommunicationContext): Promise<Array<{ enterpriseId: string; customerId: string }>>;
  businesses?(principal: CorePrincipal, query: z.infer<typeof CustomerSubjectQuery>): Promise<{ rows: z.infer<typeof CustomerSubject>[]; total: number }>;
  statements?(principal: CorePrincipal, query: z.infer<typeof CustomerSubjectQuery>): Promise<{ rows: z.infer<typeof CustomerSubject>[]; total: number }>;
  business?(principal: CorePrincipal, reference: Extract<CustomerSupportSubject, { kind: "business" }>): Promise<z.infer<typeof CustomerSubject>>;
}

const statementStates: Record<string, string> = { sent: "待确认", confirmed: "已确认", disputed: "争议中", superseded: "已替代" };

/** 候选复用已有MM02关系查询；传入同一store的原资料仓储，不要求读取地址或创建地址簿。 */
export async function customerSupportOrganizationsIn(repository: Pick<CustomerProfileRepository, "customerBookCandidates">, context: CommunicationContext) {
  if (context.principal.audience !== "client" || context.principal.tenantId !== context.access.tenantId
    || context.principal.subjectId !== context.access.userId) throw new MultimodalError("denied", "只能读取本人客户关系");
  const rows = await repository.customerBookCandidates(context.access.userId, "client", false);
  return rows.map(row => CustomerSupportSubject.options[1].parse(row));
}

export function createCustomerCommunicationSources(orders: Pick<MultimodalOrdersService, "page" | "get">,
  organizationsIn?: NonNullable<CustomerCommunicationSources["organizationsIn"]>,
  settlements?: Pick<SettlementCustomerService, "businessFinance" | "getStatement">): CustomerCommunicationSources {
  const project = (principal: CorePrincipal, input: unknown) => {
    const record = CustomerOrderDocument.parse(input);
    if (principal.audience !== "client" || record.kind !== "order" || record.value.tenantId !== principal.tenantId
      || record.value.customerUserId !== principal.subjectId) throw new MultimodalError("denied", "业务对象不属于当前客户");
    const value = record.value;
    return CustomerSubject.parse({ reference: { kind: "business", enterpriseId: value.enterpriseId, customerId: value.customerId,
      source: { kind: value.kind === "service" ? "service" : "order", id: value.id } },
      label: `${value.internalNumber} · ${value.kind === "service" ? "服务" : "运输订单"}`, revision: String(value.revision) });
  };
  const projectStatement = (principal: CorePrincipal, input: unknown) => {
    if (principal.audience !== "client") throw new MultimodalError("denied", "只能读取本人对账单");
    const value = CustomerStatementSchema.parse(input);
    return CustomerSubject.parse({
      reference: { kind: "business", enterpriseId: value.enterpriseId, customerId: value.customerId,
        source: { kind: "statement", id: value.id } },
      label: `对账单 · ${value.sellerName} · ${value.currency} ${value.amount} · ${statementStates[value.state] ?? value.state}`,
      revision: String(value.revision)
    });
  };
  return { organizationsIn,
    async businesses(principal, query) {
      const page = CustomerOrdersPage.parse(await orders.page(principal, { kind: "order", offset: query.offset, limit: query.limit, search: query.search }, "customer"));
      return { rows: page.rows.map(row => project(principal, row)), total: page.total };
    },
    ...(settlements ? {
      async statements(principal, query) {
        const collected = new Map<string, { subject: z.infer<typeof CustomerSubject>; updatedAt: string }>();
        let offset = 0;
        for (;;) {
          const page = CustomerOrdersPage.parse(await orders.page(principal, { kind: "order", offset, limit: 100 }, "customer"));
          for (const row of page.rows) {
            if (row.kind !== "order" || row.value.tenantId !== principal.tenantId || row.value.customerUserId !== principal.subjectId) continue;
            try {
              const finance = CustomerBusinessFinanceSchema.parse(await settlements.businessFinance(
                principal, row.value.enterpriseId, row.value.customerId,
                { kind: row.value.kind === "service" ? "service" : "transport", id: row.value.id }));
              for (const statement of finance.statements) {
                if (collected.has(statement.id)) continue;
                const subject = projectStatement(principal, statement);
                if (query.search && !subject.label.includes(query.search) && !statement.id.includes(query.search)) continue;
                collected.set(statement.id, { subject, updatedAt: statement.sourceUpdatedAt ?? "" });
              }
            } catch (error) {
              if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error;
            }
          }
          offset += page.rows.length;
          if (!page.rows.length || offset >= page.total || offset >= 500) break;
        }
        const rows = [...collected.values()]
          .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
          .map(item => item.subject);
        return { rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length };
      }
    } : {}),
    async business(principal, reference) {
      const parsed = CustomerSupportSubject.parse(reference);
      if (parsed.kind !== "business") throw new MultimodalError("denied", "所选客服对象不是业务引用");
      if (parsed.source.kind === "statement") {
        if (!settlements) throw new MultimodalError("state_conflict", "原客户对账单选择接点尚未接入");
        const value = projectStatement(principal, await settlements.getStatement(principal, parsed.enterpriseId, parsed.customerId, parsed.source.id));
        if (JSON.stringify(value.reference) !== JSON.stringify(parsed))
          throw new MultimodalError("denied", "所选客服对账单与原账务关系不符");
        return value;
      }
      const value = project(principal, await orders.get(principal, "order", parsed.source.id, "customer"));
      if (JSON.stringify(value.reference) !== JSON.stringify(parsed))
        throw new MultimodalError("denied", "所选客服对象与原订单关系不符");
      return value;
    }
  };
}
