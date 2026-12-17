/** 评价保存、原记录与同号恢复。授权来源/持久化须由同一 Core Native 提供，缺失不开放动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { CustomerEvaluation, CustomerEvaluationHistory, CustomerEvaluationHistoryQuery, CustomerEvaluationPreparation, CustomerEvaluationReceipt, CustomerEvaluationSourceInput, SubmitCustomerEvaluation } from "./evaluation-contracts";
import type { CustomerEvaluationAuthority, CustomerEvaluationContext, CustomerEvaluationExecution, StoredCustomerEvaluationReceipt } from "./evaluation-ports";
const deny = (): never => { throw new MultimodalError("denied", "当前客户无权读取或保存本项评价"); };
export class CustomerEvaluationService {
  constructor(private readonly execution: CustomerEvaluationExecution, private readonly authority: CustomerEvaluationAuthority,
    private readonly clock: () => Date = () => new Date()) {}
  private current(context: CustomerEvaluationContext, principal: CorePrincipal) {
    if (principal.audience !== "client" || context.principal.audience !== "client"
      || context.principal.tenantId !== principal.tenantId || context.principal.subjectId !== principal.subjectId
      || context.access.tenantId !== principal.tenantId || context.access.userId !== principal.subjectId
      || !context.access.orderPermissions.includes("orders:self")) deny();
  }
  prepare(principal: CorePrincipal, input: unknown) {
    const source = CustomerEvaluationSourceInput.parse(input);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", targetAudience: "client", write: false }, async context => {
      this.current(context, principal);
      return CustomerEvaluationPreparation.parse(await this.authority.readIn(context, source));
    });
  }
  history(principal: CorePrincipal, input: unknown) {
    const query = CustomerEvaluationHistoryQuery.parse(input);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", targetAudience: "client", write: false }, async context => {
      this.current(context, principal);
      const before = await this.authority.currentIn(context, query);
      const page = await context.evaluations.page(principal.subjectId, query);
      if (page.rows.length > query.limit || !Number.isSafeInteger(page.total) || page.total < page.rows.length)
        throw new MultimodalError("state_conflict", "原评价分页不一致");
      const rows: CustomerEvaluation[] = [];
      for (const value of page.rows) {
        if (value.tenantId !== principal.tenantId || value.userId !== principal.subjectId || value.source.kind !== query.kind
          || value.source.orderId !== query.orderId || value.source.deliveryId !== query.deliveryId) deny();
        const result = await context.evaluations.operation(value.operationId);
        if (result.status !== "recorded" || result.receipt.evaluationId !== value.id)
          throw new MultimodalError("state_conflict", "原评价历史缺少一致收据");
        rows.push((await this.recorded(context, principal, result.receipt)).value);
      }
      const after = await this.authority.currentIn(context, query);
      if (requestFingerprint(before) !== requestFingerprint(after))
        throw new MultimodalError("revision_conflict", "原交付在查询评价期间已变化");
      return CustomerEvaluationHistory.parse({ source: after, rows, total: page.total });
    });
  }
  private async recorded(context: CustomerEvaluationContext, principal: CorePrincipal, raw: StoredCustomerEvaluationReceipt) {
    const { actorId, fingerprint, ...body } = raw, receipt = CustomerEvaluationReceipt.parse(body);
    if (actorId !== principal.subjectId || receipt.userId !== principal.subjectId || receipt.tenantId !== principal.tenantId
      || !/^[a-f0-9]{64}$/.test(fingerprint)) deny();
    const rawValue = await context.evaluations.get(receipt.evaluationId);
    if (!rawValue) throw new MultimodalError("state_conflict", "原评价收据存在但评价正文缺失");
    const value = CustomerEvaluation.parse(rawValue);
    const expectedFingerprint = requestFingerprint({ tenantId: principal.tenantId, userId: principal.subjectId,
      audience: "client", action: "submit_service_evaluation", command: SubmitCustomerEvaluation.parse({
        operationId: value.operationId, source: value.source, scores: value.scores, explanation: value.explanation }) });
    if (value.operationId !== receipt.operationId || value.id !== receipt.evaluationId || value.tenantId !== receipt.tenantId
      || value.userId !== receipt.userId || value.enterpriseId !== receipt.enterpriseId || value.customerId !== receipt.customerId
      || value.recordedAt !== receipt.recordedAt || fingerprint !== expectedFingerprint
      || requestFingerprint(value.source) !== requestFingerprint(receipt.source))
      throw new MultimodalError("state_conflict", "原评价、交付来源和收据不一致");
    const source = await this.authority.assertRecordedIn(context, principal, value.source);
    if (source.enterpriseId !== value.enterpriseId || source.customerId !== value.customerId || source.deliveredAt !== value.deliveredAt
      || source.tenantId !== value.tenantId || source.userId !== value.userId)
      throw new MultimodalError("state_conflict", "原评价主体或交付时间与原历史来源不一致");
    return { value, receipt };
  }
  submit(principal: CorePrincipal, input: unknown) {
    const command = SubmitCustomerEvaluation.parse(input);
    if (Object.values(command.scores).every(score => score === null))
      throw new MultimodalError("state_conflict", "请至少对一个适用维度评分；不适用项不计分");
    const fingerprint = requestFingerprint({ tenantId: principal.tenantId, userId: principal.subjectId,
      audience: principal.audience, action: "submit_service_evaluation", command });
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", targetAudience: "client", write: true }, async context => {
      this.current(context, principal);
      const existing = await context.evaluations.operation(command.operationId);
      if (existing.status !== "absent") {
        if (existing.status !== "recorded" || existing.receipt.operationId !== command.operationId
          || existing.receipt.actorId !== principal.subjectId || existing.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理或不同评价内容");
        return (await this.recorded(context, principal, existing.receipt)).receipt;
      }
      const source = await this.authority.readIn(context, command.source), recordedAt = this.clock().toISOString();
      if (source.tenantId !== principal.tenantId || source.userId !== principal.subjectId
        || Object.entries(command.source).some(([key, value]) => source[key as keyof typeof command.source] !== value)) deny();
      const value = CustomerEvaluation.parse({ ...command, id: command.operationId, tenantId: source.tenantId, userId: source.userId,
        enterpriseId: source.enterpriseId, customerId: source.customerId, deliveredAt: source.deliveredAt, recordedAt });
      await context.evaluations.save(value);
      // 写入后仍核同版原来源；失败由外层 Native 回滚，不落成已评价事实。
      const after = await this.authority.readIn(context, command.source);
      if (requestFingerprint(source) !== requestFingerprint(after)) throw new MultimodalError("revision_conflict", "交付来源已变化");
      const receipt = CustomerEvaluationReceipt.parse({ operationId: command.operationId, tenantId: value.tenantId, userId: value.userId,
        enterpriseId: value.enterpriseId, customerId: value.customerId, action: "submit_service_evaluation", evaluationId: value.id,
        source: value.source, recordedAt });
      await context.evaluations.saveReceipt({ ...receipt, actorId: principal.subjectId, fingerprint });
      return receipt;
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CustomerEvaluationReceipt.shape.operationId.parse(operationId);
    return this.execution.run({ principal, permission: "orders:self", purpose: "original_receipt", targetAudience: "client", write: false }, async context => {
      this.current(context, principal);
      const result = await context.evaluations.operation(operationId);
      if (result.status === "absent") return { status: "unknown" as const };
      if (result.status !== "recorded") throw new MultimodalError("operation_conflict", "原号属于其他业务");
      if (result.receipt.operationId !== operationId) throw new MultimodalError("state_conflict", "原号与评价收据不一致");
      return { status: "recorded" as const, receipt: (await this.recorded(context, principal, result.receipt)).receipt };
    });
  }
  get(principal: CorePrincipal, id: string) {
    CustomerEvaluation.shape.id.parse(id);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", targetAudience: "client", write: false }, async context => {
      this.current(context, principal);
      const value = await context.evaluations.get(id);
      if (!value) throw new MultimodalError("not_found", "原评价不存在或不可读");
      if (value.id !== id || value.tenantId !== principal.tenantId || value.userId !== principal.subjectId) deny();
      const operation = await context.evaluations.operation(value.operationId);
      if (operation.status !== "recorded" || operation.receipt.evaluationId !== id)
        throw new MultimodalError("state_conflict", "原评价缺少一致的操作收据");
      return (await this.recorded(context, principal, operation.receipt)).value;
    });
  }
}
