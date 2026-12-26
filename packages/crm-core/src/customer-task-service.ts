/** 本人客户的独立待办。完成不改变商机，旧修订和未知应答只按原操作核对。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema, type CrmRenewalCheck } from "./contracts";
import { resolveCrmTaskReminderTime } from "./task-reminder-schedule";
import { CRM_MAX_PENDING_CUSTOMER_TASKS, ChangeCrmCustomerTaskSchema, CreateCrmCustomerTaskSchema, CreateCrmManualCustomerTaskSchema,
  CrmCustomerTaskSchema, CrmCustomerTaskQuerySchema, CrmCustomerTaskHistoryQuerySchema, CrmCustomerTaskCurrentSchema,
  type CrmCustomerTask, type CrmCustomerTaskQuery, type CrmCustomerTaskVersion,
  type CrmCustomerTaskReceipt } from "./customer-task-contracts";

export type CrmCustomerTaskRequest = { principal: CorePrincipal; customerId: string;
  resolveCreationCustomer?: boolean;
  action: "read" | "create" | "update" | "process"; purpose: "business" | "original_receipt"; includeArchived: boolean };
export type CrmOriginalCustomerTask = { actorId: string; fingerprint: string; receipt: CrmCustomerTaskReceipt };
export interface CrmCustomerTaskUnit {
  verifyRenewal?(check: CrmRenewalCheck): Promise<void>;
  list(query: CrmCustomerTaskQuery, limit: number): Promise<CrmCustomerTask[]>;
  pendingCount(): Promise<number>;
  read(id: string): Promise<CrmCustomerTask | undefined>;
  history(id: string, before: number | undefined, limit: number): Promise<CrmCustomerTaskVersion[]>;
  insert(value: CrmCustomerTask): Promise<void>;
  update(value: CrmCustomerTask, expectedRevision: number): Promise<void>;
  append(value: CrmCustomerTaskVersion): Promise<void>;
  original(operationId: string): Promise<CrmOriginalCustomerTask | undefined>;
  acceptsReceiptCustomer?(customerId: string): Promise<boolean>;
  save(value: CrmOriginalCustomerTask): Promise<void>;
}
export interface CrmCustomerTaskExecution {
  run<T>(request: CrmCustomerTaskRequest, work: (unit: CrmCustomerTaskUnit) => Promise<T>): Promise<T>;
}

export class CrmCustomerTaskService {
  constructor(private readonly execution: CrmCustomerTaskExecution,
    private readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID) {}

  list(principal: CorePrincipal, customerId: string, input: unknown) {
    const query = CrmCustomerTaskQuerySchema.parse(input);
    return this.run(principal, customerId, "read", async unit => {
      const found = await unit.list(query, query.limit + 1), rows = found.slice(0, query.limit), last = rows.at(-1);
      return { rows, asOf: this.clock().toISOString(), next: found.length > query.limit && last ? { dueAt: last.dueAt, id: last.id } : undefined };
    }, { includeArchived: query.includeArchived });
  }

  history(principal: CorePrincipal, customerId: string, id: string, input: unknown) {
    const { before, limit } = CrmCustomerTaskHistoryQuerySchema.parse(input);
    return this.run(principal, customerId, "read", async unit => {
      await this.current(unit, id);
      const found = await unit.history(id, before, limit + 1), entries = found.slice(0, limit);
      return { entries, next: found.length > limit ? entries.at(-1)?.task.revision : undefined };
    }, { includeArchived: true });
  }

  /** 交办只核对当前客户的办理资格。待办写入仍须按实际内容重核。 */
  verifyAssignment(principal: CorePrincipal, customerId: string) {
    return this.run(principal, customerId, "create", unit => this.requireCapacity(unit));
  }
  private async requireCapacity(unit: CrmCustomerTaskUnit) {
    if (await unit.pendingCount() >= CRM_MAX_PENDING_CUSTOMER_TASKS)
      throw new CrmError("state_conflict", "当前客户的未完待办已达到上限");
  }
  /** 在提交批准前复用本人客户锁、创建权限与待办规则。已有原操作时只允许回查。 */
  verifyCreation(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = CreateCrmCustomerTaskSchema.parse(input);
    return this.run(principal, customerId, "create", async unit => {
      if (await unit.original(command.operationId)) throw new CrmError("operation_conflict", "请核对已有的待办原收据");
      await this.creationFields(unit, command);
    });
  }
  private async creationFields(unit: CrmCustomerTaskUnit, command: { title: string; dueAt: string; remindAt?: string }) {
    await this.requireCapacity(unit);
    return this.rescheduledFields(command);
  }
  create(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = CreateCrmManualCustomerTaskSchema.parse(input);
    return this.run(principal, customerId, "create", async unit => {
      const fingerprint = this.fingerprint(principal, customerId, "created", command);
      const previous = await this.previous(unit, principal, customerId, command.operationId, fingerprint);
      if (previous) return previous;
      if (command.renewal) {
        if (!unit.verifyRenewal) throw new CrmError("denied", "当前宿主未装配续租依据核对");
        await unit.verifyRenewal(command.renewal);
      }
      const fields = await this.creationFields(unit, command);
      const now = this.clock().toISOString();
      const task = CrmCustomerTaskSchema.parse({ id: this.id(), customerId, ...fields,
        assigneeId: principal.subjectId, createdBy: principal.subjectId,
        state: "pending", revision: 1, createdAt: now, updatedAt: now });
      await unit.insert(task);
      return this.record(unit, principal, command.operationId, fingerprint, { task, action: "created", actorId: principal.subjectId, at: now });
    });
  }

  change(principal: CorePrincipal, customerId: string, id: string, input: unknown) {
    const command = ChangeCrmCustomerTaskSchema.parse(input);
    const action = command.action === "reschedule" ? "rescheduled" : command.action === "complete" ? "completed" : "cancelled";
    return this.run(principal, customerId, command.action === "reschedule" ? "update" : "process", async unit => {
      const fingerprint = this.fingerprint(principal, customerId, action, [CrmIdSchema.parse(id), command]);
      const previous = await this.previous(unit, principal, customerId, command.operationId, fingerprint);
      if (previous) return previous;
      const current = await this.current(unit, id);
      if (current.state !== "pending" || current.revision !== command.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "待办已变化或处置，请重新读取");
      const now = this.clock().toISOString();
      const task: CrmCustomerTask = { ...current, revision: current.revision + 1, updatedAt: now,
        ...(command.action === "reschedule" ? this.rescheduledFields(command)
          : { state: command.action === "complete" ? "completed" : "cancelled",
            resolution: { by: principal.subjectId, at: now, note: command.reason } }) };
      if (command.action === "reschedule" && command.remindAt === undefined) delete task.remindAt;
      if (command.action === "reschedule" && current.scheduleRevision !== undefined) task.scheduleRevision = task.revision;
      await unit.update(task, current.revision);
      return this.record(unit, principal, command.operationId, fingerprint, { task, action, actorId: principal.subjectId, at: now, reason: command.reason });
    });
  }

  receipt(principal: CorePrincipal, customerId: string, operationId: string) {
    return this.run(principal, customerId, "read", async unit => {
      const found = await this.readOriginal(unit, principal, customerId, operationId);
      return found ? { status: "recorded" as const, receipt: found.receipt } : { status: "unavailable" as const };
    }, { purpose: "original_receipt", includeArchived: true });
  }

  /** 从原创建操作进入当前待办。先核本人、最终客户和现行版本，单纯的收据读取权不能取得正文。 */
  currentForCreation(principal: CorePrincipal, customerId: string, operationId: string) {
    return this.run(principal, customerId, "read", async unit => {
      const found = await this.readOriginal(unit, principal, customerId, operationId);
      if (!found || found.receipt.action !== "created" || found.receipt.revision !== 1 || found.task.createdBy !== principal.subjectId)
        throw new CrmError("not_found", "原创建操作无法核对");
      const { task, receipt } = found;
      const [latest] = await unit.history(task.id, undefined, 1);
      if (!latest || requestFingerprint(latest.task) !== requestFingerprint(task))
        throw new CrmError("state_conflict", "当前待办与最新修订不一致");
      const { id, revision, state, title, dueAt, remindAt, updatedAt } = task;
      return CrmCustomerTaskCurrentSchema.parse({ receipt,
        current: { id, customerId: task.customerId, revision, state, title, dueAt, remindAt, updatedAt } });
    }, { includeArchived: true, resolveCreationCustomer: true });
  }

  private async readOriginal(unit: CrmCustomerTaskUnit, principal: CorePrincipal, customerId: string, operationId: string) {
    const original = await unit.original(CrmIdSchema.parse(operationId));
    if (!original || original.actorId !== principal.subjectId || original.receipt.operationId !== operationId
      || !(original.receipt.customerId === customerId || await unit.acceptsReceiptCustomer?.(original.receipt.customerId))) return;
    const task = await unit.read(original.receipt.taskId);
    if (task?.id === original.receipt.taskId) return { task, receipt: original.receipt };
  }

  /** 核对原创建输入，不要求业务仍启用，也不把未找到收据当成允许重发的证明。 */
  creationReceipt(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = CreateCrmManualCustomerTaskSchema.parse(input);
    return this.run(principal, customerId, "read", async unit => {
      const receipt = await this.previous(unit, principal, customerId, command.operationId,
        this.fingerprint(principal, customerId, "created", command));
      return receipt ? { status: "recorded" as const, receipt } : { status: "unavailable" as const };
    }, { purpose: "original_receipt", includeArchived: true });
  }

  private run<T>(principal: CorePrincipal, customerId: string, action: CrmCustomerTaskRequest["action"],
    work: (unit: CrmCustomerTaskUnit) => Promise<T>,
    options: Partial<Pick<CrmCustomerTaskRequest, "purpose" | "includeArchived" | "resolveCreationCustomer">> = {}) {
    if (principal.audience !== "operator") throw new CrmError("denied", "待办只接受租户后台身份");
    return this.execution.run({ principal, customerId: CrmIdSchema.parse(customerId), action,
      purpose: "business", includeArchived: false, ...options }, work);
  }
  private instant(input: string) {
    const date = new Date(input);
    if (!Number.isFinite(date.valueOf()) || date.toISOString() !== input)
      throw new CrmError("state_conflict", "待办截止时间无效");
    return input;
  }
  private rescheduledFields(input: { title: string; dueAt: string; remindAt?: string }) {
    const dueAt = this.instant(input.dueAt);
    if (input.remindAt !== undefined) resolveCrmTaskReminderTime(dueAt, input.remindAt);
    return { title: input.title, dueAt, ...(input.remindAt === undefined ? {} : { remindAt: input.remindAt }) };
  }
  private async current(unit: CrmCustomerTaskUnit, id: string) {
    const task = await unit.read(CrmIdSchema.parse(id));
    if (!task) throw new CrmError("not_found", "待办不在当前客户范围");
    return task;
  }
  private fingerprint(principal: CorePrincipal, customerId: string, action: CrmCustomerTaskReceipt["action"], payload: unknown) {
    return requestFingerprint([principal.tenantId, principal.subjectId, customerId, action, payload]);
  }
  private async previous(unit: CrmCustomerTaskUnit, principal: CorePrincipal, customerId: string, operationId: string, fingerprint: string) {
    const original = await unit.original(operationId);
    if (!original) return;
    if (original.actorId !== principal.subjectId || original.receipt.customerId !== customerId || original.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原操作键已有不同待办请求");
    await this.current(unit, original.receipt.taskId);
    return original.receipt;
  }
  private async record(unit: CrmCustomerTaskUnit, principal: CorePrincipal, operationId: string, fingerprint: string, version: CrmCustomerTaskVersion) {
    await unit.append(version);
    const receipt = { operationId, customerId: version.task.customerId, taskId: version.task.id,
      revision: version.task.revision, action: version.action };
    await unit.save({ actorId: principal.subjectId, fingerprint, receipt });
    return receipt;
  }
}
