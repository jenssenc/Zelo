/** 只在普通协作宿主准备基线时使用原固定参加者。连接及只读事务由宿主调用方持有。 */
import type { CoreDeploymentLock } from "@rental-os/core-contracts";
import { createRentalActivationBaseline } from "@rental-os/rental-api/activation-baseline";
import { prepareRentalCrmCollaborationCores } from "./rental-collaboration-selection";

export function createRentalCrmActivationBaseline(lock: CoreDeploymentLock) {
  return createRentalActivationBaseline(lock, prepareRentalCrmCollaborationCores(lock).setups);
}
