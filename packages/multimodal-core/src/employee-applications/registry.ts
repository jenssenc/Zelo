/** 只有服务端登记入口加载 Nest 控制器。 */
import { enterpriseOrganizationModule } from "../enterprise-organization/module";
import { accountApplicationModule } from "../portal/account-applications/module";
import { employeeHandoffModule } from "../employee-handoffs/module";
import { staffApplicationModule } from "./module";
import { customerVerificationModule } from "../customer-verification/module";

export const enterpriseAccountModules: readonly [
  typeof staffApplicationModule,
  typeof enterpriseOrganizationModule,
  typeof employeeHandoffModule,
  typeof accountApplicationModule,
  typeof customerVerificationModule
] = [
  staffApplicationModule,enterpriseOrganizationModule,employeeHandoffModule,accountApplicationModule,customerVerificationModule
];
