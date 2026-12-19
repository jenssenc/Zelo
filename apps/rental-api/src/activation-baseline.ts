/** 从普通宿主固定包组装原账和物理读取器。连接及一致读取事务由宿主原调用方持有。 */
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { createPostgresCoreCapabilityActivationBaseline } from "@rental-os/core-host/postgres-capability-activation";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import { requireRentalDeploymentPackage } from "./deployment-package";
import { prepareRentalAdditionalCores, type RentalHostCoreSetup } from "./additional-cores";

export function createRentalActivationBaseline(value: CoreDeploymentLock, setups: readonly RentalHostCoreSetup[] = []) {
  const lock = CoreDeploymentLockSchema.parse(value);
  const pin = lock.cores.find(item => item.manifest.id === "rental");
  if (!pin || lock.dataCapabilities?.length) throw new Error("公共 AI 启用基线只从未启用数据能力的原 Rental 安装读取");
  const rental = requireRentalDeploymentPackage(pin, lock.platform.versions);
  const additional = prepareRentalAdditionalCores(lock, setups);
  return createPostgresCoreCapabilityActivationBaseline({ lock, platform: createPublicPlatformDataPlan(rental.dataPlan.publicForeignKeys),
    cores: [{ coreId: "rental", ...rental.dataPlan }, ...additional.map(item => ({ coreId: item.coreId, ...item.dataPlan }))] });
}
