/** 待签冻结、纸签代录与已核签收分开；企业不能经外部原件入口自审交付，本人签署沿原收货授权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ConfirmDelivery, DeliveryConfirmationPreview, DeliverySchema, ExceptionAction, GrantReceiptAuthority, OfferDelivery, ReceiptAuthoritySchema,
  type ReceiptAuthority } from "./contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";
import { DeliveryProxyTransactions } from "./delivery-proxies";
import { commitDeliveryConfirmationIn } from "./delivery-confirmation";

export class DeliveryTransactions {
  readonly proxies: DeliveryProxyTransactions;
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) { this.proxies = new DeliveryProxyTransactions(workflow, cargo); }
  grantAuthority(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const command = GrantReceiptAuthority.parse(input), permission = enterpriseId ? "exceptions:confirm" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "grant_authority", command.orderId, command, async context => {
      const order = await this.workflow.order(context, command.orderId); expectPlanRevision(order, command.expectedOrderRevision);
      if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true); else await this.workflow.customer(context, order, true);
      if (new Set(command.lineIds).size !== command.lineIds.length || command.lineIds.some(id => !order.allocations.some(line => line.lineId === id))) planConflict("收货授权须逐行对应原合同货物");
      const from = Date.parse(command.validFrom), until = Date.parse(command.validUntil), signed = Date.parse(command.customerSignedAt), now = this.workflow.clock().getTime();
      if (from >= until || signed > now || signed > from || until < now) planConflict("收货授权须有真实签署时间和有效区间");
      if (command.signerUserId !== null && command.signerUserId !== order.customerUserId) planConflict("本阶段平台收货权限仅沿原本人客户入口；其他收货人须登记真实线下签署，不得借授权开放整单");
      if (command.basis === "contract_receiver" && (order.payload.kind !== "transport" || command.signerName !== order.payload.destination.contactName))
        planConflict("合同收货人姓名与原约定不符，须提交客户代签授权依据");
      const { operationId: _operation, expectedOrderRevision: _revision, ...fields } = command;
      const value = ReceiptAuthoritySchema.parse({ ...fields, ...this.workflow.stamp(context, order, order.enterpriseId), state: "active",
        method: enterpriseId ? "external_customer_document" : "customer_platform", revokedAt: null, revokeEvidence: null, externalConnection: "not_connected" });
      // 不将动作字段写成业务事实；只从闭合合同保存原授权。
      await context.store.exceptions.save({ kind: "authority", value }, 0);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "grant_authority", [{ kind: "authority", value }]);
    });
  }
  revokeAuthority(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = ExceptionAction.parse(input), permission = enterpriseId ? "exceptions:confirm" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "revoke_authority", id, command, async context => {
      const previous = await this.workflow.get(context, "authority", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true); else await this.workflow.customer(context, order, true);
      if (previous.state !== "active") planConflict("收货授权已撤销");
      const value: ReceiptAuthority = { ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "revoked", revokedAt: this.workflow.clock().toISOString(), revokeEvidence: command.evidence };
      await context.store.exceptions.save({ kind: "authority", value }, previous.revision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "revoke_authority", [{ kind: "authority", value }]);
    });
  }
  offer(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = OfferDelivery.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:manage", "offer_delivery", command.waybillId, command, async context => {
      const { order, waybill, plan } = await this.workflow.finalWaybill(context, command.waybillId); expectPlanRevision(waybill, command.expectedWaybillRevision);
      if (![order.enterpriseId, waybill.operatorEnterpriseId].includes(enterpriseId)) exceptionDenied("仅本合同企业或实际末段承运企业可登记交付");
      if (Date.parse(command.occurredAt) < Date.parse(waybill.arrivedAt!) || Date.parse(command.occurredAt) > this.workflow.clock().getTime()) planConflict("交付时间不能早于实际到达或在未来");
      let value = DeliverySchema.parse({ ...this.workflow.stamp(context, order, waybill.operatorEnterpriseId), state: "offered", waybillId: waybill.id,
        ...(waybill.projectExecution ? { projectExecution: waybill.projectExecution } : {}),
        waybillRevision: waybill.revision, planId: plan.id, planRevision: plan.revision, node: waybill.receiver.node, occurredAt: command.occurredAt,
        evidence: command.evidence, lines: command.lines, holdIds: [], actual: [], signature: null, proxy: null, movementId: null, deliveredPositionIds: [], incidentIds: [], cancelledAt: null, cancelEvidence: null });
      value = { ...value, holdIds: await this.cargo.offerIn(context, order, value) }; await context.store.exceptions.save({ kind: "delivery", value }, 0);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "offer_delivery", [{ kind: "delivery", value }]);
      await this.workflow.event(context, receipt, "delivery_offered", command.evidence); return receipt;
    });
  }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ExceptionAction.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:manage", "cancel_delivery", id, command, async context => {
      const previous = await this.workflow.get(context, "delivery", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      if (![order.enterpriseId, previous.operatorEnterpriseId].includes(enterpriseId)) exceptionDenied("仅原交付企业可撤回待签收");
      if (previous.state !== "offered") planConflict("已签收数量须走逆向处置，不能删除或撤回原签署");
      await this.cargo.cancelIn(context, order, previous, command.evidence);
      const value = { ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "cancelled" as const,
        cancelledAt: this.workflow.clock().toISOString(), cancelEvidence: command.evidence };
      await context.store.exceptions.save({ kind: "delivery", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "cancel_delivery", [{ kind: "delivery", value }]);
      await this.workflow.event(context, receipt, "delivery_cancelled", command.evidence); return receipt;
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = ConfirmDelivery.parse(input), permission = enterpriseId ? "exceptions:confirm" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.confirmIn(this.workflow.context(principal, { store, access }), enterpriseId, id, command));
  }
  private async confirmationBasisIn(context: ExceptionsContext, enterpriseId: string | null, id: string, command: z.infer<typeof ConfirmDelivery>) {
      const previous = await this.workflow.get(context, "delivery", id), order = await this.workflow.order(context, previous.orderId);
      expectPlanRevision(previous, command.expectedRevision);
      if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true); else await this.workflow.customer(context, order, true);
      const { waybill, plan } = await this.workflow.finalWaybill(context, previous.waybillId);
      if (previous.state !== "offered" || waybill.orderId !== order.id || previous.planId !== waybill.planId
        || previous.node.id !== waybill.receiver.node?.id || previous.node.version !== waybill.receiver.node?.version
        || JSON.stringify(previous.projectExecution) !== JSON.stringify(waybill.projectExecution)) planConflict("原待签收对象或准确执行依据已变化");
      const authority = await this.workflow.get(context, "authority", command.authorityId); expectPlanRevision(authority, command.expectedAuthorityRevision);
      const at = Date.parse(command.signedAt), now = this.workflow.clock().getTime();
      if (authority.orderId !== order.id || authority.enterpriseId !== order.enterpriseId || authority.state !== "active" || at < Date.parse(authority.validFrom)
        || at > Date.parse(authority.validUntil) || now > Date.parse(authority.validUntil) || at < Date.parse(previous.occurredAt) || at > now) planConflict("原收货授权未生效、过期或不覆盖实际签收时间");
      if (!enterpriseId && authority.signerUserId !== context.access.userId) exceptionDenied("当前本人不是本次授权收货人，不能用货主登录代他人签名");
      const facts = await this.cargo.facts(context, order);
      if (previous.lines.some(line => !authority.lineIds.includes(facts.positions.find(value => value.id === line.positionId)?.lineId ?? ""))) exceptionDenied("原收货授权未覆盖本批全部货物行");
      return { previous, order, authority, waybill, plan };
  }
  /** 本次真实签署/实测行的只读核对，不产生签收、冻结或批准。 */
  async previewConfirmationIn(context: ExceptionsContext, id: string, input: unknown): Promise<DeliveryConfirmationPreview> {
    const command = ConfirmDelivery.parse(input), { previous, order, authority, waybill, plan } = await this.confirmationBasisIn(context, null, id, command);
    const rows = await this.cargo.confirmationLinesIn(context, order, previous, command.lines, command.signedAt);
    return DeliveryConfirmationPreview.parse({ delivery: previous, authority,
      order: { id: order.id, revision: order.revision, enterpriseId: order.enterpriseId, customerUserId: order.customerUserId, projectId: order.projectScope?.projectId ?? null },
      waybill: { id: waybill.id, revision: waybill.revision, planId: plan.id, planRevision: plan.revision },
      lines: rows.map(({ actual, position, hold, quantity }) => {
        const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === position.lineId) : undefined;
        if (!cargo || cargo.unit !== position.unit) planConflict("原签收货名或单位与合同不符");
        return { positionId: position.id, positionRevision: position.revision, lineId: position.lineId, title: cargo!.title,
          unit: position.unit, quantity, holdId: hold.id, holdRevision: hold.revision, actual };
      }), businessEffect: "record_actual_delivery", liability: "undetermined" });
  }
  previewConfirmation(principal: CorePrincipal, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, (store, access) =>
      this.previewConfirmationIn(this.workflow.context(principal, { store, access }), id, input));
  }
  confirmIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    if (enterpriseId) return this.proxies.recordLegacyIn(context, enterpriseId, id, input);
    const command = ConfirmDelivery.parse(input), permission = enterpriseId ? "exceptions:confirm" : "orders:self";
    return this.workflow.changeIn(context, enterpriseId, permission, "confirm_delivery", id, command, async context => {
      const { previous, order, authority } = await this.confirmationBasisIn(context, enterpriseId, id, command);
      return commitDeliveryConfirmationIn(this.workflow, this.cargo, context, order, previous, null, command.operationId,
        { authorityId: authority.id, authorityRevision: authority.revision, signerName: authority.signerName, signerUserId: context.access.userId,
          method: "customer_platform", signedAt: command.signedAt, signatureEvidence: command.signatureEvidence, identityEvidence: command.identityEvidence },
        command.lines, command.evidence, "confirm_delivery");
    });
  }
  async observeConfirmationIn(context: ExceptionsContext, id: string, input: unknown) {
    const command = ConfirmDelivery.parse(input), current = await this.workflow.get(context, "delivery", id);
    await this.workflow.assertReadIn(context, { kind: "delivery", value: current });
    const original = await this.workflow.observeIn(context, null, "orders:self", "confirm_delivery", id, command);
    if (original.status === "recorded" && !original.receipt.records.some(record => record.kind === "delivery" && record.id === id
      && record.revision === command.expectedRevision + 1 && record.state === "confirmed")) planConflict("原签收结果与待签收批次不一致");
    return original;
  }
  observeConfirmation(principal: CorePrincipal, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "original_receipt" }, (store, access) =>
      this.observeConfirmationIn(this.workflow.context(principal, { store, access }), id, input));
  }
}
