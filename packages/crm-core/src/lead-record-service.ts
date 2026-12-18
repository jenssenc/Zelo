/** 客户读取明确交接的活动快照；原活动和附件入口的源授权不由本服务改写。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmLeadRecordHistoryPageSchema, CrmLeadRecordQuerySchema } from "./lead-record-contracts";
import { readCrmLeadRecordTransfers } from "./lead-record-postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";

export class CrmLeadRecordHistoryService<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>;
    authorize(tx: Tx, principal: CorePrincipal): Promise<{ tenantId: string; userId: string; revalidate(): Promise<void> }> }) {}
  list(principal: CorePrincipal, customerId: string, input: unknown) {
    CrmIdSchema.parse(customerId); const query = CrmLeadRecordQuerySchema.parse(input);
    if (principal.audience !== "operator" || query.kind !== "activity") throw new CrmError("denied", "活动交接读取用途不一致");
    return this.input.database.$transaction(async tx => {
      const lease = await this.input.authorize(tx, principal);
      if (lease.tenantId !== principal.tenantId || lease.userId !== principal.subjectId) throw new CrmError("denied", "当前记录读取主体不一致");
      const customer = await new PostgresCrmCustomerRepository(tx, lease.tenantId, async () => { throw Error("History cannot write customers"); })
        .customer(customerId, lease.userId);
      if (!customer) throw new CrmError("not_found", "客户不在当前本人范围");
      const result = await readCrmLeadRecordTransfers(tx, lease.tenantId, customerId, query);
      await lease.revalidate();
      return CrmLeadRecordHistoryPageSchema.parse(result);
    }, { isolationLevel: "ReadCommitted" });
  }
}
