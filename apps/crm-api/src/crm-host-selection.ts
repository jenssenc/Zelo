/** CRM 只在部署锁选中时加载。共享宿主用公共参加者接线，不读取未安装 CRM 的声明或实现。 */
import type { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import type { CoreDeploymentLock, CoreServerContribution, coreOpenApiSchema } from "@rental-os/core-contracts";
import type { AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { CoreServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { AutomationCoreParticipants, AutomationEventHandoff, createPlatformAutomation } from "@rental-os/platform-server/automation";
import type { PlatformPrincipal } from "@rental-os/platform-contracts";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { CollaborationMemberReads, CollaborationCoreParticipants } from "@rental-os/platform-server/collaboration";
import type { ServiceHttpOperation } from "@rental-os/platform-server/service-identities";
import type { WebhookConnector } from "@rental-os/platform-server/external-webhooks";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { createRentalHostOpenApi } from "@rental-os/rental-api/openapi";
import type { createRentalServiceCompletion } from "@rental-os/rental-core/collaboration";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
export interface CrmBinding {
  readonly coreId: "crm";
  /** 保留原业务对象身份，CRM HTTP 的完整类型与实例检查由适配器持有。 */
  readonly host: { readonly server: CoreServerContribution; readonly principals: PlatformPrincipalAuthority<Tx> };
}
type RenewalObservation = Awaited<ReturnType<CollaborationMemberReads<Tx>["readTargetOn"]>> & { hash: string };
export interface CrmHostConnection {
  renewalWatch?: { onApplicationBootstrap(): void; onModuleDestroy(): Promise<void> };
  /** Original member-read capability, never a cross-Core execution permit. */
  renewalReads?: {
    readOn(tx: Tx, principal: PlatformPrincipal, customerId: string): Promise<RenewalObservation>;
    revalidateOn(tx: Tx, principal: PlatformPrincipal, observation: RenewalObservation): Promise<RenewalObservation>;
  };
  cores: AutomationCoreParticipants<Tx>;
  automation?: {
    participants: readonly AutomationCoreParticipants<Tx>[];
    events: NonNullable<Parameters<typeof createPlatformAutomation<Tx>>[0]["eventRetention"]>;
    executions: NonNullable<Parameters<typeof createPlatformAutomation<Tx>>[0]["executionRetention"]>;
  };
  collaboration: CollaborationCoreParticipants<Tx>;
  services: { authority: CoreServiceIdentityAuthority<Tx>; operations: readonly ServiceHttpOperation<Tx>[]; connector: WebhookConnector<Tx> };
  ruleDefinitions(options: { title: string; delayDays: number; limits: AutomationRuleDefinition["limits"] }): AutomationRuleDefinition[];
}
export type CrmHttpFactory<Host> = Pick<ModuleMetadata, "imports"> & Pick<FactoryProvider, "inject"> & {
  useFactory(host: Host): CrmBinding;
};
export interface CrmHostSelection {
  setup: RentalHostCoreSetup<CrmBinding>;
  connect(binding: CrmBinding, input: {
    database: RentalHostCoreContext["database"];
    identities: RentalHostCoreContext["users"];
    source: ReturnType<typeof createRentalServiceCompletion>;
  }, aiCipher?: import("@rental-os/platform-server").SecretBox): CrmHostConnection;
  openapi: NonNullable<Parameters<typeof createRentalHostOpenApi>[2]>[number];
  serviceOpenapi: { coreId: "crm"; operation: "service.recorded"; schema: ReturnType<typeof coreOpenApiSchema> };
  registerHttp<Host>(options: CrmHttpFactory<Host>): DynamicModule;
}
export type PrepareCrmHost = (lock: CoreDeploymentLock, handoff?: () => AutomationEventHandoff<Tx>) => CrmHostSelection;

export function prepareSelectedCrmHost(lock: CoreDeploymentLock, handoff?: Parameters<PrepareCrmHost>[1]) {
  if (!lock.cores.some(({ manifest }) => manifest.id === "crm")) return undefined;
  const { prepareCrmHost }: { prepareCrmHost: PrepareCrmHost } = require("./crm-collaboration-core");
  return prepareCrmHost(lock, handoff);
}
