/** 由真实宿主静态供给原Core范围/动作和同一经营占用实例；不创建User、JWT、数据库或第二执行账。 */
import type { CoreServiceIdentityAuthority, PlatformServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import type { PlatformCommerceRuntime } from "../commerce";
import { PlatformServiceIdentityManagement } from "./authority";
import { createCommerceServiceIdentityEntitlements } from "./commerce";
import { ServiceIdentitiesApplication } from "./service";
import { ServiceIdentityHttpApplication, type ServiceHttpOperation } from "./http";
import type { ServiceIdentityDatabase, ServiceIdentityTransaction } from "./store";

export interface ServiceIdentityParticipants<Tx extends ServiceIdentityTransaction> {
  cores: readonly CoreServiceIdentityAuthority<Tx>[];
  platform?: readonly PlatformServiceIdentityAuthority<Tx>[];
  operations: readonly ServiceHttpOperation<Tx>[];
}
export function createPlatformServiceIdentities<Tx extends ServiceIdentityTransaction & PlatformAuthTransaction>(options: {
  database: ServiceIdentityDatabase<Tx>; authentication: PlatformAuthenticationRepository;
  commerce: PlatformCommerceRuntime; participants: ServiceIdentityParticipants<Tx>;
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(options.authentication, Date.now,
    { read: (tx, input) => options.authentication.readCurrentIdentityInPostgresTransaction(tx, input) });
  const management = new PlatformServiceIdentityManagement(principals);
  const services = new ServiceIdentitiesApplication(options.database, management, options.participants.cores,
    createCommerceServiceIdentityEntitlements<Tx>(options.commerce), options.participants.platform);
  return new ServiceIdentityHttpApplication(services, options.database, options.participants.operations);
}
