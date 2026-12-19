/** 普通多Core协作入口；显式拒绝可选数据能力，不加载AI Runtime。
 * 业务服务图由共享宿主完整装配，保留原Auth、事件、客户与第三方服务接点。 */
import { CoreDeploymentLockSchema } from "@rental-os/core-contracts";
import { composeRentalApplication } from "@rental-os/rental-api/assembly";
import { createRentalHostModule, RENTAL_HOST_ASSEMBLY } from "@rental-os/rental-api/app-module";
import { createRentalHostHttpPolicy } from "@rental-os/rental-api/http-policy";
import { createRentalHostOpenApi } from "@rental-os/rental-api/openapi";
import { createRentalCrmCollaborationHost } from "./rental-collaboration-host";
export type { RentalCrmExternalIntegrationsOptions, RentalCrmModuleOptions } from "./rental-collaboration-host";

const ordinary = createRentalCrmCollaborationHost<never>({
  assemblyToken: RENTAL_HOST_ASSEMBLY,
  select(value) {
    const lock = CoreDeploymentLockSchema.parse(value);
    if (lock.dataCapabilities?.length) throw new Error("普通协作宿主不能选择AI或其他未装配数据能力");
    return lock;
  },
  compose: input => composeRentalApplication({ ...input, aiMode: "disabled" }),
  createModule: createRentalHostModule,
  createPolicy: createRentalHostHttpPolicy,
  openApi: createRentalHostOpenApi
});
export const composeRentalCrmCollaboration = ordinary.compose;
export const rentalCrmCollaborationModule = ordinary.module;
