import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';

export type AiApprovalConsumptionStatus = 'reserved' | 'committed' | 'unknown' | 'failed_no_effect';

export interface AiApprovalConsumptionInput {
  context: AiExecutionContext;
  scopeId: string;
  taskId: string;
  actionId: string;
  approvalId: string;
  proposalId: string;
  proposalRevision: number;
  actionFingerprint: string;
  businessIdempotencyKey: string;
}

export interface AiApprovalConsumptionRecord extends Omit<AiApprovalConsumptionInput, 'context'> {
  status: AiApprovalConsumptionStatus;
  resultRef: string | null;
}

/** The application must bind this to its real current authorization source. */
export interface AiApprovalConsumptionAuthority {
  authorize(input: Readonly<AiApprovalConsumptionInput>, operation: 'reserve' | 'commit' | 'unknown' | 'failed_no_effect'): Promise<void>;
}

/** Direct legacy callers have only the operation key. The service always
 * supplies the exact approval binding it authorized, without the user context. */
export type AiApprovalConsumptionTransition = Pick<AiApprovalConsumptionInput, 'scopeId' | 'taskId' | 'actionId' | 'businessIdempotencyKey'>
  & { approval?: Pick<AiApprovalConsumptionInput, 'approvalId' | 'proposalId' | 'proposalRevision' | 'actionFingerprint'> };

export interface AiApprovalConsumptionRepository {
  reserve(input: Omit<AiApprovalConsumptionInput, 'context'>): Promise<AiApprovalConsumptionRecord>;
  commit(input: AiApprovalConsumptionTransition & { resultRef: string }): Promise<AiApprovalConsumptionRecord>;
  markUnknown(input: AiApprovalConsumptionTransition): Promise<AiApprovalConsumptionRecord>;
  markFailedNoEffect(input: AiApprovalConsumptionTransition): Promise<AiApprovalConsumptionRecord>;
}
