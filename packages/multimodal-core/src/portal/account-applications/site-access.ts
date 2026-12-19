/** 官网申请专用租户准入。访客来自站点宿主，不把网页访问者当成后台成员或货主。 */
import { PlatformCoreAccess, type PlatformCoreTermPolicy, type PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import { MULTIMODAL_CORE_ID, MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { createAccountSiteHandlers, type IntakeHost } from "./site";

type Address={ip?:string;socket?:{remoteAddress?:string}};
type SiteAccessTenantRow={id:string;status:string};
type SiteAccessGrantRow={state:string;revision:bigint|number;operationId:string};
type Scope<Tx extends PlatformCoreTransaction & MultimodalSqlTransaction,Request extends Address>=
  Pick<IntakeHost<Tx,Request>,"verify"|"limits"|"database">&{
    term:PlatformCoreTermPolicy<Tx>;
    deployment:CoreDeploymentAvailability;
    deploymentForTransaction(tx:Tx):CoreDeploymentAvailability;
    /** 宿主负责在原事务内按共享锁读取租户与 Core 授权，禁止 Core 直查平台表。 */
    readTenantIn(tx:Tx,tenantId:string):Promise<SiteAccessTenantRow[]>;
    readCoreGrantIn(tx:Tx,tenantId:string,coreId:string):Promise<SiteAccessGrantRow[]>;
  };

export function createAccountSiteAccess<Tx extends PlatformCoreTransaction & MultimodalSqlTransaction,Request extends Address>(
  scope:Scope<Tx,Request>,service:Parameters<typeof createAccountSiteHandlers>[1]
) {
  const access=new PlatformCoreAccess(scope.term,scope.deployment,tx=>scope.deploymentForTransaction(tx));
  const deny=()=>new MultimodalError("denied","请核实本站准入及申请办理范围");
  const current=new WeakMap<Tx,Promise<void>>();
  return createAccountSiteHandlers<Tx,Request>({
    database:scope.database,limits:scope.limits,verify:(request,action,tx)=>scope.verify(request,action,tx),
    requireNewBusiness:(tx,tenantId)=>access.requireNewBusiness(tx,tenantId),
    async currentIn(tx,tenantId) {
      if("$transaction" in tx)throw deny();
      const tenants=await scope.readTenantIn(tx,tenantId);
      if(tenants.length!==1 || tenants[0].id!==tenantId || tenants[0].status.toLowerCase()!=="active")throw deny();
      const grants=await scope.readCoreGrantIn(tx,tenantId,MULTIMODAL_CORE_ID);
      if(grants.length!==1 || grants[0].state!=="enabled")throw deny();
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
      return {binding,grant:{...grants[0],tenantId,coreId:MULTIMODAL_CORE_ID,revision:Number(grants[0].revision)}};
    }
  },service);
}
