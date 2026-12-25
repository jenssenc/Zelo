import { ModelGatewayError } from '@rental-os/platform-server/ai-gateway';
import type {
  AiApprovalConsumptionAuthority,
  AiApprovalConsumptionInput,
  AiApprovalConsumptionRecord,
  AiApprovalConsumptionRepository,
  AiApprovalConsumptionTransition
} from './approval-consumption.ports';

const validId = (value: string) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const validHash = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const validRevision = (value: number) => Number.isSafeInteger(value) && value > 0;

/**
 * AIN-07's persistence boundary. It reserves one action, then lets the Core
 * business transaction consume it. It never executes a tool or marks a
 * business operation successful on its own.
 */
export class AiApprovalConsumptionService {
  constructor(
    private readonly repository: AiApprovalConsumptionRepository,
    private readonly authority: AiApprovalConsumptionAuthority
  ) {
    if (!repository || !authority || typeof repository.reserve !== 'function' || typeof authority.authorize !== 'function') {
      throw new ModelGatewayError('CONFIG_INVALID');
    }
  }

  private validate(input: AiApprovalConsumptionInput) {
    if (!input || !input.context || !validId(input.scopeId) || !validId(input.taskId) || !validId(input.actionId)
      || !validId(input.approvalId) || !validId(input.proposalId) || !validRevision(input.proposalRevision)
      || !validHash(input.actionFingerprint) || !validId(input.businessIdempotencyKey)) {
      throw new ModelGatewayError('INVALID_REQUEST');
    }
    return structuredClone(input);
  }

  private async authorized(input: AiApprovalConsumptionInput, operation: Parameters<AiApprovalConsumptionAuthority['authorize']>[1]) {
    try { await this.authority.authorize(structuredClone(input), operation); }
    catch { throw new ModelGatewayError('FORBIDDEN'); }
  }

  async reserve(input: AiApprovalConsumptionInput): Promise<AiApprovalConsumptionRecord> {
    const copy = this.validate(input);
    await this.authorized(copy, 'reserve');
    try {
      const { context: _context, ...persisted } = copy;
      return structuredClone(await this.repository.reserve(persisted));
    }
    catch (error) {
      if (error instanceof ModelGatewayError) throw error;
      const code = (error as { code?: string })?.code;
      if (code === 'INVALID_BINDING') throw new ModelGatewayError('FORBIDDEN');
      if (code === 'UNKNOWN') throw new ModelGatewayError('ACCOUNTING_PENDING');
      throw new ModelGatewayError('CONFIG_INVALID');
    }
  }

  private async mutate(input: AiApprovalConsumptionInput, operation: Parameters<AiApprovalConsumptionAuthority['authorize']>[1],
    mutation: (key: AiApprovalConsumptionTransition) => Promise<AiApprovalConsumptionRecord>) {
    const copy = this.validate(input);
    await this.authorized(copy, operation);
    const { scopeId, taskId, actionId, businessIdempotencyKey, approvalId, proposalId, proposalRevision, actionFingerprint } = copy;
    try {
      return structuredClone(await mutation({ scopeId, taskId, actionId, businessIdempotencyKey,
        approval: { approvalId, proposalId, proposalRevision, actionFingerprint } }));
    }
    catch (error) {
      if (error instanceof ModelGatewayError) throw error;
      if ((error as { code?: string })?.code === 'UNKNOWN') throw new ModelGatewayError('ACCOUNTING_PENDING');
      throw new ModelGatewayError('CONFIG_INVALID');
    }
  }

  async commit(input: AiApprovalConsumptionInput, resultRef: string) {
    if (!validId(resultRef)) throw new ModelGatewayError('INVALID_REQUEST');
    return this.mutate(input, 'commit', key => this.repository.commit({ ...key, resultRef }));
  }

  async markUnknown(input: AiApprovalConsumptionInput) {
    return this.mutate(input, 'unknown', key => this.repository.markUnknown(key));
  }

  async markFailedNoEffect(input: AiApprovalConsumptionInput) {
    return this.mutate(input, 'failed_no_effect', key => this.repository.markFailedNoEffect(key));
  }
}
