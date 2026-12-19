/** 发票批量预检与逐票登记沿原Native和唯一操作账；同来源不同内容只报冲突，不覆盖原票。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { InvoiceContextRunner, type InvoiceContext } from "../context";
import type { InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources } from "../ports";
import { InvoiceReceiptSchema } from "../receipts";
import { InvoiceRegistryService } from "../registry";
import { InvoiceImportPreview, InvoiceImportRow, PreviewInvoiceImport, SaveImportedInvoice } from "./contracts";
import { invoiceImportIdentity, prepareInvoiceRegistrationIn } from "./preparation";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function identity(context: InvoiceContext, row: InvoiceImportRow) {
  // 原操作读取只向原办理人开放；票据业务去重仍由租户原票身份与本企业唯一账簿保证。
  const source = hash(["external-invoice-import-v1", context.access.tenantId, context.enterprise.id, context.access.userId, invoiceImportIdentity(row)]);
  const content = { ...row, attachments: row.attachments.map(({ fileName, sha256 }) => ({ fileName, sha256 })) };
  return { operationId: `${source.slice(0, 8)}-${source.slice(8, 12)}-5${source.slice(13, 16)}-${((parseInt(source[16], 16) & 3) | 8).toString(16)}${source.slice(17, 20)}-${source.slice(20, 32)}`,
    fingerprint: hash(["external-invoice-import-v1", source, content]) };
}
export class InvoiceExternalImportService {
  private readonly runner: InvoiceContextRunner;
  private readonly registry: InvoiceRegistryService;
  constructor(private readonly execution: InvoiceExecution, visible: InvoiceEnterpriseReader, sources: Partial<InvoiceSources>, clock: () => Date) {
    this.runner = new InvoiceContextRunner(execution, visible, sources, clock); this.registry = new InvoiceRegistryService(this.runner);
  }
  private async run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, work: (context: InvoiceContext) => Promise<T>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "真实发票导入仅供当前获权企业财务办理");
    return this.execution.run({ principal, permission: "invoices:register", purpose: "business", write }, async (store, access) => {
      if (access.userId !== principal.subjectId || access.tenantId !== principal.tenantId || access.principal?.subjectId !== principal.subjectId
        || access.principal.tenantId !== principal.tenantId || access.principal.audience !== "operator")
        throw new MultimodalError("denied", "原票据导入事务身份与当前请求不一致");
      const context = await this.runner.context(store, access, enterpriseId); context.write = write; await this.runner.authorize(context, "invoices:register", true);
      return work(context);
    });
  }
  private async previous(context: InvoiceContext, row: InvoiceImportRow) {
    const original = identity(context, row), previous = await context.store.receipt(original.operationId);
    if (!previous) return;
    if (previous.operationId !== original.operationId || previous.actorId !== context.access.userId || previous.fingerprint !== original.fingerprint || previous.enterprise.id !== context.enterprise.id
      || previous.enterprise.tenantId !== context.access.tenantId || !previous.invoice || !["book", "observation"].includes(previous.invoice.kind))
      throw new MultimodalError("operation_conflict", "此真实票据来源已有不同内容或操作，请在原记录核对，不能覆盖");
    await this.runner.assertReceipt(context.store, context.access, previous);
    const receipt = InvoiceReceiptSchema.parse({ operationId: previous.operationId, enterprise: previous.enterprise, invoice: previous.invoice });
    await this.runner.assertFiles(context, row.attachments);
    return receipt;
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreviewInvoiceImport.parse(input);
    return this.run(principal, enterpriseId, false, async context => {
      const rows: InvoiceImportPreview["rows"] = [], duplicates = new Map<string, number[]>();
      for (const [index, raw] of parsed.rows.entries()) {
        const result: InvoiceImportPreview["rows"][number] = { row: index + 1, state: "invalid", identityNumber: null, operationId: null,
          sourceFingerprint: null, recordId: null, amounts: null, messages: [] }; rows.push(result);
        const validated = InvoiceImportRow.safeParse(raw);
        if (!validated.success) { result.messages = validated.error.issues.slice(0, 30).map(issue => `字段 ${issue.path.join(".")} 格式不符，请核对原票与模板`); continue; }
        const row = validated.data, original = identity(context, row);
        result.identityNumber = row.identityNumber; result.operationId = original.operationId; result.amounts = row.amounts;
        duplicates.set(original.operationId, [...(duplicates.get(original.operationId) ?? []), index]);
        try {
          const previous = await this.previous(context, row);
          if (previous) {
            result.state = "existing"; result.recordId = previous.invoice.kind === "book" ? previous.invoice.value.id
              : previous.invoice.kind === "observation" ? previous.invoice.value.bookId : null;
            result.messages = ["已有原导入收据，不再新增；当前匹配或待核状态请查看原票据"]; continue;
          }
          const prepared = await prepareInvoiceRegistrationIn(context, this.runner, row);
          result.recordId = prepared.existingBook?.id ?? null;
          if (prepared.existingBook && prepared.currentDocument?.fingerprint !== prepared.fingerprint) {
            result.state = "conflict"; result.messages = ["本方同号原票内容不同，请在原票据办理同号核实或录入更正"]; continue;
          }
          result.state = prepared.alreadyRegistered ? "existing" : "ready";
          result.sourceFingerprint = prepared.sourceFingerprint;
          result.messages = prepared.alreadyRegistered ? ["本企业已有同一真实票据，请继续原匹配或核实"] : prepared.differences.slice(0, 30);
        } catch (error) {
          if (!(error instanceof MultimodalError)) throw error;
          result.state = error.code === "operation_conflict" || error.code === "state_conflict" ? "conflict" : "invalid";
          result.sourceFingerprint = null; result.messages = [error.message.slice(0, 300)];
        }
      }
      for (const indices of duplicates.values()) if (indices.length > 1) for (const index of indices) {
        rows[index].state = "conflict"; rows[index].sourceFingerprint = null; rows[index].messages = ["本文件有重复真实票据来源，请按一张票保留唯一完整明细"];
      }
      return InvoiceImportPreview.parse({ enterpriseId, rows });
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveImportedInvoice.parse(input);
    return this.run(principal, enterpriseId, true, async context => {
      const original = identity(context, parsed.row);
      if (parsed.operationId !== original.operationId) throw new MultimodalError("operation_conflict", "须沿预检返回的原票来源操作号登记");
      const previous = await this.previous(context, parsed.row);
      if (previous) return previous;
      const prepared = await prepareInvoiceRegistrationIn(context, this.runner, parsed.row);
      if (prepared.sourceFingerprint !== parsed.sourceFingerprint) throw new MultimodalError("revision_conflict", "原费用、票据或申请已变化，请重新预检");
      if (prepared.existingBook && prepared.currentDocument?.fingerprint !== prepared.fingerprint)
        throw new MultimodalError("operation_conflict", "本方同号票面有差异，须在原票据人工核实，不能以批量覆盖");
      const invoice = await this.registry.registerIn(context, { ...parsed.row, operationId: original.operationId }, parsed.sourceFingerprint);
      const receipt = InvoiceReceiptSchema.parse({ operationId: original.operationId, enterprise: context.enterprise, invoice });
      const stored = { ...receipt, actorId: context.access.userId, fingerprint: original.fingerprint };
      await this.runner.assertReceipt(context.store, context.access, stored); await context.store.saveReceipt(stored);
      await this.runner.sources.changes?.afterIn(context, { permission: "invoices:register", action: "invoice-external-import", receipt: stored, previousChargeIds: [] });
      return receipt;
    });
  }
}
