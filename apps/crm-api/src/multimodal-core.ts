/** 显式可选的多式联运装配；固定包核验后使用原宿主身份、事务和准入，不创建第二实例或自动授权。 */
import { dirname, resolve } from "node:path";
import { coreDeploymentHostVersions, registerCoreHttpRoutes, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { composeMultimodalPlatformHost, MultimodalServiceIdentityHost } from "@rental-os/multimodal-core/platform-host";
import type { MultimodalHttpModule } from "@rental-os/multimodal-core/nest";
import type { AutomationEventHandoff } from "@rental-os/platform-server/automation";
import { PLATFORM_CLIENT_AUTH_HTTP } from "@rental-os/platform-server/client-auth";
import { TenantAppearanceProfileService } from "@rental-os/platform-server/tenant-appearance";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
export type MultimodalHost = ReturnType<typeof composeMultimodalPlatformHost<Tx>>;
export type MultimodalBinding = { coreId: "multimodal"; host: MultimodalHost };
export function prepareMultimodalHost(lock: CoreDeploymentLock, handoff?: () => Pick<AutomationEventHandoff<Tx>, "append">,
  serviceIdentityHttp?: () => MultimodalServiceIdentityHost<Tx>) {
  const pin = lock.cores.find(value => value.manifest.id === "multimodal");
  if (!pin) return undefined;
  const entry = require.resolve("@rental-os/multimodal-core");
  const fixed = requireCorePackagePin(resolve(dirname(entry), ".."), pin, coreDeploymentHostVersions(lock));
  // 静态代码选择正式出口；清单和请求不能提供任意模块地址。未选择时不加载可选包。
  const core: typeof import("@rental-os/multimodal-core") = require("@rental-os/multimodal-core");
  const data: typeof import("@rental-os/multimodal-core/data") = require("@rental-os/multimodal-core/data");
  const adapter: typeof import("@rental-os/multimodal-core/platform-host") = require("@rental-os/multimodal-core/platform-host");
  const { isWebsiteChannelRead }: typeof import("@rental-os/multimodal-core/nest") = require("@rental-os/multimodal-core/nest");
  const setup: RentalHostCoreSetup<MultimodalBinding> = { coreId: "multimodal", entry,
    dataPlan: { data: fixed.manifest.data,
      migrationNames: fixed.manifest.data.migrations.map(m => corePrismaMigrationName("multimodal", m.id)),
      readPhysical: data.readMultimodalPhysicalData }, http: core.createMultimodalHttpContribution(),
    bind(context) {
      if (!context.deploymentForTransaction) throw new Error("多式联运缺少原事务内的当前部署准入");
      const host = adapter.composeMultimodalPlatformHost<Tx>({ ...context, serviceIdentityHttp,
        websiteAppearanceIn: (tx, tenantId) => new TenantAppearanceProfileService(tx).getBranding(tenantId),
        ...(context.integrations ? { files: adapter.createMultimodalFileHost<Tx>(context.database, () => context.integrations!.service) } : {}),
        deploymentForTransaction: context.deploymentForTransaction,
        ...(handoff ? { communications: { manifest: fixed.manifest, handoff } } : {}),
        users: { findUserById(id, tx) {
          if (!tx) throw new Error("多式联运身份读取必须参加原业务事务");
          return context.users.findUserByIdInMysqlTransaction(id, tx);
        } } });
      return { server: host.server, binding: { coreId: "multimodal", host } };
    } };
  const registered = registerCoreHttpRoutes([{ manifest: fixed.manifest, contribution: setup.http }]);
  if (!registered.ok) throw new Error("多式联运客户HTTP目录与固定包不相符");
  return { setup, isWebsiteChannelRead, combineAutomation: adapter.combineMultimodalAutomation<Tx>, serviceOpenApi: core.createMultimodalServiceOpenApi,
    clientRegistered: (method: string, path: string) => Boolean(method === "GET" && path === "/cores/multimodal/public/portal/website-channel"
      || registered.registry.resolve(method, path, "client")
      || PLATFORM_CLIENT_AUTH_HTTP.some(route => route.method === method && route.path === path)),
    openapi: { manifest: fixed.manifest, contribution: core.createMultimodalOpenApi() } };
}
export function registerMultimodalHttp(options: Parameters<typeof MultimodalHttpModule.registerFactory>[0]) {
  const { MultimodalHttpModule }: typeof import("@rental-os/multimodal-core/nest") = require("@rental-os/multimodal-core/nest");
  return MultimodalHttpModule.registerFactory(options);
}
