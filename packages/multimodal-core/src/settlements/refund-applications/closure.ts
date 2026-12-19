/** 客服关闭只观察原退款申请及原退款状态；同一Native复权，不确认到账、不释放占额、不复制资金账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { BusinessReference, RefundSchema, SettlementId, type Refund } from "../contracts";
import type { SettlementAccess, SettlementSources } from "../ports";
import { RefundApplication } from "./contracts";
import { assertRefundApplication } from "./postgres";
import type { RefundApplicationStore } from "./ports";

export const RefundClosureScope = z.object({ enterpriseId: SettlementId, customerId: SettlementId, business: BusinessReference }).strict();
export type RefundClosureScope = z.infer<typeof RefundClosureScope>;
export interface RefundClosureContext {
  principal: CorePrincipal; store: RefundApplicationStore;
  access: SettlementAccess & { communicationPermissions?: readonly string[] };
}
export interface RefundClosureCandidate { kind: "refund" | "refund_application"; id: string }
export interface RefundClosureFacts {
  complete: boolean; refundPending: boolean | null;
  reasons: Array<{ code: "draft" | "awaiting_review" | "returned" | "approved_unexecuted" | "unknown" | "failed_unresolved" | "application_unresolved" | "source_unavailable";
    reference: { kind: "refund" | "refund_application"; id: string; revision: number } | null }>;
  reasonsTruncated: boolean; sourceFingerprint: string; sourceUpdatedAt: string | null;
}
const denied = (): never => { throw new MultimodalError("denied", "当前原客户或业务权威不允许读取退款关闭依据"); };
const sameBusiness = (a: BusinessReference | null, b: BusinessReference) => a?.kind === b.kind && a.id === b.id;
const intent = (value: Refund) => requestFingerprint({ movementId: value.movementId, accountId: value.accountId, allocations: value.allocations,
  unallocatedAmount: value.unallocatedAmount, amount: value.amount, changeSourceId: value.changeSourceId, reason: value.reason });

export class RefundApplicationClosureReader {
  constructor(private readonly sources: Pick<SettlementSources, "business" | "customerBusiness">) {}
  /** 调用者必须传原客服事务store/access/principal；不另起事务、不把客服身份伪装成客户。 */
  async observeIn(context: RefundClosureContext, input: unknown): Promise<RefundClosureFacts> {
    const scope = RefundClosureScope.parse(input), { store, access, principal } = context;
    const authorize = async () => {
      if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience)
        || !access.communicationPermissions?.includes("support:read")) return denied();
      const enterprise = await store.find(scope.enterpriseId), customer = await store.directory.party(scope.enterpriseId, scope.customerId);
      if (!enterprise || enterprise.tenantId !== access.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted") return denied();
      if (principal.audience === "client") {
        if (!(await store.directory.customerMembers(scope.enterpriseId, scope.customerId)).some(member => member.active && member.userId === access.userId)) return denied();
        const fact = await this.sources.customerBusiness(store, access, scope.enterpriseId, scope.customerId, scope.business);
        if (!fact || fact.tenantId !== access.tenantId || fact.enterpriseId !== scope.enterpriseId || fact.customerId !== scope.customerId
          || fact.userId !== access.userId || !sameBusiness(fact.business, scope.business)) return denied();
      } else {
        const fact = await this.sources.business(store, access, scope.enterpriseId, scope.business, { counterpartyId: scope.customerId, direction: "receivable" });
        if (!fact || fact.tenantId !== access.tenantId || fact.enterpriseId !== scope.enterpriseId || fact.counterpartyId !== scope.customerId
          || fact.direction !== "receivable" || !sameBusiness(fact.business, scope.business)) return denied();
      }
    };
    await authorize();
    const reasons: RefundClosureFacts["reasons"] = [], fingerprints: unknown[] = [], times: string[] = [];
    const seen = new Set<string>(); let complete = true, pending = false, reasonsTruncated = false, total: number | undefined;
    const add = (code: RefundClosureFacts["reasons"][number]["code"], reference: RefundClosureFacts["reasons"][number]["reference"], unknown = false) => {
      if (unknown) complete = false; else pending = true;
      if (reasons.length < 50) reasons.push({ code, reference }); else reasonsTruncated = true;
    };
    const relevant = async (refund: Refund): Promise<boolean | null> => {
      if (refund.tenantId !== access.tenantId || refund.enterpriseId !== scope.enterpriseId) return denied();
      const movement = await store.settlements.movement(scope.enterpriseId, refund.movementId);
      if (!movement || movement.tenantId !== access.tenantId || movement.enterpriseId !== scope.enterpriseId) return null;
      if (movement.kind !== "receipt" || movement.counterpartyId !== scope.customerId) return false;
      let matches = sameBusiness(movement.business, scope.business) && refund.unallocatedAmount !== "0.00";
      for (const item of refund.allocations) {
        const allocation = await store.settlements.allocation(scope.enterpriseId, item.allocationId);
        const charge = allocation && await store.settlements.charge(scope.enterpriseId, allocation.chargeId);
        if (!allocation || allocation.tenantId !== access.tenantId || allocation.enterpriseId !== scope.enterpriseId || allocation.movementId !== movement.id
          || !charge || charge.tenantId !== access.tenantId || charge.enterpriseId !== scope.enterpriseId) return null;
        if (charge.direction === "receivable" && charge.counterpartyId === scope.customerId && sameBusiness(charge.business, scope.business)) matches = true;
      }
      return matches;
    };
    const refundReason = (value: Refund) => ({ draft: "draft", reserved: "approved_unexecuted", unknown: "unknown", failed: "failed_unresolved" } as const)[value.state as "draft" | "reserved" | "unknown" | "failed"];
    const completed = (value: Refund) => value.state === "succeeded" && Boolean(value.resultReference && value.resultEvidence && value.resultAt && value.resultBy)
      || value.state === "cancelled" && Boolean(value.evidence);
    for (let offset = 0; ; offset += 100) {
      const page = await store.refundApplications.closureCandidates(scope, offset, 100);
      if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && total !== page.total
        || page.rows.length !== Math.min(100, Math.max(0, page.total - offset))) throw new MultimodalError("state_conflict", "退款关闭来源分页或计数不一致");
      total = page.total;
      for (const candidate of page.rows) {
        const key = `${candidate.kind}:${candidate.id}`; if (seen.has(key)) throw new MultimodalError("state_conflict", "退款关闭来源重复"); seen.add(key);
        if (candidate.kind === "refund") {
          const raw = await store.settlements.refund(scope.enterpriseId, candidate.id);
          if (!raw) { add("source_unavailable", null, true); continue; }
          const value = RefundSchema.parse(raw), related = await relevant(value);
          if (related === null) { add("source_unavailable", null, true); continue; } if (!related) continue;
          const reference = { kind: candidate.kind, id: value.id, revision: value.revision };
          fingerprints.push([key, value]); times.push(value.updatedAt);
          const code = refundReason(value); if (code) add(code, reference); else if (!completed(value)) add("source_unavailable", reference, true);
        } else {
          const raw = await store.refundApplications.get(scope.enterpriseId, candidate.id);
          if (!raw) { add("source_unavailable", null, true); continue; }
          const value = RefundApplication.parse(raw); assertRefundApplication(value);
          if (value.tenantId !== access.tenantId || value.enterpriseId !== scope.enterpriseId || value.customerId !== null && value.customerId !== scope.customerId) return denied();
          const related = await relevant(value.draft);
          if (related === null) { add("source_unavailable", null, true); continue; } if (!related) continue;
          const reference = { kind: candidate.kind, id: value.id, revision: value.revision }, rawRefund = await store.settlements.refund(scope.enterpriseId, value.refundId);
          fingerprints.push([key, value]); times.push(value.updatedAt);
          if (!rawRefund) { add("source_unavailable", reference, true); continue; }
          const current = RefundSchema.parse(rawRefund), currentRelated = await relevant(current);
          if (currentRelated === null) { add("source_unavailable", reference, true); continue; }
          fingerprints.push(["current-refund", current]); times.push(current.updatedAt);
          // 原申请未结束时，后来改了退款草稿不能使旧业务的处理意图消失。
          if (!currentRelated || intent(value.draft) !== intent(current)) {
            if (value.state !== "withdrawn") add("application_unresolved", reference); continue;
          }
          if (value.state === "withdrawn" && ["draft", "cancelled"].includes(current.state)) continue;
          if (value.state === "submitted") add("awaiting_review", reference);
          else if (value.state === "returned") add("returned", reference);
          else if (!completed(current)) add(refundReason(current) ?? "application_unresolved", reference);
        }
      }
      if (offset + page.rows.length >= total) break;
    }
    await authorize();
    return { complete, refundPending: pending ? true : complete ? false : null, reasons, reasonsTruncated,
      sourceFingerprint: requestFingerprint({ scope, candidates: [...seen], complete, pending, sources: fingerprints }), sourceUpdatedAt: complete && times.length ? times.sort().at(-1)! : null };
  }
}
