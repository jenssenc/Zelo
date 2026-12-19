/** 周期模板只产生待审核需求草稿，批次唯一且不复制任何成交、运力、优惠或付款结果。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { DecideRecurringDemand, DemandSchema, GenerateRecurringDemands, RecurringDemandSchema, SaveRecurringDemand, type OrderDocument } from "./contracts";
import { expectedOrderRevision, orderConflict, OrdersWorkflow } from "./context";
import { validateDemandPayload } from "./rules";

export class OrdersRecurring {
  constructor(private readonly workflow: OrdersWorkflow) {}
  save(principal: CorePrincipal, input: unknown) {
    const parsed = SaveRecurringDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "save_template", parsed.id ?? null, parsed, true, async context => {
      const previous = parsed.id ? await workflow.get(context, "template", parsed.id) : undefined;
      workflow.customer(context, previous?.requesterUserId ?? context.access.userId); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous?.state === "ended") orderConflict("已结束周期模板不能重启或覆盖");
      if (previous && (await context.store.orders.recurringBatches(previous.id)).some(batch => batch.recurringBatch! > parsed.batchCount)) orderConflict("不能删除已生成批次的计划范围");
      const { operationId: _operation, expectedRevision: _revision, id: _id, ...fields } = parsed;
      const value = RecurringDemandSchema.parse({ ...fields, ...workflow.stamp(context, previous), requesterUserId: context.access.userId,
        state: previous?.state ?? "draft", timezone: "Asia/Shanghai", payload: validateDemandPayload(parsed.payload) });
      await context.store.orders.save({ kind: "template", value }, parsed.expectedRevision);
      return workflow.result(context, parsed.operationId, "save_template", null, value.requesterUserId, [{ kind: "template", value }]);
    });
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = DecideRecurringDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "decide_template", id, parsed, parsed.state === "active", async context => {
      const previous = await workflow.get(context, "template", id); workflow.customer(context, previous.requesterUserId); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.state === "ended" || previous.state === parsed.state || parsed.state === "paused" && previous.state !== "active") orderConflict("周期模板当前状态不能执行该动作");
      const value = RecurringDemandSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: parsed.state, evidence: parsed.evidence });
      await context.store.orders.save({ kind: "template", value }, previous.revision);
      return workflow.result(context, parsed.operationId, "decide_template", null, value.requesterUserId, [{ kind: "template", value }]);
    });
  }
  generate(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = GenerateRecurringDemands.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "generate_demands", id, parsed, true, async context => {
      const template = await workflow.get(context, "template", id); workflow.customer(context, template.requesterUserId); expectedOrderRevision(template, parsed.expectedRevision);
      if (template.state !== "active" || new Set(parsed.batches.map(value => value.number)).size !== parsed.batches.length) orderConflict("须使用有效模板且批次不能重复");
      const previous = await context.store.orders.recurringBatches(id), documents: OrderDocument[] = [];
      for (const batch of [...parsed.batches].sort((left, right) => left.number - right.number)) {
        if (batch.number > template.batchCount || previous.some(value => value.recurringBatch === batch.number)) orderConflict("批次超出模板范围或已生成");
        const payload = validateDemandPayload(batch.payload);
        if (payload.kind !== template.payload.kind) orderConflict("周期批次不能更换需求类型");
        const source = template.payload.kind === "transport" ? template.payload.cargo : template.payload.services, lines = payload.kind === "transport" ? payload.cargo : payload.services;
        if (lines.length !== source.length || lines.some(line => !source.some(original => original.lineId === line.lineId && original.unit === line.unit))) orderConflict("周期批次须沿模板货物或服务行；数量和时间由本批明确确认");
        const value = DemandSchema.parse({ ...workflow.stamp(context), requesterUserId: template.requesterUserId, state: "draft", payload,
          sourceDemandId: null, recurringTemplateId: id, recurringBatch: batch.number, evidence: parsed.evidence, submittedAt: null });
        await context.store.orders.save({ kind: "demand", value }, 0); documents.push({ kind: "demand", value });
      }
      const updated = RecurringDemandSchema.parse({ ...template, ...workflow.stamp(context, template) });
      await context.store.orders.save({ kind: "template", value: updated }, template.revision);
      return workflow.result(context, parsed.operationId, "generate_demands", null, template.requesterUserId, [{ kind: "template", value: updated }, ...documents]);
    });
  }
}
