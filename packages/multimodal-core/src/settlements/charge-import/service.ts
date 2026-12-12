/** 费用来源批量预检及逐行准备，共用原费用算法、当前权限、写事务和唯一操作收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { PrepareCharge } from "../contracts";
import { SettlementChargeService } from "../charges";
import { SettlementContextRunner } from "../context";
import type { SettlementEnterpriseReader, SettlementExecution, SettlementSources } from "../ports";
import { ChargeImportPreview, ChargeImportRow, PrepareImportedCharge, PreviewChargeImport } from "./contracts";
export class SettlementChargeImportService {
  private readonly runner: SettlementContextRunner;
  private readonly charges: SettlementChargeService;
  constructor(execution: SettlementExecution, visible: SettlementEnterpriseReader, sources: Partial<SettlementSources>, clock: () => Date) {
    this.runner = new SettlementContextRunner(execution, visible, sources, clock); this.charges = new SettlementChargeService(this.runner);
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreviewChargeImport.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      await this.runner.authorize(context, "settlements:prepare", true);
      const rows: ChargeImportPreview["rows"] = [], duplicates = new Map<string, number[]>();
      for (const [index, raw] of parsed.rows.entries()) {
        const row: ChargeImportPreview["rows"][number] = { row: index + 1, state: "invalid", value: null, messages: [] }; rows.push(row);
        const input = ChargeImportRow.safeParse(raw);
        if (!input.success) { row.messages = input.error.issues.slice(0, 30).map(issue => `字段 ${issue.path.join(".")} 格式不符，请核对模板`); continue; }
        const key = JSON.stringify(input.data.source); duplicates.set(key, [...(duplicates.get(key) ?? []), index]);
        try {
          const value = await this.charges.previewIn(context, input.data.source); row.value = value;
          row.state = value.existing ? "existing" : "ready"; row.messages = [value.existing ? "已有同来源原费用，请在原记录办理" : "可准备费用草稿，金额沿原计价及权益快照"];
        } catch (error) {
          if (!(error instanceof MultimodalError)) throw error;
          if (error.code === "denied") throw error;
          row.state = error.code === "state_conflict" || error.code === "operation_conflict" ? "conflict" : "invalid"; row.messages = [error.message.slice(0, 300)];
        }
      }
      for (const indices of duplicates.values()) if (indices.length > 1) for (const index of indices) {
        rows[index].state = "conflict"; rows[index].messages = ["本文件有相同业务费用来源，请核对后保留唯一行"];
      }
      // 批次后段可能撤销前段来源权限；沿原费用参加者复核，不以企业财务身份替代逐业务权威。
      const current = await this.runner.context(context.store, context.access, enterpriseId);
      await this.runner.authorize(current, "settlements:prepare", true);
      for (const row of rows) if (row.value) {
        const value = await this.charges.previewIn(current, row.value.source);
        if (JSON.stringify(value) !== JSON.stringify(row.value))
          throw new MultimodalError("revision_conflict", "批次费用来源已变化，请重新预检");
      }
      await this.runner.authorize(await this.runner.context(context.store, context.access, enterpriseId), "settlements:prepare", true);
      return ChargeImportPreview.parse({ enterpriseId, rows });
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PrepareImportedCharge.parse(input), { sourceFingerprint, ...fields } = parsed;
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "charge-import-prepare", parsed,
      context => this.charges.prepareIn(context, PrepareCharge.parse(fields), sourceFingerprint));
  }
}
