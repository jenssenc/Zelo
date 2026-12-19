/** 财务准备、确认和原号读取；只追加附加费依据，费用入账仍走原费用服务，迟来费用不覆盖历史。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { BillingCalculatedLine } from "../../billing/contracts";
import { ChargeSchema, CloseoutAdditionalFee, SettlementId, type BusinessReference, type FeeSourceReference, type SettlementPermission } from "../contracts";
import type { SettlementAccess, SettlementCloseoutFact, SettlementFeeFact, SettlementStore } from "../ports";
import { settlementConflict } from "../ledger";
import { AdditionalChargeHistory, AdditionalChargeHistoryQuery, AdditionalChargeList, AdditionalChargeListQuery, AdditionalChargePreparation,
  PrepareAdditionalCharge, ConfirmAdditionalCharge, additionalChargeProjection, additionalChargePublicReceipt,
  type AdditionalChargeRecord, type StoredAdditionalChargeReceipt } from "./contracts";
import { additionalChargeBasisId, additionalChargeIdentity, additionalChargeSource, assertAdditionalDetails,
  assertAdditionalMapping, assertAdditionalRecord, assertAdditionalReceipt } from "./integrity";
import { readAdditionalContractIn } from "./original";
import type { AdditionalChargeContext, AdditionalChargeOptions, AdditionalChargeRepositories } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前无权读取或核准本企业原合同附加费用"); };
export class AdditionalChargeBasisService {
  constructor(private readonly options: AdditionalChargeOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<AdditionalChargeContext> {
    const origin = access.principal;
    if (!origin || principal.audience !== "operator" || origin.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || origin.tenantId !== principal.tenantId || origin.subjectId !== principal.subjectId) return denied();
    const context = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(context, "settlements:read");
    return { ...context, principal: origin };
  }
  private async joined(context: AdditionalChargeContext): Promise<AdditionalChargeRepositories> {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!native || joined.native !== native || joined.tenantId !== context.access.tenantId || joined.store !== context.store
      || !joined.store.billing || !joined.store.settlements || !joined.bases) return denied();
    return joined;
  }
  private async finish(context: AdditionalChargeContext, joined: AdditionalChargeRepositories, confirm = false) {
    if (this.options.nativeIn(context) !== joined.native) return denied();
    const current = await this.context(context.principal, context.store, context.access, context.enterprise.id);
    if (confirm) {
      await this.options.runner.authorize(current, "settlements:confirm", true);
      if (current.enterprise.state !== "active") settlementConflict("企业已暂停新增业务，不能核准新的附加费依据");
    }
  }
  private async run<T>(principal: CorePrincipal, enterpriseId: string, permission: SettlementPermission, write: boolean,
    work: (context: AdditionalChargeContext, joined: AdditionalChargeRepositories, requireConfirmation: () => void) => Promise<T>) {
    SettlementId.parse(enterpriseId);
    return this.options.execution.run({ principal, permission, purpose: "business", write }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context);
      let confirm = false;
      const result = await work(context, joined, () => { confirm = true; });
      await this.finish(context, joined, confirm); return result;
    });
  }
  private async basis(context: AdditionalChargeContext, input: Pick<ReturnType<typeof PrepareAdditionalCharge.parse>, "origin" | "direction" | "counterpartyId">,
    expected?: AdditionalChargeRecord["basis"], newFee = false) {
    const value = await readAdditionalContractIn(context, this.options.dependencies, input.origin, input.direction, input.counterpartyId, expected, newFee);
    const reader = this.options.runner.sources.business;
    if (!reader) return denied();
    const current = await reader(context.store, context.access, context.enterprise.id, value.business,
      { direction: value.direction, counterpartyId: value.counterpartyId });
    if (!current || current.tenantId !== value.tenantId || current.enterpriseId !== value.enterpriseId
      || current.direction !== value.direction || current.counterpartyId !== value.counterpartyId
      || requestFingerprint(current.business) !== requestFingerprint(value.business)) return denied();
    return value;
  }
  private command(value: AdditionalChargeRecord) {
    return PrepareAdditionalCharge.parse({ origin: value.basis.origin, direction: value.basis.direction,
      counterpartyId: value.basis.counterpartyId, ruleId: value.mapping.ruleId, details: value.details });
  }
  private async assertCurrentBasis(context: AdditionalChargeContext, input: ReturnType<typeof PrepareAdditionalCharge.parse>, basis: AdditionalChargeRecord["basis"]) {
    const current = await this.basis(context, input, basis, true);
    if (requestFingerprint(current) !== requestFingerprint(basis))
      throw new MultimodalError("revision_conflict", "原委托状态或收费依据变化，请沿原依据重新核对确认");
  }
  private async authority(context: AdditionalChargeContext, input: AdditionalChargeRecord) {
    const value = assertAdditionalRecord(input);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return denied();
    const basis = await this.basis(context, this.command(value), value.basis);
    if (requestFingerprint(basis) !== requestFingerprint(value.basis)) return denied();
    return value;
  }
  private async original(context: AdditionalChargeContext, joined: AdditionalChargeRepositories, value: AdditionalChargeRecord) {
    await this.authority(context, value);
    const saved = await joined.bases.version(value.enterpriseId, value.basisId, value.version);
    if (!saved || requestFingerprint(saved) !== requestFingerprint(value)) settlementConflict("附加费原收据缺少相同不可变依据");
    if (value.version > 1) {
      const previous = await joined.bases.version(value.enterpriseId, value.basisId, value.version - 1);
      if (!previous || assertAdditionalRecord(previous).id !== value.replacesId || previous.basisId !== value.basisId
        || requestFingerprint(previous.source) !== requestFingerprint(value.source)) settlementConflict("附加费核准前驱版本缺失或越出原来源");
    }
  }
  private async latest(context: AdditionalChargeContext, joined: AdditionalChargeRepositories, basisId: string) {
    const value = await joined.bases.latest(context.enterprise.id, basisId), page = await joined.bases.history(context.enterprise.id, basisId, 0, 1);
    if (page.total !== (value?.version ?? 0) || page.rows.length !== (value ? 1 : 0)
      || value && (value.basisId !== basisId || requestFingerprint(page.rows[0]) !== requestFingerprint(value)))
      settlementConflict("附加费依据历史总数或版本不完整");
    if (value) await this.original(context, joined, value);
    return value;
  }
  private async source(context: AdditionalChargeContext, joined: AdditionalChargeRepositories, input: ReturnType<typeof PrepareAdditionalCharge.parse>) {
    const basis = await this.basis(context, input, undefined, true), now = this.options.runner.clock().toISOString();
    assertAdditionalDetails(basis, input.details, now);
    const basisId = additionalChargeBasisId(basis.tenantId, basis.origin, input.details), source = additionalChargeSource(basis.origin, basisId);
    const latest = await this.latest(context, joined, basisId);
    const mapping = await (input.direction === "receivable" ? this.options.billing.publishedSalesMappingIn : this.options.billing.publishedPurchaseMappingIn)
      .call(this.options.billing, joined.store, context.access, context.enterprise.id, input.ruleId);
    assertAdditionalMapping(basis, mapping, input.details);
    const charge = await context.store.settlements.chargeBySource(context.enterprise.id, source);
    if (charge && (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || requestFingerprint(charge.source) !== requestFingerprint(source))) return denied();
    return { basis, basisId, source, mapping, details: input.details, latest, charge,
      fingerprint: requestFingerprint({ basis, mapping, details: input.details, latest: latest ? { id: latest.id, version: latest.version } : null }) };
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = PrepareAdditionalCharge.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined, requireConfirmation) => {
      await this.options.runner.authorize(context, "settlements:confirm", true); requireConfirmation();
      const source = await this.source(context, joined, command);
      await this.assertCurrentBasis(context, command, source.basis);
      return AdditionalChargePreparation.parse({ enterpriseId, basisId: source.basisId, basis: source.basis, source: source.source,
        mapping: source.mapping, details: source.details, expectedVersion: source.latest?.version ?? 0, sourceFingerprint: source.fingerprint,
        latest: source.latest ? additionalChargeProjection(source.latest) : null, existingChargeId: source.charge?.id ?? null });
    });
  }
  private async receipt(context: AdditionalChargeContext, joined: AdditionalChargeRepositories, input: StoredAdditionalChargeReceipt) {
    const value = assertAdditionalReceipt(input);
    if (value.actorId !== context.access.userId || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.audience !== context.principal.audience) return denied();
    await this.original(context, joined, value.value); return additionalChargePublicReceipt(value);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ConfirmAdditionalCharge.parse(input);
    return this.run(principal, enterpriseId, "settlements:confirm", true, async (context, joined, requireConfirmation) => {
      const fingerprint = requestFingerprint({ actorId: context.access.userId, enterpriseId, action: "confirm_additional_charge", command });
      const previous = await joined.bases.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请读取原结果");
        return this.receipt(context, joined, previous.receipt);
      }
      await this.options.runner.authorize(context, "settlements:confirm", true);
      if (context.enterprise.state !== "active") settlementConflict("企业未启用新业务，不能新增附加费核准依据");
      const source = await this.source(context, joined, PrepareAdditionalCharge.parse({ origin: command.origin, direction: command.direction,
        counterpartyId: command.counterpartyId, ruleId: command.ruleId, details: command.details }));
      if ((source.latest?.version ?? 0) !== command.expectedVersion || source.fingerprint !== command.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原合同、价税或核准版本已变化，请保留输入重新核对");
      if (source.charge) settlementConflict("本附加费已形成原费用，后续变更须追加费用调整，不能覆盖已引用依据");
      const value = assertAdditionalRecord({ id: randomUUID(), basisId: source.basisId, tenantId: context.access.tenantId, enterpriseId,
        version: command.expectedVersion + 1, replacesId: source.latest?.id ?? null, basis: source.basis, source: source.source,
        mapping: source.mapping, details: command.details, sourceFingerprint: command.sourceFingerprint,
        operationId: command.operationId, confirmedBy: context.access.userId, confirmedAt: this.options.runner.clock().toISOString(), evidence: command.evidence });
      await this.options.assertWriteIn(context, joined.native, command.operationId); requireConfirmation();
      await joined.bases.append(value, command.expectedVersion);
      const receipt: StoredAdditionalChargeReceipt = { operationId: command.operationId, tenantId: value.tenantId, enterpriseId,
        actorId: context.access.userId, audience: "operator", fingerprint, enterprise: context.enterprise, value };
      await joined.bases.saveReceipt(receipt);
      await this.assertCurrentBasis(context, this.command(value), value.basis);
      return this.receipt(context, joined, receipt);
    });
  }
  /** 从准确原合同找回本账簿核准依据；分页前逐条复权，总数不包括其他委托或交易关系。 */
  list(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = AdditionalChargeListQuery.parse(input), origin = { kind: query.sourceKind, id: query.sourceId };
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const scope = { origin, direction: query.direction, counterpartyId: query.counterpartyId }, basis = await this.basis(context, scope);
      const originals = await joined.bases.business(enterpriseId, basis.business), seen = new Set<string>();
      const rows: typeof AdditionalChargeList._type.rows = [];
      for (const input of originals) {
        const value = assertAdditionalRecord(input);
        if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId
          || requestFingerprint(value.basis.business) !== requestFingerprint(basis.business)) return denied();
        if (value.basis.origin.kind !== origin.kind || value.basis.origin.id !== origin.id
          || value.basis.direction !== query.direction || value.basis.counterpartyId !== query.counterpartyId) continue;
        if (seen.has(value.basisId)) settlementConflict("附加费清单重复列出同一原依据");
        seen.add(value.basisId);
        const current = await this.latest(context, joined, value.basisId);
        if (!current || requestFingerprint(current) !== requestFingerprint(value)) settlementConflict("附加费清单不是原依据当前版本");
        const rawCharge = await context.store.settlements.chargeBySource(enterpriseId, value.source), charge = rawCharge ? ChargeSchema.parse(rawCharge) : null;
        if (charge && (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== enterpriseId
          || requestFingerprint(charge.business) !== requestFingerprint(value.basis.business) || requestFingerprint(charge.source) !== requestFingerprint(value.source)
          || charge.direction !== value.basis.direction || charge.counterpartyId !== value.basis.counterpartyId)) return denied();
        rows.push({ value: additionalChargeProjection(value), charge: charge ? { id: charge.id, revision: charge.revision, state: charge.state } : null });
      }
      rows.sort((a, b) => b.value.confirmedAt.localeCompare(a.value.confirmedAt) || a.value.basisId.localeCompare(b.value.basisId));
      await this.basis(context, scope, basis);
      return AdditionalChargeList.parse({ enterpriseId, origin, business: basis.business, direction: query.direction,
        counterpartyId: query.counterpartyId, total: rows.length, rows: rows.slice(query.offset, query.offset + query.limit) });
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, basisId: string, input: unknown = {}) {
    SettlementId.parse(basisId); const query = AdditionalChargeHistoryQuery.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const latest = await this.latest(context, joined, basisId), page = await joined.bases.history(enterpriseId, basisId, query.offset, query.limit);
      if (page.total !== (latest?.version ?? 0) || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset)))
        settlementConflict("附加费依据历史缺少准确总数或分页");
      for (const [index, value] of page.rows.entries()) {
        if (value.basisId !== basisId || value.version !== page.total - query.offset - index) settlementConflict("附加费依据历史版本不连续");
        await this.original(context, joined, value);
      }
      return AdditionalChargeHistory.parse({ enterpriseId, basisId, rows: page.rows.map(additionalChargeProjection), total: page.total });
    });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const original = await joined.bases.operation(operationId);
      if (original.status === "absent") return { status: "absent" as const };
      if (original.status !== "recorded") throw new MultimodalError("operation_conflict", "原操作号属于其他办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, joined, original.receipt) };
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, stored: StoredAdditionalChargeReceipt) {
    const context = await this.context(principal, store, access, stored.enterpriseId), joined = await this.joined(context);
    const original = await joined.bases.operation(stored.operationId);
    if (original.status !== "recorded" || requestFingerprint(original.receipt) !== requestFingerprint(stored)) return denied();
    const result = await this.receipt(context, joined, stored); await this.finish(context, joined); return result;
  }
  async feeIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string,
    reference: FeeSourceReference): Promise<SettlementFeeFact | undefined> {
    if (!["order", "service", "commission"].includes(reference.kind) || !reference.lineId.startsWith("additional-")) return;
    const basisId = SettlementId.parse(reference.lineId.slice("additional-".length));
    const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context), value = await this.latest(context, joined, basisId);
    if (!value || requestFingerprint(value.source) !== requestFingerprint(reference)) return settlementConflict("本附加费用尚无已确认的原合同、相应确认与价税依据");
    await this.assertCurrentBasis(context, this.command(value), value.basis); await this.finish(context, joined);
    const billing = BillingCalculatedLine.parse({ lineId: reference.lineId, ruleId: value.mapping.ruleId, snapshot: value.mapping,
      status: "unavailable", amounts: null, reasons: ["财务已核准实际附加价税，未执行合同定价计算"],
      measurements: { quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null,
        storageStart: value.details.startedAt, storageEnd: value.details.endedAt, evidence: value.details.rateOrActualBasis } });
    return { tenantId: value.tenantId, enterpriseId, source: value.source, business: value.basis.business,
      direction: value.basis.direction, counterpartyId: value.basis.counterpartyId, seller: value.basis.seller, buyer: value.basis.buyer,
      tradeId: additionalChargeIdentity(["multimodal-trade-v1", value.tenantId, value.source]), segmentId: value.basis.segmentId,
      waybillId: null, jobId: null, project: value.basis.project, billing, benefits: null, amounts: value.details.amounts,
      amountAuthority: "verified_external", amountEvidence: `附加费核准 ${value.id} v${value.version}；${value.details.agreement.reference}；${value.evidence}`,
      occurredAt: value.details.occurredAt, dueAt: value.details.dueAt, evidence: value.evidence, contractEffective: !value.basis.cancellation,
      ...(value.basis.cancellation ? { cancelledCommissionFee: { basisId: value.basisId, approvalId: value.id, cancellation: value.basis.cancellation } } : {}) };
  }
  private closeoutFee(value: AdditionalChargeRecord, charge: CloseoutAdditionalFee["charge"]) {
    return CloseoutAdditionalFee.parse({ basisId: value.basisId, approvalId: value.id, version: value.version, source: value.source,
      direction: value.basis.direction, name: value.details.description, amounts: value.details.amounts, approvedAt: value.confirmedAt, charge });
  }
  private async closeoutCharge(context: AdditionalChargeContext, value: AdditionalChargeRecord) {
    const raw = await context.store.settlements.chargeBySource(context.enterprise.id, value.source);
    if (!raw) return null;
    const charge = ChargeSchema.parse(raw);
    if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || requestFingerprint(charge.source) !== requestFingerprint(value.source) || requestFingerprint(charge.business) !== requestFingerprint(value.basis.business)
      || charge.direction !== value.basis.direction || charge.counterpartyId !== value.basis.counterpartyId) return denied();
    return { id: charge.id, revision: charge.revision, state: charge.state };
  }
  /** 原保存报告按当时核准版本读取；当前费用如已变化仍保留原报告内容。 */
  async assertCloseoutFeesReadIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string,
    business: BusinessReference, rows: readonly CloseoutAdditionalFee[]): Promise<void> {
    const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context), seen = new Set<string>();
    for (const entry of rows) {
      const row = CloseoutAdditionalFee.parse(entry), saved = await joined.bases.version(enterpriseId, row.basisId, row.version);
      if (seen.has(row.basisId) || !saved || requestFingerprint(saved.basis.business) !== requestFingerprint(business)
        || requestFingerprint(row) !== requestFingerprint(this.closeoutFee(saved, row.charge))) return denied();
      seen.add(row.basisId);
      await this.original(context, joined, saved);
      if (row.charge) {
        const current = await this.closeoutCharge(context, saved);
        if (!current || current.id !== row.charge.id || current.revision < row.charge.revision
          || current.revision === row.charge.revision && current.state !== row.charge.state) return denied();
      }
    }
    await this.finish(context, joined);
  }
  /** 核准与原费用分列；仅已发现的未入账事项阻断结清，不补造全集。 */
  async closeoutIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string,
    business: BusinessReference, original: SettlementCloseoutFact): Promise<SettlementCloseoutFact> {
    if (original.tenantId !== access.tenantId || original.enterpriseId !== enterpriseId || requestFingerprint(original.business) !== requestFingerprint(business)) return denied();
    if (original.details && original.details.sourceVersion !== original.sourceVersion) settlementConflict("原结单明细和来源版本不一致");
    const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context), rows = await joined.bases.business(enterpriseId, business);
    if (original.additionalFees) return settlementConflict("结单附加费来源不能重复装配");
    const versions: string[] = [], pending: string[] = [], evidence: CloseoutAdditionalFee[] = [], seen = new Set<string>();
    for (const input of rows) {
      const value = await this.authority(context, input);
      if (requestFingerprint(value.basis.business) !== requestFingerprint(business) || seen.has(value.basisId))
        return settlementConflict("结单附加费来源范围重复或越出原合同");
      seen.add(value.basisId);
      const latest = await this.latest(context, joined, value.basisId);
      if (!latest || requestFingerprint(latest) !== requestFingerprint(value)) return settlementConflict("结单附加费来源不是完整当前核准版本");
      const charge = await this.closeoutCharge(context, value);
      versions.push(`${value.id}:${value.version}:${charge?.id ?? "未入账"}:${charge?.revision ?? 0}:${charge?.state ?? "missing"}`);
      if (!charge || charge.state !== "confirmed") pending.push(`附加费 ${value.details.description} 已核准，原费用尚未确认入账`);
      evidence.push(this.closeoutFee(value, charge));
    }
    await this.finish(context, joined);
    const sourceVersion = versions.length ? requestFingerprint({ original: original.sourceVersion, additionalCharges: versions.sort() }) : original.sourceVersion;
    return { ...original, sourceVersion, financialSourceComplete: original.financialSourceComplete && pending.length === 0,
      reasons: [...original.reasons, ...pending], ...(original.details ? { details: { ...original.details, sourceVersion } } : {}),
      ...(evidence.length ? { additionalFees: CloseoutAdditionalFee.array().nonempty().parse(evidence) } : {}) };
  }
}
