/** 标准能力绑定参加原会话/原请求事务，不创建第二套会话或执行账。
 * 仅选中完整新数据和当前operator权威的宿主显式装配；原结果读取不进入新工作检查。 */
import type { Prisma } from '@prisma/client';
import { RENTAL_CORE_ID } from '@rental-os/rental-core/core-identity';
import { CoreAiConversationBindingSchema, CoreAiPresetReferenceSchema, CoreAiConversationSceneSchema,
  CoreAiToolReferenceSchema, type CoreAiConversationAuthority, type CoreAiConversationBinding,
  type CoreAiConversationSelection, type CoreAiConversationToolSelection, type CoreAiToolReference } from '@rental-os/core-contracts/ai';
import { AiTaskRepositoryError } from './ai-task.repository';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiProfileCapability, AiProfileServiceMode, AiProviderProfileRole } from '@rental-os/platform-server/ai-gateway';
import type { AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';

export type AiCoreConversationOwner = { scopeId: string; ownerId: string; tenantId: string; workspaceId: string };
type Scene = { sceneCode: string; sceneVersion: string };
export type AiCoreConversationPresetOwner = AiCoreConversationOwner & Scene;
export type AiCoreConversationModelPolicy = { serviceModes: readonly AiProfileServiceMode[]; roles: readonly AiProviderProfileRole[];
  requiredCapabilities: readonly AiProfileCapability[]; maxOutputTokens: number; platformProfileId: string;
  modelChoice?: 'organization_only' };
type Head = AiCoreConversationOwner & Scene & { conversationId: string };
type Original = AiCoreConversationOwner & Scene & { originalRequestId: string };
export type AiCoreConversationHead = Head;
export type AiCoreConversationOriginal = Original;
export type AiCoreConversationTool = CoreAiToolReference & { stepId: string };
type Row = { id: string; scopeId: string; ownerId: string; capabilityCode: string;
  capabilityVersion: string | null; coreAiBinding: unknown };
type OriginalTurn = { conversationId: string; scopeId: string; ownerId: string;
  originalRequestId: string; capabilityCode: string; capabilityVersion: string };
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');

export interface AiCoreConversationBindings {
  /** Current model catalogue preparation only; no conversation or grant is persisted. */
  readPresetIn(native: Prisma.TransactionClient, owner: AiCoreConversationPresetOwner, reference: unknown): Promise<CoreAiConversationSelection>;
  readConversationSelectionIn(native: Prisma.TransactionClient, head: Head): Promise<CoreAiConversationSelection>;
  modelPolicyBounds(id: string): AiCoreConversationModelPolicy | undefined;
  assertModelSelectionIn(native: Prisma.TransactionClient, head: Head, value: AiGatewayModelSelectionDraft): Promise<void>;
  /** 返回的单次保存函数只在原创建事务内使用，且必须先于原create操作收据。 */
  prepareCreateIn(native: Prisma.TransactionClient, head: Head, reference: unknown): Promise<() => Promise<void>>;
  requireConversationIn(native: Prisma.TransactionClient, head: Head): Promise<void>;
  requireOriginalIn(native: Prisma.TransactionClient, original: Original): Promise<void>;
  /** Current declaration/limits for an original preparation, not a Step or an
   * execution grant. Dispatch still requires readOriginalToolIn and approvals. */
  readOriginalSelectionIn(native: Prisma.TransactionClient, original: Original): Promise<CoreAiConversationSelection>;
  /** Fixed original business port in its caller-owned transaction. This checks
   * the declared operation; it cannot substitute for a stored execution Step. */
  readOriginalOperationIn(native: Prisma.TransactionClient, original: Original,
    tool: CoreAiToolReference): Promise<CoreAiConversationToolSelection>;
  /** Exact stored Step/tool locator only. The returned limits still need their
   * original model/scope/resource/approval consumers; no execution grant. */
  readOriginalToolIn(native: Prisma.TransactionClient, original: Original, tool: AiCoreConversationTool): Promise<CoreAiConversationToolSelection>;
}

/** The selected Runtime supplies actual consumers for template policy names.
 * Missing consumers cannot be replaced by prompts or metadata-only approval. */
export interface AiCoreConversationPolicies {
  assertSelectionIn(native: Prisma.TransactionClient, head: AiCoreConversationPresetOwner, selection: CoreAiConversationSelection): Promise<void>;
  modelPolicyBounds?(id: string): AiCoreConversationModelPolicy | undefined;
  assertModelSelectionIn?(native: Prisma.TransactionClient, head: AiCoreConversationPresetOwner,
    selection: CoreAiConversationSelection, value: AiGatewayModelSelectionDraft): Promise<void>;
  /** Includes the selection policy and original resource binding. */
  assertOriginalIn(native: Prisma.TransactionClient, original: Original, selection: CoreAiConversationSelection): Promise<void>;
  /** Includes selection/original checks and the concrete stored Step/model. */
  assertToolIn(native: Prisma.TransactionClient, original: Original, tool: AiCoreConversationTool,
    selection: CoreAiConversationToolSelection): Promise<void>;
}

/** Same current standard-policy intersection for catalogue, original request
 * and Step checks. A hash binds choices, never authorizes a model invocation. */
export function coreConversationModelPolicyHash(selection: CoreAiConversationSelection,
  owner: Pick<AiCoreConversationOwner, 'scopeId' | 'workspaceId'>) {
  const { coreId, presetId, templateVersion, templateDigest, tenantId, subjectId, audience } = selection.binding;
  return requestFingerprint({ coreId, presetId, templateVersion, templateDigest, tenantId, subjectId, audience,
    scopeId: owner.scopeId, workspaceId: owner.workspaceId, configurationRevision: selection.configuration.revision,
    scene: selection.preset.conversationScene, modelPolicies: [...selection.limits.modelPolicies].sort() });
}

// Same dependency for every factory using the selected body database. This
// stores composition identity only, never a member/configuration/permission cache.
const databaseBindings = new WeakMap<object, AiCoreConversationBindings>();
export function bindAiCoreConversationDatabase(database: object, bindings: AiCoreConversationBindings): void {
  if (!database || typeof Reflect.get(database, '$transaction') !== 'function' || databaseBindings.has(database)
    || typeof bindings?.prepareCreateIn !== 'function' || typeof bindings.requireConversationIn !== 'function'
    || typeof bindings.requireOriginalIn !== 'function' || typeof bindings.readOriginalSelectionIn !== 'function'
    || typeof bindings.readOriginalOperationIn !== 'function'
    || typeof bindings.readOriginalToolIn !== 'function') throw unavailable();
  databaseBindings.set(database, bindings);
}
export function readAiCoreConversationDatabase(database: object): AiCoreConversationBindings | undefined {
  return databaseBindings.get(database);
}

/** A stale generated Client can omit fields that already exist in the database.
 * Read the metadata-only head directly so omission of the participant cannot
 * downgrade a bound conversation. SELECT * also supports historical schemas
 * that genuinely predate the optional binding columns; no body is stored here. */
export async function requireConversationBindingIn(native: Prisma.TransactionClient,
  head: Head, participant?: AiCoreConversationBindings): Promise<void> {
  head = { ...head };
  if (participant) return participant.requireConversationIn(native, head);
  if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function') throw unavailable();
  const rows = await native.$queryRaw<Array<Omit<Row, 'capabilityVersion' | 'coreAiBinding'>
    & Partial<Pick<Row, 'capabilityVersion' | 'coreAiBinding'>>>>`
    SELECT * FROM ai_conversations
    WHERE id=${head.conversationId} AND "scopeId"=${head.scopeId} AND "ownerId"=${head.ownerId} FOR SHARE`;
  const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;
  if (!row) throw unavailable();
  if (row.id !== head.conversationId || row.scopeId !== head.scopeId || row.ownerId !== head.ownerId
    || row.capabilityCode !== head.sceneCode || row.capabilityVersion != null && row.capabilityVersion !== head.sceneVersion) throw denied();
  if (row.coreAiBinding != null) throw unavailable();
}

/** Every new-work entry shares the original input -> turn -> head check.
 * Historical result/unknown reads use their independent original authority. */
export async function requireOriginalConversationBindingIn(native: Prisma.TransactionClient,
  original: Original, participant?: AiCoreConversationBindings): Promise<void> {
  original = { ...original };
  if (participant) return participant.requireOriginalIn(native, original);
  if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function') throw unavailable();
  const rows = await native.$queryRaw<OriginalTurn[]>`
    SELECT "conversationId","scopeId","ownerId","originalRequestId","capabilityCode","capabilityVersion" FROM ai_conversation_turns
    WHERE "scopeId"=${original.scopeId} AND "originalRequestId"=${original.originalRequestId} FOR SHARE`;
  if (!Array.isArray(rows)) throw unavailable();
  if (!rows.length) return;
  if (rows.length !== 1) throw denied();
  const [turn] = rows;
  if (turn.scopeId !== original.scopeId || turn.ownerId !== original.ownerId || turn.originalRequestId !== original.originalRequestId
    || turn.capabilityCode !== original.sceneCode || turn.capabilityVersion !== original.sceneVersion) throw denied();
  await requireConversationBindingIn(native, { ...original, conversationId: turn.conversationId });
}

/** New Step/Gateway work uses the tool recorded by the original repository.
 * Omission or an older participant cannot turn a bound input into legacy work. */
export async function requireOriginalConversationToolBindingIn(native: Prisma.TransactionClient,
  original: Original, value: AiCoreConversationTool, participant?: AiCoreConversationBindings): Promise<CoreAiConversationToolSelection | undefined> {
  const request = { ...value }, tool = CoreAiToolReferenceSchema.parse({ code: request.code, version: request.version });
  if (!participant) { await requireOriginalConversationBindingIn(native, original); return undefined; }
  if (typeof participant.readOriginalToolIn !== 'function') throw unavailable();
  return participant.readOriginalToolIn(native, { ...original }, { ...tool, stepId: request.stepId });
}

export function createAiCoreConversationBindings(authority: CoreAiConversationAuthority<Prisma.TransactionClient>,
  policies: AiCoreConversationPolicies): AiCoreConversationBindings {
  if (!authority || typeof authority.captureConversationBinding !== 'function'
    || typeof authority.readConversationRestrictions !== 'function' || typeof authority.readConversationToolRestrictions !== 'function') throw unavailable();
  if (!policies || typeof policies.assertSelectionIn !== 'function' || typeof policies.assertOriginalIn !== 'function'
    || typeof policies.assertToolIn !== 'function') throw unavailable();
  const selectedPolicy = policies.assertSelectionIn.bind(policies), originalPolicy = policies.assertOriginalIn.bind(policies),
    toolPolicy = policies.assertToolIn.bind(policies);
  const scope = async (native: Prisma.TransactionClient, owner: AiCoreConversationOwner) => {
    if (!native || '$transaction' in native) throw denied();
    const current = await native.aiScope.findFirst({ where: { id: owner.scopeId, kind: 'WORKSPACE',
      tenantId: owner.tenantId, workspaceId: owner.workspaceId } });
    if (!current || current.id !== owner.scopeId || current.kind !== 'WORKSPACE'
      || current.tenantId !== owner.tenantId || current.workspaceId !== owner.workspaceId) throw denied();
  };
  const matching = (selection: CoreAiConversationSelection, head: AiCoreConversationPresetOwner, expected?: CoreAiConversationBinding) => {
    const binding = CoreAiConversationBindingSchema.parse(selection.binding);
    const scene = CoreAiConversationSceneSchema.safeParse(selection.preset.conversationScene);
    if (binding.tenantId !== head.tenantId || binding.subjectId !== head.ownerId || binding.audience !== 'operator') throw denied();
    if (binding.coreId !== RENTAL_CORE_ID || selection.preset.id !== binding.presetId || selection.preset.version !== binding.templateVersion
      || !scene.success || scene.data.code !== head.sceneCode || scene.data.version !== head.sceneVersion) throw unavailable();
    if (expected && Object.keys(expected).some(key => binding[key as keyof CoreAiConversationBinding]
      !== expected[key as keyof CoreAiConversationBinding])) throw unavailable();
    return binding;
  };
  const readBinding = async (native: Prisma.TransactionClient, head: Head) => {
    await scope(native, head);
    const rows = await native.$queryRaw<Row[]>`
      SELECT id,"scopeId","ownerId","capabilityCode","capabilityVersion","coreAiBinding" FROM ai_conversations
      WHERE id=${head.conversationId} AND "scopeId"=${head.scopeId} AND "ownerId"=${head.ownerId} FOR SHARE`;
    const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;
    if (!row || row.id !== head.conversationId || row.scopeId !== head.scopeId || row.ownerId !== head.ownerId
      || row.capabilityCode !== head.sceneCode || row.capabilityVersion !== head.sceneVersion) throw unavailable();
    try {
      return CoreAiConversationBindingSchema.parse(typeof row.coreAiBinding === 'string' ? JSON.parse(row.coreAiBinding) : row.coreAiBinding);
    } catch { throw unavailable(); }
  };
  const current = async (native: Prisma.TransactionClient, head: Head) => {
    head = { ...head };
    const binding = await readBinding(native, head);
    const selected = await authority.readConversationRestrictions(native, binding);
    matching(selected, head, binding);
    return selected;
  };
  const originalHead = async (native: Prisma.TransactionClient, original: Original): Promise<Head> => {
    original = { ...original };
    await scope(native, original);
    const rows = await native.$queryRaw<OriginalTurn[]>`
      SELECT "conversationId","scopeId","ownerId","originalRequestId","capabilityCode","capabilityVersion" FROM ai_conversation_turns
      WHERE "scopeId"=${original.scopeId} AND "ownerId"=${original.ownerId} AND "originalRequestId"=${original.originalRequestId} FOR SHARE`;
    const turn = Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;
    if (!turn || turn.scopeId !== original.scopeId || turn.ownerId !== original.ownerId || turn.originalRequestId !== original.originalRequestId
      || turn.capabilityCode !== original.sceneCode || turn.capabilityVersion !== original.sceneVersion) throw denied();
    return { ...original, conversationId: turn.conversationId };
  };
  const originalSelection = async (native: Prisma.TransactionClient, original: Original) => {
    original = { ...original };
    const head = await originalHead(native, original), selection = await current(native, head), binding = selection.binding;
    await originalPolicy(native, original, selection);
    matching(selection, head, binding);
    return selection;
  };
  const operationSelection = async (native: Prisma.TransactionClient, original: Original, value: CoreAiToolReference) => {
    original = { ...original };
    const tool = CoreAiToolReferenceSchema.parse({ ...value }), head = await originalHead(native, original);
    const binding = await readBinding(native, head), selection = await authority.readConversationToolRestrictions(native, binding, tool);
    matching(selection, head, binding);
    const capability = selection.capability;
    if (!capability || capability.tool.code !== tool.code || capability.tool.version !== tool.version
      || !selection.capabilities.some(item => item.id === capability.id && item.version === capability.version)
      || !selection.limits.capabilities.some(item => item.id === capability.id && item.version === capability.version)
      || typeof selection.minimumApprovalRequired !== 'boolean') throw unavailable();
    const required = capability.approvalPolicy === 'mandatory_proposal' || selection.limits.requireApprovalFor.some(item =>
      item.id === capability.id && item.version === capability.version);
    if (required && !selection.minimumApprovalRequired) throw unavailable();
    return { head, selection };
  };
  return Object.freeze<AiCoreConversationBindings>({
    async readPresetIn(native, owner, value) {
      const reference = CoreAiPresetReferenceSchema.parse(structuredClone(value));
      await scope(native, owner);
      const selection = await authority.captureConversationBinding(native, reference), binding = matching(selection, owner);
      await selectedPolicy(native, owner, selection); matching(selection, owner, binding);
      return selection;
    },
    async readConversationSelectionIn(native, head) {
      const selection = await current(native, head), binding = selection.binding;
      await selectedPolicy(native, head, selection); matching(selection, head, binding);
      return selection;
    },
    modelPolicyBounds: id => policies.modelPolicyBounds?.(id),
    async assertModelSelectionIn(native, head, value) {
      if (!policies.assertModelSelectionIn) throw unavailable();
      head = { ...head }; value = structuredClone(value);
      const selection = await current(native, head), binding = selection.binding;
      await selectedPolicy(native, head, selection);
      await policies.assertModelSelectionIn(native, head, selection, value);
      matching(selection, head, binding);
    },
    async prepareCreateIn(native, head, value) {
      // Copy the trusted locator before awaits; the caller cannot retarget the later save.
      head = { ...head };
      const reference = CoreAiPresetReferenceSchema.parse(value);
      await scope(native, head);
      const selected = await authority.captureConversationBinding(native, reference), binding = matching(selected, head);
      if (binding.coreId !== reference.coreId || binding.presetId !== reference.presetId
        || binding.templateVersion !== reference.templateVersion) throw unavailable();
      await selectedPolicy(native, head, selected);
      matching(selected, head, binding);
      let used = false;
      return async () => {
        if (used) throw unavailable();
        used = true;
        const current = await authority.readConversationRestrictions(native, binding);
        matching(current, head, binding);
        await selectedPolicy(native, head, current);
        matching(current, head, binding);
        const changed = await native.$executeRaw`
          UPDATE ai_conversations SET "capabilityVersion"=${head.sceneVersion},"coreAiBinding"=CAST(${JSON.stringify(binding)} AS JSONB)
          WHERE id=${head.conversationId} AND "scopeId"=${head.scopeId} AND "ownerId"=${head.ownerId}
            AND "capabilityCode"=${head.sceneCode} AND "capabilityVersion" IS NULL AND "coreAiBinding" IS NULL
            AND revision=1 AND status='active' AND "activeTurnId" IS NULL AND "deletedAt" IS NULL
            AND NOT EXISTS (SELECT 1 FROM ai_conversation_turns
              WHERE "scopeId"=${head.scopeId} AND "conversationId"=${head.conversationId})
            AND NOT EXISTS (SELECT 1 FROM ai_conversation_operations
              WHERE "scopeId"=${head.scopeId} AND "ownerId"=${head.ownerId} AND "conversationId"=${head.conversationId} AND operation='create')`;
        if (changed !== 1) throw unavailable();
        const stored = await readBinding(native, head);
        // The original factory returned this exact flat schema; no JSON ordering assumption.
        if (Object.keys(binding).some(key => stored[key as keyof CoreAiConversationBinding] !== binding[key as keyof CoreAiConversationBinding])) throw unavailable();
      };
    },
    async requireConversationIn(native, head) {
      head = { ...head };
      const selection = await current(native, head), binding = selection.binding;
      await selectedPolicy(native, head, selection);
      matching(selection, head, binding);
    },
    async requireOriginalIn(native, original) {
      // Archive/delete hides the conversation; it does not cancel its original Task.
      // Task state, original input validity and new-effect admission remain the caller's authority.
      await originalSelection(native, original);
    },
    readOriginalSelectionIn: originalSelection,
    async readOriginalOperationIn(native, original, value) {
      original = { ...original }; value = { ...value };
      const { head, selection } = await operationSelection(native, original, value), binding = selection.binding;
      await originalPolicy(native, original, selection);
      matching(selection, head, binding);
      return selection;
    },
    async readOriginalToolIn(native, original, value) {
      original = { ...original }; value = { ...value };
      const tool = CoreAiToolReferenceSchema.parse({ code: value.code, version: value.version });
      if (typeof value.stepId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(value.stepId)) throw unavailable();
      const { head, selection } = await operationSelection(native, original, tool), binding = selection.binding;
      await toolPolicy(native, original, { ...tool, stepId: value.stepId }, selection);
      matching(selection, head, binding);
      return selection;
    },
  });
}
