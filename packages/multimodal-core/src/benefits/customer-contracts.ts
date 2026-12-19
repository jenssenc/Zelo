/** 客户可领取与兑换选项只公开已发布规则的使用条件，不包含预算、其他客户或内部依据。 */
import { z } from "zod";
import { BillingMoney } from "../billing/contracts";
import { CouponDiscount, Points } from "./contracts";
import { CustomerBenefitsReceiptSchema } from "./receipts";
const Id = z.string().uuid();
export const CustomerBenefitOffer = z.object({ kind: z.enum(["claim", "exchange"]), ruleId: Id, pointsRuleId: Id.nullable(), requiredPoints: Points.nullable(),
  name: z.string(), version: z.number().int().positive(), discount: CouponDiscount, minimumEligibleGross: BillingMoney,
  stacking: z.enum(["exclusive", "stackable"]), cancellationReturn: z.enum(["never", "full_unconsumed"]).nullable(),
  routeIds: z.array(Id), chargeDefinitionIds: z.array(Id), perCustomerLimit: z.number().int().positive(), validFrom: z.string().datetime(), validUntil: z.string().datetime() }).strict();
export const CustomerBenefitOffers = z.object({ enterpriseId: Id, customerId: Id, rows: z.array(CustomerBenefitOffer), total: z.number().int().nonnegative() }).strict();
export const CustomerBenefitsReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), action: z.enum(["claim", "exchange"]), receipt: CustomerBenefitsReceiptSchema }).strict()]);
