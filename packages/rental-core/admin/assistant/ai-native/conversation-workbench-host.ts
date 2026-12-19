import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
/** Bind the shared display/review ports to one original conversation admission.
 * The result packet carries its proven successor Run separately from the
 * unchanged admission. Frame values can only open the original human review; this
 * adapter never submits an answer, approves, continues or calls a model. */
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft, validateAiConversationTaskResultDraft,
  type AiConversationTurnObservationDraft, type AiConversationTaskResultDraft, type AiTaskReviewQueryDraft,
  type AiApprovalApplicationReferenceDraft } from '@rental-os/shared';
import type { CreateAiWorkbenchDisplayPort } from "../api/aiWorkbenchDisplays";

import { validateTaskCenterSnapshot } from "@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader";
import { inspectWorkbenchQuoteParameterCandidate, WorkbenchInputReviewSession, type WorkbenchQuoteParameterReview } from './workbench-input-review-session';
import { displaySame, type WorkbenchDisplayPort } from "@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host";
import { conversationReadAccessDenied } from './conversation-read-errors';

export type ConversationWorkbenchSource = Extract<AiConversationTaskResultDraft, { status: 'observed' }>;
export type ConversationRequestedProposal = AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft };
const unavailable = () => Error('AI_RESOURCE_UNAVAILABLE');
const changed = () => Error('AI_SCOPE_CHANGED');
const admissionBinding = (turn: AiConversationTurnObservationDraft) => ({ turnId: turn.turnId, admissionKey: turn.admissionKey,
  originalRequestKey: turn.originalRequestKey, requestHash: turn.requestHash, capabilityCode: turn.capabilityCode,
  capabilityVersion: turn.capabilityVersion, createdAt: turn.createdAt, original: turn.original, material: turn.material,
  taskId: turn.task?.taskId ?? null, runId: turn.task?.runId ?? null,
  creation: 'creation' in turn ? turn.creation : null, closeOperationKey: 'closeOperationKey' in turn ? turn.closeOperationKey : null });

export function createConversationWorkbenchHost(input: {
  conversationId: string; turn: AiConversationTurnObservationDraft; tenantId: string; workspaceId: string;
  current(): boolean; source(): ConversationWorkbenchSource | null;
  displaying(): boolean; reviewing(): boolean;
  admission(query: { draftVersion: typeof AI_CONVERSATION_DRAFT_VERSION; conversationId: string; admissionKey: string },
    signal: AbortSignal): Promise<unknown>;
  createAiWorkbenchDisplayPort: CreateAiWorkbenchDisplayPort;
  tasks: Pick<AiTaskCenterApi, 'input' | 'snapshot' | 'review'>;
  onAdmissionUnavailable(reason: 'access_denied' | 'admission_changed'): void;
  onReview(section: 'input' | 'approval'): void;
  onConfirmation(reference: ConversationRequestedProposal): void;
}) {
  const turn = structuredClone(input.turn), query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION,
    conversationId: input.conversationId, admissionKey: turn.admissionKey };
  if (!validateAiConversationTurnDraft(turn) || !turn.task || turn.material !== 'retained' || 'creation' in turn) throw unavailable();
  let active = false, retained: ConversationWorkbenchSource | null = null, reviewed: ConversationWorkbenchSource | null = null;
  let presentation = new AbortController();
  let candidateReview: AbortSignal | null = null;
  type ParameterRead = { expected: WorkbenchQuoteParameterReview; signal: AbortSignal; checked?: WorkbenchQuoteParameterReview };
  let parameterRead: ParameterRead | null = null;
  const check = (source: ConversationWorkbenchSource | null, signal: AbortSignal) => {
    if (!active || !source || signal.aborted || !input.current() || input.source() !== source) throw changed();
    if (!validateAiConversationTaskResultDraft(source, query, turn) || source.result.status !== 'available') throw unavailable();
    return source;
  };
  const admission = async (source: ConversationWorkbenchSource, signal: AbortSignal) => {
    check(source, signal);
    const value = await input.admission(structuredClone(query), signal).catch(error => {
      // Disposal ends presentation authority, not an explicit refusal of this
      // original Admission. The owner retracts only the matching task draft.
      if (conversationReadAccessDenied(error, false)) input.onAdmissionUnavailable('access_denied');
      throw error;
    });
    const verified = validateAiConversationAdmissionDraft(value, query);
    if (verified && value.result && !displaySame(admissionBinding(value.result), admissionBinding(turn))) {
      input.onAdmissionUnavailable('admission_changed');
      throw Error('AI_REVISION_CONFLICT');
    }
    check(source, signal);
    if (!verified) throw Error('AI_REVISION_CONFLICT');
    if (!value.result) throw Error('AI_RESULT_UNKNOWN');
  };
  const binding = (value: { conversationId: string; turnId: string; taskId: string; capabilityCode: string;
    capabilityVersion: string; original: unknown }, source: ConversationWorkbenchSource) => {
    if (value.conversationId !== input.conversationId || value.turnId !== turn.turnId || value.taskId !== source.result.taskId
      || value.capabilityCode !== turn.capabilityCode || value.capabilityVersion !== turn.capabilityVersion
      || !displaySame(value.original, turn.original)) throw unavailable();
  };
  const review = new WorkbenchInputReviewSession({ readQuestion: input.tasks.input },
    () => active && input.current() && retained !== null && input.source() === retained);
  const reviewCurrent = () => active && reviewed !== null && input.current() && reviewed === retained && input.source() === reviewed;
  const checkParameterRead = (request: ParameterRead, source: ConversationWorkbenchSource) => {
    check(source, request.signal);
    if (parameterRead !== request || !input.reviewing() || !reviewCurrent()
      || !displaySame(review.snapshot().parameters, request.expected)) throw changed();
  };
  const original = input.createAiWorkbenchDisplayPort({ tenantId: input.tenantId, workspaceId: input.workspaceId,
    current: () => active && input.current() && input.source() !== null,
    reviewCandidate: async (candidate, fields, signal) => {
      const source = check(retained, signal); binding(candidate.binding, source);
      const request = parameterRead;
      if (request?.signal === signal) {
        // The editor reuses the original field-lease check in place. Opening
        // another review or replacing its current draft would interrupt it.
        checkParameterRead(request, source);
        await admission(source, signal);
        const verified = inspectWorkbenchQuoteParameterCandidate(candidate, fields);
        checkParameterRead(request, source);
        if (!displaySame(verified, request.expected)) throw Error('AI_REVISION_CONFLICT');
        request.checked = verified;
        return;
      }
      if (!input.displaying() || request || candidateReview !== signal) throw changed();
      reviewed = null;
      try {
        await admission(source, signal);
        check(source, signal);
        if (!input.displaying() || candidateReview !== signal) throw changed();
        const value = await review.reviewCandidate(candidate, fields, signal);
        check(source, signal); await admission(source, signal); check(source, signal);
        if (!input.displaying() || candidateReview !== signal) throw changed();
        reviewed = source; input.onReview('kind' in value ? 'approval' : 'input');
      } catch (error) {
        // Folding or rereading can replace this candidate before its original
        // request settles. Only the owning attempt may clear the review.
        if (candidateReview === signal) { reviewed = null; review.clear(); }
        throw error;
      }
    },
    openConfirmation: async (material, proposal, signal) => {
      const source = check(retained, signal); binding(material, source); await admission(source, signal);
      const snapshot = validateTaskCenterSnapshot(await input.tasks.snapshot(material.taskId, signal), material.taskId);
      check(source, signal);
      if (snapshot.sceneCode !== turn.capabilityCode || snapshot.status !== 'waiting_confirmation') throw Error('AI_REVISION_CONFLICT');
      const steps = snapshot.steps.filter(step => step.kind === 'confirmation' && step.status === 'running');
      if (steps.length !== 1) throw unavailable();
      const target = { taskId: material.taskId, runId: steps[0].runId, stepId: steps[0].stepId };
      const value = await input.tasks.review(target, signal), actual = value.review.proposal;
      check(source, signal);
      if (value.taskId !== target.taskId || value.runId !== target.runId || value.stepId !== target.stepId
        || value.taskRevision !== snapshot.revision || value.businessExecution !== 'not_attested'
        || actual.payload.taskId !== material.taskId || actual.status !== 'pending_confirmation'
        || actual.payload.scope.kind !== 'workspace' || actual.payload.scope.tenantId !== input.tenantId
        || actual.payload.scope.workspaceId !== input.workspaceId || !displaySame(proposal, {
          contractVersion: actual.payload.contractVersion, proposalId: actual.payload.proposalId,
          proposalRevision: actual.payload.revision, reviewedPayloadHash: actual.payloadHash })) throw Error('AI_REVISION_CONFLICT');
      await admission(source, signal); check(source, signal);
      input.onConfirmation({ ...target, proposal: structuredClone(proposal) });
    },
  });
  const suspend = () => {
    presentation.abort(); presentation = new AbortController();
    retained = null; reviewed = null; candidateReview = null; parameterRead = null; review.clear(); original.dispose();
  };
  async function guarded<T>(caller: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = AbortSignal.any([caller, presentation.signal]);
    try { return await read(signal); }
    catch (error) {
      // A cancelled read can settle after the same pane has reopened.
      if (!signal.aborted && input.current()) suspend();
      throw error;
    }
  }
  const port: WorkbenchDisplayPort & { activate(): void; suspend(): void; dispose(): void } = {
    activate() { active = true; original.activate(); review.activate(); },
    suspend,
    dispose() { active = false; suspend(); review.dispose(); },
    read: (taskId, caller) => {
      if (caller.aborted) return Promise.reject(changed());
      // A reread owns a new presentation lifetime even when the model result
      // object is unchanged. Older callbacks cannot publish into that read.
      suspend();
      return guarded(caller, async signal => {
        const source = check(input.source(), signal);
        if (taskId !== source.result.taskId) throw unavailable();
        original.activate();
        await admission(source, signal);
        const value = await original.read(taskId, signal); check(source, signal); binding(value.presentation.binding, source);
        if (value.presentation.generation.runId !== source.result.runId || value.presentation.generation.resultId !== source.result.resultId) throw unavailable();
        await admission(source, signal); check(source, signal); retained = source; return value;
      });
    },
    revalidate: (lease, caller) => guarded(caller, async signal => {
      const source = check(retained, signal); binding(lease.binding, source); await admission(source, signal);
      const value = await original.revalidate(lease, signal); check(source, signal); binding(value.binding, source);
      await admission(source, signal); check(source, signal); return value;
    }),
    readSource: (material, sourceId, caller) => guarded(caller, async signal => {
      const source = check(retained, signal); binding(material, source); await admission(source, signal);
      const value = await original.readSource!(material, sourceId, signal); check(source, signal);
      await admission(source, signal); check(source, signal); return value;
    }),
    reviewCandidate: (candidate, caller) => {
      if (candidateReview) return Promise.reject(Error('AI_OPERATION_BUSY'));
      return guarded(caller, async signal => {
        const source = check(retained, signal); binding(candidate.binding, source);
        candidateReview = signal;
        try { await original.reviewCandidate!(candidate, signal); check(source, signal); }
        finally { if (candidateReview === signal) candidateReview = null; }
      });
    },
    openConfirmation: (material, proposal, caller) => guarded(caller, async signal => {
      const source = check(retained, signal); binding(material, source);
      await original.openConfirmation!(material, proposal, signal); check(source, signal);
    }),
  };
  return Object.freeze({ port, inputReview: review, reviewCurrent,
    async revalidateParameters(value: WorkbenchQuoteParameterReview, caller: AbortSignal) {
      const signal = AbortSignal.any([caller, presentation.signal]);
      const source = check(retained, signal);
      const request: ParameterRead = { expected: value, signal };
      if (parameterRead || !input.reviewing() || !reviewCurrent() || !displaySame(review.snapshot().parameters, value)) throw changed();
      parameterRead = request;
      try {
        await original.reviewCandidate!(structuredClone(value.candidate), signal);
        checkParameterRead(request, source);
        if (!request.checked) throw unavailable();
        return structuredClone(request.checked.fieldMaterial);
      } catch (error) {
        if (parameterRead === request && !signal.aborted && input.reviewing()) suspend();
        throw error;
      } finally { if (parameterRead === request) parameterRead = null; }
    },
  });
}
