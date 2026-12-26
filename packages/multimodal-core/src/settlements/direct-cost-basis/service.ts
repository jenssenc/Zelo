/** 财务核准外部费用及实际计量或固定比例后保存原依据；原allocateCost独自入账，读及原收据均结束复权。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { CostAllocationSchema, SettlementId, type BusinessReference, type CostAllocation } from "../contracts";
import type { SettlementAccess, SettlementSources, SettlementStore } from "../ports";
import { activeDirectCosts, moneyCents, positiveMoney, settlementConflict, splitDirectCost } from "../ledger";
import { completeCostReversalsIn } from "../cost-reversals/history";
import { ConfirmDirectCostBasis, DirectCostBasisFields, DirectCostBasisHistory, DirectCostBasisHistoryQuery,
  DirectCostBasisPreparation, DirectCostBasisView, PrepareDirectCostBasis, directCostBasisProjection, directCostBasisPublicReceipt,
  type DirectCostBasisRecord, type DirectCostPreparationBasis, type StoredDirectCostBasisReceipt } from "./contracts";
import { assertDirectCostBasis, assertDirectCostBasisReceipt, assertDirectCostMeasurements, directCostAmount, directCostPreparationFingerprint } from "./integrity";
import type { DirectCostBasisContext, DirectCostBasisJoined, DirectCostBasisOptions } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前无权读取或核准本企业原成本依据"); };
const businessKey = (value: BusinessReference) => JSON.stringify([value.kind, value.id]);
export class DirectCostBasisService {
  constructor(private readonly options: DirectCostBasisOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<DirectCostBasisContext> {
    SettlementId.parse(enterpriseId);
    const origin = access.principal;
    if (!origin || principal.audience !== "operator" || origin.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || origin.tenantId !== principal.tenantId || origin.subjectId !== principal.subjectId) return denied();
    const value = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(value, "settlements:read");
    return { ...value, principal: origin, readBusinesses: new Map() };
  }
  private joined(context: DirectCostBasisContext): DirectCostBasisJoined {
    const native = this.options.nativeIn(context), repository = this.options.repositoryIn(context, native);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
      || repository.native !== native || repository.tenantId !== context.access.tenantId) return denied();
    return { native, repository };
  }
  private async business(context: DirectCostBasisContext, business: BusinessReference) {
    const value = await this.options.runner.sources.business?.(context.store, context.access, context.enterprise.id, business);
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.business.kind !== business.kind || value.business.id !== business.id) return denied();
    context.readBusinesses.set(businessKey(business), { ...business });
    return { tenantId: value.tenantId, enterpriseId: value.enterpriseId, business: { ...value.business },
      direction: value.direction, counterpartyId: value.counterpartyId };
  }
  private async newAuthority(context: DirectCostBasisContext) {
    await this.options.runner.authorize(context, "settlements:cost", true);
    await this.options.runner.authorize(context, "settlements:confirm", true);
    if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通，不能核准实际成本依据");
  }
  private async finish(context: DirectCostBasisContext, joined: DirectCostBasisJoined, requireWrite = false) {
    if (this.joined(context).native !== joined.native) return denied();
    for (const reference of [...context.readBusinesses.values()]) await this.business(context, reference);
    const current = await this.context(context.principal, context.store, context.access, context.enterprise.id);
    if (requireWrite) await this.newAuthority(current);
    if (this.joined(context).native !== joined.native) return denied();
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, originalReceipt: boolean,
    work: (context: DirectCostBasisContext, joined: DirectCostBasisJoined, requireNewAuthority: () => void) => Promise<T>) {
    return this.options.execution.run({ principal, permission: write ? "settlements:cost" : "settlements:read",
      purpose: originalReceipt ? "original_receipt" : "business", write }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = this.joined(context);
      let requireWrite = false;
      const result = await work(context, joined, () => { requireWrite = true; });
      await this.finish(context, joined, requireWrite); return result;
    });
  }
  private async authority(context: DirectCostBasisContext, input: unknown) {
    const value = assertDirectCostBasis(input);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return denied();
    for (const item of value.fields.items) await this.business(context, item.business);
    return value;
  }
  private async assertOriginal(joined: DirectCostBasisJoined, value: DirectCostBasisRecord) {
    const original = await joined.repository.operation(value.operationId);
    if (original.status !== "recorded" || requestFingerprint(assertDirectCostBasisReceipt(original.receipt).value) !== requestFingerprint(value))
      settlementConflict("成本依据版本缺少同Native独立原收据");
  }
  private async historyIn(context: DirectCostBasisContext, joined: DirectCostBasisJoined, basisId: string) {
    const latest = await joined.repository.latest(context.enterprise.id, basisId), result: DirectCostBasisRecord[] = [], ids = new Set<string>();
    let total: number | undefined;
    for (let offset = 0; ; offset += 100) {
      const page = await joined.repository.history(context.enterprise.id, basisId, offset, 100);
      if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && total !== page.total
        || page.total !== (latest?.version ?? 0) || page.rows.length !== Math.min(100, Math.max(0, page.total - offset)))
        settlementConflict("原成本依据历史缺少完整版本或同范围分页");
      total = page.total;
      for (const [index, raw] of page.rows.entries()) {
        const value = await this.authority(context, raw);
        if (value.basisId !== basisId || value.version !== total - offset - index || ids.has(value.id)
          || value.fields.externalReference !== latest?.fields.externalReference)
          settlementConflict("成本依据原引用、完整版本或索引不一致");
        await this.assertOriginal(joined, value);
        ids.add(value.id); result.push(value);
      }
      if (offset + page.rows.length === total) break;
    }
    if (latest && requestFingerprint(latest) !== requestFingerprint(result[0])) settlementConflict("成本依据当前版本与原历史第一页不一致");
    for (const [index, value] of result.entries()) if (value.replacesId !== (result[index + 1]?.id ?? null))
      settlementConflict("成本依据更正缺少相同原引用的连续前版");
    return { latest: result[0], records: result };
  }
  private assertPosting(record: DirectCostBasisRecord, cost: CostAllocation) {
    const fields = record.fields;
    if (cost.tenantId !== record.tenantId || cost.enterpriseId !== record.enterpriseId || cost.sourceId !== record.id
      || cost.amount !== record.costAmount || cost.category !== fields.category || cost.taxStatus !== fields.taxStatus || cost.basis !== fields.basis
      || cost.remainderBusinessId !== fields.remainderBusinessId || cost.occurredAt !== fields.occurredAt
      || requestFingerprint(cost.items) !== requestFingerprint(fields.items)) settlementConflict("已落原成本与核准费用依据不一致");
  }
  /** 报表下钻按成本原来源取整笔税额。后来的核准版本不能替换历史，跨业务分摊也不能逐行重复计税。 */
  async postingTaxIn(store: SettlementStore, access: SettlementAccess, cost: CostAllocation) {
    if (!access.principal || cost.tenantId !== access.tenantId) return denied();
    const context = await this.context(access.principal, store, access, cost.enterpriseId), joined = this.joined(context);
    const raw = await joined.repository.record(cost.enterpriseId, cost.sourceId);
    if (!raw) { await this.finish(context, joined); return; }
    const record = await this.authority(context, raw);
    this.assertPosting(record, cost);
    await this.assertOriginal(joined, record);
    await this.finish(context, joined);
    const { grossAmount, inputTax, deductibleTax } = record.fields;
    const nonDeductibleTax = inputTax !== null && deductibleTax !== null ? positiveMoney(moneyCents(inputTax) - moneyCents(deductibleTax)) : null;
    return { version: record.version, grossAmount, inputTax, deductibleTax, nonDeductibleTax };
  }
  private async postedIn(context: DirectCostBasisContext, records: readonly DirectCostBasisRecord[]) {
    const costs: CostAllocation[] = [];
    for (const record of records) {
      const raw = await context.store.settlements.costBySource(context.enterprise.id, record.id);
      if (!raw) continue;
      const cost = CostAllocationSchema.parse(raw);
      this.assertPosting(record, cost);
      costs.push(cost);
    }
    const complete = await completeCostReversalsIn(context, this.options.runner, costs);
    if (activeDirectCosts(complete).length > 1) settlementConflict("同一外部费用存在多个有效原成本，须先核平而不能重复入账");
    return complete;
  }
  private async preparation(context: DirectCostBasisContext, joined: DirectCostBasisJoined, input: ReturnType<typeof PrepareDirectCostBasis.parse>) {
    const { basisId: requestedId, ...rawFields } = input, fields = DirectCostBasisFields.parse(rawFields);
    const reference = await joined.repository.byReference(context.enterprise.id, fields.externalReference);
    if (reference) await this.authority(context, reference);
    if (reference && requestedId && reference.basisId !== requestedId) settlementConflict("该原费用引用已经属于另一成本依据，不能重复建立");
    const basisId = requestedId ?? reference?.basisId ?? randomUUID(), history = await this.historyIn(context, joined, basisId);
    if (history.latest && history.latest.fields.externalReference !== fields.externalReference) settlementConflict("更正须保留同一原外部费用引用");
    const costAmount = directCostAmount(fields), allocations = splitDirectCost({ amount: costAmount, ...fields }),
      businesses: DirectCostPreparationBasis["businesses"] = [];
    assertDirectCostMeasurements(fields, this.options.runner.clock().toISOString());
    if (Date.parse(fields.occurredAt) > this.options.runner.clock().getTime()) settlementConflict("原费用尚未发生，不能核准实际直接成本");
    for (const item of fields.items) businesses.push(await this.business(context, item.business));
    const posted = await this.postedIn(context, history.records), previousCost = activeDirectCosts(posted)[0];
    const preparation: DirectCostPreparationBasis = { previousId: history.latest?.id ?? null, expectedVersion: history.latest?.version ?? 0,
      previousCost: previousCost ? { id: previousCost.id, sourceId: previousCost.sourceId, revision: previousCost.revision } : null, businesses };
    return { basisId, fields, costAmount, allocations, history, preparation,
      sourceFingerprint: directCostPreparationFingerprint(context.enterprise.id, basisId, fields, preparation) };
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = PrepareDirectCostBasis.parse(input);
    return this.run(principal, enterpriseId, false, false, async (context, joined, requireNewAuthority) => {
      await this.newAuthority(context); requireNewAuthority();
      const source = await this.preparation(context, joined, command);
      return DirectCostBasisPreparation.parse({ enterpriseId, basisId: source.basisId, expectedVersion: source.preparation.expectedVersion,
        sourceFingerprint: source.sourceFingerprint, fields: source.fields, costAmount: source.costAmount, allocations: source.allocations,
        previousCostId: source.preparation.previousCost?.id ?? null, current: source.history.latest ? directCostBasisProjection(source.history.latest) : null });
    });
  }
  private async receipt(context: DirectCostBasisContext, joined: DirectCostBasisJoined, input: StoredDirectCostBasisReceipt) {
    const receipt = assertDirectCostBasisReceipt(input);
    if (receipt.actorId !== context.access.userId || receipt.tenantId !== context.access.tenantId
      || receipt.enterpriseId !== context.enterprise.id || receipt.audience !== context.principal.audience) return denied();
    const history = await this.historyIn(context, joined, receipt.value.basisId);
    if (!history.records.some(value => value.id === receipt.value.id && requestFingerprint(value) === requestFingerprint(receipt.value)))
      settlementConflict("原成本确认收据缺少相同不可变依据");
    return directCostBasisPublicReceipt(receipt);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, basisId: string, input: unknown) {
    SettlementId.parse(basisId); const command = ConfirmDirectCostBasis.parse(input);
    return this.run(principal, enterpriseId, true, false, async (context, joined, requireNewAuthority) => {
      const fingerprint = requestFingerprint({ actorId: context.access.userId, enterpriseId, basisId, action: "confirm_direct_cost_basis", command });
      const original = await joined.repository.operation(command.operationId);
      if (original.status !== "absent") {
        if (original.status !== "recorded" || original.receipt.fingerprint !== fingerprint || original.receipt.value.basisId !== basisId)
          throw new MultimodalError("operation_conflict", "该原操作号已有其他办理结果，请查原号");
        return this.receipt(context, joined, original.receipt);
      }
      await this.newAuthority(context); requireNewAuthority();
      const { operationId, expectedVersion, sourceFingerprint, ...fields } = command,
        source = await this.preparation(context, joined, PrepareDirectCostBasis.parse({ ...fields, basisId }));
      if (source.preparation.expectedVersion !== expectedVersion || source.sourceFingerprint !== sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原费用、分摊范围或已入账成本已变化，请保留输入重新核对");
      const value = assertDirectCostBasis({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, basisId,
        version: expectedVersion + 1, replacesId: source.preparation.previousId, operationId, fields: source.fields,
        costAmount: source.costAmount, preparation: source.preparation, sourceFingerprint,
        confirmedBy: context.access.userId, confirmedAt: this.options.runner.clock().toISOString() });
      await this.options.assertWriteIn(context, joined.native, operationId);
      await joined.repository.append(value, expectedVersion);
      const receipt = assertDirectCostBasisReceipt({ operationId, tenantId: value.tenantId, enterpriseId,
        actorId: context.access.userId, audience: "operator", fingerprint, enterprise: context.enterprise, value });
      await joined.repository.saveReceipt(receipt); return this.receipt(context, joined, receipt);
    });
  }
  private async viewIn(context: DirectCostBasisContext, joined: DirectCostBasisJoined, basisId: string) {
    const history = await this.historyIn(context, joined, basisId), record = history.latest;
    if (!record) throw new MultimodalError("not_found", "原成本依据不存在或不可见");
    const costs = await this.postedIn(context, history.records), posted = costs.find(value => value.sourceId === record.id),
      active = activeDirectCosts(costs)[0], previous = posted ? costs.find(value => value.id === posted.replacesId) : active;
    const currentPrevious = previous ? { id: previous.id, sourceId: previous.sourceId, revision: previous.revision } : null,
      changed = requestFingerprint(currentPrevious) !== requestFingerprint(record.preparation.previousCost), fields = record.fields;
    return { record, view: DirectCostBasisView.parse({ enterpriseId: record.enterpriseId, basisId, value: directCostBasisProjection(record),
      postedCostId: posted?.id ?? null, posting: { sourceId: record.id, replacesId: previous?.id ?? null, amount: record.costAmount,
        category: fields.category, taxStatus: fields.taxStatus, basis: fields.basis, items: fields.items,
        remainderBusinessId: fields.remainderBusinessId, occurredAt: fields.occurredAt, evidence: fields.evidence },
      postingBlockedReason: posted ? active?.amount === "0.00" ? "本费用原成本已归零，原核准金额仍按历史保存" : "该依据版本已记入原成本账"
        : changed ? "原成本替代关系已变化，须核准新的依据版本" : null,
      originalSource: null }) };
  }
  get(principal: CorePrincipal, enterpriseId: string, basisId: string) {
    SettlementId.parse(basisId); return this.run(principal, enterpriseId, false, false,
      async (context, joined) => (await this.viewIn(context, joined, basisId)).view);
  }
  bySource(principal: CorePrincipal, enterpriseId: string, sourceId: string) {
    SettlementId.parse(sourceId); return this.run(principal, enterpriseId, false, false, async (context, joined) => {
      const record = await joined.repository.record(enterpriseId, sourceId);
      if (!record) throw new MultimodalError("not_found", "原成本来源不存在或不可见");
      await this.authority(context, record);
      return DirectCostBasisView.parse({ ...(await this.viewIn(context, joined, record.basisId)).view, originalSource: directCostBasisProjection(record) });
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, basisId: string, input: unknown = {}) {
    SettlementId.parse(basisId); const query = DirectCostBasisHistoryQuery.parse(input);
    return this.run(principal, enterpriseId, false, false, async (context, joined) => {
      const history = await this.historyIn(context, joined, basisId);
      if (!history.latest) throw new MultimodalError("not_found", "原成本依据不存在或不可见");
      return DirectCostBasisHistory.parse({ enterpriseId, basisId,
        rows: history.records.slice(query.offset, query.offset + query.limit).map(directCostBasisProjection), total: history.records.length });
    });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    SettlementId.parse(operationId); return this.run(principal, enterpriseId, false, true, async (context, joined) => {
      const original = await joined.repository.operation(operationId);
      if (original.status === "absent") return { status: "absent" as const };
      if (original.status !== "recorded") throw new MultimodalError("operation_conflict", "该原号属于其他办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, joined, original.receipt) };
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredDirectCostBasisReceipt) {
    const context = await this.context(principal, store, access, input.enterpriseId), joined = this.joined(context),
      result = await this.receipt(context, joined, input);
    await this.finish(context, joined); return result;
  }
  /** 原allocateCost传入原store/access，不进第二execution，也不借核准人的身份。 */
  readonly directCostIn: SettlementSources["directCost"] = async (store, access, enterpriseId, sourceId) => {
    SettlementId.parse(sourceId); const principal = access.principal;
    if (!principal) return denied();
    const context = await this.context(principal, store, access, enterpriseId), joined = this.joined(context),
      raw = await joined.repository.record(enterpriseId, sourceId);
    if (!raw) { await this.finish(context, joined); return; }
    const record = await this.authority(context, raw), result = await this.viewIn(context, joined, record.basisId);
    if (result.record.id !== record.id || result.view.postingBlockedReason && !result.view.postedCostId)
      settlementConflict("原费用依据已有后继或原成本关系已变化，不能用旧版新增分摊");
    const fields = record.fields, previous = record.preparation.previousCost;
    await this.finish(context, joined);
    return { tenantId: record.tenantId, enterpriseId, sourceId: record.id, replacesSourceId: previous?.sourceId ?? null,
      amount: record.costAmount, items: fields.items, remainderBusinessId: fields.remainderBusinessId, basis: fields.basis, category: fields.category,
      occurredAt: fields.occurredAt, taxStatus: fields.taxStatus, evidence: fields.evidence };
  };
}
