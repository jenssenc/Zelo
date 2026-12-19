/** 公共单一 Gateway 执行与账务编排，当前权限、工具和原收据经宿主端口复验。
 * 保留原派发占用、财务单账、等待清理与 unknown，业务判断留注册参加者。 */
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import type { AiGatewayIntentDraft } from '@rental-os/platform-contracts/ai-gateway';
import { gatewayTextIntentBindingSchema, prepareGatewayIntent, prepareGatewayTextIntent, prepareGatewayEmbeddingProbeIntent,
  prepareGatewayNativeToolResultIntent, type GatewayTextIntentBinding } from './gateway-intent';
import { nativeToolCallSchema, type ResolvedNativeToolResult } from './model-input/native-tool-result.ports';
import type { GatewayAccountingCall } from './gateway-accounting.ports';
import type { AiDispatchBinding } from './invocation-dispatch.service';
import type { AiProfileCapability, AiProfileScope } from './provider-profile.ports';
import type { ProviderRouteDecision } from './provider-router.ports';
import { GatewayDeadline } from './gateway-deadline';
import { ModelGatewayError, modelProtocolRequestSchema, modelRequestSchema, modelUsageSchema, modelReasoningEvidenceSchema, modelEmbeddingEvidenceSchema, type GatewayContext, type ModelProtocolRequest, type ModelRequest, type ModelUsage } from './model-gateway.ports';
import type { UnifiedGatewayPorts, GatewayInvocationResult, GatewayStreamEvent } from './unified-ai-gateway.ports';
import type { GatewayToolResultPolicy } from './gateway-tool-policy.ports';
import { gatewayRoutingBinding } from './gateway-routing.service';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { gatewayCapacityRequest, type GatewayCapacityLease } from './gateway-capacity.ports';
import { retainGatewayCapacityPromise, retainGatewayCapacityIterator } from './gateway-capacity.service';

type UnresolvedRequest = Omit<ModelRequest, 'model'> & { model?: string };
type UnresolvedProtocolRequest = Omit<ModelProtocolRequest, 'model'> & { model?: string };
type IntentExecutionBinding = GatewayTextIntentBinding & { intentHash: string };
type CompletionAttempt = { budgetStarted: boolean; finishStarted: boolean };
const textResultSchema = z.object({
  text: z.string().max(128000), usage: modelUsageSchema.optional(),
  toolRequests: z.array(z.never()).max(0).optional()
}).strict();

// Internal workspace facade with token-bound dispatch ownership; public C03 mapping remains separate.
export class UnifiedAiGatewayService {
  private readonly intentBinding?: GatewayTextIntentBinding;
  constructor(private readonly ports: UnifiedGatewayPorts, private readonly deadlineMs = 120_000, intentBinding?: GatewayTextIntentBinding,
    private readonly toolPolicy: GatewayToolResultPolicy<unknown> | undefined = ports?.toolPolicy) {
    if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 120_000) throw new ModelGatewayError('CONFIG_INVALID');
    if (ports.capacity !== undefined && typeof ports.capacity?.acquire !== 'function') throw new ModelGatewayError('CONFIG_INVALID');
    if (toolPolicy !== undefined && (typeof toolPolicy?.validateToolRequest !== 'function'
      || typeof toolPolicy?.validateNativeToolCall !== 'function')) throw new ModelGatewayError('CONFIG_INVALID');
    if (intentBinding !== undefined) {
      const parsed = gatewayTextIntentBindingSchema.safeParse(intentBinding);
      if (!parsed.success) throw new ModelGatewayError('CONFIG_INVALID');
      this.intentBinding = Object.freeze(parsed.data);
    }
  }

  // Workspace-only C03 input bridge. Public actual/evidence/result envelopes are not fabricated here.
  private policy(binding: GatewayTextIntentBinding) {
    const { routeScene: _, ...policy } = binding;
    return policy;
  }
  async invokeTextIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    context = structuredClone(context); intent = structuredClone(intent);
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    const binding = this.intentBinding;
    if (!binding) throw new ModelGatewayError('CONFIG_INVALID');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayTextIntent(intent, this.policy(binding), 'invoke'));
      return await this.invokeRequest(context, prepared.request, signal, { ...binding, intentHash: prepared.intentHash }, life);
    } finally { life.close(); }
  }

  async invokeNativeToolResultIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    const binding = this.intentBinding, resolver = this.ports.nativeToolResults;
    if (!binding?.nativeToolResults || binding.routeScene !== 'chat' || !this.toolPolicy || !resolver
      || typeof this.ports.transport.invokeNativeToolResult !== 'function') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayNativeToolResultIntent(
        intent, this.policy(binding), context, resolver, life.controller.signal));
      return await this.invokeRequest(context, prepared.request, signal,
        { ...binding, intentHash: prepared.intentHash }, life, prepared.nativeResult);
    } finally { life.close(); }
  }

  async invokeEmbeddingProbeIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    context = structuredClone(context); intent = structuredClone(intent);
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    const binding = this.intentBinding;
    if (!binding || binding.embeddingProbe !== true || binding.routeScene !== 'embedding') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayEmbeddingProbeIntent(intent, this.policy(binding)));
      return await this.invokeRequest(context, prepared.request, signal, { ...binding, intentHash: prepared.intentHash }, life);
    } finally { life.close(); }
  }

  async *streamTextIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    context = structuredClone(context); intent = structuredClone(intent);
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    const binding = this.intentBinding;
    if (!binding) throw new ModelGatewayError('CONFIG_INVALID');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayTextIntent(intent, this.policy(binding), 'stream'));
      yield* this.streamRequest(context, prepared.request, signal, { ...binding, intentHash: prepared.intentHash }, life);
    } finally { life.close(); }
  }

  async invokeIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    context = structuredClone(context); intent = structuredClone(intent);
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    const binding = this.intentBinding;
    if (!binding) throw new ModelGatewayError('CONFIG_INVALID');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayIntent(intent, this.policy(binding), 'invoke', context, this.ports.media, life.controller.signal));
      return await this.invokeRequest(context, prepared.request, signal, { ...binding, intentHash: prepared.intentHash }, life);
    } finally { life.close(); }
  }

  async *streamIntent(context: GatewayContext, intent: AiGatewayIntentDraft, signal?: AbortSignal) {
    context = structuredClone(context); intent = structuredClone(intent);
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    const binding = this.intentBinding;
    if (!binding) throw new ModelGatewayError('CONFIG_INVALID');
    const life = this.deadline(signal);
    try {
      const prepared = await life.wait(() => prepareGatewayIntent(intent, this.policy(binding), 'stream', context, this.ports.media, life.controller.signal));
      yield* this.streamRequest(context, prepared.request, signal, { ...binding, intentHash: prepared.intentHash }, life);
    } finally { life.close(); }
  }

  private deadline(signal?: AbortSignal) { return new GatewayDeadline(this.deadlineMs, signal); }

  private deliveryTiming(start: number, firstText: number | null = null) {
    const duration = performance.now() - start;
    if (!Number.isFinite(duration) || duration < 0 || firstText !== null && (firstText < 0 || firstText > duration)) {
      throw new ModelGatewayError('INVALID_RESPONSE');
    }
    return { version: 'gateway-delivery-time-1' as const, transportWallMs: Math.floor(duration),
      firstValidatedTextMs: firstText === null ? null : Math.floor(firstText) };
  }

  /** Platform calls carry no tenant/workspace attribution; the audit port
   * records null and the platform audit implementation owns its journal. */
  private attribution(context: Readonly<GatewayContext>): { tenantId: string | null; workspaceId: string | null } {
    return { tenantId: 'tenantId' in context ? context.tenantId : null,
      workspaceId: 'workspaceId' in context ? context.workspaceId : null };
  }
  private async assertMediaCurrent(context: GatewayContext, request: UnresolvedRequest | UnresolvedProtocolRequest, signal: AbortSignal) {
    const references = request.messages.flatMap(message => typeof message.content === 'string' ? []
      : message.content.filter(part => part.kind !== 'text').map(part => ({ kind: part.kind,
        attachmentId: part.attachmentId, attachmentRevision: part.attachmentRevision,
        mediaType: part.mediaType, contentHash: part.contentHash })));
    if (!references.length) return;
    const media = this.ports.media;
    if (typeof media?.assertCurrent !== 'function') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    try { await media.assertCurrent(structuredClone(context), structuredClone(references), signal); }
    catch (error) { if (error instanceof ModelGatewayError) throw error; throw new ModelGatewayError('FORBIDDEN'); }
    if (signal.aborted) throw new ModelGatewayError('CANCELLED');
  }

  private assertBudget() {
    const budget = this.ports.budget;
    if (typeof this.ports.audit?.append !== 'function') throw new ModelGatewayError('CONFIG_INVALID');
    if ([budget?.reserve, budget?.dispatch, budget?.recordUsage, budget?.settle, budget?.abandon]
      .some(method => typeof method !== 'function')) throw new ModelGatewayError('CONFIG_INVALID');
  }

  private inputBinding(request: ModelProtocolRequest, route: ProviderRouteDecision, streaming: boolean, native?: ResolvedNativeToolResult) {
    const transport = this.ports.transport;
    if (!transport || typeof transport[native ? 'invokeNativeToolResult' : streaming ? 'stream' : 'invoke'] !== 'function')
      throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    const value = native
      ? transport.nativeInputBoundHash?.(structuredClone(request), structuredClone(route), structuredClone(native))
      : transport.inputBoundHash?.(structuredClone(request), structuredClone(route), streaming);
    // A protocol without counting can return undefined. A malformed assertion
    // must never degrade into an unbound reservation or consume a dispatch ID.
    if (value !== undefined && (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)))
      throw new ModelGatewayError('CONFIG_INVALID');
    return value;
  }

  private async reserveBudget(call: GatewayAccountingCall, life: GatewayDeadline, capture: (id: string) => void) {
    const signal = life.controller.signal;
    let pending = false, stopped = false;
    try {
      return await life.wait(async () => {
        // Start tracking only inside the deadline. A timeout before this point has no budget effect.
        pending = true;
        let id: string | undefined;
        try { id = (await this.ports.budget.reserve(structuredClone(call)))?.id; }
        catch (error) {
          if (error instanceof ModelGatewayError && ['BUDGET_UNAVAILABLE', 'FORBIDDEN', 'INVALID_REQUEST', 'CONFIG_INVALID'].includes(error.code))
            pending = false;
          throw error;
        }
        if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(id))
          throw new ModelGatewayError('ACCOUNTING_PENDING');
        pending = false;
        if (stopped) {
          // The caller's cleanup window may already have ended. Observe this one late release independently.
          await this.ports.budget.abandon(structuredClone(call), id, 'LATE_RESERVATION');
        } else capture(id);
        return { id };
      });
    }
    catch (error) {
      if (pending) throw new ModelGatewayError('ACCOUNTING_PENDING');
      const observer = this.ports.observation?.budgetDenied ? this.ports.observation : this.ports.audit;
      if (error instanceof ModelGatewayError && error.code === 'BUDGET_UNAVAILABLE' && observer.budgetDenied && !signal.aborted) {
        // Observation is optional and bounded. Its absence/failure must not
        // change a budget denial into permission, refund evidence or a retry.
        const wait = new GatewayDeadline(1000, signal);
        try { await wait.wait(() => observer.budgetDenied!({ call: structuredClone(call), code: 'BUDGET_UNAVAILABLE' }, wait.controller.signal)); }
        catch { /* unrecorded observation stays unrecorded; original denial wins */ }
        finally { wait.close(); }
      }
      throw error;
    } finally { stopped = true; }
  }
  private async completeCall(life: GatewayDeadline, mode: 'invoke' | 'stream', call: GatewayAccountingCall,
    reservationId: string, usage: ModelUsage | undefined, attempt: CompletionAttempt) {
    // Start ownership inside wait: expiry before the callback leaves cleanup
    // responsible. Once submitted, a lost reply cannot authorize another write.
    await life.wait(() => {
      attempt.budgetStarted = true;
      return usage
        ? this.ports.budget.settle(structuredClone(call), reservationId, `${mode}:${call.request.callId}`, structuredClone(usage))
        : this.ports.budget.abandon(structuredClone(call), reservationId, 'USAGE_UNAVAILABLE');
    });
    await life.wait(() => {
      attempt.finishStarted = true;
      return this.ports.dispatch.finish(structuredClone(call.binding), 'completed');
    });
  }

  private async failedCall(life: GatewayDeadline, failure: ModelGatewayError, dispatchStarted: boolean, dispatched: boolean,
    attempt: CompletionAttempt, completed: boolean,
    binding?: AiDispatchBinding, call?: GatewayAccountingCall, reservationId?: string) {
    // A budget dispatch can commit before the final authority check and before transport is entered.
    let pending = failure.code === 'ACCOUNTING_PENDING' || (dispatchStarted && !dispatched)
      || (attempt.budgetStarted && !completed);
    if (call && reservationId && !attempt.budgetStarted) {
      try {
        await life.cleanup(() => this.ports.budget.abandon(structuredClone(call), reservationId,
          dispatchStarted ? 'DISPATCH_UNKNOWN' : 'DISPATCH_NOT_STARTED'));
      } catch { pending = true; }
    }
    if (binding && !attempt.finishStarted) {
      try { await life.cleanup(() => this.ports.dispatch.finish(structuredClone(binding), pending || dispatched ? 'unknown' : 'cancelled')); }
      catch { pending = true; }
    }
    return pending ? new ModelGatewayError('ACCOUNTING_PENDING') : failure;
  }
  private async capacity(context: GatewayContext, profile: import('./provider-profile.ports').AiProviderProfileRecord,
    callId: string, life: GatewayDeadline, capture: (lease: GatewayCapacityLease) => void) {
    const capacity = this.ports.capacity;
    if (!capacity) return;
    await life.wait(() => capacity.acquire(gatewayCapacityRequest(context, profile, callId, life.expiresAt), life.controller.signal)
      .then(lease => {
        if (!lease || typeof lease.release !== 'function') throw new ModelGatewayError('CONFIG_INVALID');
        if (life.controller.signal.aborted) { lease.release(); throw new ModelGatewayError(life.reason() ?? 'CANCELLED'); }
        capture(lease);
      }));
  }

  private usageRecorder(value: GatewayAccountingCall, reservationId: string) {
    const call = structuredClone(value);
    let fingerprint: string | undefined, pending: Promise<void> | undefined;
    return (valueUsage: ModelUsage): Promise<void> => {
      const parsed = textResultSchema.shape.usage.unwrap().safeParse(valueUsage);
      if (!parsed.success) return Promise.reject(new ModelGatewayError('INVALID_RESPONSE'));
      const usage = parsed.data, hash = requestFingerprint(usage);
      if (pending) return hash === fingerprint ? pending : Promise.reject(new ModelGatewayError('INVALID_RESPONSE'));
      fingerprint = hash;
      // Receipt persistence has its own bounded accounting wait, independent
      // of caller cancellation or revoked text delivery. A lost write response
      // stays unknown: reuse this promise, never automatically write it again.
      const receiptDeadline = new GatewayDeadline(5000);
      pending = receiptDeadline.wait(() => this.ports.budget.recordUsage(structuredClone(call), reservationId, usage))
        .finally(() => receiptDeadline.close());
      return pending;
    };
  }

  private input(request: ModelRequest): ModelRequest {
    const parsed = modelRequestSchema.safeParse(request);
    if (!parsed.success) throw new ModelGatewayError('INVALID_REQUEST');
    return parsed.data;
  }

  private textResult(value: unknown, structured = false, tools = false, reasoning = false, embedding = false): GatewayInvocationResult {
    // Task composition captures these validated IDs before this projection.
    // Format-only consumers still receive the original C03 toolRequests, not
    // private IDs or an INVALID_RESPONSE caused solely by the new private field.
    if (tools && value && typeof value === 'object' && !Array.isArray(value) && 'nativeToolCalls' in value) {
      const { nativeToolCalls, ...visible } = value as Record<string, unknown>;
      if (!z.array(nativeToolCallSchema).max(8).safeParse(nativeToolCalls).success
        || (nativeToolCalls as unknown[]).some(call => !this.toolPolicy?.validateNativeToolCall(call)))
        throw new ModelGatewayError('INVALID_RESPONSE');
      value = visible;
    }
    const parsed = (embedding ? textResultSchema.extend({ text: z.literal(''), usage: modelUsageSchema,
      embeddingEvidence: modelEmbeddingEvidenceSchema }) : reasoning ? textResultSchema.extend({ reasoningEvidence: modelReasoningEvidenceSchema }) : structured ? textResultSchema.extend({ structuredOutput: z.record(z.unknown()) })
      : tools ? textResultSchema.extend({ toolRequests: z.array(z.unknown()).max(8).optional() }) : textResultSchema).safeParse(value);
    if (!parsed.success) throw new ModelGatewayError('INVALID_RESPONSE');
    if (embedding && (!parsed.data.usage || parsed.data.usage.inputTokens <= 0 || parsed.data.usage.outputTokens !== 0)) throw new ModelGatewayError('INVALID_RESPONSE');
    if (reasoning) {
      const evidence = modelReasoningEvidenceSchema.safeParse('reasoningEvidence' in parsed.data ? parsed.data.reasoningEvidence : undefined);
      if (!evidence.success || !parsed.data.usage || evidence.data.reasoningTokens > parsed.data.usage.outputTokens) throw new ModelGatewayError('INVALID_RESPONSE');
    }
    if ((structured || tools || reasoning || embedding) && Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > 131072) throw new ModelGatewayError('INVALID_RESPONSE');
    if (tools && parsed.data.toolRequests?.some(value => !this.toolPolicy?.validateToolRequest(value))) throw new ModelGatewayError('INVALID_RESPONSE');
    if (structured) {
      let decoded: unknown;
      try { decoded = JSON.parse(parsed.data.text); } catch { throw new ModelGatewayError('INVALID_RESPONSE'); }
      if (!('structuredOutput' in parsed.data) || requestFingerprint(decoded) !== requestFingerprint(parsed.data.structuredOutput)) {
        throw new ModelGatewayError('INVALID_RESPONSE');
      }
    }
    return parsed.data;
  }

  private required(request: UnresolvedRequest | UnresolvedProtocolRequest, stream = false): AiProfileCapability[] {
    if (request.features?.includes('embedding')) {
      if (stream || request.features.length !== 1) throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
      return ['embedding'];
    }
    const capabilities: AiProfileCapability[] = ['text'];
    if (stream) capabilities.push('streaming');
    for (const feature of request.features ?? []) {
      if (feature === 'tools') capabilities.push('tools');
      else if (feature === 'structuredOutput') capabilities.push('structured_output');
      else if (feature === 'streaming') capabilities.push('streaming');
      else if (feature === 'image') capabilities.push('vision');
      else if (feature === 'audio') capabilities.push('audio');
      else if (feature === 'reasoning') capabilities.push('reasoning');
      else throw new ModelGatewayError('INVALID_REQUEST');
    }
    return [...new Set(capabilities)];
  }

  async invoke(context: GatewayContext, request: ModelRequest, signal?: AbortSignal): Promise<GatewayInvocationResult> {
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    return this.invokeRequest(context, this.input(request), signal);
  }

  private async invokeRequest(context: GatewayContext, request: UnresolvedRequest | UnresolvedProtocolRequest, signal?: AbortSignal,
    intentBinding?: IntentExecutionBinding, intentLife?: GatewayDeadline, nativeResult?: ResolvedNativeToolResult): Promise<GatewayInvocationResult> {
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    this.assertBudget();
    request = structuredClone(request); context = structuredClone(context); nativeResult = nativeResult && structuredClone(nativeResult);
    // Registered format validation precedes routing/admission and never supplies business authority.
    if (request.features?.includes('tools') && !this.toolPolicy) throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    if (nativeResult && !this.toolPolicy?.validateNativeToolCall(nativeResult.call)) throw new ModelGatewayError('INVALID_REQUEST');
    const assertNativeCurrent = async () => {
      if (!nativeResult) return;
      if (!this.ports.nativeToolResults || typeof this.ports.transport.invokeNativeToolResult !== 'function') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
      await this.ports.nativeToolResults.assertCurrent(structuredClone(context), structuredClone(nativeResult), life.controller.signal);
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
    };
    // Attachment reads, routing, admission and the provider share one caller
    // deadline/cleanup budget. Resolving media must not buy a second timeout.
    const life = intentLife ?? this.deadline(signal);
    let scope!: AiProfileScope;
    let binding: AiDispatchBinding | undefined;
    let budgetCall: GatewayAccountingCall | undefined;
    let admissionId: string | undefined, reservationId: string | undefined, dispatchStarted = false, dispatched = false, settled = false, closed = false;
    const completion = { budgetStarted: false, finishStarted: false };
    let capacityLease: GatewayCapacityLease | undefined, capacityTransferred = false;
    try {
      const resolution = structuredClone(await life.wait(() => this.ports.routing.resolve(context, this.required(request))));
      if (intentBinding && resolution.scene !== intentBinding.routeScene) throw new ModelGatewayError('CONFIG_INVALID');
      const route = resolution.route; scope = resolution.consumerScope;
      const parsedTransportRequest = modelProtocolRequestSchema.safeParse({ ...request, model: route.profile.model });
      if (!parsedTransportRequest.success) throw new ModelGatewayError('INVALID_REQUEST');
      const transportRequest = parsedTransportRequest.data;
      request = transportRequest;
      await life.wait(assertNativeCurrent);
      const countRequestHash = this.inputBinding(transportRequest, route, false, nativeResult);
      const hash = requestFingerprint({ request, routing: gatewayRoutingBinding(resolution), ...(intentBinding ? { intentBinding } : {}),
        ...(nativeResult ? { nativeResult } : {}) });
      if (!this.ports.dispatch || typeof this.ports.dispatch.claim !== 'function' || typeof this.ports.dispatch.finish !== 'function') throw new ModelGatewayError('CONFIG_INVALID');
      // Persist readiness before admission/claim/reserve. Native request identity
      // binds the actual resolved original call/result, not just its selector.
      const preparation = { context: structuredClone(context), callId: request.callId,
        intentHash: intentBinding?.intentHash ?? hash, requestHash: hash,
        configurationHash: requestFingerprint(route.profile), profile: structuredClone(route.profile), mode: 'invoke' as const };
      if (this.ports.audit.prepare) await life.wait(() => this.ports.audit.prepare!(preparation, life.controller.signal));
      else await life.wait(() => this.ports.audit.append({ callId: request.callId, ...this.attribution(context),
        event: 'ai.invoke.prepared', status: 'prepared', detail: requestFingerprint(preparation) }));
      // An admission may be shared by concurrent attempts. Only a successful claim owns cleanup.
      const admission = await life.wait(() => this.ports.admission.admit({ scope: structuredClone(scope), actorId: context.actorId, callId: request.callId, requestHash: hash, profileId: route.profile.id, expiresAt: life.expiresAt }));
      binding = { scope: structuredClone(scope) as AiDispatchBinding['scope'], id: admission.id, actorId: context.actorId,
        callId: request.callId, requestHash: hash, profileId: route.profile.id, dispatchId: randomUUID() };
      const token = structuredClone(binding);
      await life.wait(() => this.ports.dispatch.claim(structuredClone(token)).then(() => {
        if (closed) { void life.cleanup(() => this.ports.dispatch.finish(structuredClone(token), 'cancelled')).catch(() => {}); }
        else admissionId = admission.id;
      }));
      // Only the original acknowledged dispatch claimant may wait. A rejected
      // or cancelled wait closes that exact unsent token, with no money reserve.
      await this.capacity(context, route.profile, request.callId, life, lease => { capacityLease = lease; });
      if (capacityLease) {
        await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
        await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
        await life.wait(assertNativeCurrent);
      }
      budgetCall = { context: structuredClone(context), binding: structuredClone(binding), expiresAt: life.expiresAt,
        request: { callId: request.callId, model: transportRequest.model, maxOutputTokens: request.maxOutputTokens, intentHash: intentBinding?.intentHash ?? hash,
          countRequestHash } };
      const call = structuredClone(budgetCall);
      const usage = await this.reserveBudget(call, life, id => { reservationId = id; });
      await life.wait(() => this.ports.audit.append({ callId: request.callId, ...this.attribution(context), event: 'ai.invoke.admitted', status: 'accepted' }));
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
      await life.wait(assertNativeCurrent);
      await life.wait(() => {
        dispatchStarted = true;
        return this.ports.budget.dispatch(structuredClone(call), usage.id);
      });
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
      await life.wait(assertNativeCurrent);
      const recordUsage = this.usageRecorder(call, usage.id);
      const transportStarted = performance.now();
      const beforeDispatch = () => {
        life.assertOpen();
        capacityLease?.assertCurrent?.();
      };
      const invoke = () => nativeResult ? this.ports.transport.invokeNativeToolResult!(structuredClone(context),
        structuredClone(transportRequest), structuredClone(route), life.controller.signal, structuredClone(nativeResult), recordUsage, call.request.countRequestHash, beforeDispatch)
        : this.ports.transport.invoke(structuredClone(context), structuredClone(transportRequest), structuredClone(route), life.controller.signal, recordUsage, call.request.countRequestHash, beforeDispatch);
      const rawResult = structuredClone(await life.wait(() => {
        capacityLease?.assertCurrent?.();
        dispatched = true;
        capacityTransferred = true;
        return retainGatewayCapacityPromise(capacityLease, invoke)
          .then(async value => {
            // Pin the returned payload before receipt persistence yields to its owner.
            const result = structuredClone(value);
            if (result?.usage) await recordUsage(result.usage);
            return result;
          });
      }));
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      await life.wait(assertNativeCurrent);
      if (!rawResult || typeof rawResult.text !== 'string' || rawResult.text.length > 128000)
        throw new ModelGatewayError('INVALID_RESPONSE');
      const result = intentBinding ? this.textResult(rawResult,
        intentBinding.structuredOutput === true && transportRequest.features?.includes('structuredOutput') === true,
        intentBinding.orderExplainTool === true && transportRequest.features?.includes('tools') === true,
        intentBinding.reasoningChannel === true && transportRequest.features?.includes('reasoning') === true,
        intentBinding.embeddingProbe === true && transportRequest.features?.includes('embedding') === true) : rawResult;
      if (this.ports.observation) {
        await life.wait(() => this.ports.observation!.record(structuredClone({ call, reservationId: usage.id, route, result,
          timing: this.deliveryTiming(transportStarted),
          delivery: { mode: 'invoke' as const } })));
      }
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
      await this.completeCall(life, 'invoke', call, usage.id, result.usage, completion);
      settled = true;
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      return { ...result, usageState: result.usage ? 'reported' : 'reconciliation_required' };
    } catch (error) {
      const failure = error instanceof ModelGatewayError ? error : new ModelGatewayError(life.reason() ?? 'PROVIDER_FAILED');
      const terminalCommitted = settled;
      closed = true;
      settled = true;
      throw await this.failedCall(life, failure, dispatchStarted, dispatched, completion, terminalCommitted,
        admissionId ? binding : undefined, budgetCall, reservationId);
    } finally {
      if (!capacityTransferred) capacityLease?.release();
      closed = true;
      life.close();
      if (!settled && (reservationId || admissionId)) {
        if (reservationId && !completion.budgetStarted) { const pendingId = reservationId; try { await life.cleanup(() => this.ports.budget.abandon(structuredClone(budgetCall!), pendingId, 'DISPATCH_UNKNOWN')); } catch { /* durable reconciliation remains pending */ } }
        if (admissionId && !completion.finishStarted) { try { await life.cleanup(() => this.ports.dispatch.finish(structuredClone(binding!), dispatched ? 'unknown' : 'cancelled')); } catch { /* durable state is authoritative */ } }
      }
    }
  }

  async *stream(context: GatewayContext, request: ModelRequest, signal?: AbortSignal): AsyncGenerator<GatewayStreamEvent> {
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    yield* this.streamRequest(context, this.input(request), signal);
  }

  private async *streamRequest(context: GatewayContext, request: UnresolvedRequest | UnresolvedProtocolRequest, signal?: AbortSignal, intentBinding?: IntentExecutionBinding, intentLife?: GatewayDeadline): AsyncGenerator<GatewayStreamEvent> {
    if (signal?.aborted) throw new ModelGatewayError('CANCELLED');
    this.assertBudget();
    request = structuredClone(request); context = structuredClone(context);
    // Streaming requires the same registered tool participant before any admission or accounting effect.
    if (request.features?.includes('tools') && !this.toolPolicy) throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    const life = intentLife ?? this.deadline(signal);
    let scope!: AiProfileScope;
    let binding: AiDispatchBinding | undefined;
    let budgetCall: GatewayAccountingCall | undefined;
    let admissionId: string | undefined, reservationId: string | undefined, dispatchStarted = false, dispatched = false, settled = false, closed = false;
    const completion = { budgetStarted: false, finishStarted: false };
    let capacityLease: GatewayCapacityLease | undefined, capacityTransferred = false;
    let iterator: AsyncIterator<GatewayStreamEvent> | undefined;
    let sourceDone = false;
    let finalResult: GatewayInvocationResult | undefined;
    // Independent of provider token accounting: bounded transient delivery,
    // not a tokenizer, price estimator or a second task resource ledger.
    let eventCount = 0, deltaCount = 0, deltaBytes = 0;
    const deltaDigest = createHash('sha256');
    try {
      const resolution = structuredClone(await life.wait(() => this.ports.routing.resolve(context, this.required(request, true))));
      if (intentBinding && resolution.scene !== intentBinding.routeScene) throw new ModelGatewayError('CONFIG_INVALID');
      const route = resolution.route; scope = resolution.consumerScope;
      const parsedTransportRequest = modelProtocolRequestSchema.safeParse({ ...request, model: route.profile.model });
      if (!parsedTransportRequest.success) throw new ModelGatewayError('INVALID_REQUEST');
      const transportRequest = parsedTransportRequest.data;
      request = transportRequest;
      const countRequestHash = this.inputBinding(transportRequest, route, true);
      const hash = requestFingerprint({ request, routing: gatewayRoutingBinding(resolution), ...(intentBinding ? { intentBinding } : {}) });
      if (!this.ports.dispatch || typeof this.ports.dispatch.claim !== 'function' || typeof this.ports.dispatch.finish !== 'function') throw new ModelGatewayError('CONFIG_INVALID');
      // Persist readiness before admission/claim/reserve. No presence-only gate.
      const preparation = { context: structuredClone(context), callId: request.callId,
        intentHash: intentBinding?.intentHash ?? hash, requestHash: hash,
        configurationHash: requestFingerprint(route.profile), profile: structuredClone(route.profile), mode: 'stream' as const };
      if (this.ports.audit.prepare) await life.wait(() => this.ports.audit.prepare!(preparation, life.controller.signal));
      else await life.wait(() => this.ports.audit.append({ callId: request.callId, ...this.attribution(context),
        event: 'ai.stream.prepared', status: 'prepared', detail: requestFingerprint(preparation) }));
      // An admission may be shared by concurrent attempts. Only a successful claim owns cleanup.
      const admission = await life.wait(() => this.ports.admission.admit({ scope: structuredClone(scope), actorId: context.actorId, callId: request.callId, requestHash: hash, profileId: route.profile.id, expiresAt: life.expiresAt }));
      binding = { scope: structuredClone(scope) as AiDispatchBinding['scope'], id: admission.id, actorId: context.actorId,
        callId: request.callId, requestHash: hash, profileId: route.profile.id, dispatchId: randomUUID() };
      const token = structuredClone(binding);
      await life.wait(() => this.ports.dispatch.claim(structuredClone(token)).then(() => {
        if (closed) { void life.cleanup(() => this.ports.dispatch.finish(structuredClone(token), 'cancelled')).catch(() => {}); }
        else admissionId = admission.id;
      }));
      await this.capacity(context, route.profile, request.callId, life, lease => { capacityLease = lease; });
      if (capacityLease) {
        await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
        await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
      }
      budgetCall = { context: structuredClone(context), binding: structuredClone(binding), expiresAt: life.expiresAt,
        request: { callId: request.callId, model: transportRequest.model, maxOutputTokens: request.maxOutputTokens, intentHash: intentBinding?.intentHash ?? hash,
          countRequestHash } };
      const call = structuredClone(budgetCall);
      const usage = await this.reserveBudget(call, life, id => { reservationId = id; });
      await life.wait(() => this.ports.audit.append({ callId: request.callId, ...this.attribution(context), event: 'ai.stream.admitted', status: 'accepted' }));
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
      await life.wait(() => {
        dispatchStarted = true;
        return this.ports.budget.dispatch(structuredClone(call), usage.id);
      });
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      await life.wait(() => this.assertMediaCurrent(context, transportRequest, life.controller.signal));
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
      const recordUsage = this.usageRecorder(call, usage.id);
      const transportStarted = performance.now();
      let firstText: number | null = null;
      let result: GatewayInvocationResult | undefined;
      const beforeDispatch = () => {
        life.assertOpen();
        capacityLease?.assertCurrent?.();
      };
      beforeDispatch();
      dispatched = true;
      iterator = retainGatewayCapacityIterator(this.ports.transport.stream(structuredClone(context), structuredClone(transportRequest), structuredClone(route),
        life.controller.signal, recordUsage, call.request.countRequestHash, beforeDispatch)[Symbol.asyncIterator](), capacityLease);
      capacityTransferred = true;
      while (true) {
        const item = await life.wait(() => iterator!.next().then(async value => {
          const item = structuredClone(value);
          if (!item.done && !result && item.value?.kind === 'result' && item.value.result?.usage) await recordUsage(item.value.result.usage);
          return item;
        }));
        if (item.done) { sourceDone = true; break; }
        if (++eventCount > 4094) throw new ModelGatewayError('INVALID_RESPONSE');
        const event = item.value;
        if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
        if (!event || result) throw new ModelGatewayError('INVALID_RESPONSE');
        if (event.kind === 'result') {
          if (!event.result || typeof event.result.text !== 'string' || event.result.text.length > 128000
            || Buffer.byteLength(event.result.text, 'utf8') > 512000) throw new ModelGatewayError('INVALID_RESPONSE');
          result = intentBinding ? this.textResult(event.result) : structuredClone(event.result);
        } else if (event.kind === 'text_delta' && typeof event.delta === 'string') {
          const delta = event.delta;
          if (delta.length > 128000 || (deltaBytes += Buffer.byteLength(delta, 'utf8')) > 512000) throw new ModelGatewayError('INVALID_RESPONSE');
          deltaCount++;
          deltaDigest.update(delta, 'utf8');
          await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
          if (delta.length && firstText === null) firstText = performance.now() - transportStarted;
          yield { kind: 'text_delta', delta };
        } else throw new ModelGatewayError('INVALID_RESPONSE');
      }
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
      if (!result) throw new ModelGatewayError('PROVIDER_FAILED');
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      if (this.ports.observation) {
        await life.wait(() => this.ports.observation!.record(structuredClone({ call, reservationId: usage.id, route, result,
          timing: this.deliveryTiming(transportStarted, firstText),
          delivery: { mode: 'stream' as const, eventCount, deltaCount, deltaBytes, deltaHash: deltaDigest.digest('hex') } })));
      }
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
      await this.completeCall(life, 'stream', call, usage.id, result.usage, completion);
      settled = true;
      await life.wait(() => this.ports.routing.assertCurrent(context, structuredClone(resolution)));
      if (life.controller.signal.aborted) throw new ModelGatewayError(life.reason() ?? 'CANCELLED');
      finalResult = result;
    } catch (error) {
      const failure = error instanceof ModelGatewayError ? error : new ModelGatewayError(life.reason() ?? 'PROVIDER_FAILED');
      const terminalCommitted = settled;
      closed = true;
      settled = true;
      throw await this.failedCall(life, failure, dispatchStarted, dispatched, completion, terminalCommitted,
        admissionId ? binding : undefined, budgetCall, reservationId);
    } finally {
      if (!capacityTransferred) capacityLease?.release();
      life.controller.abort();
      closed = true;
      life.close();
      if (!settled) {
        if (reservationId && !completion.budgetStarted) { const pendingId = reservationId; try { await life.cleanup(() => this.ports.budget.abandon(structuredClone(budgetCall!), pendingId, 'CONSUMER_STOPPED')); } catch { /* durable reconciliation remains pending */ } }
        if (admissionId && !completion.finishStarted) { try { await life.cleanup(() => this.ports.dispatch.finish(structuredClone(binding!), dispatched ? 'unknown' : 'cancelled')); } catch { /* durable state is authoritative */ } }
      }
      if (iterator?.return && !sourceDone) {
        try { await life.cleanup(() => iterator!.return!()); } catch { /* bounded abandonment; durable state remains pending */ }
      }
    }
    if (!finalResult) throw new ModelGatewayError('INVALID_RESPONSE');
    yield { kind: 'result', result: finalResult };
  }
}
