/** 分票准备读取原审批和当前额度；只校验明确分摊，不计算新的税务金额或保存草稿。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import { moneyCents } from "../../settlements/ledger";
import { statementDisputeInvoiceLimit } from "../../settlements/statement-disputes/exposure";
import type { InvoiceContextRunner } from "../context";
import { InvoiceRequestSchema } from "../contracts";
import { InvoiceDisputeQuotaSchema } from "../quota-read-contracts";
import type { InvoiceQuotaReadSources } from "../quota-read";
import { assertInvoiceQuota, invoiceConflict, invoiceQuota, sameInvoiceAmounts, sumInvoiceAmounts, validateInvoiceAmounts } from "../ledger";
import { PrepareInvoiceRequestSplit, InvoiceRequestSplitPreparation } from "./contracts";
import type { InvoiceRequestSplitContext } from "./ports";

export async function prepareInvoiceSplitIn(context: InvoiceRequestSplitContext, runner: InvoiceContextRunner,
  quotaSources: InvoiceQuotaReadSources, parentRequestId: string, input: z.infer<typeof PrepareInvoiceRequestSplit>) {
  const raw = await context.store.invoices.request(context.enterprise.id, parentRequestId);
  if (!raw) throw new MultimodalError("not_found", "原开票申请不存在或不可见");
  const original = InvoiceRequestSchema.parse(raw);
  await runner.assertResultAccess(context, { kind: "request", value: original });
  if (original.id !== parentRequestId || original.tenantId !== context.access.tenantId || original.enterpriseId !== context.enterprise.id
    || original.purpose !== "business" || original.colour !== "blue" || original.state !== "approved" || original.externalOperationId || original.documentId
    || await context.store.invoices.bookByRequest(context.enterprise.id, parentRequestId)
    || (await context.store.invoices.requestObservations(context.enterprise.id, parentRequestId)).some(value => value.state === "pending"))
    invoiceConflict("原申请须已审核且未外发，无真实票据或待核观察，才能拆分");
  if (original.revision >= Number.MAX_SAFE_INTEGER || Date.parse(original.updatedAt) > runner.clock().getTime())
    invoiceConflict("原申请修订或保存时点不可用于新的分票办理");
  const originals = new Map(original.lines.map(line => [line.chargeId, line]));
  if (originals.size !== original.lines.length || original.lines.some(line => !line.basis || line.rawOriginal || line.originalAllocationId))
    invoiceConflict("原业务蓝票申请缺少唯一费用及当时价税依据");
  for (const part of input.parts) {
    if (new Set(part.lines.map(line => line.chargeId)).size !== part.lines.length) invoiceConflict("同一子申请不能重复原费用");
    for (const line of part.lines) {
      const previous = originals.get(line.chargeId);
      if (!previous?.basis || line.originalAllocationId) return invoiceConflict("分票只能使用原已审核业务费用，不新增红冲或其他费用");
      validateInvoiceAmounts(line.amounts, previous.basis.tax, false, previous.basis.priceBasis);
    }
  }
  for (const line of original.lines) {
    const selected = input.parts.flatMap(part => part.lines).filter(value => value.chargeId === line.chargeId);
    if (!selected.length || !sameInvoiceAmounts(sumInvoiceAmounts(selected.map(value => value.amounts)), line.amounts))
      invoiceConflict("拆分前后须逐费用守恒未税额、税额和含税额");
  }
  if (!quotaSources.disputeExposureIn) invoiceConflict("原逐行争议额度读取尚未接入，不能准备新的分票审批");
  const quotas = [], sources = [];
  for (const line of [...original.lines].sort((left, right) => left.chargeId.localeCompare(right.chargeId))) {
    const basis = await runner.basis(context, line.chargeId), facts = await runner.facts(context, line.chargeId);
    if (requestFingerprint(basis) !== requestFingerprint(line.basis)) invoiceConflict("费用或开票依据已变化，请沿原申请退回重审后再拆分");
    const quota = invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations),
      transferQuota = invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations, original.id),
      dispute = InvoiceDisputeQuotaSchema.parse(await quotaSources.disputeExposureIn!(context, line.chargeId, original.id));
    const used = moneyCents(transferQuota.blue.gross) - moneyCents(transferQuota.red.gross) + moneyCents(transferQuota.reserved.gross),
      expected = statementDisputeInvoiceLimit(dispute, basis.eligible.gross, used);
    if (dispute.chargeId !== line.chargeId || dispute.eligibleGross !== basis.eligible.gross
      || dispute.maximumInvoiceGross !== expected.maximumInvoiceGross || dispute.availableGross !== expected.availableGross)
      invoiceConflict("分票的原价税和逐行争议额度不一致");
    assertInvoiceQuota(line.amounts, transferQuota);
    if (dispute.availableGross.startsWith("-") || moneyCents(line.amounts.gross) > moneyCents(dispute.availableGross))
      invoiceConflict("原申请已超过当前无争议额度，不能借拆分绕过负可开额或待红冲");
    quotas.push({ quota, transferQuota, dispute }); sources.push({ chargeId: line.chargeId, basis, facts, dispute });
  }
  return InvoiceRequestSplitPreparation.parse({ enterpriseId: context.enterprise.id, parentRequestId,
    expectedRevision: original.revision, original, parts: input.parts, quotas,
    sourceFingerprint: requestFingerprint({ original, parts: input.parts, sources }) });
}
