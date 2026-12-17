/** 准备和核准原委托应收映射；金额来自原接受条款，原费用仍由SettlementChargeService办理。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { BillingCalculatedLine } from "../../billing/contracts";
import { SettlementId, type SettlementPermission, type FeeSourceReference } from "../contracts";
import type { SettlementAccess, SettlementStore, SettlementFeeFact } from "../ports";
import { settlementConflict } from "../ledger";
import {
  ProcurementReceivableHistory, ProcurementReceivableHistoryQuery, ProcurementReceivablePreparation, ProcurementReceivableRecord,
  ConfirmProcurementReceivable, PrepareProcurementReceivable, procurementReceivableProjection, procurementReceivablePublicReceipt,
  type StoredProcurementReceivableReceipt, type ProcurementReceivableSource
} from "./contracts";
import { assertProcurementSource, assertProcurementMapping, assertProcurementReceivable, assertProcurementReceivableReceipt, procurementMappingId } from "./integrity";
import type { ProcurementReceivableContext, ProcurementReceivableOptions, ProcurementReceivableRepositories } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前无权读取或核准本企业原委托应收依据"); };
export class ProcurementReceivableService {
  constructor(private readonly options: ProcurementReceivableOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string) {
    const origin = access.principal;
    if (!origin || principal.audience !== "operator" || origin.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || origin.tenantId !== principal.tenantId || origin.subjectId !== principal.subjectId) return denied();
    const context = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(context, "settlements:read");
    return { ...context, principal: origin };
  }
  private async joined(context: ProcurementReceivableContext): Promise<ProcurementReceivableRepositories> {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!native || joined.native !== native || joined.tenantId !== context.access.tenantId || joined.store !== context.store
      || !joined.store.billing || !joined.store.settlements || !joined.receivables) return denied();
    return joined;
  }
  private async finish(context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories, confirm = false) {
    if (this.options.nativeIn(context) !== joined.native) return denied();
    const current = await this.context(context.principal, context.store, context.access, context.enterprise.id);
    if (confirm) {
      await this.options.runner.authorize(current, "settlements:confirm", true);
      if (current.enterprise.state !== "active") settlementConflict("企业已暂停新增业务，不能核准新的供应商应收依据");
    }
  }
  private async run<T>(principal: CorePrincipal, enterpriseId: string, permission: SettlementPermission, write: boolean,
    work: (context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories, requireConfirmation: () => void) => Promise<T>) {
    SettlementId.parse(enterpriseId);
    return this.options.execution.run({ principal, permission, purpose: "business", write }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context);
      let confirm = false;
      const result = await work(context, joined, () => { confirm = true; });
      await this.finish(context, joined, confirm); return result;
    });
  }
  private async basis(context: ProcurementReceivableContext, commissionId: string, lineId: string, acceptedRevision?: number) {
    SettlementId.parse(commissionId);
    const input = await this.options.acceptedIn(context, { commissionId, lineId, ...(acceptedRevision === undefined ? {} : { acceptedRevision }) });
    if (!input) return settlementConflict("尚未取得本企业获权的原已接受委托、该费用行及明确期限");
    const value = assertProcurementSource(input);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.source.id !== commissionId || value.source.lineId !== lineId
      || acceptedRevision !== undefined && value.acceptedRevision !== acceptedRevision) return denied();
    const relation = await this.options.runner.sources.business?.(context.store, context.access, context.enterprise.id, value.business,
      { counterpartyId: value.counterpartyId, direction: "receivable" });
    if (!relation || relation.tenantId !== value.tenantId || relation.enterpriseId !== value.enterpriseId
      || relation.counterpartyId !== value.counterpartyId || relation.direction !== "receivable"
      || relation.business.kind !== value.business.kind || relation.business.id !== value.business.id) return denied();
    return value;
  }
  private async authority(context: ProcurementReceivableContext, input: ProcurementReceivableRecord) {
    const value = assertProcurementReceivable(input);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return denied();
    const basis = await this.basis(context, value.basis.source.id, value.basis.source.lineId, value.acceptedRevision);
    if (requestFingerprint(basis) !== requestFingerprint(value.basis)) return denied();
    return value;
  }
  private async original(context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories, value: ProcurementReceivableRecord) {
    await this.authority(context, value);
    const saved = await joined.receivables.version(value.enterpriseId, value.mappingId, value.version);
    if (!saved || requestFingerprint(saved) !== requestFingerprint(value)) settlementConflict("原应收映射收据缺少相同不可变版本");
    if (value.version > 1) {
      const previous = await joined.receivables.version(value.enterpriseId, value.mappingId, value.version - 1);
      if (!previous || assertProcurementReceivable(previous).id !== value.replacesId || previous.mappingId !== value.mappingId)
        settlementConflict("原应收映射前版缺失或越出原委托行范围");
    }
  }
  private async latest(context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories, mappingId: string) {
    const value = await joined.receivables.latest(context.enterprise.id, mappingId);
    const page = await joined.receivables.history(context.enterprise.id, mappingId, 0, 1);
    if (page.total !== (value?.version ?? 0) || page.rows.length !== (value ? 1 : 0)
      || value && (value.mappingId !== mappingId || requestFingerprint(page.rows[0]) !== requestFingerprint(value)))
      settlementConflict("原应收映射历史版本或总数不完整");
    if (value) await this.original(context, joined, value);
    return value;
  }
  private async source(context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories,
    commissionId: string, lineId: string, ruleId: string) {
    const basis = await this.basis(context, commissionId, lineId);
    const mappingId = procurementMappingId(context.enterprise.id, commissionId, lineId), latest = await this.latest(context, joined, mappingId);
    const mapping = await this.options.billing.publishedSalesMappingIn(joined.store, context.access, context.enterprise.id, ruleId);
    assertProcurementMapping(basis, mapping);
    const party = await context.store.directory.party(context.enterprise.id, basis.counterpartyId);
    if (!party || party.tenantId !== basis.tenantId || party.enterpriseId !== basis.enterpriseId || party.id !== basis.counterpartyId
      || party.state === "deleted" || party.kind !== "customer" || party.registrationCode !== basis.buyer.registrationCode
      || party.linkedEnterpriseId !== basis.buyer.enterpriseId || context.enterprise.creditCode !== basis.seller.registrationCode)
      settlementConflict("本企业客户映射或原销售主体尚未与双方接受条款核平");
    const charge = await context.store.settlements.chargeBySource(context.enterprise.id, basis.source);
    if (charge && (charge.tenantId !== basis.tenantId || charge.enterpriseId !== basis.enterpriseId
      || requestFingerprint(charge.source) !== requestFingerprint(basis.source))) return denied();
    return { basis, mappingId, mapping, latest, charge,
      fingerprint: requestFingerprint({ basis, mapping, latest: latest ? { id: latest.id, version: latest.version } : null }) };
  }
  prepare(principal: CorePrincipal, enterpriseId: string, commissionId: string, lineId: string, input: unknown) {
    const command = PrepareProcurementReceivable.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined, requireConfirmation) => {
      await this.options.runner.authorize(context, "settlements:confirm", true); requireConfirmation();
      const source = await this.source(context, joined, commissionId, lineId, command.ruleId);
      await this.basis(context, commissionId, lineId, source.basis.acceptedRevision);
      return ProcurementReceivablePreparation.parse({ enterpriseId, mappingId: source.mappingId, basis: source.basis, mapping: source.mapping,
        sourceFingerprint: source.fingerprint, expectedVersion: source.latest?.version ?? 0,
        latest: source.latest ? procurementReceivableProjection(source.latest) : null, existingChargeId: source.charge?.id ?? null });
    });
  }
  private async receipt(context: ProcurementReceivableContext, joined: ProcurementReceivableRepositories, input: StoredProcurementReceivableReceipt) {
    const value = assertProcurementReceivableReceipt(input);
    if (value.actorId !== context.access.userId || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.audience !== context.principal.audience) return denied();
    await this.original(context, joined, value.value); return procurementReceivablePublicReceipt(value);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, commissionId: string, lineId: string, input: unknown) {
    const command = ConfirmProcurementReceivable.parse(input);
    return this.run(principal, enterpriseId, "settlements:confirm", true, async (context, joined, requireConfirmation) => {
      const fingerprint = requestFingerprint({ actorId: context.access.userId, enterpriseId, commissionId, lineId, action: "confirm_procurement_receivable", command });
      const previous = await joined.receivables.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请读取原结果");
        return this.receipt(context, joined, previous.receipt);
      }
      await this.options.runner.authorize(context, "settlements:confirm", true);
      if (context.enterprise.state !== "active") settlementConflict("企业未启用新业务，不能新增应收核准依据");
      const source = await this.source(context, joined, commissionId, lineId, command.ruleId);
      if (source.basis.acceptedRevision !== command.expectedAcceptedRevision || (source.latest?.version ?? 0) !== command.expectedVersion
        || source.fingerprint !== command.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原委托接受条款或本企业映射已变化，请保留输入重新核对");
      if (source.charge) settlementConflict("本行已有原费用，后续变更须沿原费用调整，不覆盖已引用映射");
      const value = assertProcurementReceivable({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId,
        mappingId: source.mappingId, acceptedRevision: source.basis.acceptedRevision,
        version: command.expectedVersion + 1, replacesId: source.latest?.id ?? null, basis: source.basis, mapping: source.mapping,
        method: "verified_external", amounts: source.basis.amounts, sourceFingerprint: source.fingerprint,
        externalReference: command.externalReference, operationId: command.operationId, confirmedBy: context.access.userId,
        confirmedAt: this.options.runner.clock().toISOString(), evidence: command.evidence });
      await this.options.assertWriteIn(context, joined.native, command.operationId); requireConfirmation();
      await joined.receivables.append(value, command.expectedVersion);
      const receipt: StoredProcurementReceivableReceipt = { operationId: command.operationId, tenantId: value.tenantId, enterpriseId,
        actorId: context.access.userId, audience: "operator", fingerprint, enterprise: context.enterprise, value };
      await joined.receivables.saveReceipt(receipt); return this.receipt(context, joined, receipt);
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, commissionId: string, lineId: string, input: unknown = {}) {
    const query = ProcurementReceivableHistoryQuery.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const mappingId = procurementMappingId(enterpriseId, commissionId, lineId), latest = await this.latest(context, joined, mappingId);
      await this.basis(context, commissionId, lineId, latest?.acceptedRevision);
      const page = await joined.receivables.history(enterpriseId, mappingId, query.offset, query.limit);
      if (page.total !== (latest?.version ?? 0) || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset)))
        settlementConflict("原应收映射历史缺少准确总数或分页");
      for (const [index, value] of page.rows.entries()) {
        if (value.mappingId !== mappingId || value.version !== page.total - query.offset - index) settlementConflict("原应收映射历史版本不连续");
        await this.original(context, joined, value);
      }
      await this.basis(context, commissionId, lineId, latest?.acceptedRevision);
      return ProcurementReceivableHistory.parse({ enterpriseId, mappingId, source: { kind: "commission", id: commissionId, lineId },
        rows: page.rows.map(procurementReceivableProjection), total: page.total });
    });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const original = await joined.receivables.operation(operationId);
      if (original.status === "absent") return { status: "absent" as const };
      if (original.status !== "recorded") throw new MultimodalError("operation_conflict", "原操作号属于其他办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, joined, original.receipt) };
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, stored: StoredProcurementReceivableReceipt) {
    const context = await this.context(principal, store, access, stored.enterpriseId), joined = await this.joined(context);
    const original = await joined.receivables.operation(stored.operationId);
    if (original.status !== "recorded" || requestFingerprint(original.receipt) !== requestFingerprint(stored)) return denied();
    const result = await this.receipt(context, joined, stored); await this.finish(context, joined); return result;
  }
  /** 中心fee源的供应商分支同Native调用；仅返回原核准映射，无价算、买方内部规则或新费用写入。 */
  async feeIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string,
    reference: FeeSourceReference): Promise<SettlementFeeFact | undefined> {
    if (reference.kind !== "commission") return;
    const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context);
    const basis = await this.basis(context, reference.id, reference.lineId);
    const value = await this.latest(context, joined, procurementMappingId(enterpriseId, reference.id, reference.lineId));
    if (!value) return settlementConflict("本委托行尚未核准供应商本企业收费、科目及价税映射");
    if (requestFingerprint(value.basis) !== requestFingerprint(basis))
      settlementConflict("原接受委托已变化，须核准当前版本或沿既有费用追加调整");
    await this.authority(context, value); await this.finish(context, joined);
    // unavailable描述没有执行计算；实际金额权威是独立核准记录，不能投影成虚假ready销售计算。
    const billing = BillingCalculatedLine.parse({ lineId: reference.lineId, ruleId: value.mapping.ruleId,
      snapshot: value.mapping, status: "unavailable", amounts: null, reasons: ["原委托约定金额已核准，未执行本企业定价计算"],
      measurements: { quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null,
        distanceKm: null, storageStart: null, storageEnd: null, evidence: value.evidence } });
    return { tenantId: value.tenantId, enterpriseId, source: basis.source, business: basis.business, direction: "receivable",
      counterpartyId: basis.counterpartyId, tradeId: basis.tradeId, seller: basis.seller, buyer: basis.buyer,
      segmentId: basis.segmentId, waybillId: null, jobId: null, billing, benefits: null, amounts: value.amounts,
      amountAuthority: "verified_external", amountEvidence: `应收核准 ${value.id} v${value.version}；${value.externalReference}；${value.evidence}`,
      occurredAt: basis.occurredAt, dueAt: basis.dueAt, evidence: basis.acceptanceEvidence, contractEffective: true };
  }
}

