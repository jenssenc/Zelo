/** 宿主只在锁里选中多式联运时装载本地适配器。此接点以原平台自动化、HTTP 和 Core 装配合同为类型。 */
import type { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import type { CoreDeploymentLock } from "@rental-os/core-contracts";
import type { AutomationCoreParticipants, AutomationEventHandoff, AutomationEventRetention,
  AutomationOutboundHandoff } from "@rental-os/platform-server/automation";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { createRentalHostOpenApi } from "@rental-os/rental-api/openapi";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
type Handoff = () => Pick<AutomationEventHandoff<Tx>, "append">;
export interface MultimodalBinding {
  readonly coreId: "multimodal";
  readonly host: { readonly communications?: { cores: AutomationCoreParticipants<Tx>;
    outbound: AutomationOutboundHandoff<Tx>; retention: AutomationEventRetention<Tx> } };
}
export type MultimodalHttpFactory<Host> = Pick<ModuleMetadata, "imports"> & Pick<FactoryProvider, "inject"> & {
  useFactory(host: Host): MultimodalBinding;
};
export interface MultimodalHostSelection {
  setup: RentalHostCoreSetup<MultimodalBinding>;
  combineAutomation(original: AutomationCoreParticipants<Tx>, selected: AutomationCoreParticipants<Tx>): AutomationCoreParticipants<Tx>;
  clientRegistered(method: string, path: string): boolean;
  openapi: NonNullable<Parameters<typeof createRentalHostOpenApi>[2]>[number];
  registerHttp<Host>(options: MultimodalHttpFactory<Host>): DynamicModule;
}
export type PrepareMultimodalHost = (lock: CoreDeploymentLock, handoff?: Handoff) => MultimodalHostSelection;

export function prepareSelectedMultimodalHost(lock: CoreDeploymentLock, handoff?: Handoff) {
  if (!lock.cores.some(({ manifest }) => manifest.id === "multimodal")) return undefined;
  const { prepareMultimodalHost }: { prepareMultimodalHost: PrepareMultimodalHost } = require("./multimodal-core");
  return prepareMultimodalHost(lock, handoff);
}
