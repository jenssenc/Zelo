/** 银行凭证逐行预检/保存；只使用原事务、款项和操作收据，不创建资金确认或另一本导入账。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { MoneyMovementFields } from "../contracts";
import { SettlementContextRunner, type SettlementContext } from "../context";
import { requirePositiveAmount, settlementConflict } from "../ledger";
import { SettlementMoneyService } from "../money";
import { assertClaimMovementAuthority } from "../claim-finance/authority";
import type { SettlementEnterpriseReader, SettlementExecution, SettlementSources } from "../ports";
import { SettlementReceiptSchema, type SettlementReceipt } from "../receipt-contracts";
import { MovementImportPreview, MovementImportRow, PreviewMovementImport, SaveImportedMovement } from "./contracts";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function identity(context: SettlementContext, row: MovementImportRow) {
  const source = hash(["bank-voucher-import-v1", context.access.tenantId, context.enterprise.id, row.accountId, row.kind, row.sourceReference]);
  // 固定来源生成UUID，主键仍在原multimodal_operations；不同内容不得改号绕过冲突。
  const operationId = `${source.slice(0, 8)}-${source.slice(8, 12)}-5${source.slice(13, 16)}-${((parseInt(source[16], 16) & 3) | 8).toString(16)}${source.slice(17, 20)}-${source.slice(20, 32)}`;
  return { operationId, fingerprint: hash(["bank-voucher-import-v1", source, row]) };
}
function fields(row: MovementImportRow) {
  const { sourceReference, ...value } = row;
  return MoneyMovementFields.parse({ ...value, voucherEvidence: `银行待核原号：${sourceReference}\n${value.voucherEvidence}` });
}
function normalize(input: unknown) {
  const row = MovementImportRow.parse(input);
  return { ...row, occurredAt: new Date(row.occurredAt).toISOString() };
}

export class SettlementMovementImportService {
  private readonly runner: SettlementContextRunner;
  private readonly money: SettlementMoneyService;
  constructor(private readonly execution: SettlementExecution, visible: SettlementEnterpriseReader, sources: Partial<SettlementSources>, clock: () => Date) {
    this.runner = new SettlementContextRunner(execution, visible, sources, clock);
    this.money = new SettlementMoneyService(this.runner);
  }
  private async business(context: SettlementContext, row: MovementImportRow, currentRevision = false) {
    if (row.claim) return assertClaimMovementAuthority(context, this.runner.sources, row, currentRevision);
    if (!row.business) return null;
    const value = await this.runner.sources.business?.(context.store, context.access, context.enterprise.id, row.business,
      { counterpartyId: row.counterpartyId, direction: row.kind === "receipt" ? "receivable" : "payable" });
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.business.kind !== row.business.kind || value.business.id !== row.business.id || value.counterpartyId !== row.counterpartyId
      || value.direction !== (row.kind === "receipt" ? "receivable" : "payable"))
      throw new MultimodalError("denied", "当前不可办理该原业务、往来主体或收付方向");
    return value;
  }
  private async source(context: SettlementContext, row: MovementImportRow) {
    requirePositiveAmount(row.amount);
    if (Date.parse(row.occurredAt) > this.runner.clock().getTime()) settlementConflict("银行凭证发生时间不能在未来");
    const { store, access, enterprise } = context;
    const account = await store.directory.account(enterprise.id, row.accountId), party = await store.directory.party(enterprise.id, row.counterpartyId);
    if (!account || account.tenantId !== access.tenantId || account.enterpriseId !== enterprise.id || account.partyId !== null
      || account.state !== "verified" || account.currency !== "CNY") settlementConflict("须选择本企业已核实的人民币账户");
    if (!party || party.tenantId !== access.tenantId || party.enterpriseId !== enterprise.id || party.state === "deleted"
      || !row.claim && party.kind !== (row.kind === "receipt" ? "customer" : "carrier")) settlementConflict("往来主体须为当前客户或供应商");
    const business = await this.business(context, row, true);
    return hash([row, account!.id, account!.revision, account!.accountName, account!.accountNumber, account!.bankName, party!.id, party!.revision, business]);
  }
  private async previous(context: SettlementContext, row: MovementImportRow): Promise<SettlementReceipt | undefined> {
    const original = identity(context, row), receipt = await context.store.receipt(original.operationId);
    if (!receipt) return;
    if (receipt.fingerprint !== original.fingerprint || receipt.enterprise.id !== context.enterprise.id
      || receipt.enterprise.tenantId !== context.access.tenantId || receipt.settlement?.kind !== "movement")
      throw new MultimodalError("operation_conflict", "此来源已登记不同内容或操作，请核对原记录，不能覆盖");
    await this.runner.assertReceipt(context.store, context.access, receipt);
    await this.business(context, row);
    const result = SettlementReceiptSchema.parse({ operationId: receipt.operationId, enterprise: receipt.enterprise, settlement: receipt.settlement }), movement = result.settlement;
    if (movement.kind !== "movement" || movement.value.tenantId !== context.access.tenantId || movement.value.enterpriseId !== context.enterprise.id
      || movement.value.revision !== 1 || movement.value.state !== "pending" || movement.value.bankReference !== null
      || hash(MoneyMovementFields.strip().parse(movement.value)) !== hash(fields(row)))
      throw new MultimodalError("operation_conflict", "原导入收据与来源内容不一致，请核对原操作");
    return result;
  }
  private async run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, work: (context: SettlementContext) => Promise<T>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "银行凭证导入仅供当前企业财务办理");
    return this.execution.run({ principal, permission: "settlements:money", purpose: "business", write }, async (store, access) => {
      const context = await this.runner.context(store, access, enterpriseId);
      await this.runner.authorize(context, "settlements:money", true);
      if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通，不能导入收付凭证");
      return work(context);
    });
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreviewMovementImport.parse(input);
    return this.run(principal, enterpriseId, false, async context => {
      const rows: MovementImportPreview["rows"] = [], duplicates = new Map<string, number[]>();
      for (const [index, inputRow] of parsed.rows.entries()) {
        const check: MovementImportPreview["rows"][number] = { row: index + 1, state: "invalid", sourceReference: null, operationId: null, sourceFingerprint: null, recordId: null, messages: [] };
        rows.push(check);
        const validated = MovementImportRow.safeParse(inputRow);
        if (!validated.success) { check.messages = validated.error.issues.slice(0, 30).map(issue => `字段 ${issue.path.join(".")} 格式不符，请核对模板`); continue; }
        const row = normalize(validated.data), original = identity(context, row);
        check.sourceReference = row.sourceReference; check.operationId = original.operationId;
        duplicates.set(original.operationId, [...(duplicates.get(original.operationId) ?? []), index]);
        try {
          const previous = await this.previous(context, row);
          if (previous?.settlement.kind === "movement") { check.state = "existing"; check.recordId = previous.settlement.value.id; check.messages = ["已有原导入收据，不再新增；当前核实状态请查看款项"]; continue; }
          check.sourceFingerprint = await this.source(context, row);
          const existing = await context.store.settlements.movementByBankReference(enterpriseId, row.accountId, row.kind, row.sourceReference);
          if (existing) { check.state = "conflict"; check.messages = ["此银行原号已用于原款项，请人工核对，不能重复导入"]; check.sourceFingerprint = null; }
          else { check.state = "ready"; check.messages = ["可保存待核凭证，尚未确认到账"]; }
        } catch (error) {
          if (!(error instanceof MultimodalError)) throw error;
          check.state = error.code === "operation_conflict" ? "conflict" : "invalid"; check.sourceFingerprint = null;
          check.messages = [error.message.slice(0, 300)];
        }
      }
      for (const indices of duplicates.values()) if (indices.length > 1) for (const index of indices) {
        rows[index].state = "conflict"; rows[index].sourceFingerprint = null; rows[index].messages = ["本文件有相同账户、方向和原流水号，请核对后保留唯一行"];
      }
      return MovementImportPreview.parse({ enterpriseId, rows });
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveImportedMovement.parse(input), row = normalize(parsed.row);
    return this.run(principal, enterpriseId, true, async context => {
      const original = identity(context, row);
      if (parsed.operationId !== original.operationId) throw new MultimodalError("operation_conflict", "须沿预检返回的原来源操作号保存");
      const previous = await this.previous(context, row); if (previous) return previous;
      if (await this.source(context, row) !== parsed.sourceFingerprint) throw new MultimodalError("revision_conflict", "账户、主体或业务依据已变化，请重新预检");
      if (await context.store.settlements.movementByBankReference(enterpriseId, row.accountId, row.kind, row.sourceReference))
        settlementConflict("银行原号已登记，请核对原款项，不能重复保存");
      const settlement = await this.money.saveIn(context, { ...fields(row), operationId: original.operationId, expectedRevision: 0 });
      const receipt = SettlementReceiptSchema.parse({ operationId: original.operationId, enterprise: context.enterprise, settlement });
      await context.store.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint: original.fingerprint });
      return receipt;
    });
  }
}
