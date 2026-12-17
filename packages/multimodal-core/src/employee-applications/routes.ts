/** 仅组合浏览器和 OpenAPI 共用的已认证合同。访客申请必须先进入站点宿主。 */
import { APPLICATION_HTTP } from "../portal/account-applications/http";
import { ORGANIZATION_HTTP } from "../enterprise-organization/http";
import { EMPLOYEE_HANDOFF_HTTP } from "../employee-handoffs/http";
import { STAFF_HTTP } from "./http";
import { verificationHttp } from "../customer-verification/http";

export const enterpriseAccountRoutes=[
  {id:"employee-applications",http:STAFF_HTTP},
  {id:"enterprise-organization",http:ORGANIZATION_HTTP},
  {id:"employee-handoffs",http:EMPLOYEE_HANDOFF_HTTP},
  {id:"portal-account-applications",http:APPLICATION_HTTP},
  {id:"customer-verification",http:verificationHttp}
] as const;
export type EnterpriseAccountHttp=typeof STAFF_HTTP & typeof ORGANIZATION_HTTP & typeof EMPLOYEE_HANDOFF_HTTP & typeof APPLICATION_HTTP & typeof verificationHttp;
