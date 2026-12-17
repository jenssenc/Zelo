/** 费用/原蓝红票变化时同Native保存待办；结清检查只读当前原额度，既不执行红冲也不改原操作收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { BusinessReference } from "../../settlements/contracts";
import type { SettlementAccess, SettlementSources, SettlementStore } from "../../settlements/ports";
import { InvoiceId } from "../contracts";
import { InvoiceContextRunner, type InvoiceContext } from "../context";
import { sameInvoiceAmounts } from "../ledger";
import { readInvoiceChargeIn } from "../read-authority";
import { assessRedTaskIn, readIncomingCloseoutCorrectionsIn } from "./assessment";
import { InvoiceFinancialCloseoutAssessment, InvoiceRedCorrectionTask, InvoiceRedCorrectionTaskEvent, RedTaskHistory, RedTaskPage, RedTaskQuery } from "./contracts";
import type { InvoiceRedTaskOptions } from "./ports";
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const incomingCorrectionPending = "本合同供应商红票尚未核对原进项账，不能正式财务结清";
export class InvoiceRedCorrectionTaskService<Native extends object> {
  private readonly runner: InvoiceContextRunner;
  constructor(private readonly options: InvoiceRedTaskOptions<Native>) {
    this.runner = new InvoiceContextRunner(options.execution, options.visible, options.sources, options.clock ?? (() => new Date()));
  }
  private async repositories(context: InvoiceContext) {
    const native = this.options.nativeIn(context), repositories = await this.options.repositoriesIn(context, native);
    if (!native || "$transaction" in native || !Object.is(native, repositories.native) || !Object.is(context.store, repositories.store)
      || !Object.is(native, this.options.nativeIn(context)) || repositories.tenantId !== context.access.tenantId || context.enterprise.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "红冲待办必须沿原同Native、租户及仓储");
    return repositories;
  }
  async assessIn(context: InvoiceContext, chargeId: string) {
    await this.repositories(context); return assessRedTaskIn(this.runner, context, InvoiceId.parse(chargeId));
  }
  async observeIn(context: InvoiceContext, chargeId: string, operationId: string) {
    InvoiceId.parse(operationId); InvoiceId.parse(chargeId);
    if (context.write !== true || context.access.supervisionRead || context.access.operationsRead) throw new MultimodalError("denied", "红冲待办只能参加获权原企业写入，监管或运营读取不能登记待办");
    const repositories = await this.repositories(context);
    await this.options.assertOriginIn(context, repositories.native, { operationId, chargeId });
    const current = await this.assessIn(context, chargeId), saved = await repositories.tasks.get(context.enterprise.id, chargeId);
    const previous = saved && InvoiceRedCorrectionTask.parse(saved);
    if (previous) {
      await this.assertRead(context, previous);
    }
    if (previous?.current.sourceFingerprint === current.sourceFingerprint || !previous && !current.requiresRedCorrection) {
      await this.options.assertOriginIn(context, repositories.native, { operationId, chargeId });
      if ((await this.assessIn(context, chargeId)).sourceFingerprint !== current.sourceFingerprint) return conflict("原费用或票据来源在核对待办前已变化");
      return previous;
    }
    const state = current.blocked ? "pending" as const : "resolved" as const, now = this.runner.clock().toISOString();
    if (previous && previous.revision >= Number.MAX_SAFE_INTEGER) return conflict("红冲待办修订已达上限");
    const value = InvoiceRedCorrectionTask.parse({ id: chargeId, tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
      revision: (previous?.revision ?? 0) + 1, state, originOperationId: previous?.originOperationId ?? operationId, lastOperationId: operationId,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now,
      resolvedAt: state === "resolved" ? now : null, origin: previous?.origin ?? current, current });
    const event = InvoiceRedCorrectionTaskEvent.parse({ taskId: chargeId, revision: value.revision, operationId,
      kind: !previous ? "opened" : previous.state !== state ? state === "resolved" ? "resolved" : "reopened" : "updated", record: value });
    await this.options.assertOriginIn(context, repositories.native, { operationId, chargeId });
    if ((await this.assessIn(context, chargeId)).sourceFingerprint !== current.sourceFingerprint) return conflict("原费用或票据来源在登记待办前已变化");
    await repositories.tasks.save(value, previous?.revision ?? 0, event); return value;
  }
  private async assertRead(context: InvoiceContext, value: InvoiceRedCorrectionTask) {
    const charge = await readInvoiceChargeIn(context, this.options.sources, value.id);
    if (value.id !== value.origin.chargeId || value.id !== value.current.chargeId || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || [value.origin, value.current].some(source => source.tenantId !== value.tenantId || source.enterpriseId !== value.enterpriseId || source.tradeId !== charge.tradeId
        || source.counterpartyId !== charge.counterpartyId || source.business.kind !== charge.business.kind || source.business.id !== charge.business.id))
      throw new MultimodalError("denied", "红冲待办原费用不在当前准确业务范围");
    const references = [value.origin, value.current].flatMap(source => [
      ...source.blueReferences.map(reference => ({ reference, colour: "blue" as const })),
      ...source.redReferences.map(reference => ({ reference, colour: "red" as const }))]);
    for (const { reference, colour } of references) {
      const book = await context.store.invoices.book(context.enterprise.id, reference.bookId);
      if (!book || book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id || book.direction !== "outgoing" || book.counterpartyId !== charge.counterpartyId)
        return conflict("红冲待办缺少本企业原蓝红票账簿");
      const match = (await context.store.invoices.matches(context.enterprise.id, book.id)).find(value => value.id === reference.matchId);
      const allocation = match?.allocations.find(value => value.id === reference.allocationId);
      if (!match || match.tenantId !== context.access.tenantId || match.enterpriseId !== context.enterprise.id || match.bookId !== book.id
        || match.documentId !== reference.documentId || !allocation || allocation.colour !== colour || allocation.chargeId !== charge.id
        || allocation.tenantId !== context.access.tenantId || allocation.enterpriseId !== context.enterprise.id
        || allocation.basis.tenantId !== context.access.tenantId || allocation.basis.enterpriseId !== context.enterprise.id || allocation.basis.chargeId !== charge.id
        || allocation.basis.tradeId !== charge.tradeId || allocation.basis.counterpartyId !== charge.counterpartyId || allocation.basis.direction !== "outgoing"
        || allocation.basis.business.kind !== charge.business.kind || allocation.basis.business.id !== charge.business.id
        || allocation.bookId !== book.id || allocation.matchId !== match.id || allocation.documentId !== reference.documentId
        || allocation.documentLineId !== reference.documentLineId || !sameInvoiceAmounts(allocation.amounts, reference.amounts)
        || "originalAllocationId" in reference && allocation.originalAllocationId !== reference.originalAllocationId) return conflict("红冲待办原蓝红票分配历史不一致");
    }
  }
  get(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    InvoiceId.parse(chargeId); return this.runner.read(principal, enterpriseId, async context => {
      const repository = (await this.repositories(context)).tasks, value = await repository.get(enterpriseId, chargeId);
      if (!value) throw new MultimodalError("not_found", "红冲待办不存在或不可见");
      await this.assertRead(context, value); await this.runner.authorize(context, "invoices:read"); return InvoiceRedCorrectionTask.parse(value);
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    InvoiceId.parse(chargeId); return this.runner.read(principal, enterpriseId, async context => {
      const repository = (await this.repositories(context)).tasks, current = await repository.get(enterpriseId, chargeId);
      if (!current) throw new MultimodalError("not_found", "红冲待办不存在或不可见");
      const events = RedTaskHistory.parse(await repository.history(enterpriseId, chargeId));
      if (events.length !== current.revision || events.some((event, index) => event.taskId !== chargeId || event.revision !== index + 1
        || event.record.revision !== event.revision || event.operationId !== event.record.lastOperationId)
        || requestFingerprint(events.at(-1)?.record) !== requestFingerprint(current)) return conflict("红冲待办历史版本链不完整");
      const origin = (value: InvoiceRedCorrectionTask) => ({ origin: value.origin, originOperationId: value.originOperationId, createdBy: value.createdBy, createdAt: value.createdAt });
      for (const [index, event] of events.entries()) {
        const previous = events[index - 1]?.record, kind = !previous ? "opened" : previous.state !== event.record.state
          ? event.record.state === "resolved" ? "resolved" : "reopened" : "updated";
        if (event.kind !== kind || requestFingerprint(origin(event.record)) !== requestFingerprint(origin(current))
          || !previous && event.operationId !== event.record.originOperationId) return conflict("红冲待办首次来源或状态历史被改写");
        await this.assertRead(context, event.record);
      }
      await this.runner.authorize(context, "invoices:read"); return events;
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = RedTaskQuery.parse(input); return this.runner.read(principal, enterpriseId, async context => {
      const repository = (await this.repositories(context)).tasks, visible: InvoiceRedCorrectionTask[] = [], seen = new Set<string>();
      let offset = 0, total: number | undefined;
      do {
        const page = await repository.candidates(enterpriseId, { ...query, offset, limit: 100 });
        if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && total !== page.total
          || page.rows.length !== Math.min(100, Math.max(0, page.total - offset))) return conflict("红冲待办候选总数或分页不完整");
        total = page.total;
        for (const raw of page.rows) {
          const value = InvoiceRedCorrectionTask.parse(raw);
          if (seen.has(value.id) || query.state && value.state !== query.state || query.business && (value.current.business.kind !== query.business.kind || value.current.business.id !== query.business.id))
            return conflict("红冲待办候选重复或越出原筛选");
          seen.add(value.id);
          try { await this.assertRead(context, value); visible.push(value); }
          catch (error) { if (!(error instanceof MultimodalError) || error.code !== "denied") throw error; }
        }
        offset += page.rows.length;
      } while (offset < total!);
      for (const value of visible) await this.assertRead(context, value);
      await this.runner.authorize(context, "invoices:read");
      return RedTaskPage.parse({ rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length });
    });
  }
  async financialCloseoutIn(context: InvoiceContext, input: unknown) {
    return (await this.closeoutFactsIn(context, input)).assessment;
  }
  private async closeoutFactsIn(context: InvoiceContext, input: unknown) {
    await this.repositories(context);
    const business = BusinessReference.parse(input), authority = await this.options.sources.business?.(context.store, context.access, context.enterprise.id, business);
    if (!authority || authority.tenantId !== context.access.tenantId || authority.enterpriseId !== context.enterprise.id
      || authority.business.kind !== business.kind || authority.business.id !== business.id || authority.direction !== "receivable")
      throw new MultimodalError("denied", "结清票据检查缺少当前本企业原销售业务权威");
    const charges = await context.store.settlements.businessCharges(context.enterprise.id, business), facts = [];
    if (new Set(charges.map(value => value.id)).size !== charges.length || charges.some(value => value.tenantId !== context.access.tenantId
      || value.enterpriseId !== context.enterprise.id || value.business.kind !== business.kind || value.business.id !== business.id)) return conflict("结清原费用范围不一致");
    // 销项核超额，进项只跟踪本方实际更正；未记账义务是否齐备由原结单来源判断。
    for (const charge of charges.filter(value => value.direction === "receivable" && value.state === "confirmed")) facts.push(await this.assessIn(context, charge.id));
    const incoming = await readIncomingCloseoutCorrectionsIn(this.runner, context, charges);
    const finalAuthority = await this.options.sources.business?.(context.store, context.access, context.enterprise.id, business);
    if (!finalAuthority) throw new MultimodalError("denied", "结清票据检查的当前原销售业务权威已失效");
    if (requestFingerprint(finalAuthority) !== requestFingerprint(authority)) return conflict("结清核对期间原销售业务来源已变化");
    const assessment = InvoiceFinancialCloseoutAssessment.parse({ business, complete: facts.every(value => value.complete),
      blocked: incoming.pending || facts.some(value => value.blocked), charges: facts,
      reasons: [...new Set([...facts.filter(value => value.blocked).flatMap(value => value.missing.map(reason => `${value.chargeId}：${reason}`)),
        ...(incoming.pending ? [incomingCorrectionPending] : [])])] });
    return { assessment, incoming: incoming.revisions };
  }
  async assertFinancialSettlementIn(context: InvoiceContext, business: unknown) {
    const facts = await this.financialCloseoutIn(context, business);
    if (!facts.complete || facts.blocked) return conflict(facts.reasons.join("；") || "原票据超额或当前开票依据尚未核明，不能正式财务结清");
    return facts;
  }
  /** 装配到原结单来源；本检查只能追加阻断，不能把不完整原账务范围改成完整。 */
  wrapCloseoutSource(source: NonNullable<SettlementSources["closeout"]>,
    contextIn: (store: SettlementStore, access: SettlementAccess, enterpriseId: string) => InvoiceContext | Promise<InvoiceContext>): NonNullable<SettlementSources["closeout"]> {
    return async (store, access, enterpriseId, business) => {
      const original = await source(store, access, enterpriseId, business);
      if (!original) return undefined;
      const context = await contextIn(store, access, enterpriseId);
      if (!Object.is(context.store, store) || !Object.is(context.access, access) || context.enterprise.id !== enterpriseId
        || original.tenantId !== access.tenantId || original.enterpriseId !== enterpriseId || original.business.kind !== business.kind || original.business.id !== business.id)
        throw new MultimodalError("denied", "红冲结单来源必须沿原仓储、身份和准确业务");
      if (original.details && original.details.sourceVersion !== original.sourceVersion) return conflict("原结单明细和来源版本不一致");
      const { assessment: invoices, incoming } = await this.closeoutFactsIn(context, business);
      const sourceVersion = requestFingerprint({ originalVersion: original.sourceVersion,
        invoiceSources: [...invoices.charges].sort((a, b) => a.chargeId.localeCompare(b.chargeId)).map(value => [value.chargeId, value.sourceFingerprint]),
        ...(incoming.length ? { incomingCorrections: incoming } : {}) });
      return { ...original, sourceVersion, financialSourceComplete: original.financialSourceComplete && invoices.complete && !invoices.blocked,
        reasons: [...new Set([...original.reasons, ...invoices.reasons])],
        ...(original.details ? { details: { ...original.details, sourceVersion } } : {}) };
    };
  }
}
