/** 当前签名请求的工单AI组合：原正文保护、Auth、Task/C05及业务原收据。
 * 缺数据/事务/执行证据就拒绝装配，不创建模型配置、默认发布或后台工作者。
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { ForbiddenException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { PlatformAuthService, PlatformPrincipalAuthority, SecretBox, SubscriptionService } from "@rental-os/platform-server";
import type { PlatformDiagnosticRecorder } from '@rental-os/platform-server/diagnostics';
import { TicketError, type TicketAiRouteState } from "@rental-os/example-tickets-core";
import { TICKETS_AI_TASK_ATTENTION, TICKETS_AI_TASK_INPUTS, TICKETS_AI_TASK_RESPONSES,
  ticketsOriginalReceiptReference } from "@rental-os/example-tickets-core/ai-http";
import { AI_TASK_ATTENTION_PAGE_SIZE, AI_TASK_DELIVERY_WINDOW, isAiTaskAttentionPage, isAiTaskDeliveryPage, isAiTaskMetadataQuery, projectAiTaskPreviewMetadata,
  type AiTaskAttentionItem, type AiTaskDeliveryItem, type AiTaskDeliveryKind,
  type AiTaskMetadataPageDraft, type AiTaskMetadataQueryDraft } from "@rental-os/platform-contracts";
import { requestFingerprint as hash } from "@rental-os/platform-contracts/request-fingerprint";
import { createAiBodyStorageDatabase } from "@rental-os/ai-native-server/runtime/public-rental-adapter-ports";
import { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createPublicAiTaskPersistence, type AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { createAiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { createTenantConfigurationTransactions } from "@rental-os/ai-native-server/tenant-configuration-transactions";
import { AiTaskMetadataRowExcluded, aiTaskAccessFromContext, createPublicTaskObservation } from "@rental-os/ai-native-server/task-observation";
import { TICKETS_START_TOOL, prepareTicketsStart, type TicketsTransactionHost } from "./tickets-start.mjs";
import { TicketsAiAuthority, TicketsAiSceneError, TicketsAiUnknownError, TICKETS_AI_RETENTION_MS, TICKETS_AI_TRANSACTION,
  ticketsAiCreationKey, ticketsAiEntryPermission, ticketsAiPrincipal, type TicketsBoundAuthority } from "./tickets-authority.mjs";
import { createTicketsAiPublication, TicketsAiPublicationCommandSchema } from "./tickets-publication.mjs";
import { createTicketsAiApprovals } from "./tickets-approval.mjs";
import { createTicketsAiResultReaders } from "./tickets-results.mjs";
import { createTicketsAiRunner } from "./tickets-runner.mjs";
import { createTicketsAiStepEvidence } from "./tickets-evidence.mjs";
import { readTicketsAiDiagnostics } from './tickets-diagnostics.mjs';

type Tx = Prisma.TransactionClient;
const { z } = createRequire(import.meta.url)("zod") as typeof import("zod");
const taskRef = z.object({ taskId: z.string().uuid() }).strict(), sourceRef = z.object({ inputRef: z.string().uuid() }).strict();
const operationRef = TICKETS_AI_TASK_INPUTS.originalInput;
export const TICKETS_AI_INPUTS = {
  ...TICKETS_AI_TASK_INPUTS,
  publication: z.object({}).strict(), publish: TicketsAiPublicationCommandSchema,
  publicationOperation: z.object({ operationId: z.string().uuid() }).strict()
} as const;
export type TicketsAiAction = keyof typeof TICKETS_AI_INPUTS;
export type TicketsAiRequest = { headers: { authorization?: unknown } };

export function createTicketsAiRequests(input: {
  database: PrismaClient; tickets: TicketsTransactionHost; secrets: Pick<SecretBox, "encrypt" | "decrypt">;
  auth: Pick<PlatformAuthService, "resolveAccessContext">; principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">;
  subscriptions: Pick<SubscriptionService, "lockCategoryCommercialContextInMysqlTransaction">;
  assertDataAvailable(database: Pick<Tx, "$queryRaw">): Promise<void>;
  clock?: () => Date;
  runnerDiagnostic?: Parameters<typeof createTicketsAiRunner>[0]["diagnostic"];
  recorder?: PlatformDiagnosticRecorder;
}) {
  const db = createAiBodyStorageDatabase(input.database, input.secrets), transactions = createAiTaskTransactionBoundary<Tx>();
  const clock = input.clock ?? (() => new Date());
  const recorder = input.recorder;
  return Object.freeze({ async consume<Action extends TicketsAiAction>(action: Action, request: TicketsAiRequest,
    value: unknown, signal: AbortSignal): Promise<unknown> {
    if (!Object.hasOwn(TICKETS_AI_INPUTS, action)) throw new TicketsAiSceneError("authority_unavailable");
    const command = TICKETS_AI_INPUTS[action].parse(value);
    const scene = new TicketsAiAuthority(db, input.tickets, input.subscriptions, signal, clock);
    const originalAuthority = await createPublicTenantTaskAuthority({ db, auth: input.auth, principals: input.principals,
      creationPermission: "example-tickets:ticket:start", entryPermission: ticketsAiEntryPermission, clock,
      assertDataAvailable: input.assertDataAvailable, assertTaskAction: scene.assertTaskAction.bind(scene), assertReference: scene.assertReference.bind(scene) }).bind(request, signal);
    // Root action observations also use one original Native: the public action
    // checker re-reads identity/policy repeatedly. Separate autocommit schema
    // scans at each read needlessly consume the original preparation interval.
    // No authorization result survives this transaction; every public callback
    // still repeats its complete original check, including delivery callbacks.
    const bound: TicketsBoundAuthority = Object.freeze({ ...originalAuthority, actions: { resolve: (taskId, operation) =>
      transactions.withAiTaskTransactionAuthority(originalAuthority.transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: "task_control", taskId },
          () => originalAuthority.actionOn(tx, taskId, operation)), TICKETS_AI_TRANSACTION)),
      readMetadataInTransaction: (taskId: string, tx: Tx) => originalAuthority.actionOn(tx, taskId, "read_metadata") } });
    try {
      const tasks = createPublicAiTaskPersistence({ db, actions: bound.actions, transactions, clock, creation: scene.creation(bound),
        creationReceipt: { async resolve(sceneCode, inputRef) {
          if (sceneCode !== TICKETS_START_TOOL.scene) throw new TicketsAiSceneError("permission_denied");
          return db.$transaction(async tx => {
            const context = await bound.principalOn(tx), who = await scene.owner(tx, context), original = await scene.source(tx, who, inputRef);
            await input.tickets.withTransaction(tx, async service => {
              const ticketId = original.binding.original.command.ticketId;
              // The explicit receipt lookup is independent of creation's own
              // preflight, which still requires ordinary business admission.
              if (action === "originalTask") await service.assertOriginalTaskRead(who.principal, ticketId);
              else await service.get(who.principal, ticketId);
            });
            const after = await scene.owner(tx, await bound.principalOn(tx));
            if (after.binding !== who.binding) throw new TicketsAiSceneError("permission_denied");
            return { context, sceneCode, sceneVersion: TICKETS_START_TOOL.version, inputRef: original.row.id,
              inputRevision: original.row.revision, inputHash: original.row.contentHash };
          }, TICKETS_AI_TRANSACTION);
        } } });
      const publication = createTicketsAiPublication({ database: db, clock, current: bound.identities.resolve,
        configurations: createTenantConfigurationTransactions<Tx>({ principalAuthority: input.principals,
          requiredPermission: "system:params:manage", assertDataAvailable: input.assertDataAvailable }) });
      const approvals = createTicketsAiApprovals({ database: db, scene, bound, transactions });
      const results = createTicketsAiResultReaders({ database: db, scene, bound, tasks });
      const originalListPrincipal = () => db.$transaction(async tx => {
        const before = await bound.principalOn(tx), principal = ticketsAiPrincipal(before);
        // Even an empty page must prove current original-task read authority.
        await input.tickets.withTransaction(tx, service => service.assertOriginalTaskRead(principal));
        const after = await bound.principalOn(tx);
        if (aiTaskAccessFromContext(after, "tickets-list", clock()).bindingKey !== aiTaskAccessFromContext(before, "tickets-list", clock()).bindingKey)
          throw new AiTaskRepositoryError("AI_ACCESS_DENIED");
        return after;
      }, TICKETS_AI_TRANSACTION).catch(error => {
        if (error instanceof ForbiddenException || error instanceof TicketError && error.code === "denied")
          throw new AiTaskRepositoryError("AI_ACCESS_DENIED");
        throw error;
      });
      // Task 所有权不等于业务对象可见权。观察入口在每次原 action 前后都核当前
      // 工单 ACL；不改变 Runner 的读口，也不把历史已持有的权限作为当前授权。
      const observeTaskAction = async (taskId: string, operation: AiTaskRepositoryOperation, expected?: AiTaskAttentionItem['task']) => {
        const { context, visible } = await transactions.withAiTaskTransactionAuthority(bound.transaction, () => db.$transaction(tx =>
          transactions.withAiTaskTransaction(tx, { kind: "task_control", taskId }, async () => {
            const before = await bound.actionOn(tx, taskId, operation), task = await scene.task(tx, before, taskId);
            const checkRevision = (row: typeof task.row) => {
              if (expected && (row.id !== expected.taskId || row.revision !== expected.revision || row.status.toLowerCase() !== expected.status))
                throw new TicketsAiSceneError("basis_changed");
            };
            checkRevision(task.row);
            const source = await scene.source(tx, task.who, task.row.inputRef!);
            if (task.row.inputHash !== source.row.contentHash) throw new TicketsAiSceneError("original_evidence_unavailable");
            const ticketId = source.binding.original.command.ticketId;
            const visible = await input.tickets.withTransaction(tx, async service => {
              if (operation === "read_metadata") return service.isOriginalTaskObjectVisible(task.who.principal, ticketId);
              await service.assertOriginalTaskRead(task.who.principal, ticketId);
              return true;
            });
            const after = await bound.actionOn(tx, taskId, operation);
            if (aiTaskAccessFromContext(after, taskId, clock()).bindingKey !== task.who.binding)
              throw new TicketsAiSceneError("permission_denied");
            if (expected) checkRevision((await scene.task(tx, after, taskId)).row);
            return { context: after, visible };
          }), TICKETS_AI_TRANSACTION));
        // The full original transaction has revalidated the Core and Task.
        // Only the list may interpret this exact object denial as exclusion.
        if (!visible) throw new AiTaskMetadataRowExcluded(taskId, context);
        return context;
      };
      const observation = createPublicTaskObservation({ db, clock, actions: { resolve: observeTaskAction }, list: originalListPrincipal,
        resultKind: code => code === TICKETS_START_TOOL.code ? "confirmation" : undefined });
      async function noMatchingOriginalTasks(query: AiTaskMetadataQueryDraft): Promise<AiTaskMetadataPageDraft> {
        if (!isAiTaskMetadataQuery(query)) throw new AiTaskRepositoryError("AI_INVALID_INPUT");
        // A predicate outside this producer's catalogue needs a current source
        // grant, but no unrelated Task or original input needs to be opened.
        await originalListPrincipal();
        bound.assertCurrent(); scene.active();
        if (query.cursor) throw new AiTaskRepositoryError("AI_REVISION_CONFLICT");
        return { items: [], nextCursor: null, readValidity: { checkedAt: clock().toISOString(), items: [] } };
      }
      const listOriginalTasks = (query: AiTaskMetadataQueryDraft) => query.sceneCode !== undefined && query.sceneCode !== TICKETS_START_TOOL.scene
        ? noMatchingOriginalTasks(query) : observation.list({ ...query, sceneCode: TICKETS_START_TOOL.scene }, { observePersistedMetadataPolicy: true });

      async function currentResult(task: AiTaskAttentionItem['task']) {
        const current = await results.read({ taskId: task.taskId });
        if (current.taskId !== task.taskId || current.taskRevision !== task.revision || current.taskStatus !== task.status)
          throw new TicketsAiSceneError("basis_changed");
        return current;
      }

      async function stepException(task: AiTaskAttentionItem['task']): Promise<AiTaskAttentionItem['original'] | null> {
        const current = await currentResult(task);
        // A running Step, an unsettled budget, or a Task waiting for an
        // external result does not identify an unknown original Step.
        if (current.step?.status !== "unknown") return null;
        if (current.step.effect !== "possible" || !current.taskReconciliationRequired)
          throw new TicketsAiSceneError("original_evidence_unavailable");
        // A missing receipt does not check object visibility. The locator
        // still needs the exact original Task and ticket ACL at delivery.
        await observeTaskAction(task.taskId, "read_step_terminal", task);
        return { kind: "exception", id: current.step.stepId, revision: current.step.revision, expiresAt: null };
      }

      // Both previews have a fixed candidate limit. Optional material can fail
      // independently, but a valid page and its cursor still need the original
      // Task and ticket ACLs for the same window on delivery.
      async function confirmOriginalPage(query: AiTaskMetadataQueryDraft) {
        // An empty continuation still has an original anchor to reauthorize.
        const after = await listOriginalTasks(query);
        bound.assertCurrent(); scene.active();
        return after;
      }

      async function readOriginalCandidates<T, U>(candidates: readonly T[], read: (candidate: T) => Promise<U | null>) {
        const items: U[] = [];
        let incomplete = false;
        // The original principal reader takes exclusive locks. One request
        // must not contend with itself for this tenant in parallel transactions.
        for (const candidate of candidates) {
          bound.assertCurrent(); scene.active();
          try {
            const item = await read(candidate);
            if (item !== null) items.push(item);
          } catch {
            bound.assertCurrent(); scene.active();
            incomplete = true;
          }
        }
        return { items, incomplete };
      }

      async function taskLabels(raw: unknown) {
        const { tasks: requested } = TICKETS_AI_INPUTS.taskLabels.parse(raw);
        const byId = new Map(requested.map(task => [task.taskId, task]));
        // Exact locators only. A duplicate can never increase the amount read.
        const query: AiTaskMetadataQueryDraft = { taskIds: [...byId.keys()], limit: byId.size };
        const page = await listOriginalTasks(query);
        if (page.nextCursor !== null || !page.readValidity) throw new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
        const exact = page.items.filter(task => {
          const expected = byId.get(task.taskId);
          return expected?.revision === task.revision && expected.sceneCode === task.sceneCode && expected.sceneVersion === task.sceneVersion;
        });
        const labels = await readOriginalCandidates(exact, task => db.$transaction(async tx => {
          const before = await bound.principalOn(tx), originalTask = await scene.task(tx, before, task.taskId);
          const row = originalTask.row, who = originalTask.who;
          if (row.revision !== task.revision || row.sceneCode !== task.sceneCode || row.sceneVersion !== task.sceneVersion)
            throw new TicketsAiSceneError("basis_changed");
          const original = await scene.source(tx, who, row.inputRef!);
          if (row.inputHash !== original.row.contentHash) throw new TicketsAiSceneError("original_evidence_unavailable");
          const fact = original.binding.original.fact;
          await input.tickets.withTransaction(tx, service => service.assertOriginalTaskRead(who.principal, fact.id));
          const after = await bound.principalOn(tx);
          if (aiTaskAccessFromContext(after, task.taskId, clock()).bindingKey !== who.binding)
            throw new TicketsAiSceneError("permission_denied");
          // The recorded subject describes what this Task was about even if the
          // live ticket has since advanced. The live object still must be readable.
          const label = fact.subject.replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
          const until = original.row.createdAt.getTime() + TICKETS_AI_RETENTION_MS;
          return label && until > clock().getTime() ? { task, label, until } : null;
        }, TICKETS_AI_TRANSACTION));
        const latest = await confirmOriginalPage(query);
        if (latest.nextCursor !== null || !latest.readValidity) throw new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
        const projected = projectAiTaskPreviewMetadata(labels.items, page, latest);
        const deadlines = new Map(projected.readValidity?.items.map(item => [item.taskId, Date.parse(item.metadataUntil)]));
        const checked = Math.max(clock().getTime(), Date.parse(latest.readValidity.checkedAt), Date.parse(page.readValidity.checkedAt));
        const items = projected.items.flatMap(item => {
          const until = Math.min(item.until, deadlines.get(item.task.taskId) ?? -Infinity), expected = byId.get(item.task.taskId);
          return expected && until > checked ? [{ ...expected, label: item.label, until: new Date(until).toISOString() }] : [];
        });
        return { checkedAt: new Date(checked).toISOString(), items,
          incomplete: exact.length !== page.items.length || labels.incomplete || projected.incomplete };
      }

      async function taskAttention(raw: unknown) {
        const selected = TICKETS_AI_INPUTS.taskAttention.parse(raw);
        const taskId = "taskId" in selected ? selected.taskId : undefined;
        const selection: Pick<AiTaskMetadataQueryDraft, "cursor" | "sceneCode" | "status" | "query"
          | "searchSceneCodes" | "createdFrom" | "createdBefore"> = "taskId" in selected ? {} : selected;
        const { sceneCode, status, cursor, ...filters } = selection;
        const statuses: NonNullable<AiTaskMetadataQueryDraft["statuses"]> = ["running", "waiting_external", "cancel_requested"];
        const outside = sceneCode !== undefined && sceneCode !== TICKETS_START_TOOL.scene || status !== undefined && !statuses.includes(status);
        const query: AiTaskMetadataQueryDraft = { ...filters, sceneCode: sceneCode ?? TICKETS_START_TOOL.scene,
          ...(status !== undefined ? { status } : { statuses }), ...(cursor ? { cursor } : {}),
          ...(taskId ? { taskIds: [taskId] } : {}), limit: taskId ? 1 : AI_TASK_ATTENTION_PAGE_SIZE };
        if (outside) {
          const { nextCursor, readValidity } = await noMatchingOriginalTasks(query);
          return { items: [], nextCursor, readValidity, incomplete: false };
        }
        const page = await listOriginalTasks(query);
        let approvalUnavailable = false;
        const candidates = await readOriginalCandidates(page.items, async task => {
          // This scene has one Step. A proven open proposal needs it pending;
          // otherwise independently check the original Step's result state.
          const pending = task.status === "running" ? await approvals.attention(task).catch(() => {
            scene.active(); approvalUnavailable = true; return null;
          }) : null;
          const original = pending ?? await stepException(task);
          return original ? { task, original } : null;
        });
        const confirmed = await readOriginalCandidates(candidates.items, async candidate => {
          // A proposal can close and a Step can change without the Task
          // revision moving. Never substitute a different original on recheck.
          const current = candidate.original.kind === "approval" ? await approvals.attention(candidate.task) : await stepException(candidate.task);
          if (!current) return null;
          if (hash(current) !== hash(candidate.original)) throw new TicketsAiSceneError("basis_changed");
          return candidate;
        });
        const fresh = await confirmOriginalPage(query);
        const now = clock().getTime();
        const projected = projectAiTaskPreviewMetadata(confirmed.items.filter(({ original }) =>
          original.expiresAt === null || Date.parse(original.expiresAt) > now), page, fresh);
        const result = { ...projected, incomplete: approvalUnavailable || candidates.incomplete || confirmed.incomplete || projected.incomplete };
        if (!isAiTaskAttentionPage(result, { taskId, cursor }, TICKETS_AI_TASK_ATTENTION.attentionKinds, TICKETS_AI_TASK_ATTENTION))
          throw new TicketsAiSceneError("original_evidence_unavailable");
        return result;
      }

      async function observeDelivery(task: AiTaskDeliveryItem['task']) {
        const result = TICKETS_AI_TASK_RESPONSES.result.parse(await currentResult(task)), kinds: AiTaskDeliveryKind[] = [];
        const receipt = result.originalReceipt;
        const reference = ticketsOriginalReceiptReference(result);
        if (result.business === "committed") {
          if (!reference) throw new TicketsAiSceneError("original_evidence_unavailable");
          kinds.push("original_core_receipt");
        }
        // A receipt and an unresolved original Step or approval outcome can
        // coexist. A normal reservation is not a result observation.
        if (result.step?.status === "unknown" || result.result?.status === "unknown" || result.approvalConsumption === "unknown")
          kinds.push("unresolved");
        if (!kinds.length) return null;
        await observeTaskAction(task.taskId, "read_step_terminal", task);
        const observedAt = clock().toISOString();
        // The fingerprinted start operation stores this ticket snapshot in the
        // same transaction as its update. This is that operation's time, never
        // the live ticket's later updatedAt or the AI run's completion time.
        const committedAt = reference && receipt ? receipt.ticket.updatedAt : undefined;
        return { item: { task, observations: kinds.map(kind => ({ kind, observedAt })) }, reference, committedAt,
          evidence: hash([kinds, result.runId, result.operationId, result.ticketId, result.step, result.result, result.approvalConsumption,
            result.business, receipt && [receipt.operationId, receipt.ticket.id, receipt.ticket.revision, receipt.ticket.state, committedAt ?? null]]) };
      }

      async function taskDeliveryPreview(includeCommitTime = false) {
        const query: AiTaskMetadataQueryDraft = { sceneCode: TICKETS_START_TOOL.scene, limit: AI_TASK_DELIVERY_WINDOW * 2,
          statuses: ["succeeded", "partially_succeeded", "failed", "waiting_external", "cancel_requested", "cancelled"] };
        const page = await listOriginalTasks(query);
        const first = await readOriginalCandidates(page.items.slice(0, AI_TASK_DELIVERY_WINDOW), observeDelivery);
        const remaining = page.items.slice(AI_TASK_DELIVERY_WINDOW);
        // Keep the original sequential lock order. Do not expand the preview
        // when the first batch reported an unavailable original observation.
        const second = remaining.length && !first.incomplete && first.items.length < AI_TASK_DELIVERY_WINDOW
          ? await readOriginalCandidates(remaining, observeDelivery) : undefined;
        const candidates = [...first.items, ...(second?.items ?? [])];
        const confirmed = await readOriginalCandidates(candidates, async candidate => {
          const fresh = await observeDelivery(candidate.item.task);
          if (!fresh || fresh.evidence !== candidate.evidence) throw new TicketsAiSceneError("basis_changed");
          return fresh;
        });
        const fresh = await confirmOriginalPage(query);
        type Candidate = { task: AiTaskDeliveryItem['task']; delivery?: (typeof confirmed.items)[number] };
        const coverage: Candidate[] = confirmed.items.map(delivery => ({ task: delivery.item.task, delivery }));
        if (!second) coverage.push(...remaining.map(task => ({ task })));
        const projected = projectAiTaskPreviewMetadata(coverage, page, fresh);
        const shown = projected.items.flatMap(({ delivery }) => delivery ? [delivery] : []).slice(0, AI_TASK_DELIVERY_WINDOW);
        const validity = projected.readValidity;
        const nextCursorUntil = validity?.nextCursorUntil ?? validity?.items[shown.length]?.metadataUntil;
        const result = { items: shown.map(({ item }) => item), incomplete: first.incomplete || !!second?.incomplete || confirmed.incomplete || projected.incomplete,
          hasMore: projected.nextCursor !== null || projected.items.length > shown.length,
          ...(validity && { readValidity: { checkedAt: validity.checkedAt, items: validity.items.slice(0, shown.length),
            ...(nextCursorUntil && { nextCursorUntil }) } }) };
        if (!isAiTaskDeliveryPage(result)) throw new TicketsAiSceneError("original_evidence_unavailable");
        return { page: result, receiptReferences: shown.flatMap(({ reference, committedAt }) =>
          reference ? [includeCommitTime && committedAt ? { ...reference, committedAt } : reference] : []) };
      }
      const transition = createTicketsAiStepEvidence({ database: db, scene, bound, transactions });
      const run = () => createTicketsAiRunner({ database: db, scene, bound, tasks, transactions, approvals, transition,
        diagnostic: input.runnerDiagnostic });
      const create = async (inputRef: string, write: boolean) => {
        const locator = { inputRef, sceneCode: TICKETS_START_TOOL.scene, creationKey: ticketsAiCreationKey(inputRef) };
        const before = await tasks.readCreation(locator);
        if (!write || before.state !== "not_observed") return before;
        try { await tasks.create(bound.transaction, locator); }
        catch (error) {
          const current = await tasks.readCreation(locator).catch(() => null);
          if (current?.state === "observed") return current;
          if (error instanceof Error && "code" in error && error.code === "AI_ACCESS_DENIED") throw error;
          throw new TicketsAiUnknownError();
        }
        const current = await tasks.readCreation(locator);
        if (current.state !== "observed") throw new TicketsAiUnknownError();
        return current;
      };

      async function status(raw: unknown): Promise<TicketAiRouteState> {
        const selected = TICKETS_AI_INPUTS.status.parse(raw);
        try {
          if (selected.taskId) {
            const original = await results.read({ taskId: selected.taskId });
            if (original.ticketId !== selected.ticketId) throw new TicketsAiSceneError("permission_denied");
            if (original.taskReconciliationRequired) return { state: "reconciliation_required", reason: "original_result_unknown",
              taskId: selected.taskId, operationId: original.operationId, retryable: false };
            const approval = original.step ? await approvals.read(selected.taskId) : null;
            if (approval?.status === "PENDING_CONFIRMATION") return { state: "pending_approval", reason: "original_proposal_pending",
              taskId: selected.taskId, proposalId: approval.proposalId, proposalRevision: approval.proposalRevision };
            if (approval?.status === "CANCELLED") return { state: "denied", reason: "policy_denied" };
          }
          return await db.$transaction(async tx => {
            const context = await bound.principalOn(tx), principal = ticketsAiPrincipal(context);
            // 普通Core与真实start准备都核当前绑定、成员、权限及对象范围。
            // 前置锁和依据观察均只读；随机只读键不会保存。
            await input.tickets.withTransaction(tx, async service => {
              const ticket = await service.get(principal, selected.ticketId);
              await service.prepareStart(principal, { ticketId: ticket.id, operationId: randomUUID(), expectedRevision: ticket.revision });
            }, { principal, permission: "start", readOnly: true });
            await scene.entitlement(tx, principal.tenantId);
            if (!await tx.aiScope.findFirst({ where: aiTaskAccessFromContext(context, "tickets-publication", clock()).scope }))
              return { state: "unpublished", reason: "tool_not_published" };
            const who = await scene.owner(tx, context), policy = await scene.policy(tx, who.scopeId);
            if (selected.taskId) {
              const task = await scene.task(tx, context, selected.taskId), source = await scene.source(tx, task.who, task.row.inputRef!);
              await scene.live(tx, context, source.row.id);
              const budget = await tx.aiTaskExecutionBudget.findUnique({ where: { scopeId_taskId: { scopeId: who.scopeId, taskId: task.row.id } } });
              if (budget && (budget.scopeId !== who.scopeId || budget.taskId !== task.row.id)) throw new TicketsAiSceneError("original_evidence_unavailable");
              if (budget && (budget.consumedSteps + budget.reservedSteps >= budget.maxSteps
                || budget.consumedActiveMs + budget.reservedActiveMs + BigInt(policy.limits.maxStepMs) >= budget.maxActiveMs
                || budget.consumedOutputBytes + budget.reservedOutputBytes >= budget.maxOutputBytes)) return { state: "denied", reason: "limit_reached" };
            }
            if (hash(ticketsAiPrincipal(await bound.principalOn(tx))) !== hash(principal)) throw new TicketsAiSceneError("permission_denied");
            return { state: "available", reason: "current_authorities_verified" };
          }, TICKETS_AI_TRANSACTION);
        } catch (error) {
          if (error instanceof TicketError) return error.code === "denied" || error.code === "not_found"
            ? { state: "denied", reason: "permission_denied" } : { state: "unavailable", reason: "basis_changed" };
          if (error instanceof TicketsAiSceneError) {
            if (error.reason === "tool_not_published" || error.reason === "publication_expired") return { state: "unpublished", reason: error.reason };
            if (["permission_denied", "entitlement_denied", "policy_denied", "core_unavailable", "limit_reached"].includes(error.reason))
              return { state: "denied", reason: error.reason as "permission_denied" | "entitlement_denied" | "policy_denied" | "core_unavailable" | "limit_reached" };
            if (error.reason === "basis_changed" || error.reason === "original_evidence_unavailable") return { state: "unavailable", reason: error.reason };
          }
          if (error instanceof Error && "code" in error && error.code === "AI_ACCESS_DENIED") return { state: "denied", reason: "permission_denied" };
          return { state: "unavailable", reason: "authority_unavailable" };
        }
      }

      async function execute(raw: unknown) {
        const selected = TICKETS_AI_INPUTS.execute.parse(raw), original = await results.read({ taskId: selected.taskId });
        if (original.runId !== selected.runId || original.taskRevision !== selected.expectedRevision)
          throw new TicketsAiSceneError("basis_changed", "TICKETS_AI_BASIS_CHANGED");
        const availability = await status({ ticketId: original.ticketId, taskId: selected.taskId });
        // A confirmed cumulative denial is not a new execution interval. Reuse
        // the same current, original-budget observer as the UI before claiming a
        // Run; otherwise a small remainder can become unknown merely admitting
        // work which cannot reserve its full step. This returns no execution or
        // terminal proof. Existing unknown stays on its original result path.
        // An available observation grants nothing: the Runner still rechecks
        // every authority and owns all reservations, clocks and effects.
        if (availability.state === "denied" && availability.reason === "limit_reached")
          return { status: "unavailable" as const, completedSteps: 0, cleanupFailed: 0, nextAction: "manual_handoff" as const };
        return run().execute(selected);
      }

      let result: unknown;
      switch (action) {
        case "status": result = await status(command); break;
        case "taskList": result = await listOriginalTasks(TICKETS_AI_INPUTS.taskList.parse(command)); break;
        case "taskLabels": result = await taskLabels(command); break;
        case "taskAttention": result = await taskAttention(command); break;
        case "taskDeliveries": result = (await taskDeliveryPreview()).page; break;
        case "taskDeliveryPreview": result = await taskDeliveryPreview(TICKETS_AI_INPUTS.taskDeliveryPreview.parse(command).includeCommitTime); break;
        case "taskEvents": result = await observation.events(TICKETS_AI_INPUTS.taskEvents.parse(command)); break;
        case "taskDiagnostics":
          if (!recorder) throw new TicketsAiSceneError("authority_unavailable");
          result = await readTicketsAiDiagnostics({ db, scene, bound, transactions, recorder, results }, taskRef.parse(command).taskId); break;
        case "readFacts": result = await db.$transaction(async tx => {
          const before = ticketsAiPrincipal(await bound.principalOn(tx));
          const original = await input.tickets.withTransaction(tx, service => prepareTicketsStart(service, before, command),
            { principal: before, permission: "start", readOnly: true });
          if (hash(ticketsAiPrincipal(await bound.principalOn(tx))) !== hash(before)) throw new TicketsAiSceneError("permission_denied");
          // 只读层不登记输入/Task/批准；后续准备必须重新获取当前原事实，不能回传此结果作权威。
          return { layer: "facts", original, observedAt: clock().toISOString(), persisted: false, executionGranted: false };
        }, TICKETS_AI_TRANSACTION); break;
        case "publication": result = await publication.read(); break;
        case "publish": result = await publication.save(command); break;
        case "publicationOperation": result = await publication.operation(TICKETS_AI_INPUTS.publicationOperation.parse(command).operationId); break;
        case "prepareInput": result = await scene.prepare(bound, command); break;
        case "originalInput": result = await scene.readPreparation(bound, operationRef.parse(command).operationId); break;
        case "createTask": result = await create(sourceRef.parse(command).inputRef, true); break;
        case "originalTask": result = await create(sourceRef.parse(command).inputRef, false); break;
        case "prepareApproval": result = await run().prepare(command); break;
        case "approval": result = await approvals.read(taskRef.parse(command).taskId); break;
        case "decide": result = await approvals.decide(command); break;
        case "execute": result = await execute(command); break;
        case "observeInterrupted": result = await run().observeInterrupted(command); break;
        case "result": result = await results.read(command); break;
      }
      try { bound.assertCurrent(); scene.active(); }
      catch (error) {
        if (["publish", "prepareInput", "createTask", "prepareApproval", "decide", "execute", "observeInterrupted"].includes(action))
          throw new TicketsAiUnknownError();
        throw error;
      }
      return result;
    } finally { bound.close(); }
  } });
}
export type TicketsAiRequests = ReturnType<typeof createTicketsAiRequests>;
