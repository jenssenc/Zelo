/** 公共身份、有限事务、订阅和审计组成单一Core应用。行业HTTP/数据实现由宿主显式选择。 */
import type { CoreDeployedCatalogue, CoreDeploymentAvailability, CorePlatformRemovalSource } from "@rental-os/core-host";
import type { CoreScopeReference } from "@rental-os/core-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { PlatformCoreHostDependencies, PlatformCoreTransaction } from "./ports";
import type { CoreHostHttpApplication } from "./core-host.module";
import { composePlatformCoreManagement } from "./platform-core-management";
import { composePlatformCoreBindings } from "./platform-core-bindings";
import { composePlatformCoreManagementReads } from "./platform-core-management-reads";
import { createPlatformCoreCatalogueReader } from "./platform-core-catalogue";
import { composePlatformCoreSessionReader, type PlatformCoreSessionPermissionProjection } from "./platform-core-session";
import { composePlatformCoreScopeReader } from "./platform-core-scope";
import { composePlatformCoreHttpAccess } from "./platform-core-http-access";
import { composePlatformCoreRemovalReader } from "./platform-core-removal";
import { composePlatformCoreAdmission } from "./platform-core-admission";
import { composePlatformCoreAiConfiguration } from "./platform-core-ai-configuration";

export type PlatformCoreApplicationInput<Tx extends PlatformCoreTransaction> = PlatformCoreHostDependencies<Tx> & {
  catalogue: CoreDeployedCatalogue;
  /** SQL部署观察复用原主体事务；不在持锁时额外申请根数据库连接。 */
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  platformRemoval?: CorePlatformRemovalSource;
  /** 本人与能力目录共用同一Core精确权限投影，不能用原管理权限替代业务空间权限。 */
  permissionProjection?: PlatformCoreSessionPermissionProjection<Tx>;
  authorizeContainer?(transaction: Tx, user: SystemUserRow, scope: CoreScopeReference): Promise<void>;
};

export function composePlatformCoreApplication<Tx extends PlatformCoreTransaction>(input: PlatformCoreApplicationInput<Tx>): CoreHostHttpApplication {
  const shared = { database: input.database, users: input.users, audit: input.audit,
    term: input.term, deployment: input.catalogue.availability, deploymentForTransaction: input.deploymentForTransaction };
  const aiConfiguration = composePlatformCoreAiConfiguration(input);
  return {
    aiConfiguration,
    aiCapabilities: aiConfiguration.members,
    management: {
      admission: composePlatformCoreAdmission(shared),
      management: composePlatformCoreManagement(shared),
      bindings: composePlatformCoreBindings({ ...shared, registrations: input.catalogue.registrations,
        ...(input.authorizeContainer ? { authorizeContainer: input.authorizeContainer } : {}) }),
      registered: createPlatformCoreCatalogueReader(input),
      ...(input.platformRemoval ? { removal: composePlatformCoreRemovalReader({ ...input, platform: input.platformRemoval }) } : {}),
      reads: composePlatformCoreManagementReads(shared)
    },
    session: composePlatformCoreSessionReader(input),
    scope: composePlatformCoreScopeReader({ ...shared, catalogue: input.catalogue }),
    http: input.catalogue.http,
    authorizeHttp: composePlatformCoreHttpAccess(input)
  };
}
