/** MM20保留唯一事项/分派写入；本域只保存草稿并验证其原收据，不能用缺省成功替代正式移交。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CommunicationAccess, CommunicationStore, CommunicationExecution } from "../../communications/ports";
import type { CommunicationReceipt } from "../../communications/contracts";
import type { ReportingStore } from "../ports";
import type { OperationsAccess, OperationsSources } from "../operations/service";
import type { OperationsCaseAssignee, OperationsCaseContent, OperationsCaseDraft, OperationsCaseDraftReceipt, OperationsCaseQuery, SubmitOperationsCase } from "./contracts";
import type { z } from "zod";
export type OperationsCaseAccess = CommunicationAccess & OperationsAccess;
export interface StoredOperationsCaseDraftReceipt extends OperationsCaseDraftReceipt { actorId: string; fingerprint: string }
export interface OperationsCaseOriginalOperations {
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredOperationsCaseDraftReceipt }>;
  saveReceipt(value: StoredOperationsCaseDraftReceipt): Promise<void>;
}
export interface OperationsCaseRepository extends OperationsCaseOriginalOperations {
  get(enterpriseId: string, id: string): Promise<OperationsCaseDraft | undefined>;
  page(query: z.infer<typeof OperationsCaseQuery>): Promise<{ rows: OperationsCaseDraft[]; total: number }>;
  save(value: OperationsCaseDraft, expectedRevision: number): Promise<void>;
}
export type OperationsCaseStore = ReportingStore & CommunicationStore & { operationsCases: OperationsCaseRepository };
export interface OperationsCaseExecution {
  run<T>(request: Parameters<CommunicationExecution["run"]>[0], work: (store: OperationsCaseStore, access: OperationsCaseAccess) => Promise<T>): Promise<T>;
}
export interface OperationsCaseContext { principal: CorePrincipal; store: OperationsCaseStore; access: OperationsCaseAccess }
export interface OperationsCaseSources extends OperationsSources {
  /** 原作者在分派前修订材料须有当前受理权。接收人已离岗时仍可撤换候选，不能继续向原人员释放。 */
  assertDraftAuthorIn?(context: OperationsCaseContext): Promise<void>;
  /** 仅返回经原客服账号权威逐项核验的当前企业接手候选；编号仍须在保存/提交时再次复权。 */
  responsibilityCandidates?(context: OperationsCaseContext, enterpriseId: string): Promise<readonly z.infer<typeof OperationsCaseAssignee>[]>;
  /** MM02当前分派岗位以及每项来源向该责任人释放的用途授权；仅仅存在用户ID不能授予可见性。 */
  responsibilityIn(context: OperationsCaseContext, content: z.infer<typeof OperationsCaseContent>, savedSnapshots?: readonly import("../operations/contracts").OperationsRow[]): Promise<{
    tenantId: string; userId: string; enterpriseId: string; assigneeUserId: string; version: string; sources: z.infer<typeof OperationsCaseContent>["sources"];
  }>;
  /** MM20原事务创建并分派一件事项，使用command.operationId；保存原communications收据/事件，不另建任务账。 */
  submitIn?(context: OperationsCaseContext, command: SubmitOperationsCase, draft: OperationsCaseDraft): Promise<CommunicationReceipt>;
  /** 原工单的当前对象可见性；用于展示/恢复，不能从草稿访问权自动获得新责任范围。 */
  assertCaseIn(context: OperationsCaseContext, caseId: string): Promise<void>;
}
