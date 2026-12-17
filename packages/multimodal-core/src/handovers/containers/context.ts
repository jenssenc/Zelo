/** 复用原交接企业授权和执行器；这里只编排箱货业务及原操作回放，不创建Runtime或租户权限。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import { planConflict } from "../../transport-plans/rules";
import { HandoversWorkflow, handoverDenied } from "../context";
import type { HandoverPermission } from "../contracts";
import { ContainerReceiptSchema, type ContainerRecord, type ContainerRecordKind, type ContainerRecordOf, type ContainerReceipt } from "./contracts";
import type { ContainerEvent, ContainersContext, ContainersDependencies, ContainersExecution, ContainersStore } from "./ports";
import type { HandoversAccess } from "../ports";

export class ContainersWorkflow {
  readonly authority: HandoversWorkflow;
  constructor(readonly execution: ContainersExecution, readonly dependencies: ContainersDependencies, readonly clock: () => Date) {
    this.authority = new HandoversWorkflow(execution, {}, clock);
  }
  context(principal: CorePrincipal, store: ContainersStore, access: HandoversAccess): ContainersContext {
    this.authority.context(principal, { store, access }); return { principal, store, access };
  }
  async get<Kind extends ContainerRecordKind>(context: ContainersContext, kind: Kind, id: string): Promise<ContainerRecordOf<Kind>> {
    const value = await context.store.containers.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原箱货对象不存在或不可见"); return value;
  }
  async control(context: ContainersContext, enterpriseId: string, containerId: string, occurredAt: string) {
    const container = await this.get(context, "container", containerId), now = this.clock().getTime(), at = Date.parse(occurredAt);
    if (container.state !== "active" || at > now || at < Date.parse(container.availableFrom) || at > Date.parse(container.availableUntil)) planConflict("原箱未启用、已停用或不在实际使用时段");
    if (container.enterpriseId === enterpriseId) return { container, grantId: null };
    const grant = (await context.store.containers.grants(containerId)).find(value => value.state === "accepted" && value.enterpriseId === container.enterpriseId
      && value.tenantId === context.access.tenantId && value.receiverEnterpriseId === enterpriseId && value.containerRevision === container.revision
      && Date.parse(value.from) <= at && Date.parse(value.until) >= at && Date.parse(value.from) <= now && Date.parse(value.until) >= now);
    if (!grant) handoverDenied("本企业没有覆盖实际发生时段及当前办理时间的已接受箱使用授权");
    return { container, grantId: grant.id };
  }
  async assertReadIn(context: ContainersContext, record: ContainerRecord, enterpriseId: string) {
    await this.authority.enterprise(context, enterpriseId, "handovers:read"); const value = record.value;
    if (value.tenantId !== context.access.tenantId) handoverDenied("箱货对象范围不符");
    if (record.kind === "grant") {
      const container = await this.get(context, "container", record.value.containerId);
      if (record.value.enterpriseId !== container.enterpriseId || ![container.enterpriseId, record.value.receiverEnterpriseId].includes(enterpriseId)) handoverDenied("仅原箱管理方或被授权方可读箱使用授权");
    } else if (record.kind === "binding") {
      const order = await this.authority.order(context, record.value.orderId);
      if (record.value.enterpriseId !== order.enterpriseId || ![order.enterpriseId, record.value.operatorEnterpriseId, record.value.unpackingEnterpriseId].includes(enterpriseId)) handoverDenied("装拆箱明细仅属于原订单企业或实际获权作业方");
    } else if (record.kind === "seal" || record.kind === "tracking") {
      if (![record.value.enterpriseId, record.value.operatorEnterpriseId].includes(enterpriseId)) handoverDenied("原封志办理对象不属于本企业");
    } else if (value.enterpriseId !== enterpriseId) handoverDenied("其他企业的箱档案或定位原始凭证须通过获权最小投影读取");
  }
  async assertReceipt(context: ContainersContext, receipt: ContainerReceipt) {
    if (receipt.tenantId !== context.access.tenantId) handoverDenied("原箱货收据不属于本租户");
    for (const reference of receipt.records) {
      const value = await this.get(context, reference.kind, reference.id), version = await context.store.containers.version(reference.kind, reference.id, reference.revision);
      if (!version || version.tenantId !== receipt.tenantId || version.enterpriseId !== value.enterpriseId) handoverDenied("原箱货收据缺少准确历史版本");
      await this.assertReadIn(context, { kind: reference.kind, value } as ContainerRecord, receipt.enterpriseId);
    }
  }
  result(context: ContainersContext, enterpriseId: string, operationId: string, action: ContainerReceipt["action"], records: ContainerRecord[]) {
    return ContainerReceiptSchema.parse({ operationId, tenantId: context.access.tenantId, enterpriseId, action,
      records: records.map(record => ({ kind: record.kind, id: record.value.id, revision: record.value.revision })) });
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: HandoverPermission, action: ContainerReceipt["action"],
    target: string | null, input: Input, work: (context: ContainersContext) => Promise<ContainerReceipt>) {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, target, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = this.context(principal, store, access); await this.authority.enterprise(context, enterpriseId, permission, true);
      const prior = await store.containers.operation(input.operationId);
      if (prior.status !== "absent") {
        if (prior.status !== "recorded" || prior.receipt.actorId !== access.userId || prior.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
        await this.assertReceipt(context, prior.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = prior.receipt; return receipt;
      }
      const receipt = await work(context); await store.containers.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  async event(context: ContainersContext, receipt: ContainerReceipt, type: ContainerEvent["type"], record: ContainerRecord, evidence: string) {
    if (!this.dependencies.events) planConflict("原箱货消息参加者未接通，本次动作未提交");
    const saved = await context.store.containers.version(record.kind, record.value.id, record.value.revision);
    if (!saved || saved.tenantId !== context.access.tenantId || saved.enterpriseId !== record.value.enterpriseId) planConflict("箱货事件须沿本次已存准确版本");
    await this.dependencies.events!.appendIn(context, { tenantId: receipt.tenantId, enterpriseId: record.value.enterpriseId, actorEnterpriseId: receipt.enterpriseId,
      orderId: record.kind === "binding" ? record.value.orderId : null, operationId: receipt.operationId, type, record: receipt.records[0], occurredAt: saved.updatedAt, evidence });
  }
}
