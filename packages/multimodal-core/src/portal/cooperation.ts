/** 原申请号贯穿补件、面谈、协议和实施；办理不产生企业成员、运输订单或财务权益。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeCooperation, PortalCooperation, PortalCooperationProgress, SubmitCooperation } from "./contracts";
import { conflict, deny, expected, PortalRuntime } from "./runtime";
import { PortalPublicService } from "./public";
export class PortalCooperationService {
  constructor(readonly runtime: PortalRuntime, readonly publicContent: PortalPublicService) {}
  progress(principal: CorePrincipal, id: string) {
    return this.runtime.run(principal, principal.audience === "client" ? "portal:self" : "portal-cooperation:manage", async context => {
      const value = await this.runtime.get(context, "cooperation", id), now = this.runtime.now();
      return PortalCooperationProgress.parse({ id: value.id, revision: value.revision, observedAt: now, planned: value.tasks.length, completed: value.tasks.filter(t => t.state === "completed").length,
        overdue: value.tasks.filter(t => t.state !== "completed" && Date.parse(t.dueAt) < Date.parse(now)).length, unresolved: value.feedback.filter(f => !f.resolved).length });
    });
  }
  submit(principal: CorePrincipal, input: unknown) {
    const data = SubmitCooperation.parse(input);
    return this.runtime.change(principal, "portal:self", "submit_cooperation", data, async context => {
      const { content } = await this.publicContent.currentIn({ tenantId: context.access.tenantId, store: context.store, actor: context }, data.opportunity.id);
      if (content.revision !== data.opportunity.revision || content.data.kind !== "opportunity") conflict("请选择当前发布的合作机会版本");
      if (content.data.kind !== "opportunity") throw new Error("合作类型不符");
      if (Date.parse(content.data.deadline) <= Date.parse(this.runtime.now())) conflict("该机会已截止新申请");
      if (new Set(data.materials.map(material => material.name)).size !== data.materials.length) conflict("同一材料名称只保留一项，补充文件请归入该项");
      if (content.data.materials.some(name => !data.materials.some(material => material.name === name))) conflict("请按当前机会要求填写全部必需材料");
      await this.runtime.files(context, data.materials.flatMap(m => m.files), "cooperation", undefined, { scene: "portal_application", id: content.id });
      const { operationId, ...fields } = data;
      const value = PortalCooperation.parse({ ...fields, ...this.runtime.stamp(context), kind: "cooperation", requesterUserId: context.access.userId,
        opportunitySnapshot: { title: content.title, department: content.data.department, contact: { name: content.data.contact.name, phone: content.data.contact.phone, email: content.data.contact.email, address: content.data.contact.address }, cooperationType: content.data.cooperationType,
          requirements: content.data.requirements, materials: content.data.materials, deadline: content.data.deadline },
        state: "submitted", requestedMaterials: [], reviewNote: null, interviews: [], agreement: null, tasks: [], feedback: [],
        entries: [{ revision: 1, actorId: context.access.userId, audience: "client", action: "submit", note: "提交合作申请", occurredAt: this.runtime.now() }] });
      await context.store.portal.save(value, 0); await this.emit(context, operationId, value);
      return this.runtime.receipt(context, operationId, "submit_cooperation", [value]);
    }, true);
  }
  private async emit(context: Parameters<PortalRuntime["stamp"]>[0], operationId: string, value: PortalCooperation) {
    if (!this.runtime.sources.events) conflict("MM20 合作办理事件接点 PortalSources.events 未接入");
    await this.runtime.sources.events!.appendIn(context, { type: "cooperation_updated", tenantId: context.access.tenantId, operationId,
      object: { kind: "cooperation", id: value.id, revision: value.revision }, categoryId: null, audience: { kind: "applicant", userId: value.requesterUserId },
      previousPublishedRevision: null, effectiveAt: value.updatedAt, occurredAt: value.updatedAt });
  }
  change(principal: CorePrincipal, id: string, input: unknown) {
    const data = ChangeCooperation.parse(input), client = principal.audience === "client";
    return this.runtime.change(principal, client ? "portal:self" : "portal-cooperation:manage", `cooperation_${data.action}`, { ...data, id }, async context => {
      const previous = await this.runtime.get(context, "cooperation", id); expected(previous, data.expectedRevision);
      const value = PortalCooperation.parse({ ...previous, ...this.runtime.stamp(context, previous) });
      const live = !["completed", "rejected", "withdrawn"].includes(value.state);
      if (client && !["supplement", "task_progress", "feedback", "withdraw"].includes(data.action)) deny("客户不能代平台审核、签订或结案合作申请");
      if (data.action !== "reopen" && data.action !== "feedback" && data.action !== "reply" && !live) conflict("申请已结束，当前动作不可办理");
      switch (data.action) {
        case "review":
          if (!["submitted", "reviewing", "needs_materials"].includes(value.state)) conflict("当前申请已越过受理审核阶段");
          if (data.decision === "needs_materials" && !data.requestedMaterials.length) conflict("补件须明确所需材料");
          value.state = data.decision; value.requestedMaterials = data.decision === "needs_materials" ? data.requestedMaterials : []; value.reviewNote = data.note; break;
        case "supplement":
          if (!client || value.state !== "needs_materials") conflict("只有申请人可在原补件申请中补充材料");
          if (new Set(data.materials.map(material => material.name)).size !== data.materials.length) conflict("同一材料名称只保留一项");
          if (value.requestedMaterials.some(name => !data.materials.some(m => m.name === name))) conflict("请补齐本次要求的材料");
          await this.runtime.files(context, data.materials.flatMap(m => m.files), "cooperation", undefined, { scene: "portal_cooperation", id });
          value.materials = [...new Map([...value.materials, ...data.materials].map(m => [m.name, m])).values()]; value.proposal = data.proposal; value.state = "reviewing"; break;
        case "interview":
          if (!["reviewing", "accepted", "agreement"].includes(value.state)) conflict("当前阶段不能登记合作面谈");
          value.interviews.push({ id: randomUUID(), scheduledAt: data.scheduledAt, participants: data.participants, minutes: data.minutes, nextSteps: data.nextSteps, recordedBy: context.access.userId }); break;
        case "agreement":
          if (!["accepted", "agreement"].includes(value.state) || value.agreement?.state === "signed") conflict("仅获受理且尚未签署的申请可登记协议");
          if (Date.parse(data.agreement.validUntil) <= Date.parse(data.agreement.validFrom)) conflict("协议有效期无效");
          if (data.agreement.state === "signed" && (!data.agreement.signedAt || Date.parse(data.agreement.signedAt) > Date.parse(this.runtime.now()) || !data.agreement.evidenceNote || !data.agreement.evidence.length)) conflict("签署须有真实签署时间、证据文件和说明");
          if (data.agreement.state === "draft" && data.agreement.signedAt !== null) conflict("草稿协议不能冒用签署时间");
          await this.runtime.files(context, data.agreement.evidence, "cooperation", undefined, { scene: "portal_cooperation", id }); value.agreement = data.agreement; value.state = "agreement"; break;
        case "task": {
          if (!value.agreement || value.agreement.state !== "signed" || !["agreement", "implementing"].includes(value.state)) conflict("签署协议后才能安排实施任务");
          if (Date.parse(value.agreement.validUntil) <= Date.parse(this.runtime.now())) conflict("协议已到期，不能新增实施任务");
          const existing = data.taskId ? value.tasks.find(t => t.id === data.taskId) : undefined;
          if (data.taskId && !existing || existing?.state === "completed") conflict("任务不存在或已完成");
          const task = { id: existing?.id ?? randomUUID(), title: data.title, responsibleParty: data.responsibleParty, ownerName: data.ownerName, dueAt: data.dueAt, resources: data.resources, training: data.training,
            state: existing?.state ?? "pending" as const, completionEvidence: existing?.completionEvidence ?? "", files: existing?.files ?? [], delayReason: existing?.delayReason ?? "", updatedAt: this.runtime.now() };
          value.tasks = [...value.tasks.filter(t => t.id !== task.id), task]; value.state = "implementing"; break;
        }
        case "task_progress": {
          if (value.state !== "implementing") conflict("当前申请不在实施阶段");
          const task = value.tasks.find(t => t.id === data.taskId); if (!task) conflict("实施任务不存在");
          if (task!.responsibleParty !== (client ? "applicant" : "operator")) deny("只能更新本方负责的任务");
          if (task!.state === "completed") conflict("已完成任务不能覆盖原交付记录");
          if (data.state === "completed" && !data.completionEvidence.trim()) conflict("完成任务须填写实施或培训交付依据");
          if (Date.parse(task!.dueAt) < Date.parse(this.runtime.now()) && !data.delayReason.trim()) conflict("逾期任务须填写延期原因");
          await this.runtime.files(context, data.files, "cooperation", undefined, { scene: "portal_cooperation", id }); Object.assign(task!, { state: data.state, completionEvidence: data.completionEvidence, files: data.files, delayReason: data.delayReason, updatedAt: this.runtime.now() }); break;
        }
        case "feedback":
          if (!["agreement", "implementing", "completed"].includes(value.state)) conflict("实施开始后可登记合作反馈");
          value.feedback.push({ id: randomUUID(), authorId: context.access.userId, text: data.text, createdAt: this.runtime.now(), reply: null, resolved: false }); break;
        case "reply": {
          const feedback = value.feedback.find(f => f.id === data.feedbackId); if (!feedback) conflict("反馈不存在");
          feedback!.reply = data.reply; feedback!.resolved = data.resolved; break;
        }
        case "complete":
          if (value.state !== "implementing" || !value.tasks.length || value.tasks.some(t => t.state !== "completed") || value.feedback.some(f => !f.resolved)) conflict("实施任务和未解决反馈完成后才能结案");
          value.state = "completed"; break;
        case "reopen":
          if (value.state !== "completed" || value.agreement?.state !== "signed") conflict("只能重开有正式协议的已完成实施");
          value.state = "implementing"; break;
        case "withdraw":
          if (value.agreement?.state === "signed" || value.state === "implementing") conflict("已有正式协议不能用撤回申请解除合作责任");
          value.state = "withdrawn"; break;
      }
      value.entries.push({ revision: value.revision, actorId: context.access.userId, audience: client ? "client" : "operator", action: data.action, note: data.note, occurredAt: this.runtime.now() });
      await context.store.portal.save(PortalCooperation.parse(value), previous.revision); await this.emit(context, data.operationId, value);
      return this.runtime.receipt(context, data.operationId, `cooperation_${data.action}`, [value]);
    });
  }
}
