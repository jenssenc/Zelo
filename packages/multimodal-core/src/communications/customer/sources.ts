/** 客服对象选择只读原MM02关系与MM05订单；候选不授权，提交仍由原客服事务逐对象核验。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import type { CustomerProfileRepository } from "../../customer-profile/ports";
import { CustomerOrderDocument, CustomerOrdersPage } from "../../orders/projections";
import type { MultimodalOrdersService } from "../../orders/service";
import type { CommunicationContext } from "../ports";
import { CustomerSubject, CustomerSubjectQuery, CustomerSupportSubject } from "./contracts";
import type { z } from "zod";

export interface CustomerCommunicationSources {
  /** 绑定同一个原CommunicationExecution的Native事务；仅返回原关系候选。 */
  organizationsIn?(context: CommunicationContext): Promise<Array<{ enterpriseId: string; customerId: string }>>;
  businesses?(principal: CorePrincipal, query: z.infer<typeof CustomerSubjectQuery>): Promise<{ rows: z.infer<typeof CustomerSubject>[]; total: number }>;
  business?(principal: CorePrincipal, reference: Extract<CustomerSupportSubject, { kind: "business" }>): Promise<z.infer<typeof CustomerSubject>>;
}

/** 候选复用已有MM02关系查询；传入同一store的原资料仓储，不要求读取地址或创建地址簿。 */
export async function customerSupportOrganizationsIn(repository: Pick<CustomerProfileRepository, "customerBookCandidates">, context: CommunicationContext) {
  if (context.principal.audience !== "client" || context.principal.tenantId !== context.access.tenantId
    || context.principal.subjectId !== context.access.userId) throw new MultimodalError("denied", "只能读取本人客户关系");
  const rows = await repository.customerBookCandidates(context.access.userId, "client", false);
  return rows.map(row => CustomerSupportSubject.options[1].parse(row));
}

export function createCustomerCommunicationSources(orders: Pick<MultimodalOrdersService, "page" | "get">,
  organizationsIn?: NonNullable<CustomerCommunicationSources["organizationsIn"]>): CustomerCommunicationSources {
  const project = (principal: CorePrincipal, input: unknown) => {
    const record = CustomerOrderDocument.parse(input);
    if (principal.audience !== "client" || record.kind !== "order" || record.value.tenantId !== principal.tenantId
      || record.value.customerUserId !== principal.subjectId) throw new MultimodalError("denied", "业务对象不属于当前客户");
    const value = record.value;
    return CustomerSubject.parse({ reference: { kind: "business", enterpriseId: value.enterpriseId, customerId: value.customerId,
      source: { kind: value.kind === "service" ? "service" : "order", id: value.id } },
      label: `${value.internalNumber} · ${value.kind === "service" ? "服务" : "运输订单"}`, revision: String(value.revision) });
  };
  return { organizationsIn,
    async businesses(principal, query) {
      const page = CustomerOrdersPage.parse(await orders.page(principal, { kind: "order", offset: query.offset, limit: query.limit, search: query.search }, "customer"));
      return { rows: page.rows.map(row => project(principal, row)), total: page.total };
    },
    async business(principal, reference) {
      const value = project(principal, await orders.get(principal, "order", reference.source.id, "customer"));
      if (JSON.stringify(value.reference) !== JSON.stringify(CustomerSupportSubject.parse(reference)))
        throw new MultimodalError("denied", "所选客服对象与原订单关系不符");
      return value;
    }
  };
}
