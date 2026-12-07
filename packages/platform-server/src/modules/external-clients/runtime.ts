/** 一个选装实例共享原DB/Auth/SMS；宿主确认正式数据与Core参加者后才能提供入口。 */
import type { ConfigService } from "@nestjs/config";
import { ServiceUnavailableException } from "@nestjs/common";
import type { CorePublicPortalContribution, CorePublicMediaParticipant } from "@rental-os/core-contracts/public-portal";
import type { RegisteredClientCoreHttpAccess } from "../client-auth/guard";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import type { PlatformClientAuthService } from "../client-auth/service";
import type { TenantIntegrationRuntimeService } from "../integrations/tenant-integration.runtime.service";
import { ClientVerificationService, type PublicGrantRow } from "./verification";
import { ExternalCustomerService, type CustomerLifecycleParticipant } from "./service";
import { ExternalClientAuthService } from "./auth";
import { PublicPortalService, type TrustedPublicSite } from "./public-portal";
import type { ExternalClientPolicy, ExternalClientCoreCatalogue } from "@rental-os/platform-contracts/external-client";
import type { ExternalClientDatabase, ExternalClientTransaction } from "./store";
import { PublicMediaService, type PublicMediaStorage } from "./public-media";
export interface ExternalClientParticipants<Tx extends ExternalClientTransaction> {
  readonly cores?: readonly CorePublicPortalContribution<Tx>[];
  readonly publications?: readonly CorePublicMediaParticipant<Tx>[];
  readonly lifecycle?: readonly CustomerLifecycleParticipant<Tx>[];
  readonly validateCorePolicy?: (tx: Tx, policy: ExternalClientPolicy, tenantId: string) => Promise<void>;
  readonly coreCatalogue?: () => readonly ExternalClientCoreCatalogue[];
  readonly requireCore?: (tx: Tx, tenantId: string, coreId: string, purpose: "business" | "original_receipt", startsNewBusiness: boolean) => Promise<void>;
  readonly checkGrant?: (tx: Tx, grant: PublicGrantRow, purpose: "business" | "original_receipt") => Promise<void>;
  readonly clientCoreHttp?: (customers: ExternalCustomerService<Tx>) => RegisteredClientCoreHttpAccess;
  /** 直接接原createPublicClientTaskAuthority；不提供默认关系、恒真场景或额外Runtime。 */
  readonly customerAgentPermissions?: (customers: ExternalCustomerService<Tx>) =>
    (reader: Pick<Tx, "$queryRaw">, subject: { tenantId: string; userId: string }, transaction?: Tx) => Promise<readonly string[]>;
}
export function createExternalClientRuntime<Tx extends ExternalClientTransaction>(input: {
  database: ExternalClientDatabase<Tx>; authentication: PlatformAuthenticationRepository; config: ConfigService;
  sms: Pick<TenantIntegrationRuntimeService, "hasEnabledProvider" | "sendVerificationSms">;
  sites: readonly TrustedPublicSite[]; participants?: ExternalClientParticipants<Tx>;
  fileStorage?: PublicMediaStorage<Tx>;
  /** 真实宿主在原迁移账和物理结构上核本片追加数据；缺此参加者不能启用。 */
  requireData(): Promise<void>;
}) {
  const participants = input.participants ?? {}, cores = participants.cores ?? [];
  if (cores.length && !participants.requireCore || cores.some(core => core.declaration.operations.some(operation => operation.purpose === "verified_action")) && !participants.checkGrant)
    throw new Error("公开Core需要实际准入，办理操作还需要对象权威参加者");
  const verification = new ClientVerificationService({ database: input.database, secret: input.config.get<string>("AUTH_TOKEN_SECRET")?.trim() ?? "",
    sms: input.sms, checkGrant: participants.checkGrant });
  const customers = new ExternalCustomerService({ database: input.database, verification, users: input.authentication,
    lifecycle: participants.lifecycle, validateCorePolicy: participants.validateCorePolicy, coreCatalogue: participants.coreCatalogue, websites: input.sites });
  const auth = new ExternalClientAuthService(input.authentication, input.config, customers, input.database);
  const portal = new PublicPortalService({ database: input.database, verification, sites: input.sites, cores,
    requireCore: participants.requireCore ?? (async () => { throw new Error("未装配公开Core"); }),
    checkGrant: participants.checkGrant ?? (async () => { throw new Error("未装配办理Core"); }) });
  const publications = participants.publications ?? [];
  if (publications.some(value => !cores.some(core => core.manifest.id === value.coreId))) throw new Error("公开文件Core必须在同一公开清单中登记");
  const media = new PublicMediaService({ database: input.database, portal, publications, storage: input.fileStorage,
    requireCore: participants.requireCore ?? (async () => { throw new Error("未装配公开Core"); }) });
  let ready = false;
  return { auth, customers, verification, portal, media, clientCoreHttp: participants.clientCoreHttp?.(customers),
    customerAgentPermissions: participants.customerAgentPermissions?.(customers),
    async onModuleInit() { await input.requireData(); ready = true; },
    assertReady() { if (!ready) throw new ServiceUnavailableException("外部客户数据尚未核定"); } };
}
/** HTTP只消费无事务参数的应用面，实际Tx类型保留在装配方，不能向另一宿主泄漏Native。 */
export interface ExternalClientRuntime {
  readonly auth: PlatformClientAuthService & { assertRefreshTenant(refreshToken: string, tenantId: string): Promise<void> };
  readonly customers: Pick<ExternalCustomerService, "policy" | "managementPolicy" | "savePolicy" | "register" | "smsLogin" | "resetPassword"
    | "receipt" | "cancelOriginal" | "registrationProgress" | "closureProgress" | "ownAccount" | "changePhone" | "requestClosure" | "accounts" | "invite" | "applications" | "decideApplication" | "setActive" | "coreCatalogue" | "managementReceipt" | "cancelManagementOperation" | "inspectApplication" | "websites">;
  readonly verification: Pick<ClientVerificationService, "request" | "read" | "verify" | "cancel" | "limitCredentialSubmission">;
  readonly portal: Pick<PublicPortalService, "site" | "registered" | "execute" | "entries" | "verifyAction" | "verificationOriginal" | "prepare" | "preparationStatus" | "cancelPreparation">;
  readonly media: Pick<PublicMediaService<ExternalClientTransaction>, "download">;
  readonly clientCoreHttp?: RegisteredClientCoreHttpAccess;
  onModuleInit(): Promise<void>;
  assertReady(): void;
}
export const PLATFORM_EXTERNAL_CLIENTS = Symbol("platform.external-clients.runtime");
