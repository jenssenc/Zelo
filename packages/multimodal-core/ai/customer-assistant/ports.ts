/** MM21提供原持久输入、发布及唯一Runner；本模块不登记定义、模板、工具或新任务账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiProposalActionDraft, AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { createPublicAiTaskPersistence, AiTaskResultProjection } from "@rental-os/ai-native-server/task-persistence";
import type { createPublicTaskObservation } from "@rental-os/ai-native-server/task-observation";
import type { createPublicAiApprovalPersistence } from "@rental-os/ai-native-server/approval-persistence";
import type { AiTaskRunner, AiTaskRunnerInput } from "@rental-os/platform-server/ai-runtime";
import type { MultimodalOrdersService } from "../../src/orders/service";
import type { MultimodalExceptionsService } from "../../src/exceptions/service";
import type { MultimodalSettlementService } from "../../src/settlements/service";
import type { MultimodalInvoiceService } from "../../src/invoices/service";
import type { InvoiceDraftSubmissionService } from "../../src/invoices/submissions";
import type { RefundApplicationService } from "../../src/settlements/refund-applications/service";
import type { MultimodalCustomerCommunicationService } from "../../src/communications/customer/service";
import type { MultimodalContainersService } from "../../src/handovers/containers/service";
import type { CustomerBusinessObservation, CustomerConfirmationKind, CustomerReleasedResult, CustomerReviewCard, CustomerSourceReference, CustomerTaskLocator } from "./contracts";

export interface CustomerAssistantSession {
  /** 同一次原Guard/ALS请求绑定的client Task权威及Core原身份，绝不由请求正文构造。 */
  authority: PublicAccountTaskAuthority;
  principal: CorePrincipal;
  tasks: ReturnType<typeof createPublicAiTaskPersistence>;
  observation: ReturnType<typeof createPublicTaskObservation>;
  approvals: ReturnType<typeof createPublicAiApprovalPersistence>;
}
export interface CustomerBusinessServices {
  orders: Pick<MultimodalOrdersService, "get" | "demands" | "workflow">;
  exceptions: Pick<MultimodalExceptionsService, "get" | "deliveryPreparation" | "readReceipt">;
  settlements: Pick<MultimodalSettlementService, "customer">;
  invoices: Pick<MultimodalInvoiceService, "customer">;
  invoiceSubmissions: Pick<InvoiceDraftSubmissionService, "prepare" | "observe">;
  refunds: Pick<RefundApplicationService, "get" | "draft" | "prepare" | "observe">;
  support: Pick<MultimodalCustomerCommunicationService, "supportDetail">;
  /** 原containers.track当前客户投影；不以当前坐标填补未连接定位。 */
  tracking?: Pick<MultimodalContainersService, "track">;
}
export interface CustomerTaskBindings {
  /** 每次元数据/列表也核MM21当前场景发布、权益、Task原政策；没有该入口不开放助手。 */
  authorizeScene(context: AiExecutionContext, sceneCode: string): Promise<void>;
  /** 同一原Task已保存的业务来源。空来源表示尚在澄清，不能伪造业务已保存。 */
  sources(context: AiExecutionContext, taskId: string): Promise<readonly CustomerSourceReference[]>;
  /** MM21当前client场景发布/权益和原输入；读取不自动接纳匿名历史或新委托。 */
  authorizeInput(context: AiExecutionContext, locator: CustomerTaskLocator, purpose: "start" | "read_original"): Promise<void>;
}
export interface CustomerOriginalStart {
  /** 原持久首启围栏先落原派发状态。无Task行不等于首次；unknown/重复始终observe_only。 */
  enter(context: AiExecutionContext, locator: CustomerTaskLocator): Promise<"first_start" | "observe_only">;
  prepareOriginal(context: AiExecutionContext, task: Awaited<ReturnType<CustomerAssistantSession["tasks"]["create"]>>): Promise<AiTaskRunnerInput>;
  runner: Pick<AiTaskRunner, "run">;
}
export interface CustomerResultRelease {
  /** MM21发布/保留/来源ACL门禁。不能将原Artifact或任意模型正文直接外发。 */
  release(context: AiExecutionContext, original: AiTaskResultProjection): Promise<CustomerReleasedResult>;
  /** 从该原Step已登记的业务定位消费T24原收据，核结果与业务对象关系；模型输出不能自报业务成功。 */
  observeBusiness(context: AiExecutionContext, original: AiTaskResultProjection, operationId: string): Promise<CustomerBusinessObservation>;
}
export interface CustomerOriginalSnapshots {
  /** 原Step/Proposal登记的不可变快照及当前来源复权，不从客户端接收完整执行命令。 */
  read(context: AiExecutionContext, taskId: string, reference: AiProposalSnapshotRefDraft): Promise<unknown>;
}
export interface CustomerActionReviewSource {
  kind: CustomerConfirmationKind;
  toolCode: string;
  toolVersion: string;
  review(context: AiExecutionContext, principal: CorePrincipal, taskId: string, action: AiProposalActionDraft<string, string>): Promise<{
    operationId: string; card: CustomerReviewCard;
  }>;
  /** 撤销/失应答/业务完成后仍以原操作查结果及当前来源权；禁止再次prepare/execute。 */
  observe(context: AiExecutionContext, principal: CorePrincipal, taskId: string, action: AiProposalActionDraft<string, string>): Promise<CustomerBusinessObservation>;
}
