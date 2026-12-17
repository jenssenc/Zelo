/** v3 的固定数据选择读口，供准备核对、免启动观察和实际启动复用。
 * 只读取原包、扩展和所选 Client；不导入 HTTP 根模块，不连接、初始化或执行迁移。 */
import { resolve } from "node:path";
import { CoreCapabilityActivationLockSchema } from "@rental-os/core-contracts/capability-activation";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import { ActivatedRentalAiSelection } from "./ai-activation-selection";
import type { ActivatedRentalRuntimeEvidence } from "./ai-activation-runtime-evidence";
import { readActivatedRentalRuntimeExtension, readFreshRentalClientObservation } from "./ai-installation-observation";

export async function readActivatedRentalAiSelection(value: unknown, publicAiDirectory: string,
  additionalCores: ConstructorParameters<typeof ActivatedRentalAiSelection>[0]["additionalCores"] = [],
  runtimeEvidence?: ActivatedRentalRuntimeEvidence) {
  const lock = CoreCapabilityActivationLockSchema.parse(value), root = resolve(__dirname, "..");
  const [extension, publicBytes] = await Promise.all([
    readActivatedRentalRuntimeExtension(lock),
    readCorePackageOrdinaryFile(resolve(root, "../platform-api/prisma/schema.prisma"), 32 * 1024 * 1024)
  ]);
  const activated = new ActivatedRentalAiSelection({ lock, publicAiDirectory, publicSchema: publicBytes.toString("utf8"),
    extension, additionalCores, runtimeEvidence });
  await readFreshRentalClientObservation(activated.schema);
  return activated;
}
