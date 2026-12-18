/** 本人合同 T05 与可选项目 T04 入口；复用原输入、发布和 Runner，普通运输权限仍由 Core 宿主核对。 */
import type { PublicAccountTaskAuthority, PublicClientTaskContext } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { CustomerTransportProgress } from "./contracts";
import { CustomerProjectExplainInput } from "../../ai/transport/contracts";
import type { explainCustomerProject } from "../../ai/transport/customer-project";
import { CustomerTransportTaskTracking, matchesCustomerTransportTracking, TransportTaskInput, transportProgressLimitation, transportTrackingLimitation,
  CustomerOrderTransportTaskInput, CustomerProjectTransportTaskInput, CustomerProjectTransportTaskArtifact, projectTransportLimitation,
  type CustomerTransportTrackingFocus } from "./task-contracts";
import { CustomerProjectTransportProgress, CUSTOMER_PROJECT_CONTRACT_LIMIT, CUSTOMER_PROJECT_TRACKING_ROUTE } from "./project-progress-contracts";

export const CUSTOMER_TRANSPORT_TRACK_TOOL = Object.freeze({ code: "multimodal.transport.track", version: "1", audience: "client", risk: "R0", operation: "readonly" } as const);
export const CUSTOMER_PROJECT_EXPLAIN_TOOL = Object.freeze({ code: "multimodal.order.explain", version: "1", audience: "client", risk: "R0", operation: "readonly" } as const);
export const CustomerTransportTrackInput = z.discriminatedUnion("kind", [CustomerOrderTransportTaskInput, CustomerProjectTransportTaskInput]);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const publication = z.object({ bindingHash: hash, policyRevision: z.number().int().positive(),
  expiresAt: z.string().datetime(), maxSourceRows: z.number().int().min(1).max(50) }).strict();
type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
type ReadModel = { findFirst(query: object): Promise<unknown> };
const stepSource = z.object({ scopeId: Id, task: z.object({ sceneCode: z.string().min(1), sceneVersion: z.string().min(1) }).strict() }).strict();
const inputSource = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, toolCode: z.string(), toolVersion: z.string(),
  fingerprint: hash, expiresAt: z.date(), registrationRef: z.string().min(1), policyRevision: z.number().int().positive(), payload: z.unknown() }).strict();
type Command = Parameters<NonNullable<Awaited<ReturnType<TaskRegisteredExecutor["resolve"]>>>["execute"]>[0];
type Location = Pick<Command, "taskId" | "runId" | "stepId" | "actionId" | "inputRef" | "fingerprint"> & {
  sceneCode: string; sceneVersion: string; registrationRef: string; policyRevision: number;
};
const denied = (): never => { throw new MultimodalError("denied", "当前货主任务、原输入或运输工具发布已不可用"); };

/** 原计划准备时，将输入和摘要一起写进已有 aiTaskActionInput；这里只负责规范化。 */
export function prepareCustomerTransportTrackInput(raw: unknown) {
  const payload = CustomerTransportTrackInput.parse(raw);
  return { payload, fingerprint: requestFingerprint([CUSTOMER_TRANSPORT_TRACK_TOOL.code, CUSTOMER_TRANSPORT_TRACK_TOOL.version, payload]) };
}

/** 仍用原工具编号和闭合输入；能规范化不等于当前场景已发布或装配了该工具。 */
export function prepareCustomerTransportTaskInput(raw: unknown) {
  if (typeof raw === "object" && raw !== null && "kind" in raw && raw.kind === "customer_project") {
    const payload = CustomerProjectExplainInput.parse(raw), tool = CUSTOMER_PROJECT_EXPLAIN_TOOL;
    return { tool, payload, fingerprint: requestFingerprint([tool.code, tool.version, payload]) };
  }
  return { tool: CUSTOMER_TRANSPORT_TRACK_TOOL, ...prepareCustomerTransportTrackInput(raw) };
}

export function customerTransportTaskTool(code: string, version: string, project = false) {
  if (version !== CUSTOMER_TRANSPORT_TRACK_TOOL.version) return null;
  if (code === CUSTOMER_TRANSPORT_TRACK_TOOL.code) return CUSTOMER_TRANSPORT_TRACK_TOOL;
  return project && code === CUSTOMER_PROJECT_EXPLAIN_TOOL.code ? CUSTOMER_PROJECT_EXPLAIN_TOOL : null;
}

type TaskProgressSource = CustomerTransportProgress & { tracking?: CustomerTransportTaskTracking };
function projectTrack(value: z.infer<typeof CustomerOrderTransportTaskInput>, raw: TaskProgressSource, limit: number) {
  const { tracking: originalTracking, ...originalProgress } = raw;
  const tracking = originalTracking === undefined ? undefined : CustomerTransportTaskTracking.parse(originalTracking);
  const progress = CustomerTransportProgress.parse(originalProgress), { offset } = value.query;
  if (progress.orderId !== value.orderId || progress.orderRevision !== value.query.expectedOrderRevision
    || progress.waybills.length !== Math.min(limit, Math.max(0, progress.totalWaybills - offset))
    || new Set(progress.waybills.map(row => row.id)).size !== progress.waybills.length
    || !matchesCustomerTransportTracking(value.orderId, value.tracking, tracking, limit)) return denied();
  const segments = progress.currentPlan?.segments;
  return { kind: value.kind, orderId: progress.orderId, orderRevision: progress.orderRevision,
    currentPlan: progress.currentPlan && segments ? { id: progress.currentPlan.id, version: progress.currentPlan.version,
      segments: { rows: segments.slice(0, limit), total: segments.length, offset: 0, limit, hasMore: limit < segments.length } } : null,
    page: { rows: progress.waybills, total: progress.totalWaybills, offset, limit, hasMore: offset + limit < progress.totalWaybills },
    observed: "original_core" as const, coverage: "customer_contract_progress" as const,
    ...(tracking ? { tracking } : {}),
    limitation: tracking ? transportTrackingLimitation : transportProgressLimitation,
    manualEntry: { audience: "client" as const, coreId: "multimodal" as const, destination: { routeId: "transport-order", params: { id: value.orderId } } } };
}

type ProjectExplanation = Awaited<ReturnType<typeof explainCustomerProject>>;
function projectExplanation(value: z.infer<typeof CustomerProjectExplainInput>, raw: ProjectExplanation, limit: number) {
  if (raw.kind !== value.kind || raw.shareId !== value.shareId || raw.revision !== value.expectedProjectRevision
    || raw.observed !== "original_core" || raw.scope !== "customer_owned_project") return denied();
  const page = "page" in raw ? raw.page : undefined;
  if (value.section === "summary" ? page !== undefined : !page || page.offset !== value.offset || page.limit !== limit
    || page.rows.length !== Math.min(limit, Math.max(0, page.total - value.offset))
    || page.hasMore !== (value.offset + limit < page.total)) return denied();
  const kind = value.section === "prices" ? "contract_price" : value.section === "plans" ? "contract_plan"
    : "quantityBasis" in raw && raw.quantityBasis === "original_project_physical_ledger" ? "physical_cargo" : "configured_cargo";
  return { ...raw, ...(page ? { page: { ...page, rows: page.rows.map(row => ({ ...row, kind })) } } : {}),
    section: value.section, manualEntry: { audience: "client" as const, coreId: "multimodal" as const,
    destination: { routeId: "transport-project", params: { id: value.shareId } } } };
}

export interface CustomerProjectTaskSource {
  /** 同一 Native 内复用 explainCustomerProject 的本人份额、逐合同与计划来源；不得另开普通 HTTP 读取。 */
  readIn(tx: Tx, subject: { tenantId: string; userId: string }, value: z.infer<typeof CustomerProjectExplainInput>,
    maxSourceRows: number, control: { signal: AbortSignal; revalidate(): Promise<void> }): Promise<ProjectExplanation>;
  authorizePublishedIn(tx: Tx, context: PublicClientTaskContext, tool: typeof CUSTOMER_PROJECT_EXPLAIN_TOOL, location: Location): Promise<z.infer<typeof publication>>;
  assertReleaseIn(tx: Tx, context: PublicClientTaskContext, location: Location, result: ReturnType<typeof projectExplanation>): Promise<void>;
}

export function createCustomerTransportTaskExecutor(input: {
  database: { $transaction<T>(consume: (tx: Tx) => Promise<T>, options: { isolationLevel: "Serializable"; maxWait: number; timeout: number }): Promise<T> };
  transactions: AiTaskTransactionBoundary<Tx>;
  authority: PublicAccountTaskAuthority;
  /** 取同一 Core host 的 customerTransportIn，沿原客户会话、准入与合同读取。 */
  customerTransportIn(tx: Tx, subject: { tenantId: string; userId: string }, orderId: string, query: unknown,
    focus?: CustomerTransportTrackingFocus): Promise<TaskProgressSource>;
  /** 项目分支仍使用同一个 T05 发布及 Runner；缺真实项目来源时不可执行。 */
  customerProjectTransportIn?(tx: Tx, subject: { tenantId: string; userId: string }, projectId: string, query: unknown): Promise<z.infer<typeof CustomerProjectTransportProgress>>;
  /** 原发布方按场景、owner 和版本复权；派发前后均检查这一次的权限、额度及有效期。 */
  authorizePublishedIn(tx: Tx, context: PublicClientTaskContext, tool: typeof CUSTOMER_TRANSPORT_TRACK_TOOL, location: Location): Promise<z.infer<typeof publication>>;
  /** 原成果字段／用途门禁通过后才将这份准确投影交回 Runner 计量。 */
  assertReleaseIn(tx: Tx, context: PublicClientTaskContext, location: Location, result: ReturnType<typeof projectTrack> | z.infer<typeof CustomerProjectTransportTaskArtifact>): Promise<void>;
  /** 三个原接点完整装配才接纳 T04；缺省仍只有 T05。 */
  project?: CustomerProjectTaskSource;
  clock?: () => Date;
}): TaskRegisteredExecutor {
  const { authority, transactions, database, clock = () => new Date() } = input;
  if (authority?.audience !== "client" || typeof authority.actionOn !== "function" || typeof authority.assertCurrent !== "function"
    || !isStrictAiTaskTransactionBoundary(transactions)
    || typeof database?.$transaction !== "function" || typeof input.customerTransportIn !== "function"
    || typeof input.authorizePublishedIn !== "function" || typeof input.assertReleaseIn !== "function") return denied();
  if (input.project && (typeof input.project.readIn !== "function" || typeof input.project.authorizePublishedIn !== "function"
    || typeof input.project.assertReleaseIn !== "function")) return denied();

  async function current(tx: Tx, command: Command, signal: AbortSignal,
    tool: typeof CUSTOMER_TRANSPORT_TRACK_TOOL | typeof CUSTOMER_PROJECT_EXPLAIN_TOOL) {
    signal.throwIfAborted(); authority.assertCurrent();
    const context = await authority.actionOn(tx, command.taskId, "transition_task");
    if (context.audience !== "client" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
    const subject = { tenantId: context.scope.tenantId, userId: context.actor.userId }, now = clock();
    const leaseEnd = Date.parse(command.lease.expiresAt);
    if (!(leaseEnd > now.getTime())) return denied();
    // 普通 Core 构建不要求默认 Prisma Client 含 AI 模型；实际选装事务必须提供这两项原只读委托。
    const { aiStep, aiTaskActionInput } = tx as unknown as { aiStep?: ReadModel; aiTaskActionInput?: ReadModel };
    if (typeof aiStep?.findFirst !== "function" || typeof aiTaskActionInput?.findFirst !== "function") return denied();
    const step = stepSource.safeParse(await aiStep.findFirst({ where: { id: command.stepId, taskId: command.taskId, runId: command.runId,
      actionId: command.actionId, inputRef: command.inputRef, requestFingerprint: command.fingerprint, toolCode: tool.code, toolVersion: tool.version,
      status: "RUNNING", resultRef: null,
      task: { audience: "CLIENT", ownerKind: "USER", ownerId: subject.userId, status: "RUNNING", cancelRequestedAt: null,
        scope: { kind: "TENANT", tenantId: subject.tenantId, workspaceId: null } },
      run: { status: "RUNNING", actorKind: "USER", actorId: subject.userId, leaseOwnerId: command.lease.holderId,
        fencingToken: command.lease.fencingToken, leaseExpiresAt: { gte: new Date(leaseEnd) } } },
      select: { scopeId: true, task: { select: { sceneCode: true, sceneVersion: true } } } }));
    if (!step.success) return denied();
    const key = { id: command.inputRef, scopeId: step.data.scopeId, taskId: command.taskId, runId: command.runId,
      toolCode: tool.code, toolVersion: tool.version, fingerprint: command.fingerprint };
    const stored = inputSource.safeParse(await aiTaskActionInput.findFirst({ where: key, select: {
      id: true, scopeId: true, taskId: true, runId: true, toolCode: true, toolVersion: true, fingerprint: true,
      expiresAt: true, registrationRef: true, policyRevision: true, payload: true } }));
    if (!stored.success) return denied();
    const original = stored.data;
    if (original.expiresAt <= now || Object.entries(key).some(([name, value]) => original[name as keyof typeof key] !== value)) return denied();
    const frozen = prepareCustomerTransportTaskInput(original.payload);
    if (frozen.fingerprint !== command.fingerprint || frozen.tool.code !== tool.code || frozen.tool.version !== tool.version) return denied();
    const location = { taskId: command.taskId, runId: command.runId, stepId: command.stepId, actionId: command.actionId,
      inputRef: command.inputRef, fingerprint: command.fingerprint, ...step.data.task, registrationRef: original.registrationRef, policyRevision: original.policyRevision };
    const grant = publication.parse(await (tool.code === CUSTOMER_PROJECT_EXPLAIN_TOOL.code
      ? input.project!.authorizePublishedIn(tx, context as PublicClientTaskContext, tool, location)
      : input.authorizePublishedIn(tx, context as PublicClientTaskContext, tool, location)));
    if (grant.policyRevision !== original.policyRevision || Date.parse(grant.expiresAt) < original.expiresAt.getTime()) return denied();
    signal.throwIfAborted();
    return { context: context as PublicClientTaskContext, subject, location, frozen, grant,
      sourceHash: requestFingerprint([subject, location, grant, original.expiresAt.toISOString()]) };
  }

  async function projectTracking(tx: Tx, subject: { tenantId: string; userId: string }, value: Extract<z.infer<typeof TransportTaskInput>, { kind: "customer_project_tracking" }>, maxSourceRows: number) {
    if (!input.customerProjectTransportIn || maxSourceRows < CUSTOMER_PROJECT_CONTRACT_LIMIT) return denied();
    const progress = CustomerProjectTransportProgress.parse(await input.customerProjectTransportIn(tx, subject, value.projectId, value.query));
    if (progress.projectId !== value.projectId || progress.projectRevision !== value.query.expectedProjectRevision || progress.offset !== value.query.offset) return denied();
    return CustomerProjectTransportTaskArtifact.parse({ ...progress, kind: value.kind, observed: "original_core", coverage: "customer_project_progress",
      limitation: projectTransportLimitation, manualEntry: { audience: "client", coreId: "multimodal",
        destination: { routeId: CUSTOMER_PROJECT_TRACKING_ROUTE, params: { id: progress.projectId, offset: String(progress.offset), revision: String(progress.projectRevision) } } } });
  }

  return Object.freeze({ async resolve(code: string, version: string) {
    const tool = customerTransportTaskTool(code, version, !!input.project);
    if (!tool) return null;
    return { operation: tool.operation, async execute(raw: Command, signal: AbortSignal) {
      const command = structuredClone(raw);
      if (command.clarifications?.length || command.lease.taskId !== command.taskId || command.lease.runId !== command.runId) return denied();
      return transactions.withAiTaskTransactionAuthority(authority.transaction, () => database.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: "step", stepId: command.stepId }, async () => {
          const first = await current(tx, command, signal, tool), value = first.frozen.payload;
          const revalidate = async () => {
            if ((await current(tx, command, signal, tool)).sourceHash !== first.sourceHash) return denied();
          };
          const release = async <Result>(result: Result,
            assertRelease: (tx: Tx, context: PublicClientTaskContext, location: Location, result: Result) => Promise<void>) => {
            const fresh = await current(tx, command, signal, tool);
            if (fresh.sourceHash !== first.sourceHash) return denied();
            await assertRelease(tx, fresh.context, fresh.location, structuredClone(result));
            await revalidate();
            return { kind: "succeeded" as const, payload: result };
          };
          if (value.kind === "customer_project_tracking") return release(
            await projectTracking(tx, first.subject, value, first.grant.maxSourceRows),
            (tx, context, location, result) => input.assertReleaseIn(tx, context, location, result));
          if (value.kind === "customer_order") {
            const limit = Math.min(value.query.limit, first.grant.maxSourceRows);
            return release(projectTrack(value, await input.customerTransportIn(tx, first.subject, value.orderId, { ...value.query, limit }, value.tracking), limit),
              (tx, context, location, result) => input.assertReleaseIn(tx, context, location, result));
          }
          if (!input.project) return denied();
          const limit = Math.min(value.limit, first.grant.maxSourceRows);
          return release(projectExplanation(value, await input.project.readIn(tx, first.subject, value, limit, { signal, revalidate }), limit),
            (tx, context, location, result) => input.project!.assertReleaseIn(tx, context, location, result));
        }), { isolationLevel: "Serializable", maxWait: 2500, timeout: 5000 }));
    } };
  } });
}
