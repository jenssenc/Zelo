/** 本模块只参加MM21原任务；宿主在同一Native绑定Core服务，外发字段投影与当前复权仍由公共权威承担。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import type { MultimodalService } from "../../src/service";
import type { MultimodalSettlementService } from "../../src/settlements/service";
import type { MultimodalInvoiceService } from "../../src/invoices/service";
import type { MultimodalReportingService } from "../../src/reporting/service";
import type { MultimodalOperationsReadService } from "../../src/reporting/operations/service";
import type { OperationsCaseService } from "../../src/reporting/operations-cases/service";
import type { ContentDraftInput, FinanceDraftReference, FinanceNotificationDraft, FinanceToolCode, NotificationDraftInput } from "./contracts";
export interface FinanceToolServices {
  enterprise: Pick<MultimodalService, "get" | "directory">;
  settlements: MultimodalSettlementService;
  invoices: MultimodalInvoiceService;
  reporting: MultimodalReportingService;
  operations?: Pick<MultimodalOperationsReadService, "analyze" | "statistics">;
  operationsCases?: Pick<OperationsCaseService, "save">;
  content?: { saveDraft(principal: CorePrincipal, input: z.infer<typeof ContentDraftInput>): Promise<z.infer<typeof FinanceDraftReference>> };
  notifications?: { saveDraft(principal: CorePrincipal, input: z.infer<typeof NotificationDraftInput>): Promise<z.infer<typeof FinanceNotificationDraft>> };
}
export interface FinanceToolCall {
  principal: CorePrincipal;
  context: AiExecutionContext;
  services: FinanceToolServices;
  signal: AbortSignal;
  revalidate(): Promise<void>;
  release(value: unknown): Promise<unknown>;
}
export interface FinanceToolAuthority {
  withCall<Result>(request: { tool: FinanceToolCode; version: "1"; input: unknown; limits: { maxSourceRows: number; timeoutMs: number } }, work: (call: FinanceToolCall) => Promise<Result>): Promise<Result>;
}
export interface FinanceSupervisionIntegration {
  authority: FinanceToolAuthority;
  limits: { maxSourceRows: number; timeoutMs: number };
  notificationExecutor?: TaskRegisteredExecutor;
  invoiceSubmissionExecutor?: TaskRegisteredExecutor;
  refundSubmissionExecutor?: TaskRegisteredExecutor;
  supervisionSubmissionExecutor?: TaskRegisteredExecutor;
  operationsCaseSubmissionExecutor?: TaskRegisteredExecutor;
}
