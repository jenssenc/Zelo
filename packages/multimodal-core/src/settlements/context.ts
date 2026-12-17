/** 财务领域共用原Execution回调和收据提交；此处不实现宿主事务、身份或公共权限管理。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import type { Closeout, SettlementPermission, SettlementResult } from "./contracts";
import type { SettlementAccess, SettlementEnterpriseReader, SettlementExecution, SettlementSources, SettlementStore, SettlementStoredReceipt } from "./ports";
import { decodeSettlementResult, SettlementReceiptSchema, type SettlementReceipt } from "./receipts";
import { settlementConflict } from "./ledger";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { assertSettlementReceiptAuthority } from "./receipt-authority";
export interface SettlementContext {
  store: SettlementStore; access: SettlementAccess; enterprise: Enterprise;
  /** 仅原费用服务在本次确实追加销售调减后登记；不会从请求或历史收据恢复。 */
  postedChargeCreditId?: string;
}
export class SettlementContextRunner {
  constructor(private readonly execution: SettlementExecution, private readonly visible: SettlementEnterpriseReader,
    readonly sources: Partial<SettlementSources>, readonly clock: () => Date) {}
  async context(store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<SettlementContext> {
    Id.parse(enterpriseId); if (access.operationsRead) assertOperationsEnterprises(access, [enterpriseId]);
    const enterprise = access.operationsRead ? await store.find(enterpriseId) : await this.visible(store, enterpriseId, access);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见"); return { store, access, enterprise };
  }
  async authorize(context: SettlementContext, permission: SettlementPermission, write = false) {
    const { store, access, enterprise } = context;
    if (access.operationsRead) {
      if (write || permission !== "settlements:read") throw new MultimodalError("denied", "独立运营读权不能代企业办理账务或准备经营草稿");
      assertOperationsEnterprises(access, [enterprise.id]); return;
    }
    if (!access.settlementPermissions?.includes(permission) || !access.settlementPermissions.includes("settlements:read")) throw new MultimodalError("denied", "缺少当前实际账务权限");
    if (write && (access.globalRead || access.supervisionRead)) throw new MultimodalError("denied", "平台查看及政府监管身份不能代企业确认实际账务");
    if (!write && access.supervisionRead) return;
    const member = (await store.members(enterprise.id)).find(value => value.active && value.userId === access.userId);
    if (!member || !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "只有本企业当前财务岗位可办理实际账务");
  }
  read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: SettlementContext) => Promise<Result>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "此入口只供获权企业财务、政府监管或独立运营读取");
    return this.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); await this.authorize(context, "settlements:read"); return work(context);
    });
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: SettlementPermission, action: string,
    input: Input, work: (context: SettlementContext) => Promise<SettlementResult>): Promise<SettlementReceipt> {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "实际账务确认须由企业财务办理");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); await this.authorize(context, permission, true);
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.settlement) throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.assertReceipt(store, access, previous);
        return SettlementReceiptSchema.parse({ operationId: previous.operationId, enterprise: previous.enterprise,
          settlement: decodeSettlementResult(previous.settlement, access.tenantId, enterpriseId) });
      }
      if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通，不能确认实际账务");
      const receipt = SettlementReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, settlement: await work(context) });
      if (receipt.settlement.kind === "closeout") await this.assertCloseout(context, receipt.settlement.value, true);
      const stored = { ...receipt, actorId: access.userId, fingerprint };
      await store.saveReceipt(stored);
      await this.sources.changedIn?.(context, { permission, action, receipt: stored });
      return receipt;
    });
  }
  expected(previous: { revision: number } | undefined, expected: number) {
    if ((previous?.revision ?? 0) !== expected) throw new MultimodalError("revision_conflict", "账务记录已变化，请重新读取");
    if (expected >= Number.MAX_SAFE_INTEGER) settlementConflict("账务修订已达上限");
  }
  stamp(context: SettlementContext, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    this.expected(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  async assertCloseout(context: SettlementContext, value: Closeout, write = false) {
    const { store, access, enterprise } = context;
    const source = await this.sources.business?.(store, access, enterprise.id, value.business);
    if (value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id || !source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id
      || source.business.kind !== value.business.kind || source.business.id !== value.business.id) throw new MultimodalError("denied", "当前身份不可读取原结单业务");
    const fees = value.contractFees;
    if (fees && (fees.tenantId !== value.tenantId || fees.enterpriseId !== value.enterpriseId
      || fees.business.kind !== value.business.kind || fees.business.id !== value.business.id))
      throw new MultimodalError("denied", "原结单收费行越出当前业务范围");
    if (fees?.rows.some(row => row.contract.kind === "commission" || row.source.kind === "commission" || row.direction === "payable")) {
      if (!this.sources.closeoutContractFeesRead) throw new MultimodalError("denied", "缺少原结单采购收费行的当前读权来源");
      await this.sources.closeoutContractFeesRead(context, fees);
    }
    if (value.additionalFees) {
      if (!this.sources.closeoutAdditionalFeesRead) throw new MultimodalError("denied", "缺少原结单附加费核准依据的当前读权来源");
      await this.sources.closeoutAdditionalFeesRead(context, value.business, value.additionalFees);
    }
    if (value.details) {
      if (!this.sources.closeoutDetailsRead) throw new MultimodalError("denied", "结单明细缺少当前读取权限来源");
      await this.sources.closeoutDetailsRead(context, value.business, value.details);
    }
    for (const balance of value.balances) {
      const charge = await store.settlements.charge(enterprise.id, balance.chargeId);
      if (!charge || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id || charge.business.kind !== value.business.kind || charge.business.id !== value.business.id)
        throw new MultimodalError("denied", "原结单费用越出当前业务范围");
    }
    for (const attachment of value.details?.attachments ?? []) {
      const current = await this.sources.attachment?.(store, access, enterprise.id, attachment.attachmentId, { business: value.business, write });
      if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== enterprise.id || current.attachmentId !== attachment.attachmentId || current.fileName !== attachment.fileName)
        throw new MultimodalError("denied", "当前身份不可读取原结单文件");
    }
  }
  async assertReceipt(store: SettlementStore, access: SettlementAccess, receipt: SettlementStoredReceipt) {
    const result = decodeSettlementResult(receipt.settlement, access.tenantId, receipt.enterprise.id);
    if (!result) return;
    if (result.kind === "charge" && result.value.noReceivable && (result.value.noReceivable.operationId !== receipt.operationId
      || result.value.updatedBy !== receipt.actorId)) throw new MultimodalError("denied", "核定无应收与原财务操作不一致");
    const context = await this.context(store, access, receipt.enterprise.id); await this.authorize(context, "settlements:read");
    if (result.kind === "closeout") await this.assertCloseout(context, result.value);
    if (result.kind === "payment_order" && access.operationsRead) assertOperationsEnterprises(access, result.value.items.map(item => item.enterpriseId));
    if (result.kind === "payment_order" && !access.supervisionRead && !access.operationsRead && result.value.items.some(item => item.enterpriseId !== context.enterprise.id)
      && !await this.sources.paymentOrders?.authorizeOrder?.(store, access, result.value)) throw new MultimodalError("denied", "当前身份不可回读原跨企业付款总单");
    await assertSettlementReceiptAuthority(context, this.sources, result);
  }
}
