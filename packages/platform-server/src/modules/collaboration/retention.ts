/** 原自动化清理事务中的下游引用事实；只读当前租户，不清理业务或代替原收据。
 * 参加者由同一宿主静态注入原event/executionRetention；失败传播，不能判作可删除。 */
import { CollaborationIdSchema } from "@rental-os/core-contracts/collaboration";
import type { AutomationTransaction } from "../automation/store";

export function createCollaborationRetention<Tx extends AutomationTransaction>() {
  return {
    execution: { id: "collaboration.executions", async retain(transaction: Tx, tenantId: string, executionId: string): Promise<boolean> {
      if (!tenantId || !executionId || executionId.length > 191) throw new Error("collaboration_retention_reference_invalid");
      const rows = await transaction.$queryRaw<Array<{ present: number }>>`SELECT 1 AS present FROM collaboration_steps
        WHERE "tenantId" = ${tenantId} AND "automationExecutionId" = ${executionId} LIMIT 1`;
      return rows.length > 0;
    } },
    event: { id: "collaboration.events", async retain(transaction: Tx, tenantId: string, eventId: string): Promise<boolean> {
      if (!tenantId) throw new Error("collaboration_retention_tenant_required");
      CollaborationIdSchema.parse(eventId);
      const rows = await transaction.$queryRaw<Array<{ present: number }>>`SELECT 1 AS present FROM collaboration_runs
        WHERE "tenantId" = ${tenantId} AND "sourceEventId" = ${eventId}
        UNION ALL SELECT 1 AS present FROM collaboration_steps WHERE "tenantId" = ${tenantId} AND "eventId" = ${eventId} LIMIT 1`;
      return rows.length > 0;
    } }
  };
}
