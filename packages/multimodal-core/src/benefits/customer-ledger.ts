/** 本人流水参加原只读企业事务；只读原ledger/grant，不新建余额、到期流水或操作收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import { authorizeBenefitCustomer } from "./context";
import { BenefitsQuery, PointsGrantSchema, PointsLedgerPage, type PointsGrant } from "./contracts";
import type { BenefitsAccess, BenefitsExecution, BenefitsStore } from "./ports";
import { CustomerPointsLedgerPage, CustomerPointsLedgerQuery } from "./customer-ledger-contracts";
const denied = (): never => { throw new MultimodalError("denied", "当前身份不能读取该客户成员的积分流水"); };
const sourceKinds = { earn: "suggestion", exchange: "coupon", expire: "grant", revoke: "reward" } as const;
export class CustomerBenefitsLedgerService {
  constructor(private readonly execution: BenefitsExecution, private readonly clock: () => Date = () => new Date()) {}
  /** 同Native消费者须保留原principal/access；query不接收用户或客户范围覆盖。 */
  async pageIn(principal: CorePrincipal, store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, customerId: string, input: unknown) {
    Id.parse(enterpriseId); Id.parse(customerId); const query = CustomerPointsLedgerQuery.parse(input);
    const authorize = async () => {
      if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) return denied();
      const enterprise = await store.find(enterpriseId);
      if (!enterprise || enterprise.tenantId !== access.tenantId) return denied();
      await authorizeBenefitCustomer({ store, access, enterprise }, customerId, false);
    };
    await authorize();
    // 原SQL同时按企业、客户和当前用户筛选，再计算分页总数；不在取页后过滤其他成员。
    const page = PointsLedgerPage.parse(await store.benefits.ledger(enterpriseId, BenefitsQuery.parse({ ...query, customerId }), access.userId));
    if (page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset)))
      throw new MultimodalError("state_conflict", "本人积分流水分页与原总数不一致");
    const grants = new Map<string, PointsGrant>(), rows: CustomerPointsLedgerPage["rows"] = [], now = this.clock().getTime();
    for (const entry of page.rows) {
      if (entry.tenantId !== access.tenantId || entry.enterpriseId !== enterpriseId || entry.customerId !== customerId || entry.userId !== access.userId) return denied();
      let grant = grants.get(entry.grantId);
      if (!grant) {
        const raw = await store.benefits.grant(enterpriseId, entry.grantId);
        if (!raw) throw new MultimodalError("state_conflict", "原积分批次及奖励依据缺失，不能补造流水来源");
        grant = PointsGrantSchema.parse(raw);
        if (grant.id !== entry.grantId || grant.tenantId !== access.tenantId || grant.enterpriseId !== enterpriseId
          || grant.customerId !== customerId || grant.userId !== access.userId || grant.rule.id !== grant.ruleId
          || grant.rule.tenantId !== access.tenantId || grant.rule.enterpriseId !== enterpriseId) return denied();
        grants.set(grant.id, grant);
      }
      const expired = grant.validUntil !== null && Date.parse(grant.validUntil) <= now;
      rows.push({ id: entry.id, grantId: entry.grantId, kind: entry.kind, points: entry.points, grantAvailableAfter: entry.availableAfter,
        occurredAt: entry.createdAt, sourceVersion: requestFingerprint(entry), source: { kind: sourceKinds[entry.kind], id: entry.sourceId },
        rule: { id: grant.ruleId, name: grant.rule.name, version: grant.rule.version },
        currentGrant: { revision: grant.revision, state: grant.state, available: grant.available, usablePoints: grant.state === "active" && !expired ? grant.available : "0",
          spent: grant.spent, expired: grant.expired, revoked: grant.revoked, recoverable: grant.recoverable, validUntil: grant.validUntil,
          expiryAwaitingRecord: grant.state === "active" && expired, sourceUpdatedAt: grant.updatedAt } });
    }
    await authorize();
    return CustomerPointsLedgerPage.parse({ enterpriseId, customerId, userId: access.userId, rows, total: page.total });
  }
  page(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    return this.execution.run({ principal, permission: "benefits:self", purpose: "business" },
      (store, access) => this.pageIn(principal, store, access, enterpriseId, customerId, input));
  }
}
