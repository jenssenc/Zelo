/** Cross-Core two-tier association contract (AGW-04.3 / §12.5).
 * Analysis-phase CandidateLink records are strictly read-only (`unverified_candidate`)
 * and never authorize cross-Core writes. Commit actions require an active,
 * human-confirmed CollaborationMapping verified against live ACLs on both sides. */
import {
  leafClosed as obj,
  leafEnum as choice,
  leafId as id,
  leafList as list,
  leafRef as ref,
  leafTime as time,
  type AiLeafSchemaDraft
} from './ai-leaf-schema';

export const AI_CANDIDATE_LINK_VERSION = 'ai-candidate-link-1' as const;
export const AI_CANDIDATE_LINK_LIMITS = Object.freeze({
  maxEvidenceFields: 16,
  maxMissingRequirements: 16,
  maxCandidatesPerPage: 50,
  maxSummaryLength: 240,
  maxRationaleLength: 500,
  maxReasonLength: 300
} as const);

const CORE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u;
const DEFINITION_ID_PATTERN = /^[a-z][a-z0-9._-]{0,127}$/u;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

export interface AiCrossCoreObjectRefDraft {
  coreId: string;
  tenantId: string;
  container?: { type: string; id: string };
  objectType: string;
  objectId: string;
  revision?: string;
}

export interface AiCandidateLinkEvidenceFieldDraft {
  fieldName: string;
  side: 'source' | 'target' | 'both';
  basis: 'fact' | 'inferred';
  summary: string;
}

/** Read-only exploratory link discovered during analysis. Cannot be promoted
 * implicitly or consumed as a commit-level mapping. */
export interface AiCandidateLinkDraft {
  contractVersion: typeof AI_CANDIDATE_LINK_VERSION;
  candidateId: string;
  taskId: string;
  tenantId: string;
  definitionId: string;
  definitionVersion: number;
  sourceRef: AiCrossCoreObjectRefDraft;
  targetRef: AiCrossCoreObjectRefDraft;
  status: 'unverified_candidate';
  evidenceFields: readonly AiCandidateLinkEvidenceFieldDraft[];
  rationale: string;
  missingRequirements: readonly string[];
  observedAt: string;
}

/** Bounded discovery page. Partial traversal MUST surface `coverage: 'partial'`
 * and never leak counts of unauthorized records. */
export interface AiCandidateLinkListResultDraft {
  contractVersion: typeof AI_CANDIDATE_LINK_VERSION;
  coverage: 'complete' | 'partial';
  nextCursor: string | null;
  candidates: readonly AiCandidateLinkDraft[];
}

/** Explicit human confirmation payload used to promote a verified candidate
 * into a formal CollaborationMapping via the original SaveCollaborationMapping flow. */
export interface AiCandidateLinkConfirmationRequestDraft {
  contractVersion: typeof AI_CANDIDATE_LINK_VERSION;
  operationId: string;
  expectedRevision: number;
  existingMappingId?: string;
  candidateId: string;
  definitionId: string;
  definitionVersion: number;
  sourceRef: AiCrossCoreObjectRefDraft & { revision: string };
  targetRef: AiCrossCoreObjectRefDraft & { revision: string };
  reason: string;
}

export type AiCandidateLinkConfirmationResultDraft =
  | {
      status: 'confirmed';
      operationId: string;
      mappingId: string;
      mappingRevision: number;
      active: true;
      replayed: boolean;
    }
  | {
      status: 'unknown';
      operationId: string;
      retryable: false;
      nextAction: 'reconcile';
    }
  | {
      status: 'rejected';
      operationId: string;
      reason:
        | 'invalid_request'
        | 'tenant_mismatch'
        | 'same_core_unsupported'
        | 'source_access_denied'
        | 'target_access_denied'
        | 'revision_conflict'
        | 'idempotency_conflict'
        | 'authority_unavailable';
    };

export type AiCrossCoreCommitMappingGateDraft =
  | {
      allowed: true;
      mappingId: string;
      mappingRevision: number;
      definitionId: string;
      definitionVersion: number;
      sourceRef: AiCrossCoreObjectRefDraft & { revision: string };
      targetRef: AiCrossCoreObjectRefDraft & { revision: string };
    }
  | {
      allowed: false;
      reason:
        | 'invalid_request'
        | 'tenant_mismatch'
        | 'same_core_unsupported'
        | 'unverified_candidate_only'
        | 'mapping_missing'
        | 'mapping_inactive'
        | 'mapping_reference_mismatch'
        | 'source_access_denied'
        | 'target_access_denied'
        | 'authority_unavailable';
    };

function isSafeString(value: unknown, max: number, min = 1): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function isValidCrossCoreObjectRefDraft(value: unknown, requireRevision = false): value is AiCrossCoreObjectRefDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const allowedKeys = new Set(['coreId', 'tenantId', 'container', 'objectType', 'objectId', 'revision']);
  if (Object.keys(record).some(key => !allowedKeys.has(key))) return false;
  if (typeof record.coreId !== 'string' || !CORE_ID_PATTERN.test(record.coreId)) return false;
  if (typeof record.tenantId !== 'string' || !IDENTIFIER_PATTERN.test(record.tenantId)) return false;
  if (typeof record.objectType !== 'string' || !IDENTIFIER_PATTERN.test(record.objectType)) return false;
  if (typeof record.objectId !== 'string' || !IDENTIFIER_PATTERN.test(record.objectId)) return false;
  if (record.container !== undefined) {
    if (!record.container || typeof record.container !== 'object' || Array.isArray(record.container)) return false;
    const container = record.container as Record<string, unknown>;
    if (Object.keys(container).length !== 2) return false;
    if (typeof container.type !== 'string' || !IDENTIFIER_PATTERN.test(container.type)) return false;
    if (typeof container.id !== 'string' || !IDENTIFIER_PATTERN.test(container.id)) return false;
  }
  if (record.revision !== undefined) {
    if (typeof record.revision !== 'string' || !IDENTIFIER_PATTERN.test(record.revision)) return false;
  } else if (requireRevision) {
    return false;
  }
  return true;
}

export function validateAiCandidateLinkDraft(value: unknown): value is AiCandidateLinkDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = new Set([
    'contractVersion', 'candidateId', 'taskId', 'tenantId', 'definitionId', 'definitionVersion',
    'sourceRef', 'targetRef', 'status', 'evidenceFields', 'rationale', 'missingRequirements', 'observedAt'
  ]);
  if (Object.keys(record).length !== keys.size || Object.keys(record).some(key => !keys.has(key))) return false;
  if (record.contractVersion !== AI_CANDIDATE_LINK_VERSION || record.status !== 'unverified_candidate') return false;
  if (typeof record.candidateId !== 'string' || !IDENTIFIER_PATTERN.test(record.candidateId)) return false;
  if (typeof record.taskId !== 'string' || !IDENTIFIER_PATTERN.test(record.taskId)) return false;
  if (typeof record.tenantId !== 'string' || !IDENTIFIER_PATTERN.test(record.tenantId)) return false;
  if (typeof record.definitionId !== 'string' || !DEFINITION_ID_PATTERN.test(record.definitionId)) return false;
  if (!isPositiveSafeInt(record.definitionVersion)) return false;
  if (!isValidCrossCoreObjectRefDraft(record.sourceRef) || !isValidCrossCoreObjectRefDraft(record.targetRef)) return false;
  if (record.sourceRef.tenantId !== record.tenantId || record.targetRef.tenantId !== record.tenantId) return false;
  if (record.sourceRef.coreId === record.targetRef.coreId) return false;
  if (!Array.isArray(record.evidenceFields) || record.evidenceFields.length < 1
    || record.evidenceFields.length > AI_CANDIDATE_LINK_LIMITS.maxEvidenceFields) return false;
  for (const field of record.evidenceFields) {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return false;
    const f = field as Record<string, unknown>;
    if (Object.keys(f).length !== 4) return false;
    if (!isSafeString(f.fieldName, 80) || !isSafeString(f.summary, AI_CANDIDATE_LINK_LIMITS.maxSummaryLength)) return false;
    if (f.side !== 'source' && f.side !== 'target' && f.side !== 'both') return false;
    if (f.basis !== 'fact' && f.basis !== 'inferred') return false;
  }
  if (!isSafeString(record.rationale, AI_CANDIDATE_LINK_LIMITS.maxRationaleLength)) return false;
  if (!Array.isArray(record.missingRequirements)
    || record.missingRequirements.length > AI_CANDIDATE_LINK_LIMITS.maxMissingRequirements
    || record.missingRequirements.some(item => !isSafeString(item, AI_CANDIDATE_LINK_LIMITS.maxSummaryLength))) return false;
  if (typeof record.observedAt !== 'string' || !ISO_DATETIME_PATTERN.test(record.observedAt)
    || Number.isNaN(Date.parse(record.observedAt))) return false;
  return true;
}

export function createAiCandidateLinkLeafSchemas(): Record<string, AiLeafSchemaDraft> {
  const coreId = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' };
  const revision = { type: 'integer', minimum: 1, maximum: 2_000_000_000 };
  const expectedRevision = { type: 'integer', minimum: 0, maximum: 1_999_999_999 };
  const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
  const container = obj({ type: id(), id: id() });
  return {
    AiCrossCoreObjectRefDraft: obj(
      { coreId, tenantId: id(), container, objectType: id(), objectId: id(), revision: id() },
      ['coreId', 'tenantId', 'objectType', 'objectId']
    ),
    AiCandidateLinkEvidenceFieldDraft: obj({
      fieldName: text(80),
      side: choice('source', 'target', 'both'),
      basis: choice('fact', 'inferred'),
      summary: text(AI_CANDIDATE_LINK_LIMITS.maxSummaryLength)
    }),
    AiCandidateLinkDraft: obj({
      contractVersion: choice(AI_CANDIDATE_LINK_VERSION),
      candidateId: id(),
      taskId: id(),
      tenantId: id(),
      definitionId: id(),
      definitionVersion: revision,
      sourceRef: ref('AiCrossCoreObjectRefDraft'),
      targetRef: ref('AiCrossCoreObjectRefDraft'),
      status: choice('unverified_candidate'),
      evidenceFields: list(ref('AiCandidateLinkEvidenceFieldDraft'), AI_CANDIDATE_LINK_LIMITS.maxEvidenceFields, 1),
      rationale: text(AI_CANDIDATE_LINK_LIMITS.maxRationaleLength),
      missingRequirements: list(text(AI_CANDIDATE_LINK_LIMITS.maxSummaryLength), AI_CANDIDATE_LINK_LIMITS.maxMissingRequirements, 0),
      observedAt: time
    }),
    AiCandidateLinkListResultDraft: obj({
      contractVersion: choice(AI_CANDIDATE_LINK_VERSION),
      coverage: choice('complete', 'partial'),
      nextCursor: { oneOf: [id(), { type: 'null' }] },
      candidates: list(ref('AiCandidateLinkDraft'), AI_CANDIDATE_LINK_LIMITS.maxCandidatesPerPage, 0)
    }),
    AiCandidateLinkConfirmationRequestDraft: obj(
      {
        contractVersion: choice(AI_CANDIDATE_LINK_VERSION),
        operationId: id(),
        expectedRevision,
        existingMappingId: id(),
        candidateId: id(),
        definitionId: id(),
        definitionVersion: revision,
        sourceRef: obj({ coreId, tenantId: id(), container, objectType: id(), objectId: id(), revision: id() },
          ['coreId', 'tenantId', 'objectType', 'objectId', 'revision']),
        targetRef: obj({ coreId, tenantId: id(), container, objectType: id(), objectId: id(), revision: id() },
          ['coreId', 'tenantId', 'objectType', 'objectId', 'revision']),
        reason: text(AI_CANDIDATE_LINK_LIMITS.maxReasonLength)
      },
      ['contractVersion', 'operationId', 'expectedRevision', 'candidateId', 'definitionId', 'definitionVersion', 'sourceRef', 'targetRef', 'reason']
    )
  };
}
