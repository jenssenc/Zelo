/** 本人项目说明的闭合输入与客户成果字段；浏览器不依赖企业执行器。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { TransportProjectSchema, ProjectCargo, ProjectCoordination } from "../project-contracts";
import { CustomerOrderSchema, CustomerQuoteSchema } from "../projections";
import { CustomerTransportProgress, CustomerProjectCargo } from "./contracts";

export const CustomerProjectExplainInput = z.object({ kind: z.literal("customer_project"), shareId: Id,
  expectedProjectRevision: TransportRevision, offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(50).default(20), section: z.enum(["summary", "cargo", "prices", "plans"]).default("summary") }).strict();
const revision = TransportRevision, at = z.string().datetime(), count = z.number().int().nonnegative();
const row = z.object({ orderId: Id, revision, number: CustomerOrderSchema.shape.internalNumber, state: CustomerOrderSchema.shape.state,
  enterpriseId: Id, currency: CustomerOrderSchema.shape.currency, scopeId: Id.nullable(), sourceUpdatedAt: at }).strict();
export const CustomerProjectConfiguredCargoRow = ProjectCargo.extend({ kind: z.literal("configured_cargo") }).strict();
export const CustomerProjectPhysicalCargoRow = CustomerProjectCargo.shape.balances.element.extend({ kind: z.literal("physical_cargo") }).strict();
export const CustomerProjectPriceRow = row.extend({ kind: z.literal("contract_price"), quoteId: Id.nullable(), quoteVersion: revision.nullable(),
  totals: CustomerQuoteSchema.shape.totals.nullable(), promisedArrivalAt: at.nullable() }).strict();
export const CustomerProjectPlanRow = row.extend({ kind: z.literal("contract_plan"), transportProgress: z.object({ currentPlan: z.object({ id: Id, version: revision, segmentCount: count }).strict().nullable(),
  totalWaybills: count, observedWaybill: CustomerTransportProgress.shape.waybills.element.nullable(), waybillLimit: z.literal(1), hasMoreWaybills: z.boolean() }).strict().nullable(),
  boundary: z.literal("independent_service_contract").optional() }).strict();
export const projectExplanationBoundary = "项目配置、合同与实际履约分别记录；不合计跨币种金额，分段完成不代表整个项目交付";
export const CustomerProjectExplainTaskArtifact = z.object({
  kind: z.literal("customer_project"), shareId: Id, projectId: Id, revision, configurationRevision: revision,
  number: TransportProjectSchema.shape.number, mode: TransportProjectSchema.shape.mode, state: TransportProjectSchema.shape.state,
  cargoLineCount: count.max(100), segmentCount: count.max(100), scopeCount: count.max(200), contractCount: count.max(1000), sourceUpdatedAt: at,
  coordinator: ProjectCoordination.pick({ enterpriseId: true, scope: true, validFrom: true, validUntil: true }).extend({
    response: z.object({ decision: z.enum(["accept", "decline", "withdraw"]), projectRevision: revision, respondedAt: at }).strict().nullable()
  }).strict().nullable(), observed: z.literal("original_core"), scope: z.literal("customer_owned_project"),
  fulfillmentBoundary: z.literal(projectExplanationBoundary), section: CustomerProjectExplainInput.shape.section,
  quantityBasis: z.enum(["project_configuration_not_physical_ledger", "original_project_physical_ledger"]).optional(),
  sourceOrderId: Id.optional(), sourceOrderRevision: revision.optional(),
  page: z.object({ rows: z.discriminatedUnion("kind", [CustomerProjectConfiguredCargoRow, CustomerProjectPhysicalCargoRow, CustomerProjectPriceRow, CustomerProjectPlanRow]).array().max(50),
    total: count, offset: CustomerProjectExplainInput.shape.offset, limit: CustomerProjectExplainInput.shape.limit, hasMore: z.boolean() }).strict().optional(),
  manualEntry: z.object({ audience: z.literal("client"), coreId: z.literal("multimodal"),
    destination: z.object({ routeId: z.literal("transport-project"), params: z.object({ id: Id }).strict() }).strict() }).strict()
}).strict();

/** 原输入与已密封字段的对应关系；执行修订与当前读取权限分别核验。 */
export function matchesCustomerProjectExplanation(value: z.infer<typeof CustomerProjectExplainTaskArtifact>, input: z.infer<typeof CustomerProjectExplainInput>) {
  if (value.shareId !== input.shareId || value.revision !== input.expectedProjectRevision || value.section !== input.section
    || value.manualEntry.destination.params.id !== input.shareId) return false;
  const page = value.page;
  if (input.section === "summary") return page === undefined && value.quantityBasis === undefined
    && value.sourceOrderId === undefined && value.sourceOrderRevision === undefined;
  if (!page || page.offset !== input.offset || page.limit !== input.limit
    || page.rows.length !== Math.min(page.limit, Math.max(0, page.total - page.offset))
    || page.hasMore !== (page.offset + page.limit < page.total)) return false;
  if (input.section === "cargo") {
    const physical = value.quantityBasis === "original_project_physical_ledger";
    const parsed = physical ? CustomerProjectPhysicalCargoRow.array().max(50).safeParse(page.rows)
      : CustomerProjectConfiguredCargoRow.array().max(50).safeParse(page.rows);
    return (physical ? Boolean(value.sourceOrderId && value.sourceOrderRevision)
      : value.quantityBasis === "project_configuration_not_physical_ledger" && !value.sourceOrderId && !value.sourceOrderRevision)
      && page.total === value.cargoLineCount && parsed.success
      && new Set(parsed.data.map(row => row.lineId)).size === parsed.data.length;
  }
  if (value.quantityBasis !== undefined || value.sourceOrderId !== undefined || value.sourceOrderRevision !== undefined
    || page.total !== value.contractCount) return false;
  if (input.section === "prices") {
    const parsed = CustomerProjectPriceRow.array().max(50).safeParse(page.rows);
    return parsed.success && new Set(parsed.data.map(row => row.orderId)).size === parsed.data.length
      && parsed.data.every(row => row.quoteId === null ? row.quoteVersion === null && row.totals === null
        : row.quoteVersion !== null && row.totals !== null);
  }
  const parsed = CustomerProjectPlanRow.array().max(50).safeParse(page.rows);
  return parsed.success && new Set(parsed.data.map(row => row.orderId)).size === parsed.data.length
    && parsed.data.every(row => row.transportProgress === null ? row.boundary === "independent_service_contract"
      : row.boundary === undefined && Boolean(row.transportProgress.observedWaybill) === (row.transportProgress.totalWaybills > 0)
        && row.transportProgress.hasMoreWaybills === (row.transportProgress.totalWaybills > 1)
        && (!row.transportProgress.currentPlan || row.transportProgress.currentPlan.segmentCount > 0));
}
