/** 普通operator入口参加原Core执行器；与service查询共用来源/投影，不借服务凭据扩大当前人工权限。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { CarrierExecution, CarrierManagementContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail, unavailable } from "../carriers/rules";
import { CommunicationReceipt } from "../../communications/contracts";
import { LogisticsAnchor, LogisticsAnchorRequest, LogisticsCatalog, LogisticsChoice, LogisticsChoices, LogisticsChoicesQuery, LogisticsRequest, LogisticsResultRequest, ExchangeIntake, ExchangeReviewRequest } from "./contracts";
import type { CarrierLogisticsOptions } from "./ports";
import { logisticsRepositoriesIn } from "./ports";
import type { createCarrierLogisticsSources } from "./source";
import { assertLogisticsFields, CARRIER_LOGISTICS_CAPABILITIES } from "./queries";
import { createLogisticsReader } from "./reads";
import { createLogisticsOriginalReader } from "./results";
import { createLogisticsDifferences, exchangeIntakeBasis } from "./differences";
import { createCarrierOutboundReader } from "./outbound-reads";
import { OutboundOriginalRequest, OutboundRequest } from "./outbound-contracts";
import { OutboundCommandOriginalRequest, OutboundCommandRequest } from "./command-contracts";
import { createCarrierCommandReader } from "./command-reads";
export function createCarrierLogisticsManagement<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, execution: CarrierExecution<Native>,
  prepared: ReturnType<typeof createCarrierLogisticsSources<Native>>) {
  const read = createLogisticsReader(prepared.logisticsAuthority), original = createLogisticsOriginalReader(prepared.logisticsAuthority), difference = createLogisticsDifferences(options, prepared.logisticsAuthority);
  const outbound = createCarrierOutboundReader(options, prepared.logisticsAuthority);
  const commands = createCarrierCommandReader(options, prepared.logisticsAuthority);
  const connectionIn = async (context: CarrierManagementContext<Native>, principal: CorePrincipal, enterpriseId: string, id: string, revision?: number) => {
    if (principal.audience !== "operator" || context.principal.audience !== "operator" || principal.subjectId !== context.access.userId || context.principal.subjectId !== principal.subjectId
      || principal.tenantId !== context.tenantId || context.access.supervisionRead || !context.access.carrierPermissions.includes("carrier-integrations:read")) return fail("denied", "须本企业当前普通管理身份");
    await prepared.identity.memberIn(context, Id.parse(enterpriseId), context.access.userId, "carrier-integrations:read");
    const connection = await context.store.carriers.connection(Id.parse(id));
    if (!connection || connection.tenantId !== context.tenantId || connection.enterpriseId !== enterpriseId) return fail("denied", "当前连接不存在或不可见");
    if (revision !== undefined && revision !== connection.revision) return fail("revision_conflict", "当前连接版本已变化");
    return connection;
  };
  return {
    catalog(principal: CorePrincipal, enterpriseId: string, connectionId: string) {
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId);
        return LogisticsCatalog.parse({ connectionId, revision: connection.revision, state: connection.state, capabilities: connection.capabilities
          .filter(cap => CARRIER_LOGISTICS_CAPABILITIES.some(def => def.operation === cap.operation && def.version === cap.version))
          .map(cap => ({ operation: cap.operation, fields: cap.fields.filter(field => CARRIER_LOGISTICS_CAPABILITIES.find(def => def.operation === cap.operation)!.fields.includes(field)) })) });
      });
    },
    anchor(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const query = LogisticsAnchorRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, query.connectionRevision), source = await logisticsRepositoriesIn(options, context);
        await prepared.logisticsAuthority.memberIn(context, enterpriseId, context.access.userId, "plan");
        // 单对象回读不扫描或扩大目录上限；仍交原anchorIn核合同、委托和准确持久版本。
        const value = query.kind === "sale" ? await source.orders.get("order", query.id) : await source.plans.get("commission", query.id);
        if (!value) return fail("not_found", "原合同或委托不存在或不可见");
        if (value.id !== query.id || value.tenantId !== context.tenantId) return fail("denied", "原对象租户或标识不符");
        if (query.kind === "sale" && !("acceptedQuote" in value && value.acceptedQuote && (value.kind === "transport" || value.projectScope))
          || query.kind === "commission" && !("issuedAt" in value && value.issuedAt)) return fail("denied", "原对象尚未形成可读运输合同或已签发委托");
        const anchor = LogisticsAnchor.parse({ kind: query.kind, id: value.id, revision: value.revision });
        await prepared.logisticsAuthority.anchorIn(context, connection, anchor);
        await connectionIn(context, principal, enterpriseId, connectionId, query.connectionRevision);
        await prepared.logisticsAuthority.memberIn(context, enterpriseId, context.access.userId, "plan");
        const facts = await prepared.logisticsAuthority.anchorIn(context, connection, anchor);
        return LogisticsChoice.parse({ anchor, title: facts.commission ? `${facts.commission.segment.title} · 委托v${facts.commission.version}` : facts.order.internalNumber,
          orderId: facts.order.id, projectId: facts.scope.projectId });
      });
    },
    choices(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const query = LogisticsChoicesQuery.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId), source = await logisticsRepositoriesIn(options, context), choices: LogisticsChoices["rows"] = [];
        await prepared.logisticsAuthority.memberIn(context, enterpriseId, context.access.userId, "plan");
        let complete = true;
        for (let offset = 0; offset < 1000; offset += 100) {
          const page = query.kind === "sale" ? await source.orders.page({ kind: "order", enterpriseId, offset, limit: 100 }, { kind: "enterprise", enterpriseId })
            : await source.plans.page(enterpriseId, { kind: "commission", offset, limit: 100 }, "supplier");
          complete = page.total <= 1000;
          for (const row of page.rows) {
            if (row.kind !== "order" && row.kind !== "commission" || row.kind === "order" && (!row.value.acceptedQuote || row.value.kind !== "transport" && !row.value.projectScope)
              || row.kind === "commission" && !row.value.issuedAt) continue;
            const anchor: LogisticsAnchor = { kind: query.kind, id: row.value.id, revision: row.value.revision };
            try { const facts = await prepared.logisticsAuthority.anchorIn(context, connection, anchor); choices.push({ anchor, title: facts.commission ? `${facts.commission.segment.title} · 委托v${facts.commission.version}` : facts.order.internalNumber,
              orderId: facts.order.id, projectId: facts.scope.projectId }); }
            catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
          }
          if (offset + 100 >= page.total) break;
        }
        choices.sort((a, b) => a.anchor.id.localeCompare(b.anchor.id));
        return LogisticsChoices.parse({ rows: choices.slice(query.offset, query.offset + query.limit), total: complete ? choices.length : null, complete });
      });
    },
    query(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = LogisticsRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision), fields = assertLogisticsFields(connection, `logistics.${input.query.mode}.read`, input.fields);
        return read(context, [connection, connection], context.access.userId, fields, input.query);
      });
    },
    original(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = LogisticsResultRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision), fields = assertLogisticsFields(connection, "logistics.result.read", input.fields);
        return original(context, [connection, connection], context.access.userId, fields, input.query);
      });
    },
    exchanges(principal: CorePrincipal, enterpriseId: string, connectionId: string, input: unknown) {
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId);
        for (const kind of ["plan", "waybill", "handover"] as const) await prepared.logisticsAuthority.memberIn(context, enterpriseId, context.access.userId, kind);
        assertLogisticsFields(connection, "logistics.result.read", ["result"]); return difference.pageIn(context, connection, input);
      });
    },
    review(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = ExchangeReviewRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision), fields = assertLogisticsFields(connection, "logistics.result.read",
          connection.capabilities.find(cap => cap.operation === "logistics.result.read")?.fields ?? []);
        return difference.reviewIn(context, connection, fields, input);
      });
    },
    outbound(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = OutboundRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision);
        return outbound.pageIn(context, connection, context.access.userId, input.query);
      });
    },
    outboundOriginal(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = OutboundOriginalRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision);
        return outbound.originalIn(context, connection, context.access.userId, input.query);
      });
    },
    outboundCommands(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = OutboundCommandRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision);
        return commands.pageIn(context, connection, context.access.userId, input.query);
      });
    },
    outboundCommandOriginal(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = OutboundCommandOriginalRequest.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision);
        return commands.originalIn(context, connection, context.access.userId, input.query);
      });
    },
    intake(principal: CorePrincipal, enterpriseId: string, connectionId: string, raw: unknown) {
      const input = ExchangeIntake.parse(raw);
      return execution.run({ principal, permission: "carrier-integrations:operate", purpose: "business", write: true, startsNewBusiness: true }, async context => {
        const connection = await connectionIn(context, principal, enterpriseId, connectionId, input.connectionRevision);
        await prepared.identity.memberIn(context, enterpriseId, context.access.userId, "carrier-integrations:operate");
        if (!options.discrepancy) return unavailable("原MM20同Native受理上下文与材料/责任来源");
        const fields = assertLogisticsFields(connection, "logistics.result.read", connection.capabilities.find(cap => cap.operation === "logistics.result.read")?.fields ?? []);
        const { operationId: _operation, evidenceDigest: _digest, note: _note, ...query } = input;
        const review = await difference.reviewIn(context, connection, fields, query);
        if (review.evidenceDigest !== input.evidenceDigest) return fail("revision_conflict", "原交换核对依据已变化，请重新读取后受理");
        if (review.intake !== "available") return unavailable("原客服当前责任企业、业务来源和受理权限");
        const facts = await prepared.logisticsAuthority.anchorIn(context, connection, input.anchor);
        const receipt = CommunicationReceipt.parse(await options.discrepancy.acceptIn(context, input, review, exchangeIntakeBasis(facts)));
        if (receipt.operationId !== input.operationId || receipt.tenantId !== context.tenantId || receipt.enterpriseId !== enterpriseId || receipt.communications.kind !== "support") return fail("state_conflict", "原受理收据不符");
        return receipt;
      });
    }
  };
}
