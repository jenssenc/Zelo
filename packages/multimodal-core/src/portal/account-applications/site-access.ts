/** 官网申请专用租户准入。访客来自站点宿主，不把网页访问者当成后台成员或货主。 */
import { PlatformCoreAccess, type PlatformCoreTermPolicy, type PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import { MULTIMODAL_CORE_ID, MultimodalError } from "../../contracts";
import { readMultimodalPlatformFact } from "../../platform-facts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { createAccountSiteHandlers, type IntakeHost } from "./site";

type Address={ip?:string;socket?:{remoteAddress?:string}};
type SiteAccessTenantRow={id:string;status:string};
type SiteAccessGrantRow={tenantId:string;coreId:string;state:string;revision:string|number|bigint;operationId:string};
type LegacyGrant = Omit<SiteAccessGrantRow, "tenantId" | "coreId">;
type Scope<Tx extends PlatformCoreTransaction & MultimodalSqlTransaction,Request extends Address>=
  Pick<IntakeHost<Tx,Request>,"verify"|"limits"|"database">&{
    term:PlatformCoreTermPolicy<Tx>;
    deployment:CoreDeploymentAvailability;
    deploymentForTransaction(tx:Tx):CoreDeploymentAvailability;
    /** 已接入原事务读口的宿主须成对提供。新装配使用统一平台事实桥。 */
    readTenantIn?(tx:Tx,tenantId:string):Promise<SiteAccessTenantRow[]>;
    readCoreGrantIn?(tx:Tx,tenantId:string,coreId:string):Promise<LegacyGrant[]>;
  };

export function createAccountSiteAccess<Tx extends PlatformCoreTransaction & MultimodalSqlTransaction,Request extends Address>(
  scope:Scope<Tx,Request>,service:Parameters<typeof createAccountSiteHandlers>[1]
) {
  const access=new PlatformCoreAccess(scope.term,scope.deployment,tx=>scope.deploymentForTransaction(tx));
  const deny=()=>new MultimodalError("denied","请核实本站准入及申请办理范围");
  const current=new WeakMap<Tx,Promise<void>>();
  const readTenant = scope.readTenantIn?.bind(scope), readGrant = scope.readCoreGrantIn?.bind(scope);
  if (Boolean(readTenant) !== Boolean(readGrant)) throw deny();
  return createAccountSiteHandlers<Tx,Request>({
    database:scope.database,limits:scope.limits,verify:(request,action,tx)=>scope.verify(request,action,tx),
    requireNewBusiness:(tx,tenantId)=>access.requireNewBusiness(tx,tenantId),
    async currentIn(tx,tenantId) {
      if("$transaction" in tx)throw deny();
      const tenants = readTenant ? await readTenant(tx, tenantId)
        : await readMultimodalPlatformFact<SiteAccessTenantRow[]>(tx, "portal.account_tenant", [tenantId]);
      if(tenants.length!==1 || tenants[0].id!==tenantId || tenants[0].status.toLowerCase()!=="active")throw deny();
      const grants = readGrant
        ? (await readGrant(tx, tenantId, MULTIMODAL_CORE_ID)).map(row => ({ tenantId, coreId: MULTIMODAL_CORE_ID, ...row }))
        : await readMultimodalPlatformFact<SiteAccessGrantRow[]>(tx, "portal.account_grant", [tenantId]);
      if(grants.length!==1 || grants[0].tenantId!==tenantId || grants[0].coreId!==MULTIMODAL_CORE_ID || grants[0].state!=="enabled")throw deny();
      // 部署完整性只在同一事务内复用。每次仍核对实时准入和绑定版本。
      let available=current.get(tx);
      if(!available) {
        available=scope.deploymentForTransaction(tx).requireAvailable(MULTIMODAL_CORE_ID,tenantId);
        current.set(tx,available);
      }
      await available;
      await access.requireBusinessAdmission(tx,MULTIMODAL_CORE_ID);
      const binding=await access.binding(tx,{tenantId,coreId:MULTIMODAL_CORE_ID});
      if(!binding)throw deny();
      return {binding,grant:{...grants[0],revision:Number(grants[0].revision)}};
    }
  },service);
}
