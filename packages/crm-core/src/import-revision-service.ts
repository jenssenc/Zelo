/** 确定拒绝行的修订只保存新意图，不直接创建业务对象。成功/unknown禁止修订；报告按当前对象权投影。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { ServiceUnavailableException } from "@nestjs/common";
import { CRM_IMPORT_EXECUTION_VERSION } from "./import-contracts";
import type { CrmImportAccess } from "./import-platform";
import type { CrmImportBatch, CrmImportCounts, CrmImportStoredRow } from "./import-contracts";
import { CrmImportStoredRowRevisionSchema, CorrectCrmImportRowSchema, PrepareCrmImportCorrectionSchema,
  CrmImportCorrectionPreparationSchema, CrmImportReportQuerySchema, CrmImportReportSchema,
  CrmImportRevisionHistoryQuerySchema, CrmImportRevisionHistorySchema } from "./import-revision-contracts";
import { crmImportIntentCells, type CrmImportCells } from "./import-csv";
import { validateCrmImportRows } from "./import-preview";
import { PostgresCrmImportRevisionRepository, crmImportCorrectionSummary, crmImportRevisionFingerprint, crmImportRevisionOperation } from "./import-revision-postgres";
import { PostgresCrmImportExecutionRepository, crmImportExecutionBatchState, crmImportExecutionSummary } from "./import-execution-postgres";
import type { CrmImportExecutionRow } from "./import-execution-contracts";
import type { CrmImportExecutionService } from "./import-execution-service";
import type { CrmImportBatchService } from "./import-service";

const counts = (states: Array<{ state: keyof CrmImportCounts }>) => {
  const value: CrmImportCounts = { pending: 0, processing: 0, committed: 0, rejected: 0, dependency_unmet: 0, unknown: 0, cancelled: 0 };
  for (const row of states) ++value[row.state]; return value;
};
export class CrmImportRevisionService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly batches: CrmImportBatchService<Tx>, private readonly execution: CrmImportExecutionService<Tx>) {}
  private available(batch: CrmImportBatch, access: CrmImportAccess, original: CrmImportStoredRow, facts?: CrmImportExecutionRow[]) {
    const fact = facts?.[original.rowNumber - 1];
    return Boolean(access.revisionDataAvailable && batch.preview && batch.execution?.state !== "active"
      && (!batch.execution || batch.execution.version === CRM_IMPORT_EXECUTION_VERSION)
      && !facts?.some(row => ["processing", "unknown"].includes(row.state))
      && ["rejected", "dependency_unmet"].includes(fact?.state ?? original.state)
      && !fact?.claimId && !fact?.result && (!fact?.action || fact.notCommitted === "transaction_fenced"));
  }
  prepare(principal: CorePrincipal, batchId: string, input: unknown) {
    const query = PrepareCrmImportCorrectionSchema.parse(input);
    return this.batches.run(principal, async (tx, store, access) => {
      const batch = await store.batch(batchId);
      if (batch.preview?.id !== query.previewId) throw new CrmError("revision_conflict", "只能修正当前原预览的拒绝行");
      const snapshot = await this.execution.snapshot(tx, store, access, batch, query.previewId), original = snapshot.originals[query.rowNumber - 1];
      if (!original) throw new CrmError("not_found", "原导入行不存在");
      const [row] = await this.execution.project(tx, principal, store, access, batch, query.previewId, [original]);
      const available = this.available(batch, access, original, snapshot.facts), effective = snapshot.rows[query.rowNumber - 1];
      return CrmImportCorrectionPreparationSchema.parse({ previewId: query.previewId, batchRevision: batch.revision, row, available,
        fields: available && !row.redacted ? crmImportIntentCells(effective) : available ? { rowKey: effective.rowKey } : undefined });
    });
  }
  correct(principal: CorePrincipal, batchId: string, input: unknown) {
    const command = CorrectCrmImportRowSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.correct", batchId, command]);
    return this.batches.run(principal, async (tx, store, access) => {
      const old = await this.batches.previous(store, command.operationId, fingerprint); if (old) return old;
      const batch = await store.batch(batchId);
      if (batch.preview?.id !== command.previewId || batch.revision !== command.expectedRevision)
        throw new CrmError("revision_conflict", "原预览、批次或行修订已变化，请重新读取");
      const snapshot = await this.execution.snapshot(tx, store, access, batch, command.previewId), original = snapshot.originals[command.rowNumber - 1];
      if (!original || !this.available(batch, access, original, snapshot.facts))
        throw new CrmError("state_conflict", "修正需要兼容数据和确定未提交的拒绝行，先停止并核对原执行");
      const rows = structuredClone(snapshot.rows), cells = rows.map(crmImportIntentCells);
      for (const row of rows) {
        const fact = snapshot.facts?.[row.rowNumber - 1];
        if (fact) {
          row.state = fact.correctionId && fact.state === "cancelled" && fact.notCommitted === "not_dispatched" ? "pending" : fact.state;
          row.issues = fact.issues;
        }
      }
      if (rows.some(row => row.rowNumber !== command.rowNumber && row.rowKey === command.fields.rowKey))
        throw new CrmError("state_conflict", "新修订行键必须与当前批次其他行唯一，原行键仍保留");
      const candidate: CrmImportStoredRow = { rowNumber: command.rowNumber, rowKey: command.fields.rowKey,
        operationId: crmImportRevisionOperation(batchId, command.operationId), fingerprint: "0".repeat(64),
        recordType: command.fields.recordType, state: "pending", dependencies: [], issues: [] };
      rows[command.rowNumber - 1] = candidate; cells[command.rowNumber - 1] = command.fields as CrmImportCells;
      await validateCrmImportRows(tx, access, rows, cells, new Set([command.rowNumber]));
      if (candidate.state !== "pending" || !candidate.intent || candidate.issues.length)
        throw new CrmError("state_conflict", candidate.issues.map(issue => issue.message).join("；") || "修正行尚未通过原领域校验");
      if (!(await snapshot.domain.visibleIntent(candidate))) throw new CrmError("not_found", "修正引用不在当前本人范围");
      const dependencyInputs = [];
      for (const key of candidate.dependencies) {
        const parent = rows.find(row => row.rowKey === key), fact = parent && snapshot.facts?.[parent.rowNumber - 1];
        if (!parent || !["pending", "committed"].includes(parent.state) || !(await snapshot.domain.visibleIntent(parent))
          || fact?.result && !(await snapshot.domain.visible(fact.result.value)))
          throw new CrmError("not_found", "修正的父行或原结果当前不可引用");
        dependencyInputs.push({ rowNumber: parent.rowNumber, operationId: parent.operationId, fingerprint: parent.fingerprint });
      }
      const visiting = new Set<number>(), visited = new Set<number>();
      const visit = (row: CrmImportStoredRow) => {
        if (visiting.has(row.rowNumber)) throw new CrmError("state_conflict", "修正后的行依赖存在循环");
        if (visited.has(row.rowNumber)) return; visiting.add(row.rowNumber);
        for (const key of row.dependencies) { const parent = rows.find(value => value.rowKey === key); if (parent) visit(parent); }
        visiting.delete(row.rowNumber); visited.add(row.rowNumber);
      };
      visit(candidate);
      const parent = snapshot.revisions.get(command.rowNumber), at = this.batches.clock().toISOString();
      const revision = CrmImportStoredRowRevisionSchema.parse({ id: command.operationId, previewId: command.previewId, rowNumber: command.rowNumber,
        revision: (parent?.revision ?? 0) + 1, parentId: parent?.id, rootOperationId: original.operationId, rootFingerprint: original.fingerprint,
        row: candidate, dependencyInputs: dependencyInputs.sort((a, b) => a.rowNumber - b.rowNumber), actorId: access.userId, reason: command.reason, at });
      revision.row.fingerprint = crmImportRevisionFingerprint(batchId, revision);
      await new PostgresCrmImportRevisionRepository(tx, access.tenantId, batchId, access.userId).append(revision);
      let changed = { ...batch, revision: batch.revision + 1, updatedAt: at };
      if (snapshot.run && snapshot.facts) {
        const run = snapshot.run, repo = new PostgresCrmImportExecutionRepository(tx, access.tenantId, batchId, access.userId);
        await repo.reviseRow(run.id, snapshot.facts[command.rowNumber - 1], revision.id, at);
        const next = { ...run, revision: run.revision + 1, state: "stopped" as const, stopReason: "correction" as const,
          counts: await repo.counts(run.id, snapshot.preview.rowCount), updatedAt: at };
        await repo.updateRun(run, next);
        await repo.control(run.id, command.operationId, next.revision, { state: "corrected", rowNumber: command.rowNumber,
          correctionId: revision.id, executor: "operator", reason: command.reason, at });
        changed = { ...changed, execution: crmImportExecutionSummary(next), state: crmImportExecutionBatchState(next) };
      }
      await store.update(batch, changed);
      return this.batches.record(tx, store, { operationId: command.operationId, action: "corrected", batchId, revision: changed.revision,
        previewId: command.previewId, ...(snapshot.run ? { executionId: snapshot.run.id } : {}) }, fingerprint);
    });
  }
  report(principal: CorePrincipal, batchId: string, input: unknown) {
    const query = CrmImportReportQuerySchema.parse(input);
    return this.batches.run(principal, async (tx, store, access) => {
      const batch = await store.batch(batchId);
      if (query.after && !query.expectedRevision || query.expectedRevision && batch.revision !== query.expectedRevision)
        throw new CrmError("revision_conflict", "报告翻页须沿原批次修订；批次变化后重新生成");
      if (new Set(query.states).size !== query.states.length) throw new CrmError("state_conflict", "报告状态筛选不能重复");
      const snapshot = await this.execution.snapshot(tx, store, access, batch, query.previewId);
      const states = snapshot.facts ?? snapshot.rows;
      const selected = snapshot.originals.filter(row => row.rowNumber > query.after && (!query.states.length || query.states.includes(states[row.rowNumber - 1].state)));
      const rows = await this.execution.project(tx, principal, store, access, batch, query.previewId, selected.slice(0, query.limit));
      return CrmImportReportSchema.parse({ batchId, previewId: query.previewId, batchRevision: batch.revision, generatedAt: this.batches.clock().toISOString(),
        sourceHash: snapshot.preview.contentHash, mappingHash: snapshot.preview.mappingHash, originalCounts: snapshot.preview.counts,
        counts: counts(states), states: query.states, rows, next: selected.length > query.limit ? rows.at(-1)?.rowNumber : undefined });
    });
  }
  history(principal: CorePrincipal, batchId: string, input: unknown) {
    const query = CrmImportRevisionHistoryQuerySchema.parse(input);
    return this.batches.run(principal, async (tx, store, access) => {
      const batch = await store.batch(batchId), snapshot = await this.execution.snapshot(tx, store, access, batch, query.previewId);
      const original = snapshot.originals[query.rowNumber - 1]; if (!original) throw new CrmError("not_found", "原导入行不存在");
      if (!access.revisionDataAvailable) throw new ServiceUnavailableException("当前 CRM 数据尚未提供原行修订历史");
      const history = await new PostgresCrmImportRevisionRepository(tx, access.tenantId, batchId, access.userId).history(query.previewId, query.rowNumber, query.before, query.limit);
      const rows = [];
      const currentResult = snapshot.facts?.[query.rowNumber - 1]?.result;
      for (const value of history.rows) {
        if (value.rootOperationId !== original.operationId || value.rootFingerprint !== original.fingerprint)
          throw new CrmError("state_conflict", "历史修订不属于原行");
        let visible = await snapshot.domain.visibleIntent(value.row);
        if (currentResult && !(await snapshot.domain.visible(currentResult.value))) visible = false;
        for (const input of value.dependencyInputs) {
          const parent = snapshot.rows[input.rowNumber - 1], result = snapshot.facts?.[input.rowNumber - 1]?.result;
          if (!parent || !(await snapshot.domain.visibleIntent(parent)) || result && !(await snapshot.domain.visible(result.value))) visible = false;
        }
        rows.push(crmImportCorrectionSummary(value, visible));
      }
      return CrmImportRevisionHistorySchema.parse({ previewId: query.previewId, rowNumber: query.rowNumber, rows, next: history.next });
    });
  }
}
