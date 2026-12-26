/** 只读报表原账。按财务、业务和票据各自的当前授权核对指定修订，附件另走文件授权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import type { InvoiceContextRunner } from "../invoices/context";
import type { InvoiceMatch } from "../invoices/contracts";
import { invoiceBookDocumentSource, invoiceBookMatchAt } from "../invoices/documents";
import { assertInvoiceReceiptAuthority } from "../invoices/read-authority";
import type { SettlementContextRunner } from "../settlements/context";
import { assertCostReadIn } from "../settlements/cost-reversals/history";
import { directCostBasisLabels, directCostCategoryLabels } from "../settlements/direct-cost-basis/contracts";
import type { DirectCostBasisService } from "../settlements/direct-cost-basis/service";
import { assertSettlementReceiptAuthority } from "../settlements/receipt-authority";
import type { ReportingSources } from "./ports";
import { submittedStatement } from "./receivables";

// 同一账簿可在报表截止后重新匹配或更正票面，原版取两个来源均已生效的时点。
export function invoiceReportVersion(match: InvoiceMatch, source: Awaited<ReturnType<typeof invoiceBookDocumentSource>>["source"]) {
  const at = Math.max(Date.parse(match.createdAt), Date.parse(source.sourceUpdatedAt));
  return String(at) + "." + requestFingerprint({ matchId: match.id, revision: match.revision, source });
}

export function createFinancialReferenceReader(settlements: SettlementContextRunner, invoices: InvoiceContextRunner,
  costs: Pick<DirectCostBasisService, "postingTaxIn">): ReportingSources["reference"] {
  return async (store, access, reference) => {
    const { enterpriseId, id, version, kind } = reference;
    if (!access.principal || access.principal.audience !== "operator" || access.principal.tenantId !== access.tenantId
      || access.principal.subjectId !== access.userId) throw new MultimodalError("denied", "当前身份不能读取原账依据");
    const matches = (record: { id: string; tenantId: string; enterpriseId: string; revision: number }) =>
      record.id === id && record.tenantId === access.tenantId && record.enterpriseId === enterpriseId && String(record.revision) === version;
    const detail = (fields: Record<string, string | null>, revision: string | null = version) => ({
      tenantId: access.tenantId, enterpriseId, reference, sourceVersion: version, attachments: [],
      fields: Object.entries({ 原对象: id, ...(revision ? { 修订: revision } : {}), ...fields }).map(([label, value]) => ({ label, value }))
    });

    if (kind === "invoice") {
      const context = await invoices.context(store, access, enterpriseId);
      await invoices.authorize(context, "invoices:read");
      const book = await store.invoices.book(enterpriseId, id);
      if (!book || book.tenantId !== access.tenantId || book.enterpriseId !== enterpriseId || book.id !== id) return;
      // 旧报告仅保留账簿修订，仅可读取仍是当次修订的本企业账簿。
      const original = /^(-?[0-9]{1,16})[.]([0-9a-f]{64})$/.exec(version);
      if (!original && !matches(book)) return;
      const at = original ? new Date(Number(original[1])) : undefined;
      if (at && !Number.isFinite(at.getTime())) return;
      const cutoff = at?.toISOString();
      const match = await invoiceBookMatchAt(store.invoices, book, cutoff);
      if (!match) return;
      const { document, source } = await invoiceBookDocumentSource(store.invoices, book, cutoff);
      if (original && invoiceReportVersion(match, source) !== version) return;
      await assertInvoiceReceiptAuthority(context, invoices.sources, { kind: "book", value: book, document, match });
      return detail({ 方向: book.direction === "outgoing" ? "销项" : "进项", 票色: document.colour === "red" ? "红票" : "蓝票",
        开具时间: document.issuedAt, 票面未税额: document.amounts.net, 票面税额: document.amounts.tax,
        票面含税额: document.amounts.gross, 票面更新时间: source.sourceUpdatedAt, 原匹配: match.id,
        匹配修订: String(match.revision), 匹配时间: match.createdAt }, original ? null : version);
    }
    const context = await settlements.context(store, access, enterpriseId);
    await settlements.authorize(context, "settlements:read");
    const repository = store.settlements;
    switch (kind) {
      case "charge": {
        const value = await repository.charge(enterpriseId, id);
        if (!value || !matches(value)) return;
        await assertSettlementReceiptAuthority(context, settlements.sources, { kind, value, adjustment: null, evidence: value.evidence });
        return detail({ 费用名称: value.chargeName, 状态: value.state, 原费用未税额: value.amounts.net, 原费用税额: value.amounts.tax,
          原费用含税额: value.amounts.gross, 已核可抵扣税额: value.deductibleTax, 发生时间: value.occurredAt, 更新时间: value.updatedAt });
      }
      case "cost": {
        const value = await repository.cost(enterpriseId, id);
        if (!value || !matches(value)) return;
        await assertCostReadIn(context, settlements, value);
        const zero = value.amount === "0.00" && value.replacesId;
        const tax = zero ? undefined : await costs.postingTaxIn(store, access, value);
        return detail({ 成本类别: directCostCategoryLabels[value.category], 原成本金额: value.amount, 币种: "CNY",
          分摊依据: directCostBasisLabels[value.basis], 分摊业务数: String(value.allocations.length), 发生时间: value.occurredAt,
          税务口径: zero ? "原成本已归零" : value.taxStatus === "estimated" ? "按含税额暂估" : "已核实",
          ...(tax ? { 原核准版本: String(tax.version), 整笔含税金额: tax.grossAmount, 整笔进项税额: tax.inputTax,
            整笔可抵扣税额: tax.deductibleTax, 整笔不可抵扣税额: tax.nonDeductibleTax }
            : { 原税务依据: zero ? "按归零前原成本查阅" : "原版未留存税额明细" }) });
      }
      case "revenue": {
        const value = await repository.revenue(enterpriseId, id);
        if (!value || !matches(value)) return;
        await assertSettlementReceiptAuthority(context, settlements.sources, { kind, value });
        return detail({ 原费用: value.chargeId, 类型: value.kind === "reverse" ? "冲回" : "确认", 未税金额: value.amountNet, 确认时间: value.recognizedAt,
          原收入确认: value.originalId ?? value.id, 履约节点: value.performanceId, 归属依据: value.evidence,
          地区净额: value.regions?.map(line => line.region + " " + line.amountNet + " CNY").join("、") ?? "未归属" });
      }
      case "movement": {
        const movement = await repository.movement(enterpriseId, id);
        if (!movement || !matches(movement) || movement.kind !== "receipt" || movement.claim || movement.state !== "confirmed") return;
        await assertSettlementReceiptAuthority(context, settlements.sources, { kind, value: movement, evidence: movement.voucherEvidence });
        return detail({ 客户: movement.counterpartyId, 原合同: movement.business?.id ?? null, 已确认收款: movement.amount,
          币种: movement.currency, 到账时间: movement.occurredAt, 核实时间: movement.verifiedAt });
      }
      case "statement": {
        const current = await repository.statement(enterpriseId, id);
        if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== enterpriseId || current.id !== id
          || current.direction !== "receivable" || current.state === "draft") return;
        const submitted = await repository.statementSubmissions?.(enterpriseId, [id]);
        const operationId = submitted?.get(id);
        if (!operationId) return;
        const value = await submittedStatement(store, current, operationId);
        if (!matches(value)) return;
        await assertSettlementReceiptAuthority(context, settlements.sources, { kind, value, evidence: value.evidence });
        return detail({ 往来方: value.counterpartyId, 原提交时间: value.updatedAt, 原账单含税额: value.amount, 币种: value.currency,
          替代原单: value.replacesId, ...Object.fromEntries(value.lines.map(line => ["费用 " + line.chargeId, line.amount + " 元"])) });
      }
      case "allocation": {
        const value = await repository.allocation(enterpriseId, id);
        if (!value || !matches(value)) return;
        await assertSettlementReceiptAuthority(context, settlements.sources, { kind, values: [value] });
        return detail({ 原费用: value.chargeId, 原款项: value.movementId, 核销类型: value.kind, 金额: value.amount, 登记时间: value.createdAt });
      }
    }
  };
}
