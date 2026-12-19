/** AGW-04.1 运行时能力就绪投影与 AGW-04.2 读写冷热执行通道协调器。
 * 负责：模板/企业配置/员工权限三方交集投影、6 态就绪语义、read/simulate/draft 快通道与
 * commit 重型提交通道隔离、审批/检查点/幂等键强门禁，以及停用后的原键 reconcileRead 保留。
 * 不负责：直接持 Prisma 连接、修改业务 Core 规则、绕过原 Auth/Guard/审批或编造执行收据。 */
import { createHash } from 'node:crypto';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { isAiExtensibleProposalTarget } from '@rental-os/platform-contracts';

export type RuntimeCapabilityEffectLevel = 'read' | 'simulate' | 'draft' | 'commit';
export type RuntimeCapabilityApprovalPolicy = 'none' | 'policy_conditional' | 'mandatory_proposal';
export type RuntimeExecutionChannel = 'fast_path' | 'commit_path';

export type RuntimeCapabilityRef = Readonly<{
  id: string;
  version: string;
}>;

export type RuntimeCapabilityDescriptor = Readonly<{
  coreId: string;
  id: string;
  version: string;
  effectLevel: RuntimeCapabilityEffectLevel;
  tool: Readonly<{ code: string; version: string }>;
  permissions: readonly string[];
  scopeKinds?: readonly ('tenant' | 'container')[];
  projectionPolicy: string;
  preconditions: readonly string[];
  approvalPolicy: RuntimeCapabilityApprovalPolicy;
  idempotencyPolicy?: string;
  reconcileRead?: RuntimeCapabilityRef;
  proposalTarget?: string;
}>;

export type RuntimePresetDescriptor = Readonly<{
  coreId: string;
  presetId: string;
  templateVersion: string;
  templateDigest?: string;
  permissions: readonly string[];
  capabilities: readonly RuntimeCapabilityRef[];
  requireApprovalFor: readonly RuntimeCapabilityRef[];
}>;

export type RuntimeTenantConfigurationSnapshot = Readonly<{
  /** Project from the owning tenant row. Older snapshots are display-only. */
  tenantId?: string;
  templateDigest?: string;
  coreId: string;
  presetId: string;
  templateVersion: string;
  enabled: boolean;
  revision: number;
  assignees: Readonly<{ users: readonly string[]; roles: readonly string[] }>;
  allowedCapabilities?: readonly RuntimeCapabilityRef[];
  requireApprovalFor?: readonly RuntimeCapabilityRef[];
}>;

export type RuntimePrincipalSnapshot = Readonly<{
  tenantId: string;
  userId: string;
  roleIds: readonly string[];
  effectivePermissions: readonly string[];
  workspaceId?: string;
  /** Resolved by the host for this request, independently of login workspace. */
  businessScope?: Readonly<{ kind: 'tenant' } | { kind: 'container'; type: string; id: string }>;
}>;

export type RuntimeHostReadiness = Readonly<{
  assembledCapabilities: readonly RuntimeCapabilityRef[];
  runtimeReady: boolean;
  dataReady: boolean;
  modelReady: boolean;
}>;

/** AGW-04.1 要求的六态就绪语义：清楚区分已登记、已装配、已启用、当前有权、仅预览与可执行。 */
export type CapabilityReadinessState =
  | 'unregistered'
  | 'registered'
  | 'assembled'
  | 'enabled'
  | 'preview_only'
  | 'executable';

export type CapabilityReadinessProjection = Readonly<{
  capabilityId: string;
  version: string;
  coreId: string;
  effectLevel: RuntimeCapabilityEffectLevel;
  channel: RuntimeExecutionChannel;
  state: CapabilityReadinessState;
  flags: Readonly<{
    registered: boolean;
    assembled: boolean;
    enabled: boolean;
    authorized: boolean;
    previewOnly: boolean;
    executable: boolean;
  }>;
  approvalRequired: boolean;
  reconcileRead?: RuntimeCapabilityRef;
  unavailableReason?:
    | 'not_registered'
    | 'not_assembled'
    | 'tenant_disabled'
    | 'not_in_tenant_restriction'
    | 'missing_reconcile_read'
    | 'member_not_assigned'
    | 'permission_denied'
    | 'runtime_not_ready'
    | 'data_not_ready'
    | 'model_not_ready';
}>;

export type CapabilityCheckpointEvidence = Readonly<{
  checkpointId: string;
  evidenceRef: string;
  verifiedAt: string;
}>;

export type CapabilityApprovalProof = Readonly<{
  approvalId: string;
  target: string;
  targetVersion: number;
  payloadHash: string;
  status: 'approved';
  decidedBy: string;
  decidedAt: string;
}>;

export class CapabilityChannelError extends Error {
  constructor(
    readonly code:
      | 'AI_CAPABILITY_UNREGISTERED'
      | 'AI_CAPABILITY_DISABLED'
      | 'AI_ACCESS_DENIED'
      | 'AI_CHANNEL_MISMATCH'
      | 'AI_APPROVAL_REQUIRED'
      | 'AI_APPROVAL_MISMATCH'
      | 'AI_CHECKPOINT_UNSATISFIED'
      | 'AI_IDEMPOTENCY_REQUIRED'
      | 'AI_RECONCILE_UNAVAILABLE'
      | 'AI_CONCURRENCY_EXCEEDED'
      | 'AI_REVISION_CONFLICT',
    message: string,
  ) {
    super(message);
    this.name = 'CapabilityChannelError';
  }
}

function refKey(ref: RuntimeCapabilityRef): string {
  return `${ref.id}@${ref.version}`;
}

function uniqueDescriptor(registry: readonly RuntimeCapabilityDescriptor[], coreId: string, ref: RuntimeCapabilityRef) {
  const matches = registry.filter(item => item.coreId === coreId && item.id === ref.id && item.version === ref.version);
  if (matches.length !== 1 || !ref.id.startsWith(coreId + '.')) return undefined;
  const [descriptor] = matches;
  return registry.some(item => item !== descriptor && item.coreId === coreId
    && item.tool.code === descriptor.tool.code && item.tool.version === descriptor.tool.version) ? undefined : descriptor;
}

const includesOnce = (refs: readonly RuntimeCapabilityRef[], target: RuntimeCapabilityRef) =>
  refs.filter(item => item.id === target.id && item.version === target.version).length === 1;

function inScope(item: RuntimeCapabilityDescriptor, principal: RuntimePrincipalSnapshot) {
  const scope = principal.businessScope;
  return !!scope && (scope.kind === 'tenant' || scope.kind === 'container' && !!scope.type?.trim() && !!scope.id?.trim())
    && item.scopeKinds?.includes(scope.kind) === true;
}

export function classifyExecutionChannel(effectLevel: RuntimeCapabilityEffectLevel): RuntimeExecutionChannel {
  return effectLevel === 'commit' ? 'commit_path' : 'fast_path';
}

export function computeCanonicalPayloadHash(payload: unknown): string {
  const canonicalize = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(canonicalize);
    const out: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalize(v);
    }
    return out;
  };
  return createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
}

function principalMatchesAssignees(
  principal: RuntimePrincipalSnapshot,
  assignees: RuntimeTenantConfigurationSnapshot['assignees'],
): boolean {
  if (assignees.users.includes(principal.userId)) return true;
  return principal.roleIds.some(role => assignees.roles.includes(role));
}

function principalHasAllPermissions(
  principal: RuntimePrincipalSnapshot,
  required: readonly string[],
): boolean {
  return required.every(perm => hasEffectivePermission(principal.effectivePermissions, perm));
}

/** 计算单个能力的运行时就绪投影（模板 ∩ 企业配置 ∩ 员工权限 ∩ 宿主就绪）。
 * 纯声明不授予执行权；仅当五道门禁全部满足才返回 executable。 */
export function projectRuntimeCapabilityReadiness(input: {
  registeredCapabilities: readonly RuntimeCapabilityDescriptor[];
  preset: RuntimePresetDescriptor;
  tenantConfig: RuntimeTenantConfigurationSnapshot | null;
  principal: RuntimePrincipalSnapshot;
  hostReadiness: RuntimeHostReadiness;
  target: RuntimeCapabilityRef;
}): CapabilityReadinessProjection {
  const { registeredCapabilities, preset, tenantConfig, principal, hostReadiness, target } = input;
  const targetKey = refKey(target);
  const descriptor = uniqueDescriptor(registeredCapabilities, preset.coreId, target);
  if (!descriptor) {
    return Object.freeze({
      capabilityId: target.id,
      version: target.version,
      coreId: preset.coreId,
      effectLevel: 'read',
      channel: 'fast_path',
      state: 'unregistered',
      flags: Object.freeze({
        registered: false,
        assembled: false,
        enabled: false,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired: false,
      unavailableReason: 'not_registered',
    });
  }

  const channel = classifyExecutionChannel(descriptor.effectLevel);
  const assembledFor = (ref: RuntimeCapabilityRef) => includesOnce(preset.capabilities, ref)
    && includesOnce(hostReadiness.assembledCapabilities, ref);
  const assembled = assembledFor(target);
  const approvalRequired =
    descriptor.approvalPolicy === 'mandatory_proposal'
    || preset.requireApprovalFor.some(r => refKey(r) === targetKey)
    || Boolean(tenantConfig?.requireApprovalFor?.some(r => refKey(r) === targetKey));

  if (!assembled) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'registered',
      flags: Object.freeze({
        registered: true,
        assembled: false,
        enabled: false,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'not_assembled',
    });
  }

  if (!tenantConfig || tenantConfig.enabled !== true || tenantConfig.coreId !== descriptor.coreId
    || !principal.tenantId || tenantConfig.tenantId !== principal.tenantId
    || tenantConfig.presetId !== preset.presetId || tenantConfig.templateVersion !== preset.templateVersion
    || !preset.templateDigest || !/^[a-f0-9]{64}$/u.test(preset.templateDigest)
    || tenantConfig.templateDigest !== preset.templateDigest
    || !Number.isSafeInteger(tenantConfig.revision) || tenantConfig.revision < 1) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'assembled',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: false,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'tenant_disabled',
    });
  }

  const allowedByTenant = tenantConfig.allowedCapabilities ?? preset.capabilities;
  const inTenantSubset = includesOnce(allowedByTenant, target);
  if (!inTenantSubset) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'assembled',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: false,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'not_in_tenant_restriction',
    });
  }

  // Every edge must resolve in the same Core, preset version, assembly and
  // tenant subset. A bare reference in a configuration grants no read access.
  const readers: RuntimeCapabilityDescriptor[] = [];
  const seen = new Set([targetKey]);
  const write = descriptor.effectLevel === 'draft' || descriptor.effectLevel === 'commit';
  let recoverable = !write || Boolean(descriptor.idempotencyPolicy?.trim() && descriptor.reconcileRead);
  for (let ref = descriptor.reconcileRead; ref; ) {
    const reader = uniqueDescriptor(registeredCapabilities, preset.coreId, ref);
    if (!reader || reader.effectLevel !== 'read' || seen.has(refKey(ref))
      || !assembledFor(ref) || !includesOnce(allowedByTenant, ref)) {
      recoverable = false;
      break;
    }
    seen.add(refKey(ref));
    readers.push(reader);
    ref = reader.reconcileRead;
  }
  if (!recoverable) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'assembled',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: false,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'missing_reconcile_read',
    });
  }

  const assigned = principalMatchesAssignees(principal, tenantConfig.assignees);
  if (!assigned) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'enabled',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: true,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'member_not_assigned',
    });
  }

  if (!principal.userId || principal.workspaceId !== undefined && !principal.workspaceId.trim()
    || !principalHasAllPermissions(principal, preset.permissions)
    || [descriptor, ...readers].some(item => !inScope(item, principal) || !item.permissions.length
      || !principalHasAllPermissions(principal, item.permissions))) {
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'enabled',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: true,
        authorized: false,
        previewOnly: false,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason: 'permission_denied',
    });
  }

  if (hostReadiness.runtimeReady !== true || hostReadiness.dataReady !== true || hostReadiness.modelReady !== true) {
    const unavailableReason = hostReadiness.runtimeReady !== true
      ? 'runtime_not_ready'
      : hostReadiness.dataReady !== true
        ? 'data_not_ready'
        : 'model_not_ready';
    return Object.freeze({
      capabilityId: descriptor.id,
      version: descriptor.version,
      coreId: descriptor.coreId,
      effectLevel: descriptor.effectLevel,
      channel,
      state: 'preview_only',
      flags: Object.freeze({
        registered: true,
        assembled: true,
        enabled: true,
        authorized: true,
        previewOnly: true,
        executable: false,
      }),
      approvalRequired,
      reconcileRead: descriptor.reconcileRead,
      unavailableReason,
    });
  }

  return Object.freeze({
    capabilityId: descriptor.id,
    version: descriptor.version,
    coreId: descriptor.coreId,
    effectLevel: descriptor.effectLevel,
    channel,
    state: 'executable',
    flags: Object.freeze({
      registered: true,
      assembled: true,
      enabled: true,
      authorized: true,
      previewOnly: false,
      executable: true,
    }),
    approvalRequired,
    reconcileRead: descriptor.reconcileRead,
  });
}

export type FastPathExecutionRequest<Input> = Readonly<{
  capability: RuntimeCapabilityRef;
  input: Input;
  idempotencyKey?: string;
  expectedRevision?: number;
  satisfiedCheckpoints?: readonly CapabilityCheckpointEvidence[];
  approvalProof?: CapabilityApprovalProof;
  signal?: AbortSignal;
}>;

export type FastPathExecutionResult<Output> = Readonly<{
  status: 'ok';
  channel: 'fast_path';
  effectLevel: 'read' | 'simulate' | 'draft';
  capability: RuntimeCapabilityRef;
  projectionPolicy: string;
  output: Output;
}> | Readonly<{
  status: 'AI_RESULT_UNKNOWN';
  channel: 'fast_path';
  effectLevel: 'draft';
  capability: RuntimeCapabilityRef;
  idempotencyKey: string;
  reconcileRead: RuntimeCapabilityRef;
}>;

export type CommitPathExecutionRequest<Input> = Readonly<{
  capability: RuntimeCapabilityRef;
  input: Input;
  idempotencyKey: string;
  expectedRevision?: number;
  satisfiedCheckpoints: readonly CapabilityCheckpointEvidence[];
  approvalProof?: CapabilityApprovalProof;
  signal?: AbortSignal;
}>;

export type CommitPathExecutionResult<Output> =
  | Readonly<{
      status: 'committed';
      channel: 'commit_path';
      capability: RuntimeCapabilityRef;
      idempotencyKey: string;
      reconcileRead: RuntimeCapabilityRef;
      output: Output;
    }>
  | Readonly<{
      status: 'AI_RESULT_UNKNOWN';
      channel: 'commit_path';
      capability: RuntimeCapabilityRef;
      idempotencyKey: string;
      reconcileRead: RuntimeCapabilityRef;
      reason: string;
    }>;

export type ReconcileReadRequest = Readonly<{
  commitCapability: RuntimeCapabilityRef;
  idempotencyKey: string;
  signal?: AbortSignal;
}>;

export type ReconcileReadResult<Output> = Readonly<{
  status: 'reconciled';
  channel: 'fast_path';
  commitCapability: RuntimeCapabilityRef;
  reconcileRead: RuntimeCapabilityRef;
  idempotencyKey: string;
  output: Output;
}>;

export interface CapabilityExecutionPorts<CommitTx extends object = object> {
  readonly registeredCapabilities: readonly RuntimeCapabilityDescriptor[];
  readonly preset: RuntimePresetDescriptor;
  readCurrentTenantConfig(tx?: CommitTx): Promise<RuntimeTenantConfigurationSnapshot | null>;
  readCurrentPrincipal(tx?: CommitTx): Promise<RuntimePrincipalSnapshot>;
  readHostReadiness(tx?: CommitTx): Promise<RuntimeHostReadiness>;
  /** Read the original decision and checkpoint records using current authority.
   * For conditional policies the owner also evaluates whether approval applies.
   * Throws on missing, revoked, stale or mismatched evidence. */
  assertActionEvidence?(context: Readonly<{
    descriptor: RuntimeCapabilityDescriptor;
    principal: RuntimePrincipalSnapshot;
    preset: RuntimePresetDescriptor;
    configurationRevision: number;
    payloadHash: string;
    idempotencyKey?: string;
    expectedRevision?: number;
    approvalRequired: boolean;
    approvalProof?: CapabilityApprovalProof;
    checkpoints: readonly CapabilityCheckpointEvidence[];
  }>, tx?: CommitTx): Promise<void>;
  /** 仅用于 commit 级写入的重型事务铁笼（例如 createAiTaskTransactionBoundary）。 */
  withCommitTransaction<T>(
    context: Readonly<{ capability: RuntimeCapabilityRef; idempotencyKey: string; expectedRevision?: number }>,
    run: (tx: CommitTx) => Promise<T>,
  ): Promise<T>;
  /** 识别超时、断线、传输未知等不确定结果；命中后一律落 AI_RESULT_UNKNOWN 走原键 reconcile。 */
  isUncertainCommitError?(error: unknown): boolean;
  readonly maxFastPathConcurrent?: number;
}

function defaultUncertainCommitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String((error as { name?: unknown }).name) : '';
  const code = 'code' in error ? String((error as { code?: unknown }).code) : '';
  const message = 'message' in error ? String((error as { message?: unknown }).message) : '';
  return name === 'AbortError'
    || code === 'ETIMEDOUT'
    || code === 'ECONNRESET'
    || code === 'AI_RESULT_UNKNOWN'
    || /timeout|aborted|disconnect|unknown/i.test(message);
}

/** 创建冷热分层执行协调器（AGW-04.2）。
 * - read/simulate/draft 走轻量快通道，绝不阻塞于重型提交事务锁；
 * - commit 强制现场复核授权、刚性检查点、命名空间审批哈希与幂等键，并进入提交事务铁笼；
 * - 即使写入能力被租户后续停用，原键 reconcileRead 仍按当前读权可用，避免历史/unknown 悬空。 */
export function createCapabilityExecutionCoordinator<CommitTx extends object = object>(
  ports: CapabilityExecutionPorts<CommitTx>,
) {
  const maxFastPath = ports.maxFastPathConcurrent ?? 8;
  if (!Number.isSafeInteger(maxFastPath) || maxFastPath < 1)
    throw new CapabilityChannelError('AI_CONCURRENCY_EXCEEDED', '快通道并发限额无效');
  const registeredCapabilities = structuredClone(ports.registeredCapabilities);
  const preset = structuredClone(ports.preset);
  let activeFastPathCount = 0;

  const findDescriptor = (ref: RuntimeCapabilityRef): RuntimeCapabilityDescriptor => {
    const descriptor = uniqueDescriptor(registeredCapabilities, preset.coreId, ref);
    if (!descriptor) {
      throw new CapabilityChannelError('AI_CAPABILITY_UNREGISTERED', `能力未登记: ${refKey(ref)}`);
    }
    return descriptor;
  };

  async function resolveCurrentProjection(ref: RuntimeCapabilityRef, tx?: CommitTx) {
    const descriptor = findDescriptor(ref);
    const principal = structuredClone(await ports.readCurrentPrincipal(tx));
    const tenantConfig = structuredClone(await ports.readCurrentTenantConfig(tx));
    const hostReadiness = structuredClone(await ports.readHostReadiness(tx));
    const projection = projectRuntimeCapabilityReadiness({
      registeredCapabilities,
      preset,
      tenantConfig,
      principal,
      hostReadiness,
      target: ref,
    });
    const needsAuthority = projection.approvalRequired || descriptor.approvalPolicy === 'policy_conditional'
      || descriptor.preconditions.length > 0;
    if (projection.flags.executable && needsAuthority && typeof ports.assertActionEvidence !== 'function') {
      return { descriptor, principal, revision: tenantConfig?.revision, projection: {
        ...projection, state: 'preview_only' as const, unavailableReason: 'runtime_not_ready' as const,
        flags: { ...projection.flags, executable: false, previewOnly: true }
      } };
    }
    return { descriptor, projection, principal, revision: tenantConfig?.revision };
  }

  type Selection = Awaited<ReturnType<typeof resolveCurrentProjection>>;
  const samePrincipal = (a: RuntimePrincipalSnapshot, b: RuntimePrincipalSnapshot) =>
    a.tenantId === b.tenantId && a.userId === b.userId && a.workspaceId === b.workspaceId
    && a.businessScope?.kind === b.businessScope?.kind
    && (a.businessScope?.kind !== 'container' || b.businessScope?.kind === 'container'
      && a.businessScope.type === b.businessScope.type && a.businessScope.id === b.businessScope.id);
  async function revalidate(selection: Selection, ref: RuntimeCapabilityRef, tx?: CommitTx) {
    const current = await resolveCurrentProjection(ref, tx);
    if (current.projection.state !== 'executable' || !samePrincipal(selection.principal, current.principal)
      || current.revision !== selection.revision || current.projection.approvalRequired !== selection.projection.approvalRequired)
      throw new CapabilityChannelError('AI_ACCESS_DENIED', '当前主体、业务范围或能力配置已变化');
    return current;
  }

  function assertLive(signal?: AbortSignal) {
    if (signal?.aborted) throw new CapabilityChannelError('AI_ACCESS_DENIED', '请求已取消');
  }
  const uncertain = (error: unknown) => defaultUncertainCommitError(error) || ports.isUncertainCommitError?.(error) === true;
  async function verifyEvidence(selection: Selection, request: FastPathExecutionRequest<unknown>, tx?: CommitTx) {
    const { descriptor, projection, principal, revision } = selection;
    const checkpoints = request.satisfiedCheckpoints ?? [];
    const proof = request.approvalProof;
    if (!descriptor.preconditions.length && !projection.approvalRequired
      && descriptor.approvalPolicy === 'none' && !proof && !checkpoints.length) return;
    const ids = new Set(checkpoints.map(item => item.checkpointId));
    if (ids.size !== checkpoints.length || checkpoints.some(item => !item.evidenceRef.trim() || !item.checkpointId.trim())
      || descriptor.preconditions.some(id => !ids.has(id)))
      throw new CapabilityChannelError('AI_CHECKPOINT_UNSATISFIED', '前置检查点证据不完整或重复');
    if (projection.approvalRequired && !proof)
      throw new CapabilityChannelError('AI_APPROVAL_REQUIRED', '本次操作需要原审批决定');
    const payloadHash = computeCanonicalPayloadHash(request.input);
    if (proof) {
      if (proof.status !== 'approved' || !proof.approvalId.trim() || !isAiExtensibleProposalTarget(proof.target)
        || proof.target.startsWith('core:') && !proof.target.startsWith(`core:${descriptor.coreId}:`)
        || descriptor.proposalTarget !== undefined && proof.target !== descriptor.proposalTarget
        || !Number.isSafeInteger(proof.targetVersion) || proof.targetVersion < 1 || proof.payloadHash !== payloadHash)
        throw new CapabilityChannelError('AI_APPROVAL_MISMATCH', '审批决定与本次操作不符');
      if (request.expectedRevision !== undefined && proof.targetVersion !== request.expectedRevision)
        throw new CapabilityChannelError('AI_REVISION_CONFLICT', '审批版本与提交版本不一致');
    }
    if (!ports.assertActionEvidence || revision === undefined)
      throw new CapabilityChannelError('AI_ACCESS_DENIED', '缺少原审批、策略或检查点核验服务');
    await ports.assertActionEvidence(structuredClone({ descriptor, principal, preset, configurationRevision: revision,
      payloadHash, expectedRevision: request.expectedRevision, idempotencyKey: request.idempotencyKey,
      approvalRequired: projection.approvalRequired, approvalProof: proof, checkpoints }), tx);
  }

  return Object.freeze({
    activeFastPathCount: () => activeFastPathCount,

    async inspectReadiness(ref: RuntimeCapabilityRef): Promise<CapabilityReadinessProjection> {
      const { projection } = await resolveCurrentProjection(structuredClone(ref));
      return structuredClone(projection);
    },

    async executeFastPath<Input, Output>(
      request: FastPathExecutionRequest<Input>,
      executor: (args: Readonly<{ input: Input; projectionPolicy: string; idempotencyKey?: string; expectedRevision?: number; signal?: AbortSignal }>) => Promise<Output>,
    ): Promise<FastPathExecutionResult<Output>> {
      const { signal, ...data } = request;
      assertLive(signal);
      request = { ...structuredClone(data), signal };
      const selection = await resolveCurrentProjection(request.capability);
      const { descriptor, projection } = selection;
      if (descriptor.effectLevel === 'commit') {
        throw new CapabilityChannelError('AI_CHANNEL_MISMATCH', `commit 能力禁止走快通道: ${refKey(request.capability)}`);
      }
      if (projection.state !== 'executable') {
        const code = projection.unavailableReason === 'tenant_disabled' || projection.unavailableReason === 'not_in_tenant_restriction'
          ? 'AI_CAPABILITY_DISABLED'
          : 'AI_ACCESS_DENIED';
        throw new CapabilityChannelError(code, `能力当前不可执行 (${projection.state}/${projection.unavailableReason ?? 'unknown'})`);
      }
      if (descriptor.effectLevel === 'draft' && !request.idempotencyKey?.trim())
        throw new CapabilityChannelError('AI_IDEMPOTENCY_REQUIRED', '保存草稿必须携带原操作键');
      if (activeFastPathCount >= maxFastPath) {
        throw new CapabilityChannelError('AI_CONCURRENCY_EXCEEDED', `快通道并发已达上限 (${maxFastPath})`);
      }

      let started = false, returned = false;
      activeFastPathCount += 1;
      try {
        await verifyEvidence(selection, request);
        await revalidate(selection, request.capability);
        assertLive(signal);
        started = true;
        const output = await executor({
          input: request.input,
          projectionPolicy: descriptor.projectionPolicy,
          idempotencyKey: request.idempotencyKey,
          expectedRevision: request.expectedRevision,
          signal: request.signal,
        });
        returned = true;
        // Reads may have waited on another service. A lost grant prevents
        // delivery. Never dispatch the operation again on a delivery failure.
        await revalidate(selection, request.capability);
        assertLive(signal);
        return Object.freeze({
          status: 'ok' as const,
          channel: 'fast_path' as const,
          effectLevel: descriptor.effectLevel,
          capability: request.capability,
          projectionPolicy: descriptor.projectionPolicy,
          output,
        });
      } catch (error) {
        if (descriptor.effectLevel === 'draft' && descriptor.reconcileRead && request.idempotencyKey && started
          && (returned || signal?.aborted || uncertain(error))) {
          return Object.freeze({ status: 'AI_RESULT_UNKNOWN' as const, channel: 'fast_path' as const,
            effectLevel: 'draft' as const, capability: request.capability, idempotencyKey: request.idempotencyKey,
            reconcileRead: structuredClone(descriptor.reconcileRead) });
        }
        throw error;
      } finally {
        activeFastPathCount -= 1;
      }
    },

    async executeCommitPath<Input, Output>(
      request: CommitPathExecutionRequest<Input>,
      executor: (tx: CommitTx, args: Readonly<{
        input: Input;
        idempotencyKey: string;
        expectedRevision?: number;
        projectionPolicy: string;
        signal?: AbortSignal;
      }>) => Promise<Output>,
    ): Promise<CommitPathExecutionResult<Output>> {
      const { signal, ...data } = request;
      assertLive(signal);
      request = { ...structuredClone(data), signal };
      const selection = await resolveCurrentProjection(request.capability);
      const { descriptor, projection } = selection;
      if (descriptor.effectLevel !== 'commit') {
        throw new CapabilityChannelError('AI_CHANNEL_MISMATCH', `非 commit 能力无需走重型提交通道: ${refKey(request.capability)}`);
      }
      if (!request.idempotencyKey || !request.idempotencyKey.trim()) {
        throw new CapabilityChannelError('AI_IDEMPOTENCY_REQUIRED', 'commit 写入必须携带不可变幂等键');
      }
      if (!descriptor.reconcileRead) {
        throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', `commit 能力缺少原结果核对口: ${refKey(request.capability)}`);
      }
      if (projection.state !== 'executable') {
        const code = projection.unavailableReason === 'tenant_disabled' || projection.unavailableReason === 'not_in_tenant_restriction'
          ? 'AI_CAPABILITY_DISABLED'
          : 'AI_ACCESS_DENIED';
        throw new CapabilityChannelError(code, `commit 能力当前不可执行 (${projection.state}/${projection.unavailableReason ?? 'unknown'})`);
      }

      // Snapshot first. Approval and checkpoint authority is re-read inside
      // the original transaction, bound to the exact input passed to executor.
      assertLive(signal);
      let started = false, returned = false;
      try {
        const output = await ports.withCommitTransaction(
          {
            capability: structuredClone(request.capability),
            idempotencyKey: request.idempotencyKey,
            expectedRevision: request.expectedRevision,
          },
          async tx => {
            if (started) throw new CapabilityChannelError('AI_REVISION_CONFLICT', '原操作已派发，请先核对原收据');
            assertLive(signal);
            const current = await revalidate(selection, request.capability, tx);
            await verifyEvidence(current, request, tx);
            assertLive(signal);
            if (started) throw new CapabilityChannelError('AI_REVISION_CONFLICT', '原操作已派发，请先核对原收据');
            started = true;
            const result = await executor(tx, {
              input: request.input,
              idempotencyKey: request.idempotencyKey,
              expectedRevision: request.expectedRevision,
              projectionPolicy: descriptor.projectionPolicy,
              signal: request.signal,
            });
            returned = true;
            return result;
          },
        );
        if (!returned) throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '未取得原操作结果');
        assertLive(signal);
        await revalidate(selection, request.capability);
        assertLive(signal);
        return Object.freeze({
          status: 'committed' as const,
          channel: 'commit_path' as const,
          capability: request.capability,
          idempotencyKey: request.idempotencyKey,
          reconcileRead: structuredClone(descriptor.reconcileRead),
          output,
        });
      } catch (error) {
        if (started && (returned || signal?.aborted || uncertain(error))) {
          // 超时/断线/未知结果一律落 AI_RESULT_UNKNOWN，绝不换幂等键重试或假设已回滚
          return Object.freeze({
            status: 'AI_RESULT_UNKNOWN' as const,
            channel: 'commit_path' as const,
            capability: request.capability,
            idempotencyKey: request.idempotencyKey,
            reconcileRead: structuredClone(descriptor.reconcileRead),
            reason: 'commit_outcome_uncertain',
          });
        }
        throw error;
      }
    },

    /** 历史/unknown 结果核对口：即使原 commit 能力被租户后续停用，只要当前主体仍具备
     * reconcileRead 所需读权限，仍可按原幂等键只读对账，避免结果被误删或悬空。 */
    async executeReconcileRead<Output>(
      request: ReconcileReadRequest,
      reader: (args: Readonly<{
        idempotencyKey: string;
        reconcileRead: RuntimeCapabilityRef;
        projectionPolicy: string;
        signal?: AbortSignal;
      }>) => Promise<Output>,
    ): Promise<ReconcileReadResult<Output>> {
      const { signal, ...data } = request;
      assertLive(signal);
      request = { ...structuredClone(data), signal };
      if (!request.idempotencyKey || !request.idempotencyKey.trim()) {
        throw new CapabilityChannelError('AI_IDEMPOTENCY_REQUIRED', '原结果核对必须提供原幂等键');
      }
      const commitDescriptor = findDescriptor(request.commitCapability);
      if (!['draft', 'commit'].includes(commitDescriptor.effectLevel) || !commitDescriptor.reconcileRead) {
        throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', `能力未声明原结果核对口: ${refKey(request.commitCapability)}`);
      }
      const readDescriptor = findDescriptor(commitDescriptor.reconcileRead);
      if (readDescriptor.effectLevel !== 'read') {
        throw new CapabilityChannelError('AI_CHANNEL_MISMATCH', 'reconcileRead 必须指向只读能力');
      }
      const principal = structuredClone(await ports.readCurrentPrincipal());
      const canRead = (snapshot: RuntimePrincipalSnapshot) => !!snapshot.tenantId && !!snapshot.userId
        && inScope(readDescriptor, snapshot) && readDescriptor.permissions.length > 0
        && principalHasAllPermissions(snapshot, readDescriptor.permissions);
      if (!canRead(principal)) {
        throw new CapabilityChannelError('AI_ACCESS_DENIED', '当前主体缺少原结果核对读权限');
      }
      assertLive(signal);
      const output = await reader({
        idempotencyKey: request.idempotencyKey,
        reconcileRead: structuredClone(commitDescriptor.reconcileRead),
        projectionPolicy: readDescriptor.projectionPolicy,
        signal: request.signal,
      });
      const latest = await ports.readCurrentPrincipal();
      assertLive(signal);
      if (!samePrincipal(principal, latest) || !canRead(latest))
        throw new CapabilityChannelError('AI_ACCESS_DENIED', '原结果读取范围已变化');
      return Object.freeze({
        status: 'reconciled' as const,
        channel: 'fast_path' as const,
        commitCapability: request.commitCapability,
        reconcileRead: structuredClone(commitDescriptor.reconcileRead),
        idempotencyKey: request.idempotencyKey,
        output,
      });
    },
  });
}
