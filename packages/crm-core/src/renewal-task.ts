/** 续租的唯一业务写动作沿原客户待办服务；批准消费和CRM收据使用调用者的同一Native。
 * 本模块不批准、不重建身份/动作键、不开始事务。丢失提交应答只能查原收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CreateCrmCustomerTaskSchema, type CrmCustomerTaskReceipt } from "./customer-task-contracts";
import { CrmError, CrmIdSchema } from "./contracts";
import { createCrmCustomerAuthority } from "./customer-platform";
import { createPostgresCrmCustomerTaskParticipant } from "./customer-task-postgres";

/** 由原批准系统提供的当前动作参加者；原操作已存在时只能核消费/收据关联，不能再次准备。 */
export interface CrmRenewalTaskApproval<Tx> {
  prepare(transaction: Tx): Promise<void>;
  commit(transaction: Tx, receipt: Readonly<CrmCustomerTaskReceipt>): Promise<void>;
  replay(transaction: Tx, receipt: Readonly<CrmCustomerTaskReceipt>): Promise<void>;
}
export function createCrmRenewalTaskParticipant<Tx extends PlatformCoreTransaction>(
  input: Parameters<typeof createCrmCustomerAuthority<Tx>>[0] & { principals: PlatformPrincipalAuthority<Tx> }
) {
  const authority = createCrmCustomerAuthority(input);
  const participant = createPostgresCrmCustomerTaskParticipant({ audit: input.audit, authorize: (tx, request) =>
    authority.authorize(tx, { principal: request.principal, action: request.action === "process" ? "update" : request.action,
      purpose: request.purpose, mutation: request.action !== "read" }, "task", request.action === "create" ? ["crm:task:process"] : []) });
  return Object.freeze({
    readDraftOn<T>(tx: Tx, principal: CorePrincipal, customerId: string, read: () => Promise<T>) {
      if (principal.audience !== "operator") throw new CrmError("denied", "仅限本人核对跟进草稿");
      return participant.readForCustomer(tx, principal, CrmIdSchema.parse(customerId), read);
    },
    verifyAssignmentOn(tx: Tx, principal: CorePrincipal, customerId: string) {
      return participant.join(tx, tasks => tasks.verifyAssignment(structuredClone(principal), customerId));
    },
    verifyCreationOn(tx: Tx, principal: CorePrincipal, customerId: string, command: unknown) {
      return participant.join(tx, tasks => tasks.verifyCreation(structuredClone(principal), customerId, command));
    },
    /** 已由本人接管的 GUI 保存，与助手共用原业务键，始终由 CRM 本人权限裁定。 */
    createManualOn(tx: Tx, principal: CorePrincipal, customerId: string, value: unknown) {
      const command = CreateCrmCustomerTaskSchema.parse(value);
      return participant.join(tx, tasks => tasks.create(structuredClone(principal), CrmIdSchema.parse(customerId), command));
    },
    receiptOn(tx: Tx, principal: CorePrincipal, customerId: string, operationId: string) {
      principal = structuredClone(principal);
      return participant.join(tx, tasks => tasks.receipt(principal, customerId, operationId));
    },
    creationReceiptOn(tx: Tx, principal: CorePrincipal, customerId: string, command: unknown) {
      principal = structuredClone(principal);
      return participant.join(tx, tasks => tasks.creationReceipt(principal, customerId, command));
    },
    async createOn(tx: Tx, principal: CorePrincipal, customerId: string, value: unknown, approval: CrmRenewalTaskApproval<Tx>) {
      principal = structuredClone(principal); customerId = CrmIdSchema.parse(customerId);
      const command = CreateCrmCustomerTaskSchema.parse(value);
      if (!approval || [approval.prepare, approval.commit, approval.replay].some(method => typeof method !== "function"))
        throw new CrmError("denied", "续租待办缺少原批准消费参加者");
      const prepare = approval.prepare.bind(approval), commit = approval.commit.bind(approval), replay = approval.replay.bind(approval);
      return participant.join(tx, async tasks => {
        const original = await tasks.creationReceipt(principal, customerId, command);
        if (original.status === "recorded") {
          // 原receipt与输入已由原服务核对；恢复不再进入业务创建或批准准备。
          await replay(tx, structuredClone(original.receipt));
          return original.receipt;
        }
        await prepare(tx);
        const receipt = await tasks.create(principal, customerId, command);
        await commit(tx, structuredClone(receipt));
        return receipt;
      });
    }
  });
}
