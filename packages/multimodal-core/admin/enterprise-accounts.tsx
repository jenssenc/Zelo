/** 员工申请与外部入驻分队列展示，各自复核当前操作权。 */
import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCoreRequest } from "@rental-os/platform-admin/core";
import { Tabs } from "@rental-os/platform-admin/ui";
import { useMultimodalListState } from "./transport-resources/shared";
import { ApplicationQueue, accountApplicationPages } from "./account-applications";
import { employeeApplicationPages } from "./employee-applications";
import { employeeHandoffPages } from "./employee-handoffs";
import { organizationPages } from "./enterprise-organization";
import { customerAccountPages } from "./customer-accounts";
import { customerVerificationPages } from "./customer-verification";

export { AdministratorPicker, type AdministratorSelection } from "./enterprise-organization";

export function OnboardingReview() {
  const {queryKey}=useCoreRequest();
  const [tab,select]=useMultimodalListState<string>(queryKey,"application-kind","customer");
  const kind=tab==="enterprise"?"carrier":"customer";
  return <CorePage view={<Tabs className="uxd-section-tabs" activeKey={kind==="carrier"?"enterprise":"customer"} onChange={select} items={[
    {key:"customer",label:"客户开户"},{key:"enterprise",label:"物流企业入驻"}
  ]}/>}>
    <ApplicationQueue key={kind} kind={kind}/>
  </CorePage>;
}
export function enterpriseAccountPages():CoreAdminContribution<ComponentType>["pages"] {
  return [...employeeApplicationPages(),...organizationPages(),...accountApplicationPages(),...employeeHandoffPages(),
    ...customerAccountPages(),...customerVerificationPages()];
}
