/** 单张与批量登记共用的无写入准备；沿真实票面和当前原业务、文件权威，不自动验票或改票。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../../contracts";
import { moneyCents } from "../../settlements/ledger";
import { ExternalInvoiceFields, redInformationSettled, type InvoiceRequest } from "../contracts";
import type { InvoiceContext, InvoiceContextRunner } from "../context";
import { invoiceBookDocument } from "../documents";
import { invoiceConflict, invoiceHeld, sameInvoiceAmounts } from "../ledger";
import { matchingHeader } from "../matching";
import { readInvoiceChargesIn } from "../read-authority";
import { InvoiceImportRow } from "./contracts";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function invoiceImportIdentity(row: InvoiceImportRow) {
  return hash([row.header.invoiceType, row.header.channel, row.header.seller.taxId, row.identityNumber]);
}
export async function prepareInvoiceRegistrationIn(context: InvoiceContext, runner: InvoiceContextRunner, input: unknown) {
  const parsed = InvoiceImportRow.parse(input), { store, access, enterprise } = context, enterpriseId = enterprise.id, repository = store.invoices;
  if (!access.principal || access.principal.audience !== "operator" || access.principal.tenantId !== access.tenantId || access.principal.subjectId !== access.userId)
    throw new MultimodalError("denied", "登记真实票据须保留原事务当前认证主体");
  await runner.authorize(context, "invoices:register", true);
  if (!["active", "suspended"].includes(enterprise.state)) invoiceConflict("企业尚未开通票据业务");
  if (new Set(parsed.affectedChargeIds).size !== parsed.affectedChargeIds.length || new Set(parsed.lines.map(line => line.lineId)).size !== parsed.lines.length) invoiceConflict("费用引用或真实票据行编号不能重复");
  if (Date.parse(parsed.issuedAt) > runner.clock().getTime()) invoiceConflict("真实票据不能填写未来开具时间");
  if (!parsed.header.seller.taxId) invoiceConflict("真实票据销售方税务身份须核实后查重");
  const differences = ["外部开具、人工登记；尚待逐行核对匹配"];
  let request: InvoiceRequest | undefined;
  if (parsed.requestId) {
    request = await repository.request(enterpriseId, parsed.requestId);
    if (!request || request.id !== parsed.requestId || request.tenantId !== access.tenantId || request.enterpriseId !== enterpriseId
      || request.counterpartyId !== parsed.counterpartyId || parsed.direction !== "outgoing") invoiceConflict("原申请不属于本销售方或实际交易对方");
  }
  const affectedChargeIds = [...new Set([...parsed.affectedChargeIds, ...(request?.lines.map(line => line.chargeId) ?? [])])];
  const charges = await readInvoiceChargesIn(context, runner.sources, { ...parsed, affectedChargeIds });
  if (charges.some(charge => charge.state !== "confirmed")) invoiceConflict("开票须关联本企业已确认实际费用");
  for (const line of parsed.lines) {
    if (moneyCents(line.amounts.net) + moneyCents(line.amounts.tax) !== moneyCents(line.amounts.gross)) differences.push(`真实票据行${line.lineId}价税不平，需核原票记录`);
    if (parsed.colour === "blue" && (line.originalDocumentId || line.originalLineId)) differences.push(`蓝票行${line.lineId}含不适用的原蓝票红冲关联`);
    if (parsed.colour === "red" && (!line.originalDocumentId || !line.originalLineId)) differences.push(`红票行${line.lineId}缺少原蓝票行关联`);
  }
  if (moneyCents(parsed.amounts.net) + moneyCents(parsed.amounts.tax) !== moneyCents(parsed.amounts.gross)) differences.push("真实票面价税不平，需核原票记录");
  if (["net", "tax", "gross"].some(field => parsed.lines.reduce((sum, line) => sum + moneyCents(line.amounts[field as keyof typeof line.amounts]), 0n)
    !== moneyCents(parsed.amounts[field as keyof typeof parsed.amounts]))) differences.push("真实票据行合计与票面总额不一致，需核原票");
  const fields = ExternalInvoiceFields.strip().parse(parsed), identityKey = invoiceImportIdentity(parsed);
  const fingerprint = hash({ identityNumber: fields.identityNumber, colour: fields.colour, header: { seller: fields.header.seller, buyer: fields.header.buyer,
    currency: fields.header.currency, invoiceType: fields.header.invoiceType, channel: fields.header.channel }, issuedAt: fields.issuedAt, lines: fields.lines, amounts: fields.amounts });
  const existing = await repository.documentByIdentity(identityKey), existingBook = existing ? await repository.bookByDocument(enterpriseId, existing.id) : undefined;
  if (existing && existing.tenantId !== access.tenantId || existingBook && (existingBook.tenantId !== access.tenantId || existingBook.enterpriseId !== enterpriseId || existingBook.documentId !== existing?.id))
    throw new MultimodalError("denied", "原票身份索引或本方账簿越出当前范围");
  // 租户首录文档仅用于查重，返回与附件检查始终使用本方已有原文。
  const hasOwnDocument = existingBook && (existingBook.originalDocument || existingBook.activeTranscriptionId || existing?.registeredEnterpriseId === enterpriseId);
  const currentDocument = hasOwnDocument ? await invoiceBookDocument(repository, existingBook) : existing;
  await runner.assertFiles(context, parsed.attachments, { write: context.write === true,
    targets: [...charges.map(charge => ({ scene: "invoice_business" as const, id: charge.business.id })),
      ...(request ? [{ scene: "invoice_request" as const, id: request.id }] : []),
      ...(existingBook ? [{ scene: "invoice_book" as const, id: existingBook.id }] : [])] });
  if (hasOwnDocument && currentDocument) await runner.assertFiles(context, [...existingBook.attachments, ...currentDocument.attachments]);
  if (existingBook) {
    if (existingBook.direction !== parsed.direction || existingBook.counterpartyId !== parsed.counterpartyId || existingBook.requestId !== parsed.requestId)
      invoiceConflict("该真实票据已经登记本企业账簿，请在原记录办理匹配或纠错");
    if (!existingBook.originalDocument && !existingBook.activeTranscriptionId) {
      if ((await repository.documentObservations(enterpriseId, existingBook.documentId)).some(value => value.state === "pending"))
        invoiceConflict("旧账簿已有本方待核原文，请先沿原差异核实录入更正");
      if (existingBook.activeMatchId && fingerprint !== currentDocument?.fingerprint)
        invoiceConflict("已匹配票据须沿原纠错流程，不能借补录本方来源改写金额");
    }
    if (currentDocument?.fingerprint === fingerprint && JSON.stringify([...existingBook.affectedChargeIds].sort()) !== JSON.stringify([...affectedChargeIds].sort()))
      invoiceConflict("原票已登记不同费用关联，须在原记录明确匹配或纠错，不能当作重复登记成功");
  } else if (request) {
    if (!invoiceHeld(request)) invoiceConflict("原申请已没有在途开具占用，真实票据可另行不关联申请登记");
    if (await repository.bookByRequest(enterpriseId, request.id)) invoiceConflict("该申请已关联真实票据，请读取原登记");
    if (request.colour === "red" && !redInformationSettled(request.redConfirmation))
      differences.push("关联原红冲申请的红字信息确认尚待核实，真实票面先留存，暂不转换占用");
    if (!sameInvoiceAmounts(request.amounts, fields.amounts) || request.colour !== fields.colour || !matchingHeader(request.header, fields.header))
      differences.push("真实票据与原外发申请价税、颜色或主体不一致，原占用保留至核实");
  }
  const sourceFingerprint = hash({ parsed, enterprise: { id: enterprise.id, revision: enterprise.revision }, charges,
    request: request ?? null, existing: existing ? { id: existing.id, fingerprint: existing.fingerprint } : null, existingBook: existingBook ?? null,
    currentDocument: currentDocument ?? null });
  return { parsed, fields, identityKey, fingerprint, sourceFingerprint, differences, existing, existingBook, currentDocument, request, affectedChargeIds,
    alreadyRegistered: Boolean(existingBook && (existingBook.originalDocument || existingBook.activeTranscriptionId) && currentDocument?.fingerprint === fingerprint) };
}
