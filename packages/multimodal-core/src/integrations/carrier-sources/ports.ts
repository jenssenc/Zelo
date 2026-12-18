/** 原宿主显式传同一Native及已绑定仓储；本参加者不创建身份、事务、业务账或渠道。 */
import type { PlatformAuthTransaction } from "@rental-os/platform-server/auth-store";
import type { PlatformIdentityRepository } from "@rental-os/platform-server/identity";
import type { ServiceIdentityTransaction } from "@rental-os/platform-server/service-identities";
import type { SqlRateLimitTransaction } from "@rental-os/platform-server/public-rate-limit";
import type { OrdersRepository } from "../../orders/ports";
import type { DirectoryRepository } from "../../directory";
import type { CarrierContext, CarrierSources } from "../carriers/ports";

export type CarrierSourceNative = PlatformAuthTransaction & ServiceIdentityTransaction & SqlRateLimitTransaction;
export interface CarrierSourceRepositories<Native> {
  native: Native; tenantId: string;
  orders: Pick<OrdersRepository, "get" | "version" | "page" | "project" | "projectVersion" | "projectOrders" | "projectShares" | "projectPage" | "operation">;
  directory: Pick<DirectoryRepository, "party" | "page">;
}
export interface CarrierSourceOptions<Native extends CarrierSourceNative> {
  authentication: Pick<PlatformIdentityRepository, "findUserByIdInPostgresTransaction">;
  repositoriesIn(context: CarrierContext<Native>): Promise<CarrierSourceRepositories<Native>>;
  /** 扩展仅可消费原静态目标/原待办；未提供时不启用对应能力。 */
  external?: Pick<CarrierSources<Native>, "outboundReadinessIn" | "discrepancyIn" | "conflictIn">;
}
export async function carrierRepositoriesIn<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>, context: CarrierContext<Native>) {
  if (!context.native || "$transaction" in context.native) throw new Error("carrier_requires_original_native");
  const source = await options.repositoriesIn(context);
  if (source.native !== context.native || source.tenantId !== context.tenantId) throw new Error("carrier_source_native_mismatch");
  return source;
}
