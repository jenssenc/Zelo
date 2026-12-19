/** 唯一工厂沿原权益执行器和订单同Native读取来源；不增加新取消参加者。 */
import type { BenefitsExecution, BenefitsSources } from "../ports";
import { CustomerBenefitReturnService } from "./service";
export interface CustomerBenefitReturnContext { execution: BenefitsExecution; sources: Pick<BenefitsSources, "reservation"> }
export interface CustomerBenefitReturnServices { customerBenefitReturns: CustomerBenefitReturnService }
export function createCustomerBenefitReturnServices(context: CustomerBenefitReturnContext): CustomerBenefitReturnServices {
  return { customerBenefitReturns: new CustomerBenefitReturnService(context.execution, context.sources) };
}
