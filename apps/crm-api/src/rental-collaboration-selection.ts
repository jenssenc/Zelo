/** 普通与 v3 共用的完整 Core/data 选择；基线观察不加载协作 HTTP 根模块。
 * 只从原锁加载已选适配叶并核完整 pin；绑定、服务、监听及原账事务由实际宿主持有。 */
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import type { RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import { prepareSelectedCrmHost, type CrmBinding } from "./crm-host-selection";
import { prepareSelectedMultimodalHost, type MultimodalBinding } from "./multimodal-host-selection";

export type RentalCrmAdditionalBinding = CrmBinding | MultimodalBinding;

export function selectRentalCollaborationCores(value: CoreDeploymentLock) {
  const lock = CoreDeploymentLockSchema.parse(value), rental = lock.cores.find(pin => pin.manifest.id === "rental");
  if (!rental || lock.cores.length < 2 || lock.cores.some(pin => !["rental", "crm", "multimodal"].includes(pin.manifest.id)))
    throw new Error("协作宿主须选择Rental及至少一个已装配的CRM或多式联运固定包");
  return { lock, rental };
}

export function prepareRentalCrmCollaborationCores(value: CoreDeploymentLock, options: {
  handoff?: Parameters<typeof prepareSelectedCrmHost>[1];
} = {}) {
  const { lock } = selectRentalCollaborationCores(value);
  const crmSetup = prepareSelectedCrmHost(lock, options.handoff);
  const multimodalSetup = prepareSelectedMultimodalHost(lock, options.handoff);
  const setups = lock.cores.filter(pin => pin.manifest.id !== "rental").map((pin): RentalHostCoreSetup<RentalCrmAdditionalBinding> => {
    const setup = pin.manifest.id === "crm" ? crmSetup?.setup : multimodalSetup?.setup;
    if (!setup || setup.coreId !== pin.manifest.id) throw new Error("所选Core缺少同源宿主参加者");
    return setup;
  });
  return { crmSetup, multimodalSetup, setups };
}
