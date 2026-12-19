import { z } from 'zod';
import { AI_SCENE_REQUEST_DRAFT_VERSION, AI_SCENE_REQUEST_MAX_BYTES, AI_QUOTE_GOAL_DRAFT_VERSION, AI_QUOTE_GOAL_LIMITS,
  AI_QUOTE_DELIVERABLES, type AiSceneRequestCreateDraft, type AiSceneRequestBody, type AiConversationRequestBodyDraft } from '@rental-os/shared';
import { aiQuoteCandidateInputSchema } from '../tools/quote-candidate-preparation.service';
import { AiTaskRepositoryError } from '../ai-task.repository';
import { isAiGatewayModelSelection, type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import { isAiTaskAttachmentReferences } from '@rental-os/platform-contracts/ai-original-result';

const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const common = { draftVersion: z.literal(AI_SCENE_REQUEST_DRAFT_VERSION), requestKey: id.max(128),
  modelSelection: z.custom<AiGatewayModelSelectionDraft>(isAiGatewayModelSelection).optional() };
export const originalQuoteGoalInputSchema = z.object({ kind: z.literal('quote_goal'),
  draftVersion: z.literal(AI_QUOTE_GOAL_DRAFT_VERSION), goalText: z.string().min(1).max(AI_QUOTE_GOAL_LIMITS.goalCharacters)
    .refine(value => value.trim().length > 0), deliverable: z.enum(AI_QUOTE_DELIVERABLES).optional() }).strict();
const bodies = [
  z.object({ ...common, sceneCode: z.literal('order_explanation'), input: z.object({ orderId: id, question: z.enum(['status', 'fees', 'payments', 'next_steps']) }).strict() }).strict(),
  z.object({ ...common, sceneCode: z.literal('opening_diagnosis'), input: z.object({ sections: z.array(id).min(1).max(9).refine(value => new Set(value).size === value.length) }).strict() }).strict(),
  z.object({ ...common, sceneCode: z.literal('quote_clarification'), input: z.union([
    z.object({ candidate: aiQuoteCandidateInputSchema, deliverable: z.enum(AI_QUOTE_DELIVERABLES).optional() }).strict(), originalQuoteGoalInputSchema]) }).strict()
] as const;
const create = z.discriminatedUnion('sceneCode', bodies);
const reissue = z.discriminatedUnion('sceneCode', [bodies[0].extend({ previousInputRef: z.string().uuid() }), bodies[1].extend({ previousInputRef: z.string().uuid() }), bodies[2].extend({ previousInputRef: z.string().uuid() })]);
export const originalRequestReferenceSchema = z.object({ draftVersion: z.literal(AI_SCENE_REQUEST_DRAFT_VERSION), inputRef: z.string().uuid() }).strict();
export function freezeOriginalInput<T>(input: T): T {
  if (input && typeof input === 'object') { Object.values(input).forEach(freezeOriginalInput); Object.freeze(input); }
  return input;
}
export function parseOriginalRequest(value: unknown, isReissue = false): AiSceneRequestCreateDraft & { previousInputRef?: string } {
  const parsed = (isReissue ? reissue : create).safeParse(value);
  if (!parsed.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  const input = parsed.data;
  if (input.sceneCode === 'opening_diagnosis') input.input.sections.sort();
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > AI_SCENE_REQUEST_MAX_BYTES) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  return freezeOriginalInput(input);
}
/** This parser is for the bound conversation and original storage codec only.
 * Direct create/reissue stays strict. An absent list preserves the old hash. */
export function parseConversationOriginalRequest(value: unknown): AiConversationRequestBodyDraft &
  Pick<AiSceneRequestCreateDraft, 'draftVersion' | 'requestKey'> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'attachments')) return parseOriginalRequest(value);
  const copy = structuredClone(value);
  const { attachments, ...body } = copy as Record<string, unknown>;
  const parsed = parseOriginalRequest(body);
  if (!isAiTaskAttachmentReferences(attachments) || !parsed.modelSelection
    || Buffer.byteLength(JSON.stringify(copy), 'utf8') > AI_SCENE_REQUEST_MAX_BYTES) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  return freezeOriginalInput({ ...parsed, modelSelection: parsed.modelSelection, attachments });
}

/** Public scene reads return their original business projection, not private
 * conversation file locators. Internally the original hash includes both. */
export function projectSceneRequestBody(value: AiSceneRequestBody): AiSceneRequestBody {
  return { sceneCode: value.sceneCode, input: value.input,
    ...(value.modelSelection ? { modelSelection: value.modelSelection } : {}) } as AiSceneRequestBody;
}
export function originalBody(value: AiConversationRequestBodyDraft): AiConversationRequestBodyDraft {
  const body = projectSceneRequestBody(value);
  return value.attachments ? { ...body, modelSelection: value.modelSelection, attachments: value.attachments } : body;
}

/** Keep the existing JSON row and historical bytes. The reserved metadata is
 * stored only for a selected new request; business tools still get input alone. */
export function originalRequestPayload(body: AiConversationRequestBodyDraft):
  AiConversationRequestBodyDraft['input'] | (AiConversationRequestBodyDraft['input'] & {
    modelSelection: AiGatewayModelSelectionDraft; attachments?: AiConversationRequestBodyDraft['attachments'];
  }) {
  if (body.modelSelection === undefined && body.attachments === undefined) return body.input;
  if (!isAiGatewayModelSelection(body.modelSelection)
    || body.attachments !== undefined && !isAiTaskAttachmentReferences(body.attachments)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  return { ...body.input, modelSelection: structuredClone(body.modelSelection),
    ...(body.attachments ? { attachments: structuredClone(body.attachments) } : {}) };
}
export function parseStoredOriginalRequest(row: { contractVersion: string; requestKey: string; sceneCode: string; payload: unknown }) {
  const payload = structuredClone(row.payload);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
  const { modelSelection, attachments, ...input } = payload as Record<string, unknown>;
  if (Object.hasOwn(payload, 'modelSelection') && !isAiGatewayModelSelection(modelSelection))
    throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
  return parseConversationOriginalRequest({ draftVersion: row.contractVersion, requestKey: row.requestKey, sceneCode: row.sceneCode,
    input, ...(Object.hasOwn(payload, 'modelSelection') ? { modelSelection } : {}),
    ...(Object.hasOwn(payload, 'attachments') ? { attachments } : {}) });
}
