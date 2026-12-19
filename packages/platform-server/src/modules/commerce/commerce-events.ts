/** 经营事实通过原业务Native交给唯一自动化账。只投影原账/期限，通知失败不回写付款或重开权益。 */
import { ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { registerPlatformEvents, type PlatformEventEnvelope, type PlatformEventContribution } from "@rental-os/core-contracts/platform-events";
import type { AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { PlatformServiceIdentityAuthority, PlatformServiceOperationScope, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { hasEffectivePermission } from "../../permission-match";
import { PlatformIdentityRepository } from "../platform/platform-identity.repository";
import type { AutomationPlatformParticipants } from "../automation/runtime";
import type { AutomationEventHandoff } from "../automation/events";
import { projectSubscriptionState } from "../subscription/subscription-state";
import type { CommerceDatabase, CommerceSql, CommerceTransaction } from "./commerce-store";

const types = {
  "commerce.onboarding.completed": ["onboarding", "租户试用已开通"],
  "commerce.invoice.created": ["invoice", "商业账单已建立"],
  "commerce.payment.confirmed": ["payment", "商业付款已确认"],
  "commerce.refund.confirmed": ["refund", "商业退款已确认"],
  "commerce.subscription.changed": ["subscription", "商业订阅已办理"],
  "commerce.term.expiring": ["term", "商业期间将在三天后到期"],
  "commerce.term.expired": ["term", "商业期间已到期"]
} as const;
export type CommerceEventType = keyof typeof types;
const fields = [{ id: "planVersionId", type: "text" as const, required: true, nullable: true, maxLength: 191 },
  { id: "amountMinor", type: "text" as const, required: true, nullable: true, maxLength: 16 },
  { id: "currency", type: "text" as const, required: true, nullable: true, choices: ["USD", null] },
  { id: "periodEnd", type: "text" as const, required: true, nullable: true, maxLength: 24 }];
export const COMMERCE_EVENT_CONTRIBUTION: PlatformEventContribution = {
  source: "commerce", implementationVersion: "1.0.0", events: Object.entries(types).map(([type, [objectType, title]]) => ({
    type, objectType, title, version: 1, fields, readPermissions: ["rental-os:subscription:view"], ordering: "unordered"
  }))
};
type Fact = { at: Date; planVersionId: string | null; amountMinor: string | null; currency: "USD" | null; periodEnd: string | null };
const knownType = (type: string): type is CommerceEventType => Object.hasOwn(types, type);
const digest = (tenantId: string, type: CommerceEventType, id: string) => `commerce:${requestFingerprint({ tenantId, type, id })}`;

export class CommerceEvents {
  private handoff?: Pick<AutomationEventHandoff<CommerceTransaction>, "append">;
  private readonly identities: PlatformIdentityRepository;
  constructor(database: CommerceDatabase, readonly enabled = false) { this.identities = new PlatformIdentityRepository(database); }
  /** 仅启动时由同根正式automation工厂连接一次；未接好不能静默漏发已选能力的经营事实。 */
  attach(handoff: Pick<AutomationEventHandoff<CommerceTransaction>, "append">) {
    if (!this.enabled || this.handoff || !handoff || typeof handoff.append !== "function") throw new Error("commerce_event_handoff_registration_invalid");
    this.handoff = Object.freeze({ append: handoff.append.bind(handoff) });
  }
  private async fact(tx: CommerceSql, tenantId: string, type: CommerceEventType, id: string): Promise<Fact> {
    let fact: Fact | undefined;
    if (type === "commerce.invoice.created") {
      const rows = await tx.$queryRaw<Array<{ createdAt: Date; planVersionId: string | null; amountMinor: bigint; currency: string }>>`
        SELECT "createdAt", "planVersionId", "amountMinor", "currency" FROM commerce_invoices WHERE "tenantId" = ${tenantId} AND "id" = ${id}`;
      if (rows.length === 1 && rows[0].currency === "USD") fact = { at: rows[0].createdAt, planVersionId: rows[0].planVersionId,
        amountMinor: String(rows[0].amountMinor), currency: "USD", periodEnd: null };
    } else if (type === "commerce.payment.confirmed") {
      const rows = await tx.$queryRaw<Array<{ confirmedAt: Date | null; amountMinor: bigint; currency: string; planVersionId: string | null }>>`
        SELECT p."confirmedAt", p."amountMinor", p."currency", i."planVersionId" FROM commerce_payments p
        JOIN commerce_invoices i ON i."tenantId" = p."tenantId" AND i."id" = p."invoiceId"
        WHERE p."tenantId" = ${tenantId} AND p."id" = ${id} AND p."state" = 'succeeded'`;
      if (rows.length === 1 && rows[0].confirmedAt && rows[0].currency === "USD") fact = { at: rows[0].confirmedAt,
        planVersionId: rows[0].planVersionId, amountMinor: String(rows[0].amountMinor), currency: "USD", periodEnd: null };
    } else if (type === "commerce.refund.confirmed") {
      const rows = await tx.$queryRaw<Array<{ confirmedAt: Date | null; amountMinor: bigint; currency: string; planVersionId: string | null }>>`
        SELECT r."confirmedAt", r."amountMinor", r."currency", i."planVersionId" FROM commerce_refunds r
        JOIN commerce_payments p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId"
        JOIN commerce_invoices i ON i."tenantId" = p."tenantId" AND i."id" = p."invoiceId"
        WHERE r."tenantId" = ${tenantId} AND r."id" = ${id} AND r."state" = 'succeeded'`;
      if (rows.length === 1 && rows[0].confirmedAt && rows[0].currency === "USD") fact = { at: rows[0].confirmedAt,
        planVersionId: rows[0].planVersionId, amountMinor: String(rows[0].amountMinor), currency: "USD", periodEnd: null };
    } else if (type === "commerce.onboarding.completed") {
      const rows = await tx.$queryRaw<Array<{ completedAt: Date | null; planVersionId: string }>>`
        SELECT "completedAt", "planVersionId" FROM commerce_onboardings WHERE "tenantId" = ${tenantId} AND "id" = ${id} AND "state" = 'completed'`;
      if (rows.length === 1 && rows[0].completedAt) fact = { at: rows[0].completedAt, planVersionId: rows[0].planVersionId,
        amountMinor: null, currency: null, periodEnd: null };
    } else if (type === "commerce.subscription.changed") {
      const rows = await tx.$queryRaw<Array<{ createdAt: Date; afterJson: unknown }>>`
        SELECT "createdAt", "afterJson" FROM subscription_events WHERE "tenantId" = ${tenantId} AND "id" = ${id}`;
      if (rows.length === 1) {
        const after = (typeof rows[0].afterJson === "string" ? JSON.parse(rows[0].afterJson) : rows[0].afterJson) as Record<string, unknown>;
        if (after && typeof after.commerceOperationId === "string" && typeof after.commercePlanVersionId === "string") fact = {
          at: rows[0].createdAt, planVersionId: after.commercePlanVersionId,
          amountMinor: typeof after.amountMinor === "string" ? after.amountMinor : null,
          currency: after.currency === "USD" ? "USD" : null, periodEnd: typeof after.endAt === "string" ? after.endAt : null
        };
      }
    } else {
      const rows = await tx.$queryRaw<Array<{ endAt: Date; commercePlanVersionId: string }>>`
        SELECT "endAt", "commercePlanVersionId" FROM tenant_subscription_segments WHERE "tenantId" = ${tenantId} AND "id" = ${id}
          AND "commercePlanVersionId" IS NOT NULL AND "endAt" IS NOT NULL`;
      if (rows.length === 1) fact = { at: new Date(rows[0].endAt.getTime() - (type === "commerce.term.expiring" ? 3 * 86400000 : 0)),
        planVersionId: rows[0].commercePlanVersionId, amountMinor: null, currency: null, periodEnd: rows[0].endAt.toISOString() };
    }
    if (!fact) throw new ForbiddenException("经营事件缺少原业务事实");
    return fact;
  }
  private async envelope(tx: CommerceSql, tenantId: string, type: CommerceEventType, id: string): Promise<PlatformEventEnvelope> {
    const { at, ...payload } = await this.fact(tx, tenantId, type, id), eventId = digest(tenantId, type, id);
    return { format: "zelo-platform-event-1", id: eventId, tenantId, source: "commerce", sourceVersion: "1.0.0", type, version: 1,
      object: { source: "commerce", tenantId, objectType: types[type][0], objectId: id, revision: requestFingerprint(payload), sequence: null },
      occurredAt: at.toISOString(), rootEventId: eventId, causeEventId: null, depth: 0, payload };
  }
  async append(tx: CommerceTransaction, tenantId: string, type: CommerceEventType, originalId: string) {
    if (!this.enabled) return;
    if (!this.handoff) throw new ServiceUnavailableException("经营事件同根交接未完成");
    const event = await this.envelope(tx, tenantId, type, originalId);
    await this.handoff.append(tx, event);
  }
  private allowed(user: SystemUserRow | undefined, tenantId: string) {
    if (!user || user.tenantId !== tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword
      || !hasEffectivePermission(user.permissions, "rental-os:subscription:view")) throw new ForbiddenException("经营事件读取权限不可用");
  }
  /** 服务仍是独立主体；这里只核原负责人的委托读权和经营事实，不签发身份或接管服务占用。 */
  serviceIdentityAuthority(): PlatformServiceIdentityAuthority<CommerceTransaction> {
    const scopeDefinition = (scope: Readonly<PlatformServiceOperationScope>) => {
      if (scope.kind !== "platform" || scope.source !== "commerce" || !knownType(scope.operation) || scope.version !== 1
        || scope.fields.some(id => !fields.some(field => field.id === id))) throw new ForbiddenException("经营服务事件范围不可用");
      return scope.operation as CommerceEventType;
    };
    return { source: "commerce", operations: Object.keys(types).map(id => ({ id, version: 1, fields: fields.map(field => field.id) })),
      assertGrant: async (tx, input) => {
        const type = scopeDefinition(input.scope);
        this.allowed(await this.identities.findUserByIdInPostgresTransaction(input.managerUserId, tx), input.tenantId);
        this.allowed(await this.identities.findUserByIdInPostgresTransaction(input.ownerUserId, tx), input.tenantId);
        if (input.scope.objects.mode === "selected") for (const id of input.scope.objects.ids) await this.fact(tx, input.tenantId, type, id);
        this.allowed(await this.identities.findUserByIdInPostgresTransaction(input.ownerUserId, tx), input.tenantId);
      },
      assertCurrent: async (tx, principal, scope, target) => {
        const type = scopeDefinition(scope);
        if (principal.kind !== "service" || principal.audience !== "service" || target.kind !== "platform"
          || target.source !== "commerce" || target.operation !== type || target.version !== 1 || !target.objectId
          || !["business", "original_receipt"].includes(target.purpose) || target.fields.some(id => !scope.fields.includes(id))
          || scope.objects.mode === "selected" && !scope.objects.ids.includes(target.objectId))
          throw new ForbiddenException("经营服务主体或对象范围不可用");
        this.allowed(await this.identities.findUserByIdInPostgresTransaction(principal.ownerUserId, tx), principal.tenantId);
        await this.fact(tx, principal.tenantId, type, target.objectId);
        this.allowed(await this.identities.findUserByIdInPostgresTransaction(principal.ownerUserId, tx), principal.tenantId);
      } };
  }
  /** 与人类eventFields共用同一原事实，明确接收ServicePrincipal，绝不伪装AutomationActor。 */
  async serviceEventFields(tx: CommerceTransaction, principal: ServicePrincipal, event: PlatformEventEnvelope): Promise<readonly string[]> {
    if (principal.kind !== "service" || principal.audience !== "service" || event.format !== "zelo-platform-event-1"
      || event.source !== "commerce" || event.tenantId !== principal.tenantId || !knownType(event.type))
      throw new ForbiddenException("经营服务事件主体或来源不可用");
    this.allowed(await this.identities.findUserByIdInPostgresTransaction(principal.ownerUserId, tx), principal.tenantId);
    if (requestFingerprint(event) !== requestFingerprint(await this.envelope(tx, event.tenantId, event.type, event.object.objectId)))
      throw new ForbiddenException("原经营事实或字段依据不可用");
    this.allowed(await this.identities.findUserByIdInPostgresTransaction(principal.ownerUserId, tx), principal.tenantId);
    return fields.map(field => field.id);
  }
  participants(): AutomationPlatformParticipants<CommerceTransaction> {
    return { events: registerPlatformEvents([COMMERCE_EVENT_CONTRIBUTION]), sources: [{ source: "commerce", authority: {
      confirm: async (tx, event, receipt) => {
        if (receipt !== null || !knownType(event.type) || event.source !== "commerce"
          || requestFingerprint(event) !== requestFingerprint(await this.envelope(tx, event.tenantId, event.type, event.object.objectId)))
          throw new ForbiddenException("经营事件与同事务原记录不一致");
      }
    }, assertDefinition: async (_tx, user, definition) => {
      this.allowed(user, user.tenantId);
      if (definition.trigger.kind !== "platform_event" || definition.trigger.source !== "commerce"
        || !knownType(definition.trigger.type) || definition.action.kind !== "notification") throw new ForbiddenException("经营通知定义不可用");
    }, eventFields: async (tx, actor, event) => {
      this.allowed(await this.identities.findUserByIdInPostgresTransaction(actor.userId, tx), actor.tenantId);
      if (event.tenantId !== actor.tenantId || !knownType(event.type)
        || requestFingerprint(event) !== requestFingerprint(await this.envelope(tx, event.tenantId, event.type, event.object.objectId)))
        throw new ForbiddenException("原经营事实或字段依据不可用");
      this.allowed(await this.identities.findUserByIdInPostgresTransaction(actor.userId, tx), actor.tenantId);
      return fields.map(field => field.id);
    }, collect: (tx, tenantId, definition) => this.collectDue(tx, tenantId, definition) }] };
  }
  /** 原scheduler同Tenant事务内有界观察当前原分段；旧通知按原事件去重，停机超出7天不伪造新事实时间。 */
  private async collectDue(tx: CommerceTransaction, tenantId: string, definition: AutomationRuleDefinition) {
    if (definition.trigger.kind !== "platform_event" || !["commerce.term.expiring", "commerce.term.expired"].includes(definition.trigger.type)) return 0;
    const type = definition.trigger.type as CommerceEventType;
    const rows = await tx.$queryRaw<Array<{ id: string; status: string; startAt: Date | null; endAt: Date | null; commercePlanVersionId: string | null }>>`
      SELECT "id", "status"::text AS "status", "startAt", "endAt", "commercePlanVersionId" FROM tenant_subscription_segments WHERE "tenantId" = ${tenantId}
        AND "status"::text IN ('current', 'scheduled') ORDER BY "startAt", "id" LIMIT 101`;
    if (rows.length > 100 || rows.filter(row => row.status === "current").length > 1) throw new Error("commerce_term_source_unavailable");
    const now = (await tx.$queryRaw<Array<{ now: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now"`)[0].now;
    const current = rows.find(row => row.status === "current");
    // 原订阅读投影可能已进入到期排期，尚未发生写入激活；期限观察必须消费同一投影，不能只扫旧current行。
    const effective = projectSubscriptionState(current ? { ...current, revision: 0 } : null,
      rows.map(row => ({ ...row, status: row.status.toUpperCase() })), now, segment => segment).current;
    if (!effective?.commercePlanVersionId || !effective.endAt) return 0;
    const due = effective.endAt.getTime() - (type === "commerce.term.expiring" ? 3 * 86400000 : 0);
    if (due > now.getTime() || due <= now.getTime() - 7 * 86400000) return 0;
    await this.append(tx, tenantId, type, effective.id);
    return 1;
  }
}
