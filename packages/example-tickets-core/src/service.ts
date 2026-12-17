/**
 * 轻量工单创建、分派、处理和关闭；同一租户内原操作回执与业务变更一起提交。
 * 宿主提供已复核Core/成员权限的事务，仓储只见本Core方法，不取得全库client。
 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AssignTicketSchema, CategorizeTicketSchema, ChangeTicketStateSchema, CreateTicketSchema, ListTicketsSchema, TicketPageQuerySchema, TicketStatusCountsQuerySchema, TicketError, TicketIdSchema,
  type ListTickets, type Ticket, type TicketPage, type TicketPageQuery, type TicketStatusCounts, type TicketPermission, type TicketReceipt } from "./contracts";

export interface TicketStoredReceipt extends TicketReceipt { actorId: string; fingerprint: string }
export type TicketChangeAction = Exclude<TicketPermission, "read" | "read.all">;
const changeSchemas = { create: CreateTicketSchema, assign: AssignTicketSchema, categorize: CategorizeTicketSchema, start: ChangeTicketStateSchema, close: ChangeTicketStateSchema };
const changeFingerprint = (principal: CorePrincipal, action: TicketChangeAction, input: unknown) =>
  createHash("sha256").update(JSON.stringify([principal.subjectId, action, input])).digest("hex");
export interface TicketRepository {
  list(query: ListTickets, viewerId?: string): Promise<Ticket[]>;
  /** 正文与总数来自同一次数据库观察，不能统计当前成员无权读取的工单。 */
  page(query: TicketPageQuery, viewerId?: string): Promise<TicketPage>;
  /** 全量计数沿原成员可读范围；旧仓储仍可使用原接口，未提供时汇总明确失败。 */
  statusCounts?(viewerId?: string): Promise<TicketStatusCounts>;
  find(id: string): Promise<Ticket | undefined>;
  create(ticket: Ticket): Promise<void>;
  update(ticket: Ticket, expectedRevision: number): Promise<void>;
  receipt(operationId: string): Promise<TicketStoredReceipt | undefined>;
  /** 原锁内单次只读观察：当前对象和精确原操作；领域层仍核主体/指纹/可见性。 */
  startBasis?(ticketId: string, operationId: string): Promise<{ ticket: Ticket | undefined; receipt: TicketStoredReceipt | undefined }>;
  saveReceipt(receipt: TicketStoredReceipt): Promise<void>;
}
export interface TicketAccess {
  readonly tenantId: string;
  readonly userId: string;
  readonly readAll: boolean;
  readonly canAssign: boolean;
  /** 原宿主的独立read权限投影；组合事实/收据读取缺此证据时拒绝。 */
  readonly canRead?: boolean;
  /** 宿主在Core锁之前已核对并锁定的本租户、可使用本Core的受派成员。 */
  readonly authorizedAssigneeId?: string;
}
export interface TicketExecutionRequest {
  principal: CorePrincipal;
  permission: TicketPermission;
  purpose: "business" | "original_receipt" | "original_task_read";
  assigneeId?: string;
  /** 同一次业务观察也返回原事实/收据时，原宿主在提交前一并复核read权。 */
  requiresRead?: true;
  /** 原动作依据观察保留start权及锁序，仓储仅可读取，不能写租户锁行或业务。 */
  readOnly?: true;
}
export interface TicketExecution {
  /**
   * 由原身份/权限所有者实现：核租户Core授权、成员分配和当前业务权限，先锁人员/授权，
   * 再串行本Core该租户的写入；业务、回执和原平台审计同事务，异常全部回滚。
   */
  run<T>(request: TicketExecutionRequest,
    work: (repository: TicketRepository, access: TicketAccess) => Promise<T>): Promise<T>;
}

export class TicketsService {
  constructor(private readonly execution: TicketExecution, private readonly clock: () => Date = () => new Date()) {}

  list(principal: CorePrincipal, input: unknown = {}): Promise<Ticket[]> {
    const query = ListTicketsSchema.parse(input);
    return this.withAccess(principal, "read", (store, access) => store.list(query, access.readAll ? undefined : access.userId));
  }

  page(principal: CorePrincipal, input: unknown = {}): Promise<TicketPage> {
    const query = TicketPageQuerySchema.parse(input);
    return this.withAccess(principal, "read", (store, access) => store.page(query, access.readAll ? undefined : access.userId));
  }

  statusCounts(principal: CorePrincipal, input: unknown = {}): Promise<TicketStatusCounts> {
    TicketStatusCountsQuerySchema.parse(input);
    return this.withAccess(principal, "read", (store, access) => {
      if (!store.statusCounts) throw new Error("当前工单仓储未提供状态汇总读取");
      return store.statusCounts(access.readAll ? undefined : access.userId);
    });
  }

  get(principal: CorePrincipal, ticketId: string): Promise<Ticket> {
    TicketIdSchema.parse(ticketId);
    return this.withAccess(principal, "read", async (store, access) => this.visible(await store.find(ticketId), access));
  }

  /** An original Task may verify read access, and a pending item may require
   * its original ticket revision. Neither check publishes ordinary ticket data. */
  assertOriginalTaskRead(principal: CorePrincipal, ticketId?: string, expectedRevision?: number): Promise<void> {
    if (ticketId !== undefined || expectedRevision !== undefined) TicketIdSchema.parse(ticketId);
    if (expectedRevision !== undefined) ChangeTicketStateSchema.shape.expectedRevision.parse(expectedRevision);
    return this.withOriginalTaskRead(principal, async (store, access) => {
      if (ticketId !== undefined) {
        const ticket = this.visible(await store.find(ticketId), access);
        if (expectedRevision !== undefined) this.expected(ticket, expectedRevision);
      }
    });
  }

  /** Original Task metadata authority. False means this object is absent from
   * the current scope; current member, Core and storage failures still throw. */
  isOriginalTaskObjectVisible(principal: CorePrincipal, ticketId: string): Promise<boolean> {
    TicketIdSchema.parse(ticketId);
    return this.withOriginalTaskRead(principal, async (store, access) => this.isVisible(await store.find(ticketId), access));
  }

  private withOriginalTaskRead<T>(principal: CorePrincipal, read: (store: TicketRepository, access: TicketAccess) => Promise<T>): Promise<T> {
    return this.withAccess(principal, "read", (store, access) => {
      if (access.canRead !== true) throw new TicketError("denied", "缺少原工单任务读取权限");
      return read(store, access);
    }, undefined, "original_task_read", undefined, true);
  }

  receipt(principal: CorePrincipal, operationId: string): Promise<{ status: "recorded"; receipt: TicketReceipt } | { status: "unavailable" }> {
    TicketIdSchema.parse(operationId);
    return this.originalReceipt(principal, operationId);
  }

  /** 供原事务参加者核对精确动作的原结果；同键异参不能冒充已批准动作的提交证据。 */
  receiptFor(principal: CorePrincipal, action: TicketChangeAction, input: unknown): Promise<{ status: "recorded"; receipt: TicketReceipt } | { status: "unavailable" }> {
    if (!Object.hasOwn(changeSchemas, action)) return Promise.reject(new TicketError("operation_conflict", "未登记的工单动作"));
    const parsed = changeSchemas[action].parse(input);
    return this.originalReceipt(principal, parsed.operationId, changeFingerprint(principal, action, parsed));
  }

  private originalReceipt(principal: CorePrincipal, operationId: string, fingerprint?: string): Promise<{ status: "recorded"; receipt: TicketReceipt } | { status: "unavailable" }> {
    return this.withAccess(principal, "read", async (store, access) => {
      const receipt = await store.receipt(operationId);
      if (!receipt || receipt.actorId !== access.userId) return { status: "unavailable" };
      if (fingerprint !== undefined && receipt.fingerprint !== fingerprint)
        throw new TicketError("operation_conflict", "原操作键已用于不同请求，不能作为本次动作的提交证据");
      this.visible(await store.find(receipt.ticket.id), access);
      if (receipt.ticket.tenantId !== access.tenantId) throw new TicketError("denied", "原工单收据不属于当前租户");
      return { status: "recorded", receipt: { operationId, ticket: receipt.ticket } };
    }, undefined, "original_receipt");
  }

  create(principal: CorePrincipal, input: unknown): Promise<TicketReceipt> {
    const parsed = CreateTicketSchema.parse(input);
    return this.change(principal, "create", parsed, async (store, access) => {
      const now = this.clock().toISOString();
      const ticket: Ticket = { id: randomUUID(), tenantId: access.tenantId, subject: parsed.subject, description: parsed.description,
        createdBy: access.userId, assigneeId: null, state: "open", category: null, revision: 1, createdAt: now, updatedAt: now };
      await store.create(ticket);
      return ticket;
    });
  }

  assign(principal: CorePrincipal, input: unknown): Promise<TicketReceipt> {
    const parsed = AssignTicketSchema.parse(input);
    return this.change(principal, "assign", parsed, async (store, access) => {
      const ticket = this.visible(await store.find(parsed.ticketId), access);
      this.expected(ticket, parsed.expectedRevision);
      if (!access.canAssign) throw new TicketError("denied", "当前成员不能分派工单");
      if (ticket.state !== "open") throw new TicketError("state_conflict", "只有待处理工单可以分派");
      if (access.authorizedAssigneeId !== parsed.assigneeId) throw new TicketError("denied", "受派者不是当前租户可使用该Core的成员");
      const updated = this.next(ticket, { assigneeId: parsed.assigneeId });
      await store.update(updated, parsed.expectedRevision);
      return updated;
    }, parsed.assigneeId);
  }

  start(principal: CorePrincipal, input: unknown): Promise<TicketReceipt> {
    return this.transition(principal, "start", input, "open", "in_progress");
  }

  /** 可选业务扩展仍走原事务/精确权限/修订与收据；分类变化使旧AI准备依据失效。 */
  categorize(principal: CorePrincipal, input: unknown): Promise<TicketReceipt> {
    const parsed = CategorizeTicketSchema.parse(input);
    return this.change(principal, "categorize", parsed, async (store, access) => {
      const ticket = this.visible(await store.find(parsed.ticketId), access);
      this.expected(ticket, parsed.expectedRevision);
      if (ticket.state !== "open") throw new TicketError("state_conflict", "只有待处理工单可以修改分类");
      const updated = this.next(ticket, { category: parsed.category });
      await store.update(updated, parsed.expectedRevision);
      return updated;
    });
  }

  /** 受权准备只读当前事实，与start共用权限/版本/状态规则；不占用操作键或执行动作。 */
  prepareStart(principal: CorePrincipal, input: unknown): Promise<Ticket> {
    const parsed = ChangeTicketStateSchema.parse(input);
    return this.withAccess(principal, "start", async (store, access) => {
      if (access.canRead !== true) throw new TicketError("denied", "缺少当前工单读取权限证据");
      const ticket = this.visible(await store.find(parsed.ticketId), access);
      this.transitionable(ticket, access, parsed.expectedRevision, "open");
      return ticket;
    }, undefined, "business", true, true);
  }

  /** 同一次受权观察读取开始动作的当前依据或精确原收据，不占用操作键。
   * 已提交动作可解释事务结束前的状态前进；仍须当前start/read权、对象范围和同键同参。
   */
  readStartBasis(principal: CorePrincipal, input: unknown): Promise<
    { state: "prepared"; ticket: Ticket } | { state: "committed"; receipt: TicketReceipt }> {
    const parsed = ChangeTicketStateSchema.parse(input), fingerprint = changeFingerprint(principal, "start", parsed);
    return this.withAccess(principal, "start", async (store, access) => {
      if (access.canRead !== true) throw new TicketError("denied", "缺少当前工单读取权限证据");
      const observed = store.startBasis ? await store.startBasis(parsed.ticketId, parsed.operationId) : undefined;
      const previous = observed ? observed.receipt : await store.receipt(parsed.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint)
          throw new TicketError("operation_conflict", "原操作键已用于不同请求，不能作为本次动作的提交证据");
        this.visible(observed ? observed.ticket : await store.find(previous.ticket.id), access);
        if (previous.ticket.tenantId !== access.tenantId)
          throw new TicketError("denied", "原工单收据不属于当前租户");
        return { state: "committed", receipt: { operationId: previous.operationId, ticket: previous.ticket } };
      }
      const ticket = this.visible(observed ? observed.ticket : await store.find(parsed.ticketId), access);
      this.transitionable(ticket, access, parsed.expectedRevision, "open");
      return { state: "prepared", ticket };
    }, undefined, "business", true, true);
  }

  close(principal: CorePrincipal, input: unknown): Promise<TicketReceipt> {
    return this.transition(principal, "close", input, "in_progress", "closed");
  }

  private transition(principal: CorePrincipal, action: "start" | "close", input: unknown, from: Ticket["state"], to: Ticket["state"]): Promise<TicketReceipt> {
    const parsed = ChangeTicketStateSchema.parse(input);
    return this.change(principal, action, parsed, async (store, access) => {
      const ticket = this.visible(await store.find(parsed.ticketId), access);
      this.transitionable(ticket, access, parsed.expectedRevision, from);
      const updated = this.next(ticket, { state: to });
      await store.update(updated, parsed.expectedRevision);
      return updated;
    });
  }

  private transitionable(ticket: Ticket, access: TicketAccess, revision: number, from: Ticket["state"]) {
    this.expected(ticket, revision);
    if (ticket.assigneeId !== access.userId && !access.canAssign) throw new TicketError("denied", "只有受派成员或管理者可以处理工单");
    if (!ticket.assigneeId || ticket.state !== from) throw new TicketError("state_conflict", "当前工单状态不支持此操作");
  }

  private withAccess<T>(principal: CorePrincipal, permission: TicketPermission,
    work: (repository: TicketRepository, access: TicketAccess) => Promise<T>, assigneeId?: string,
    purpose: TicketExecutionRequest["purpose"] = "business", requiresRead?: true, readOnly?: true): Promise<T> {
    if (principal.audience !== "operator") return Promise.reject(new TicketError("denied", "示范Core仅面向获权租户后台成员"));
    return this.execution.run({ principal, permission, purpose, ...(assigneeId ? { assigneeId } : {}),
      ...(requiresRead ? { requiresRead } : {}), ...(readOnly ? { readOnly } : {}) }, (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId)
        throw new TicketError("denied", "工单事务身份与当前主体不一致");
      return work(store, access);
    });
  }

  private change<T extends { operationId: string }>(principal: CorePrincipal, action: TicketChangeAction,
    input: T, apply: (store: TicketRepository, access: TicketAccess) => Promise<Ticket>, assigneeId?: string): Promise<TicketReceipt> {
    // input来自对应唯一schema，字段顺序固定；Actor/动作/业务输入共同定义同一次请求。
    const fingerprint = changeFingerprint(principal, action, input);
    return this.withAccess(principal, action, async (store, access) => {
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint)
          throw new TicketError("operation_conflict", "原操作键已用于不同请求，不能重放或覆盖");
        // 原收据保留历史结果，但当前角色/对象可见范围已变化时不能借重放继续读取。
        this.visible(await store.find(previous.ticket.id), access);
        if (previous.ticket.tenantId !== access.tenantId) throw new TicketError("denied", "原工单收据不属于当前租户");
        return { operationId: previous.operationId, ticket: previous.ticket };
      }
      const ticket = await apply(store, access), receipt = { operationId: input.operationId, ticket };
      await store.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
      return receipt;
    }, assigneeId);
  }

  private visible(ticket: Ticket | undefined, access: TicketAccess): Ticket {
    if (!this.isVisible(ticket, access))
      throw new TicketError("not_found", "工单不存在或不在当前可读范围");
    return ticket;
  }
  private isVisible(ticket: Ticket | undefined, access: TicketAccess): ticket is Ticket {
    return !!ticket && ticket.tenantId === access.tenantId
      && (access.readAll || ticket.createdBy === access.userId || ticket.assigneeId === access.userId);
  }
  private expected(ticket: Ticket, revision: number): void {
    if (ticket.revision !== revision) throw new TicketError("revision_conflict", "工单已变化，请重新读取后操作");
  }
  private next(ticket: Ticket, update: Partial<Pick<Ticket, "assigneeId" | "state" | "category">>): Ticket {
    if (ticket.revision >= Number.MAX_SAFE_INTEGER) throw new TicketError("revision_conflict", "工单修订超出支持范围");
    return { ...ticket, ...update, revision: ticket.revision + 1, updatedAt: this.clock().toISOString() };
  }
}
