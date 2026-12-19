/** 原客户归档与恢复同事务。恢复保留原负责人及关系，只核当前资格，不隐式交接其他人的历史。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmCustomerSchema, type CrmCustomer, type CrmCustomerReceipt } from "./customer-contracts";
import { ArchiveCrmCustomerSchema, UnarchiveCrmCustomerSchema, CrmCustomerArchiveEventSchema,
  CrmCustomerArchiveQuerySchema, CrmCustomerArchiveHistorySchema, type CrmCustomerArchiveEvent } from "./customer-archive-contracts";
import type { CrmStoredCustomerReceipt } from "./customer-ports";

export type CrmCustomerArchiveRequest = { principal: CorePrincipal; action: "archive" | "unarchive" | "history";
  purpose: "business" | "original_receipt" };
export interface CrmCustomerArchiveUnit {
  available: boolean;
  current(id: string): Promise<CrmCustomer>;
  dependencies(id: string, now: Date): Promise<void>;
  qualifyOwner(id: string): Promise<void>;
  setArchived(previous: CrmCustomer, next: CrmCustomer, event: CrmCustomerArchiveEvent): Promise<void>;
  history(id: string, before: number | undefined, limit: number): Promise<CrmCustomerArchiveEvent[]>;
  original(operationId: string): Promise<CrmStoredCustomerReceipt | undefined>;
  save(receipt: CrmStoredCustomerReceipt): Promise<void>;
}
export interface CrmCustomerArchiveExecution {
  run<T>(request: CrmCustomerArchiveRequest, work: (unit: CrmCustomerArchiveUnit) => Promise<T>): Promise<T>;
}
export class CrmCustomerArchiveService {
  constructor(private readonly execution: CrmCustomerArchiveExecution, private readonly clock: () => Date = () => new Date()) {}
  private run<T>(request: CrmCustomerArchiveRequest, work: (unit: CrmCustomerArchiveUnit) => Promise<T>) {
    if (request.principal.audience !== "operator") throw new CrmError("denied", "客户归档需要当前租户后台身份");
    return this.execution.run(request, work);
  }
  history(principal: CorePrincipal, id: string, input: unknown) {
    CrmIdSchema.parse(id); const query = CrmCustomerArchiveQuerySchema.parse(input);
    return this.run({ principal, action: "history", purpose: "business" }, async unit => {
      await unit.current(id); const rows = await unit.history(id, query.before, query.limit + 1), entries = rows.slice(0, query.limit);
      return CrmCustomerArchiveHistorySchema.parse({ customerId: id, available: unit.available, entries,
        next: rows.length > query.limit ? entries.at(-1)?.revision : undefined });
    });
  }
  archive(principal: CorePrincipal, id: string, input: unknown) { return this.change(principal, id, "archive", input); }
  unarchive(principal: CorePrincipal, id: string, input: unknown) { return this.change(principal, id, "unarchive", input); }
  private change(principal: CorePrincipal, id: string, action: "archive" | "unarchive", input: unknown): Promise<CrmCustomerReceipt> {
    CrmIdSchema.parse(id); const command = (action === "archive" ? ArchiveCrmCustomerSchema : UnarchiveCrmCustomerSchema).parse(input);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, `customer.${action}`, id, command]);
    return this.run({ principal, action, purpose: "business" }, async unit => {
      const original = await unit.original(command.operationId);
      if (original) {
        if (original.actorId !== principal.subjectId || original.tenantId !== principal.tenantId || original.fingerprint !== fingerprint
          || original.customerId !== id || original.action !== (action === "archive" ? "archived" : "unarchived"))
          throw new CrmError("operation_conflict", "原操作键已用于其他客户归档意图");
        await unit.current(id);
        return { operationId: original.operationId, customerId: original.customerId, revision: original.revision, action: original.action };
      }
      const previous = await unit.current(id);
      if (previous.mergedIntoId || previous.archived === (action === "archive")) throw new CrmError("state_conflict", "客户当前状态不接受本次归档操作");
      if (previous.revision !== command.expectedRevision || previous.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "客户状态或归属已变化，请重新读取");
      const now = this.clock(); await unit.dependencies(id, now);
      if (action === "unarchive") await unit.qualifyOwner(previous.ownerId);
      const next = CrmCustomerSchema.parse({ ...previous, archived: action === "archive", revision: previous.revision + 1,
        updatedAt: now.toISOString(), updatedBy: principal.subjectId });
      const event = CrmCustomerArchiveEventSchema.parse({ customerId: id, operationId: command.operationId,
        action: action === "archive" ? "archived" : "unarchived", revision: next.revision, ownerId: previous.ownerId,
        actorId: principal.subjectId, at: next.updatedAt, reason: command.reason });
      await unit.setArchived(previous, next, event);
      const receipt: CrmCustomerReceipt = { operationId: command.operationId, customerId: id, revision: next.revision, action: event.action };
      await unit.save({ ...receipt, tenantId: principal.tenantId, actorId: principal.subjectId, fingerprint }); return receipt;
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run({ principal, action: "history", purpose: "original_receipt" }, async unit => {
      const original = await unit.original(operationId);
      if (!original || original.actorId !== principal.subjectId || !["archived", "unarchived"].includes(original.action)) return { status: "unavailable" as const };
      await unit.current(original.customerId);
      return { status: "recorded" as const, receipt: { operationId: original.operationId, customerId: original.customerId, revision: original.revision, action: original.action } };
    });
  }
}
