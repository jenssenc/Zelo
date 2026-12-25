/** 事项与事件仍使用原reporting仓储；这里只增加不可变期限材料，不建操作或批准账。 */
import type { ReportingAccess, ReportingExecution, ReportingStore } from "../ports";
import type { SupervisionTerms } from "./contracts";
export interface SupervisionTermsRepository {
  get(enterpriseId: string, caseId: string): Promise<SupervisionTerms | undefined>;
  forCases?(cases: readonly { enterpriseId: string; id: string }[]): Promise<SupervisionTerms[]>;
  append(value: SupervisionTerms): Promise<void>;
}
export interface SupervisionSubmissionStore extends ReportingStore { supervisionTerms: SupervisionTermsRepository }
export interface SupervisionSubmissionExecution {
  run<T>(request: Parameters<ReportingExecution["run"]>[0], work: (store: SupervisionSubmissionStore, access: ReportingAccess) => Promise<T>): Promise<T>;
}
