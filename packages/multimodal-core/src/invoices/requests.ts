/** 申请审批才占用额度；已外发和unknown保持原请求与金额，真实票据匹配时原子转换。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { Id, MultimodalError } from "../contracts";
import { ConfirmRedInformation, DecideInvoiceRequest, InvoiceQuery, InvoiceRequestExportSchema, InvoiceRequestSchema, SaveInvoiceRequest,
  type InvoiceRequest } from "./contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import type { InvoiceCorrectionService } from "./corrections";
import { assertInvoiceQuota, invoiceConflict, invoiceQuota, redInvoiceQuota, sumInvoiceAmounts, validateInvoiceAmounts } from "./ledger";
import { assertInvoiceRequestOriginalScope } from "./documents";
import { readSettlementScopeIn } from "../settlements/list-scope/service";
import { readInvoiceChargeIn } from "./read-authority";
import { readInvoiceDisputeQuotaIn, type InvoiceQuotaReadSources } from "./quota-read";
export class InvoiceRequestService {
  constructor(private readonly runner: InvoiceContextRunner, private readonly corrections: InvoiceCorrectionService,
    private readonly quotaSources: InvoiceQuotaReadSources = {}) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = InvoiceQuery.parse(input); return this.runner.read(principal, enterpriseId, async context => {
      const page = await context.store.invoices.requests(enterpriseId, query, await readSettlementScopeIn(context, { readScope: this.runner.sources.readScope }));
      for (const value of page.rows) await this.runner.assertResultAccess(context, { kind: "request", value }); return page;
    });
  }
  async find(context: InvoiceContext, id: string) {
    Id.parse(id); const value = await context.store.invoices.request(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "票据申请不存在或不可见");
    assertInvoiceRequestOriginalScope(value, context.enterprise.id); return value;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, async context => {
    const value = await this.find(context, id); await this.runner.assertResultAccess(context, { kind: "request", value }); return value;
  }); }
  basis(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, async context => {
    await readInvoiceChargeIn(context, this.runner.sources, id); return this.runner.basis(context, id);
  }); }
  export(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const value = await this.find(context, id);
      await this.runner.assertResultAccess(context, { kind: "request", value });
      if (!["approved", "issuing", "unknown", "completed"].includes(value.state)) invoiceConflict("只有已审核的原开票资料可以导出");
      return InvoiceRequestExportSchema.parse({ title: "开票申请资料", fileName: `invoice-application-${id}.json`, mediaType: "application/json",
        content: JSON.stringify({ documentType: "开票申请资料，非税务发票", request: value }, null, 2), externalOperationId: value.externalOperationId });
    });
  }
  private async lines(context: InvoiceContext, colour: InvoiceRequest["colour"], selections: Array<Pick<InvoiceRequest["lines"][number], "chargeId" | "amounts" | "originalAllocationId">>, requestId?: string) {
    const keys = selections.map(value => `${value.chargeId}:${value.originalAllocationId ?? "blue"}`);
    if (new Set(keys).size !== keys.length) invoiceConflict("同一费用或原蓝票分配不能在申请中重复");
    const lines: InvoiceRequest["lines"] = [];
    for (const selection of selections) {
      const charge = await this.runner.charge(context, selection.chargeId);
      if (charge.direction !== "receivable") invoiceConflict("开具申请只供本企业实际对客销售费用，采购须登记真实来票");
      let basis;
      const facts = await this.runner.facts(context, selection.chargeId);
      if (colour === "blue") {
        basis = await this.runner.basis(context, selection.chargeId);
        if (selection.originalAllocationId) invoiceConflict("蓝票申请不关联原蓝票红冲行");
        assertInvoiceQuota(selection.amounts, invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations, requestId));
      } else {
        const original = selection.originalAllocationId ? facts.allocations.find(value => value.id === selection.originalAllocationId && value.colour === "blue") : undefined;
        if (!original) invoiceConflict("红票申请须关联本费用原有效蓝票分配");
        for (const documentId of await context.store.invoices.documentRedIds(original!.documentId)) {
          const book = await context.store.invoices.bookByDocument(context.enterprise.id, documentId);
          if (!book || book.state !== "matched" || !book.activeMatchId) invoiceConflict("原税票已有未在本企业核实匹配的红票，不能重复占用红冲额度");
        }
        assertInvoiceQuota(selection.amounts, redInvoiceQuota(original!, facts.allocations, facts.requests, requestId));
        basis = original!.basis;
      }
      // 红冲以原真实蓝票分配的逐项额度为准，不按后来配置或净额公式重算官方原税额。
      validateInvoiceAmounts(selection.amounts, basis.tax, colour === "red", basis.priceBasis);
      if (lines[0] && (JSON.stringify(lines[0].basis!.header) !== JSON.stringify(basis.header) || lines[0].basis!.counterpartyId !== basis.counterpartyId)) invoiceConflict("合并开票须同销购主体、币种、票种及渠道可合并条件");
      lines.push({ ...selection, basis, rawOriginal: null });
    }
    return lines;
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveInvoiceRequest.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:prepare", "invoice-request-save", parsed, context => this.saveIn(context, parsed));
  }
  async saveIn(context: InvoiceContext, input: z.infer<typeof SaveInvoiceRequest>) {
      const parsed = SaveInvoiceRequest.parse(input), enterpriseId = context.enterprise.id;
      const previous = parsed.id ? await this.find(context, parsed.id) : undefined; this.runner.expected(previous, parsed.expectedRevision);
      if (previous?.purpose === "correction") invoiceConflict("原票纠错申请须沿原纠错入口办理");
      if (previous && !["draft", "returned"].includes(previous.state)) invoiceConflict("只有未外发草稿或退回申请可以重新准备");
      const lines = await this.lines(context, parsed.colour, parsed.lines, previous?.id);
      const value = InvoiceRequestSchema.parse({ ...this.runner.stamp(context, previous), colour: parsed.colour, counterpartyId: lines[0].basis!.counterpartyId,
        header: lines[0].basis!.header, lines, amounts: sumInvoiceAmounts(lines.map(line => line.amounts)), state: "draft", redConfirmation: null,
        externalOperationId: null, externalReference: null, resultEvidence: null, documentId: null, evidence: parsed.evidence });
      await context.store.invoices.saveRequest(value, parsed.expectedRevision); return { kind: "request" as const, value };
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DecideInvoiceRequest.parse(input);
    const permission = ["submit", "withdraw"].includes(parsed.decision) ? "invoices:prepare" : "invoices:review";
    return this.runner.change(principal, enterpriseId, permission, `invoice-request-${parsed.decision}:${id}`, parsed, context => this.decideIn(context, id, parsed));
  }
  /** 已核客户或企业事务共用原状态与占额规则；调用方限定可用动作并写入唯一原收据。 */
  async decideIn(context: InvoiceContext, id: string, input: z.infer<typeof DecideInvoiceRequest>) {
      Id.parse(id); const parsed = DecideInvoiceRequest.parse(input), enterpriseId = context.enterprise.id;
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      let state: InvoiceRequest["state"], externalOperationId = previous.externalOperationId;
      if (parsed.decision === "submit" || parsed.decision === "approve" || parsed.decision === "start_external") {
        const expected = parsed.decision === "submit" ? "draft" : parsed.decision === "approve" ? "submitted" : "approved";
        if (previous.state !== expected) invoiceConflict("当前申请状态不能执行该动作");
        if (previous.purpose === "correction") await this.corrections.revalidate(context, previous);
        else {
          const lines = await this.lines(context, previous.colour, previous.lines, id);
          if (JSON.stringify(lines) !== JSON.stringify(previous.lines)) invoiceConflict("实际费用或开票依据已变化，须退回草稿重新核实，不覆盖原申请");
        }
        if (parsed.decision === "start_external") {
          if (previous.colour === "red" && (!previous.redConfirmation || previous.redConfirmation.state === "pending")) invoiceConflict("红字信息所需确认尚未核实，不能开始外部开具");
          if (!parsed.externalReference) invoiceConflict("外部人工开具须记录原官方渠道受理或资料交付引用");
          externalOperationId ??= randomUUID(); state = "issuing";
        } else state = parsed.decision === "submit" ? "submitted" : "approved";
      } else if (parsed.decision === "return" || parsed.decision === "withdraw") {
        if (!(["submitted", "approved"].includes(previous.state) || parsed.decision === "withdraw" && ["draft", "returned"].includes(previous.state))
          || previous.externalOperationId || await context.store.invoices.bookByRequest(enterpriseId, id)) invoiceConflict("已外发或已有真实票据的申请不能按退回或撤回释放占用");
        state = parsed.decision === "return" ? "returned" : "withdrawn";
      } else {
        if (!["issuing", "unknown"].includes(previous.state) || !previous.externalOperationId) invoiceConflict("只有原外发请求可以登记待核或确定失败");
        if (parsed.decision === "confirm_failed") {
          if (!parsed.externalReference || await context.store.invoices.bookByRequest(enterpriseId, id)
            || (await context.store.invoices.requestObservations(enterpriseId, id)).some(value => value.state === "pending")) invoiceConflict("释放占用须有确定失败依据，已有真实票据或同号待核事实须先核明");
          state = "failed";
        } else state = "unknown";
      }
      const value = InvoiceRequestSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state, externalOperationId,
        externalReference: parsed.externalReference ?? previous.externalReference, resultEvidence: parsed.evidence });
      await context.store.invoices.saveRequest(value, previous.revision); return { kind: "request" as const, value };
  }
  redInformation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ConfirmRedInformation.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:review", `red-information:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.colour !== "red" || !["draft", "submitted", "approved"].includes(previous.state)) invoiceConflict("只能为尚未外发红冲申请登记官方所需确认事实");
      if (parsed.confirmation.required === (parsed.confirmation.state === "not_required")) invoiceConflict("红字确认要求与实际状态不一致");
      const value = InvoiceRequestSchema.parse({ ...previous, ...this.runner.stamp(context, previous), redConfirmation: parsed.confirmation });
      await context.store.invoices.saveRequest(value, previous.revision); return { kind: "request", value };
    });
  }
  quota(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      await readInvoiceChargeIn(context, this.runner.sources, chargeId);
      const basis = await this.runner.basis(context, chargeId), facts = await this.runner.facts(context, chargeId);
      return readInvoiceDisputeQuotaIn(context, invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations), this.quotaSources);
    });
  }
  redQuota(principal: CorePrincipal, enterpriseId: string, allocationId: string) {
    Id.parse(allocationId); return this.runner.read(principal, enterpriseId, async context => {
      const original = await context.store.invoices.allocation(enterpriseId, allocationId);
      if (!original) throw new MultimodalError("not_found", "原有效蓝票分配不存在");
      const charge = await readInvoiceChargeIn(context, this.runner.sources, original.chargeId);
      if (original.basis.tenantId !== context.access.tenantId || original.basis.enterpriseId !== enterpriseId
        || original.basis.business.kind !== charge.business.kind || original.basis.business.id !== charge.business.id)
        throw new MultimodalError("denied", "原蓝票分配不属于当前获权业务");
      const facts = await this.runner.facts(context, original.chargeId); return redInvoiceQuota(original, facts.allocations, facts.requests);
    });
  }
}
