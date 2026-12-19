/** 当前账号资格、原销售关系或真实受托段的交集；不把负责人转成operator，也不以项目协调权代合同。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { CarrierConnection, CarrierDomainScope } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { assertConnectionScope } from "../carrier-sources/objects";
import type { createCarrierSources } from "../carrier-sources/source";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CommissionSchema, type Commission } from "../../transport-plans/contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import { WaybillRecordKind, type Waybill } from "../../waybills/contracts";
import { LogisticsAnchor, type LogisticsKind } from "./contracts";
import { logisticsRepositoriesIn, type CarrierLogisticsOptions } from "./ports";
import { waybillResultRelationsIn, waybillResultEvidenceIn, type WaybillResultKind, type WaybillResultEvidence, type SourceRecord } from "./records";
export type LogisticsWaybillResultAccess = WaybillResultEvidence | { status: "denied" };
export function createLogisticsAuthority<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, base: ReturnType<typeof createCarrierSources<Native>>) {
  const anchorIn = async (context: CarrierContext<Native>, connection: CarrierConnection, input: LogisticsAnchor) => {
    const anchor = LogisticsAnchor.parse(input), source = await logisticsRepositoriesIn(options, context);
    let commission: Commission | null = null;
    if (anchor.kind === "commission") {
      const raw = await source.plans.get("commission", anchor.id);
      if (!raw) return fail("not_found", "原受托段不存在或不可见");
      commission = CommissionSchema.parse(raw);
      if (commission.tenantId !== context.tenantId || commission.revision !== anchor.revision || !commission.issuedAt || commission.state === "draft"
        || commission.arrangement !== "delegated" || commission.supplierEnterpriseId !== connection.enterpriseId
        || commission.supplier?.linkedEnterpriseId !== connection.enterpriseId) return fail("denied", "当前连接没有此真实受托段");
      const saved = await source.plans.version("commission", commission.id, commission.revision);
      if (!saved || requestFingerprint(saved) !== requestFingerprint(commission)) return fail("state_conflict", "原受托段准确版本缺失");
    }
    const facts = await base.objects.orderIn(context, commission?.enterpriseId ?? connection.enterpriseId, commission?.orderId ?? anchor.id,
      anchor.kind === "sale" ? anchor.revision : undefined);
    if (facts.order.kind !== "transport" && !facts.order.projectScope) return fail("denied", "原合同没有运输执行范围");
    if (commission && (Boolean(commission.projectScope) !== Boolean(facts.order.projectScope)
      || commission.projectScope && (commission.projectScope.projectId !== facts.order.projectScope?.projectId || commission.projectScope.scopeId !== facts.order.projectScope?.scopeId)))
      return fail("state_conflict", "原委托与合同项目范围不符");
    // 受托方不获得卖方的内部客户目录身份；只能沿本合同/项目或本企业范围读取该段。
    const scope: CarrierDomainScope = { ...facts.scope, enterpriseId: connection.enterpriseId, customerId: commission ? null : facts.scope.customerId,
      source: { type: commission ? "commission" : "order", id: anchor.id, revision: anchor.revision } };
    assertConnectionScope(connection, scope);
    return { ...facts, source, scope, anchor, commission };
  };
  type Facts = Awaited<ReturnType<typeof anchorIn>>;
  const billAllowed = async (facts: Facts, bill: Waybill): Promise<boolean> => {
    if (bill.tenantId !== facts.order.tenantId || bill.orderId !== facts.order.id || bill.enterpriseId !== facts.order.enterpriseId
      || facts.commission && (bill.operatorEnterpriseId !== facts.scope.enterpriseId || bill.commissionId !== facts.commission.id)) return false;
    const commission = bill.commissionId ? facts.commission ?? await facts.source.plans.get("commission", bill.commissionId) : null;
    if (bill.commissionId) {
      if (!commission || commission.tenantId !== bill.tenantId || commission.orderId !== bill.orderId || commission.enterpriseId !== bill.enterpriseId
        || commission.id !== bill.commissionId || commission.version !== bill.commissionVersion || !commission.issuedAt || commission.state === "draft"
        || commission.planId !== bill.planId || commission.segmentId !== bill.segmentId
        || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== bill.operatorEnterpriseId) return false;
      const saved = await facts.source.plans.version("commission", commission.id, commission.revision);
      if (!saved || requestFingerprint(saved) !== requestFingerprint(commission)) return fail("state_conflict", "原运单委托准确版本缺失");
    }
    if (facts.order.projectScope) {
      const ref = bill.projectExecution, scope = facts.order.projectScope;
      if (!ref || ref.projectId !== scope.projectId || ref.orderId !== bill.orderId || ref.planId !== bill.planId || ref.flowId !== bill.flowId
        || (ref.basis.kind === "commission" ? ref.basis.id !== commission?.id || ref.basis.version !== commission.version
          : commission !== null || bill.operatorEnterpriseId !== facts.order.enterpriseId)) return false;
      if (commission && (!commission.projectScope || commission.projectScope.projectId !== scope.projectId || commission.projectScope.scopeId !== scope.scopeId
        || commission.projectScope.configurationRevision !== scope.configurationRevision || commission.projectScope.scopeRevision !== scope.scopeRevision)) return false;
      const plan = await facts.source.plans.projects.get("plan", bill.planId), flow = plan?.flows.find(value => value.id === bill.flowId);
      if (!plan || plan.tenantId !== bill.tenantId || plan.projectId !== scope.projectId || plan.version !== ref.planVersion
        || !["confirmed", "superseded"].includes(plan.state) || flow?.segmentId !== bill.segmentId || !contractFlowIds(plan, bill.orderId).includes(bill.flowId)) return false;
      const saved = await facts.source.plans.projects.version("plan", plan.id, plan.revision);
      if (!saved || requestFingerprint(saved) !== requestFingerprint(plan)) return fail("state_conflict", "原项目计划准确版本缺失");
    } else {
      if (!commission || commission.projectScope || bill.projectExecution) return false;
      const plan = await facts.source.plans.get("plan", bill.planId);
      if (!plan || plan.tenantId !== bill.tenantId || plan.enterpriseId !== bill.enterpriseId || plan.orderId !== bill.orderId
        || !["confirmed", "superseded"].includes(plan.state) || !plan.flows.some(flow => flow.id === bill.flowId && flow.segmentId === bill.segmentId)) return false;
      const saved = await facts.source.plans.version("plan", plan.id, plan.revision);
      if (!saved || requestFingerprint(saved) !== requestFingerprint(plan)) return fail("state_conflict", "原合同计划准确版本缺失");
    }
    return true;
  };
  const recordAllowedIn = async (facts: Facts, source: SourceRecord): Promise<boolean> => {
    const { record } = source, value = record.value;
    if (value.tenantId !== facts.order.tenantId) return fail("denied", "原记录租户不符");
    if (source.family === "plans") {
      const r = source.record;
      if (r.value.orderId !== facts.order.id || r.value.enterpriseId !== facts.order.enterpriseId) return false;
      if (!facts.commission) return true;
      if (r.kind === "commission") return r.value.id === facts.commission.id && r.value.supplierEnterpriseId === facts.scope.enterpriseId && r.value.state !== "draft";
      if (r.kind === "plan") return r.value.id === facts.commission.planId && r.value.state !== "draft" && r.value.segments.some(segment => segment.id === facts.commission!.segmentId);
      if (r.kind === "position" && r.value.location.kind === "waybill") {
        const bill = await facts.source.waybills.get("waybill", r.value.location.waybillId); return Boolean(bill && await billAllowed(facts, bill));
      }
      if (r.kind === "movement" && r.value.source.kind === "waybill") {
        const bill = await facts.source.waybills.version("waybill", r.value.source.id, r.value.source.revision); return Boolean(bill && await billAllowed(facts, bill));
      }
      return false;
    }
    if (source.family === "project_plans") {
      const r = source.record;
      if (r.value.projectId !== facts.scope.projectId) return false;
      if (r.kind === "plan") return contractFlowIds(r.value, facts.order.id).length > 0 && (!facts.commission || r.value.id === facts.commission.planId && r.value.state !== "draft");
      if (!("contractId" in r.value) || r.value.contractId !== facts.order.id) return false;
      if (!facts.commission) return true;
      if (r.kind === "position" && r.value.location.kind === "waybill") {
        const bill = await facts.source.waybills.get("waybill", r.value.location.waybillId); return Boolean(bill && await billAllowed(facts, bill));
      }
      if (r.kind === "movement" && r.value.source.kind === "waybill") {
        const bill = await facts.source.waybills.version("waybill", r.value.source.id, r.value.source.revision); return Boolean(bill && await billAllowed(facts, bill));
      }
      return false;
    }
    if (source.family === "waybills") {
      if (source.record.kind === "waybill") return billAllowed(facts, source.record.value);
      const related = await waybillResultRelationsIn(facts.source, source.record, facts);
      // 无原历史运单时须有同次anchorIn的原父范围证明，空成员集合不授予读权。
      if (!related || related.historical.length === 0 && related.parent?.scopeBound !== true) return false;
      for (const bill of [...related.historical, ...related.current]) if (!await billAllowed(facts, bill)) return false;
      if (source.record.kind === "booking" && source.record.value.requesterUserId !== facts.order.customerUserId) return false;
      if (source.record.kind === "trip") {
        const trip = source.record.value;
        if (related.historical.some(bill => bill.mode !== trip.assignment.mode)) return false;
      }
      return true;
    }
    if (source.family === "handovers") {
      const r = source.record;
      if (!["handover", "stay", "task"].includes(r.kind)) return false;
      const transfer = "projectTransfer" in r.value ? r.value.projectTransfer : undefined;
      if (r.value.orderId !== facts.order.id && transfer?.receiver.orderId !== facts.order.id) return false;
      if (r.value.state === "draft" && r.value.operatorEnterpriseId !== facts.scope.enterpriseId) return false;
      if (!facts.commission) return r.value.enterpriseId === facts.order.enterpriseId || transfer?.receiver.orderId === facts.order.id && transfer.receiverEnterpriseId === facts.scope.enterpriseId;
      const receiver = "receiverCommissionId" in r.value ? r.value.receiverCommissionId
        : r.kind === "task" ? (await facts.source.handovers.get("stay", r.value.stayId))?.receiverCommissionId : null;
      if (receiver === facts.commission.id && r.value.operatorEnterpriseId === facts.scope.enterpriseId) return true;
      if (r.kind === "task") return false;
      if ("waybillId" in r.value) { const bill = await facts.source.waybills.get("waybill", r.value.waybillId); return Boolean(bill && await billAllowed(facts, bill)); }
      return false;
    }
    if (source.record.kind === "binding") {
      const r = source.record.value;
      return r.orderId === facts.order.id && r.enterpriseId === facts.order.enterpriseId && (!facts.commission || r.commissionId === facts.commission.id && r.operatorEnterpriseId === facts.scope.enterpriseId);
    }
    // 轨迹由tracking.ts按原保管/装拆区间单独证明，不能因为本企业有箱就释放所有轨迹。
    return false;
  };
  const authority = { anchorIn, billAllowed, recordAllowedIn, async memberIn(context: CarrierContext<Native>, enterpriseId: string, userId: string,
    kind: LogisticsKind | SourceRecord["record"]["kind"], family?: SourceRecord["family"]) {
    await base.identity.memberIn(context, enterpriseId, userId, "carrier-integrations:read");
    // 旧原操作读取器只传kind，document也可能是计划单证；它已先核family权限，保留两域原读权。
    if (kind === "document" && !family) {
      try { await base.identity.memberIn(context, enterpriseId, userId, "waybills:read"); }
      catch (error) {
        if (!(error instanceof MultimodalError) || error.code !== "denied") throw error;
        await base.identity.memberIn(context, enterpriseId, userId, "plans:read");
      }
      return;
    }
    await base.identity.memberIn(context, enterpriseId, userId, family === "waybills" || ["trip", "waybill", "capacity", "booking"].includes(kind)
      ? "waybills:read" : ["handover", "stay", "task", "binding", "tracking"].includes(kind) ? "handovers:read" : "plans:read");
  } };
  return { ...authority,
    /** 内部只读参加者；available只证明原版本可读，关闭仍须原交换、完整结果及当前对象核对。 */
    async readWaybillResultIn(context: CarrierContext<Native>, connection: CarrierConnection, userId: string,
      input: { anchor: LogisticsAnchor; kind: WaybillResultKind; id: string; revision: number }): Promise<LogisticsWaybillResultAccess> {
      const kind = WaybillRecordKind.parse(input.kind);
      if (kind === "waybill") return fail("denied", "此参加者只核趟次、容量、预订及承运单证原结果");
      const facts = await anchorIn(context, connection, input.anchor);
      await authority.memberIn(context, connection.enterpriseId, userId, kind, "waybills");
      const original = await waybillResultEvidenceIn(facts.source, { kind, id: input.id, revision: input.revision }, facts);
      const result: LogisticsWaybillResultAccess = original.status === "pending_authority" ? original
        : await recordAllowedIn(facts, original.record) ? original : { status: "denied" };
      await anchorIn(context, connection, input.anchor);
      await authority.memberIn(context, connection.enterpriseId, userId, kind, "waybills");
      // 释放前核当前历史起点；原版本的更新时间不能被本次读取或交换时间替代。
      if (result.status === "available" && connection.historyFrom && Date.parse(result.record.record.value.updatedAt) < Date.parse(connection.historyFrom)) return { status: "denied" };
      return result;
    } };
}
export type LogisticsAuthority<Native extends CarrierSourceNative> = ReturnType<typeof createLogisticsAuthority<Native>>;
export type LogisticsFacts<Native extends CarrierSourceNative> = Awaited<ReturnType<LogisticsAuthority<Native>["anchorIn"]>>;
