/** 明确启用 AI 的独立根模块；实际原工厂、请求与 Runtime 同源，
 * 同一数据库/Auth/Guard/Core 与原数据锁供给 AI，未挂载能力保持不可用。 */
import { Module, type DynamicModule } from "@nestjs/common";
import { PlatformCoreAccess } from "@rental-os/platform-core-host";
import { RENTAL_CORE_ID } from "@rental-os/rental-core/server";
import { RENTAL_STAFF_INSPECTION_EVIDENCE, type RentalStaffInspectionEvidence } from "@rental-os/rental-core/http-staff-uploads";
import type { CoreDeploymentLock, CoreOpenApiSource } from "@rental-os/core-contracts";
import { createRentalHostModule, RENTAL_HOST_ASSEMBLY, type RentalAiHostModule } from "./app.module";
import { composeRentalAiApplication, type RentalAiHostAssembly } from "./ai-assembly";
import { RentalAiCompositionModule, RENTAL_AI_INSPECTION_BINDING, type RentalAiInspectionBinding,
  type RentalAiPlatformRetentionFactory, type RentalStandardConversations } from "./ai-composition";
import { createRentalAiHttpPolicy, rentalAiRouteSelector, RENTAL_AI_CONTROLLERS, RENTAL_AI_INSPECTION_OPERATIONS,
  RENTAL_AI_MOUNTED_REQUESTS } from "./ai-http-policy";
import { createRentalAiOpenApi } from "./ai-openapi";
import { withRentalAiClientRequest } from "./ai-client-request";
import type { RentalHostCoreSetup } from "./additional-cores";
import type { FreshRentalAiSelection } from "./ai-fresh-selection";
import type { ActivatedRentalAiSelection } from "./ai-activation-selection";
import type { RentalActivationInitialization } from "./ai-activation-status";
import type { LegacyRentalDataSelection } from "./legacy-data-selection";
export { LegacyRentalDataSelection } from "./legacy-data-selection";
export { FreshRentalAiSelection } from "./ai-fresh-selection";
export { ActivatedRentalAiSelection } from "./ai-activation-selection";
export { readFreshRentalClientObservation, readFreshRentalInitialization, readFreshRentalPreparation,
  readFreshRentalExtensionObservation } from "./ai-installation-observation";

// AI 编译使用 dist-ai 中的一组令牌。扩展宿主从此出口同时取得启动与组装
// 令牌，避免普通 dist 的 bootstrap 查找另一个 Symbol 或实例化第二套服务图。
export { RENTAL_HOST_ASSEMBLY, createRentalHostModule } from "./app.module";
export { composeRentalAiApplication } from "./ai-assembly";
export { createRentalAiHttpPolicy } from "./ai-http-policy";
export { createRentalAiOpenApi } from "./ai-openapi";
export { bootstrapRentalComposition, bootstrapActivatedRentalComposition } from "./bootstrap";
export type { RentalAiHostAssembly } from "./ai-assembly";
export type { RentalStandardConversations } from "./ai-composition";
export type { RentalActivationInitialization } from "./ai-activation-status";

export interface RentalAiModuleOptions<Additional = unknown> {
  lock: CoreDeploymentLock;
  fresh?: FreshRentalAiSelection;
  activated?: ActivatedRentalAiSelection;
  activationInitialization?: readonly RentalActivationInitialization[];
  legacy?: LegacyRentalDataSelection;
  /** Source-selected templates; original publication/schemas and fresh data
   * are required. This never enables or assigns a tenant template by default. */
  standardConversations?: RentalStandardConversations;
  /** Static source selection for the original three PLATFORM retention routes. */
  platformRetention?: RentalAiPlatformRetentionFactory;
  additionalCores?: readonly RentalHostCoreSetup<Additional>[];
  additionalHttp?(assembly: DynamicModule): readonly DynamicModule[];
  additionalOpenApi?: readonly CoreOpenApiSource[];
}

@Module({})
class RentalAiHttpModule {}

/** 额外 Core 沿原固定包/同实例接点装配；仅 Rental 提供已审定 AI 工具。 */
export function createRentalAiHostModule<Additional = unknown>(options: RentalAiModuleOptions<Additional>): DynamicModule {
    const platformRetention = options.platformRetention;
    return createRentalHostModule<RentalAiHostAssembly<Additional>>({ lock: options.lock, legacyAccess: Boolean(options.legacy),
      installationStatus: Boolean(options.fresh || options.activated) && !options.legacy,
      assemble: (database, configuration) => composeRentalAiApplication({ database, configuration, lock: options.lock, fresh: options.fresh,
        activated: options.activated, activationInitialization: options.activationInitialization,
        additionalCores: options.additionalCores, legacy: options.legacy, standardConversations: options.standardConversations }),
      createPolicy: createRentalAiHttpPolicy,
      openApi: (lock, policy) => createRentalAiOpenApi(lock, policy, options.additionalOpenApi),
      additionalHttp: options.additionalHttp,
      ai: createRentalAiHttpModule<Additional>({ platformRetention })
    });
}

/** 同源请求作用域与HTTP参加者供完整多Core宿主复用，不另建认证或数据库。 */
export function createRentalAiHttpModule<Additional = unknown>(options: {
  platformRetention?: RentalAiPlatformRetentionFactory;
} = {}): RentalAiHostModule<RentalAiHostAssembly<Additional>> {
  const { platformRetention } = options;
  return {
        requestScope: (host, policy) => {
          if (!host.ai || !host.aiAccess) throw new Error("AI 宿主缺少同实例请求或数据准入");
          const selector = rentalAiRouteSelector(policy);
          return { access: host.aiAccess, ...selector,
            withRequest: (request, consume, signal) => selector.isClientRoute(request)
              ? withRentalAiClientRequest(request, consume, signal)
              // The selected access interceptor owns the SaaS request. Only the
              // explicitly replaced platform handlers skip the workspace file scope.
              : platformRetention && selector.isPlatformRetentionRoute(request) ? consume() : host.ai!.withRequest(request, consume, signal) };
        },
        register: assembly => {
          const composition = RentalAiCompositionModule.registerFactory({ imports: [assembly], inject: [RENTAL_HOST_ASSEMBLY],
            useFactory: (host: RentalAiHostAssembly<Additional>) => {
              if (!host.ai) throw new Error("AI 实际装配缺少原参加者");
              return host.ai;
            }, inspectionOperations: RENTAL_AI_INSPECTION_OPERATIONS, platformRetention,
            taskParticipantAuthority: { inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: RentalAiHostAssembly<Additional>) => {
              const data = host.ai?.lock.dataCapabilities?.find(item => item.id === "ai-native")?.data;
              // Older locks do not register the source. The selected request still
              // checks the actual migration and installed data; a lock is not proof.
              if (!data?.migrations.some(item => item.id === "ai-native.20261208000000-task-read-relations")) return undefined;
              const { term, catalogueForTransaction } = host.coreReadSources;
              const currentCore = new PlatformCoreAccess(term, host.catalogue.availability, tx => catalogueForTransaction(tx).availability);
              return { members: host.rental.authSource, core: {
                requireMember: (tx, user) => currentCore.requireMemberRead(tx, user, RENTAL_CORE_ID)
              } };
            } },
            httpPublication: { isMounted: token => RENTAL_AI_MOUNTED_REQUESTS.includes(token) } });
          return { module: RentalAiHttpModule, imports: [composition], controllers: [...RENTAL_AI_CONTROLLERS],
            providers: [{ provide: RENTAL_STAFF_INSPECTION_EVIDENCE, inject: [RENTAL_AI_INSPECTION_BINDING],
              useFactory: (binding: RentalAiInspectionBinding): RentalStaffInspectionEvidence => ({
                bind: (value, request) => binding.bindInspectionEvidence(request, value)
              }) }], exports: [RENTAL_STAFF_INSPECTION_EVIDENCE] };
        }
  };
}

@Module({})
export class RentalAiAppModule {
  static register(options: { lock: CoreDeploymentLock }): DynamicModule {
    return createRentalAiHostModule(options);
  }
}
