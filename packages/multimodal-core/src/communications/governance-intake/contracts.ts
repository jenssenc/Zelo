/** T43 到原 MM20 的窄合同；材料仍归原治理草稿，责任和事件仍归原客服对象。 */
import { z } from "zod";
import { OperationsCaseContent, OperationsCaseSource } from "../../reporting/operations-cases/contracts";
import { OperationsRow } from "../../reporting/operations/contracts";
const Id = z.string().uuid(), User = z.string().min(1).max(191), Version = z.string().min(1).max(191);
const Hash = z.string().regex(/^[0-9a-f]{64}$/);
export const GovernanceResponsibility = z.object({ enterpriseId: Id.nullable(), assignedUserId: User, dueAt: z.string().datetime().nullable() }).strict();
export type GovernanceResponsibility = z.infer<typeof GovernanceResponsibility>;
/** current 是原受理责任；target 只是拟接收方，不能在本参加者里冒充已经接手。 */
export const GovernanceResponsibilityDecision = z.object({ tenantId: User, userId: User, reference: Version, version: Version,
  contentHash: Hash, sources: z.array(OperationsCaseSource).min(1).max(20), current: GovernanceResponsibility,
  target: GovernanceResponsibility.extend({ enterpriseId: Id, dueAt: z.string().datetime() }) }).strict();
export type GovernanceResponsibilityDecision = z.infer<typeof GovernanceResponsibilityDecision>;
/** 与原工单共享可见范围绑定；不能仅核某个用户名便向整个责任企业释放材料。 */
export const GovernanceReleaseAudience = z.object({ visibility: z.literal("support_shared"), requesterUserId: User,
  currentEnterpriseId: Id.nullable(), currentAssigneeUserId: User, pendingEnterpriseId: Id, pendingAssigneeUserId: User }).strict();
export type GovernanceReleaseAudience = z.infer<typeof GovernanceReleaseAudience>;
export const GovernanceMaterialRelease = z.object({ tenantId: User, userId: User, purpose: z.literal("operations_case_support"),
  reference: Version, version: Version, source: OperationsCaseSource, snapshot: OperationsRow, contentHash: Hash,
  audience: GovernanceReleaseAudience }).strict();
export type GovernanceMaterialRelease = z.infer<typeof GovernanceMaterialRelease>;
export type GovernanceContent = z.infer<typeof OperationsCaseContent>;
export interface GovernanceIntakeAuthority {
  version: string;
  operationsVersion: string;
  responsibility: GovernanceResponsibilityDecision;
  audience: GovernanceReleaseAudience;
  materials: GovernanceMaterialRelease[];
}
