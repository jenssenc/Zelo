/** 普通办理人读取内部源签发依据；复用原企业连接范围及公共服务租约，不转换服务owner或公开原actor/fingerprint。
 * 每次读取私有保存原依据，避免并发串用；不定义工单材料、关闭规则或业务执行。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import { createEnterpriseScopedCarrierWebhookManagement, type CarrierWebhookConnectionScopeSource } from "../carrier-webhook-management/enterprise-scope";
import type { CarrierWebhookManagementOptions } from "../carrier-webhook-management/ports";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "../carrier-webhook-results/contracts";
import type { CarrierWebhookResultOptions } from "../carrier-webhook-results/ports";
import { createCarrierWebhookSourceReceiptReader, type CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";

export interface CarrierWebhookOperatorSourceReceiptOptions<Native extends CarrierSourceNative>
  extends Omit<CarrierWebhookManagementOptions<Native>, "results"> {
  source: CarrierWebhookResultOptions<Native>;
  connectionScopes: CarrierWebhookConnectionScopeSource<Native>;
}
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookOperatorSourceReceiptReader<Native extends CarrierSourceNative>(options: CarrierWebhookOperatorSourceReceiptOptions<Native>) {
  const source = options.source, originalSource = createCarrierWebhookSourceReceiptReader(source);
  const readSource = originalSource.readIn.bind(originalSource), current = options.principals.current.bind(options.principals);
  return { async readIn(native: Native, input: unknown): Promise<CarrierWebhookSourceReceiptEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "普通原签发依据只参加同一Native事务");
    const request = CarrierWebhookManagementRequest.parse(input), query = CarrierWebhookResultRequest.parse({ deliveryId: request.deliveryId,
      eventId: request.eventId, connectionId: request.connectionId, targetVersion: request.targetVersion, contractId: request.contractId, fields: request.fields });
    const queryHash = snapshot(query), queryMethod = native.$queryRaw, executeMethod = native.$executeRaw;
    const frame = () => ({ input, request, principal: current(), identity: getRequestIdentity() }), fixed = snapshot(frame());
    let evidence: CarrierWebhookSourceReceiptEvidence | undefined, evidenceHash: string | undefined;
    let publicResult: CarrierWebhookOriginalResult | undefined, publicHash: string | undefined, reads = 0;
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== queryMethod || native.$executeRaw !== executeMethod
        || options.source !== source || snapshot(frame()) !== fixed) return fail("denied", "普通原签发依据的主体、调用或Native变化");
      if (evidenceHash !== undefined && snapshot(evidence) !== evidenceHash || publicHash !== undefined && snapshot(publicResult) !== publicHash)
        return fail("revision_conflict", "原签发依据在末次授权复核期间变化");
    };
    assert();
    const results: CarrierWebhookManagementOptions<Native>["results"] = {
      async readIn(tx, lease, incoming) {
        assert();
        if (tx !== native || snapshot(CarrierWebhookResultRequest.parse(incoming)) !== queryHash || ++reads !== 1)
          return fail("denied", "原签发依据必须绑定本次唯一原查询及公共租约");
        evidence = await readSource(tx, lease, incoming);
        assert();
        evidenceHash = snapshot(evidence);
        if (evidence.availability === "available") {
          if (evidence.original.source.object.id !== request.commissionId || evidence.receipt.records.length !== 1
            || evidence.receipt.records[0].kind !== "commission" || evidence.receipt.records[0].id !== request.commissionId)
            return fail("denied", "源签发收据不属于当前人类获权委托");
          publicResult = CarrierWebhookOriginalResult.parse(evidence.original);
        } else {
          const decoded = CarrierWebhookOriginalResult.safeParse(evidence);
          // 原公共结果合同不追加内部诊断码；真实细节仍保留在本次内部依据中。
          publicResult = decoded.success ? decoded.data : CarrierWebhookOriginalResult.parse({ availability: "pending_authority",
            requested: evidence.requested, reason: "source_evidence_unavailable" });
        }
        publicHash = snapshot(publicResult); assert(); return publicResult;
      }
    };
    // 冻结管理参加者本身按调用创建只读围栏；同样以私有桥接闭包保存依据，不设共享lastResult/ALS或新业务实例。
    const result = await createEnterpriseScopedCarrierWebhookManagement({ ...options, results }).readIn(native, input);
    assert();
    if (evidence === undefined) {
      if (result.availability === "available") return fail("state_conflict", "没有实际读取原签发依据，不能返回可用");
      return result;
    }
    if (reads !== 1 || publicHash === undefined || snapshot(result) !== publicHash)
      return fail("revision_conflict", "原普通读取结果与本次源签发依据不一致");
    // 此时冻结管理参加者已复核原人类、当前/历史连接企业与公共租约；内部原办理人仍不替换成当前人。
    return evidence;
  } };
}
