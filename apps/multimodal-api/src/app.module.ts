/** 复用公共Auth/Guard/管理和Core授权入口；本应用只选择Core贡献与单一生命周期。 */
import { Module, type ExecutionContext } from "@nestjs/common";
import { APP_INTERCEPTOR, ModuleRef } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { PlatformAuthGuard, PlatformAuthenticationRepository, PlatformServerModule, createPlatformOpenApi } from "@rental-os/platform-server";
import { PlatformClientAuthModule, PlatformClientAuthService, createPlatformClientAuthOpenApi, withPlatformClientGuard } from "@rental-os/platform-server/client-auth";
import { isObservable, lastValueFrom } from "rxjs";
import { CORE_HOST_APPLICATION, CoreHostModule, CoreHostPermissionStartup, createPlatformCoreHttpAccess,
  createPlatformCoreOpenApi, type CoreHostHttpApplication } from "@rental-os/platform-core-host";
import { PlatformDatabaseClient, PlatformDatabaseModule } from "@rental-os/platform-api/database";
import { MultimodalHttpModule } from "@rental-os/multimodal-core/nest";
import { createMultimodalOpenApi } from "@rental-os/multimodal-core";
import { composeMultimodalApplication } from "./assembly";
import { MultimodalApplicationLifecycle } from "./lifecycle";
export function multimodalApplicationModule(input: CoreDeploymentLock) {
  const lock = CoreDeploymentLockSchema.parse(input), token = Symbol("multimodal.host");
  type Assembly = ReturnType<typeof composeMultimodalApplication>;
  @Module({ imports: [PlatformDatabaseModule], providers: [{ provide: token, inject: [PlatformDatabaseClient],
    useFactory: (database: PlatformDatabaseClient) => composeMultimodalApplication(database, lock) }], exports: [token] })
  class Dependencies {}
  const core = CoreHostModule.register({ imports: [Dependencies], inject: [token], useFactory: (value: Assembly) => value.application,
    permissions: { inject: [token, PlatformDatabaseClient], useFactory: (_value: Assembly, database: PlatformDatabaseClient) =>
      new CoreHostPermissionStartup({ database, manifests: lock.cores.map(pin => pin.manifest) }) } });
  @Module({ imports: [PlatformDatabaseModule, core], providers: [{ provide: MultimodalApplicationLifecycle,
    inject: [PlatformDatabaseClient, CoreHostPermissionStartup], useFactory: (database: PlatformDatabaseClient, permissions: CoreHostPermissionStartup) =>
      new MultimodalApplicationLifecycle(database, permissions) }], exports: [MultimodalApplicationLifecycle] })
  class Lifecycle {}
  const platform = PlatformServerModule.register({ imports: [PlatformDatabaseModule, core, Lifecycle, Dependencies], inject: [PlatformDatabaseClient],
    useFactory: (database: PlatformDatabaseClient) => database,
    guardProvider: { provide: "multimodal.guard", inject: [PlatformAuthGuard, MultimodalApplicationLifecycle, ModuleRef, token],
      useFactory: (guard: PlatformAuthGuard, lifecycle: MultimodalApplicationLifecycle, modules: ModuleRef, value: Assembly) => ({
        canActivate: (context: ExecutionContext) => lifecycle.runRequest(async () => {
          const result = withPlatformClientGuard(guard, modules.get(PlatformClientAuthService, { strict: false }), value.clientHttp).canActivate(context);
          return isObservable(result) ? lastValueFrom(result) : result;
        }) }) },
    coreHttpProvider: { provide: "multimodal.http", inject: [CORE_HOST_APPLICATION], useFactory: (application: CoreHostHttpApplication) => createPlatformCoreHttpAccess(application) },
    openApiDocument: createPlatformClientAuthOpenApi(createPlatformCoreOpenApi(createPlatformOpenApi(), [{ manifest: lock.cores[0].manifest, contribution: createMultimodalOpenApi() }])) });
  const clientIdentity = PlatformClientAuthModule.register({ imports: [platform, PlatformDatabaseModule],
    provider: { inject: [PlatformAuthenticationRepository, ConfigService, PlatformDatabaseClient],
      useFactory: (authentication: PlatformAuthenticationRepository, config: ConfigService, database: PlatformDatabaseClient) =>
        new PlatformClientAuthService(authentication, config, undefined, undefined, database) } });
  const business = MultimodalHttpModule.registerFactory({ imports: [Dependencies], inject: [token], useFactory: (value: Assembly) => value.multimodal });
  @Module({ imports: [Lifecycle, platform, clientIdentity, business], providers: [{ provide: APP_INTERCEPTOR, useExisting: MultimodalApplicationLifecycle }] })
  class MultimodalApplicationModule {}
  return MultimodalApplicationModule;
}
