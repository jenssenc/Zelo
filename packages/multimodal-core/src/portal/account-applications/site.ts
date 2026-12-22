/** 站点写入与进度查询的服务端适配。只接受宿主核定的访客，不接收浏览器自报的租户、站点或用户身份。 */
import { z } from "zod";
import { CoreBindingSchema, TenantCoreGrantSchema, isCoreVersionSupported } from "@rental-os/core-contracts";
import { consumeRateLimitBucket, clientAddress, hashRateLimitScope } from "@rental-os/platform-server/public-rate-limit";
import { MULTIMODAL_CORE_ID, MULTIMODAL_DATA_READABLE, MultimodalError } from "../../contracts";
import { PlatformId, Revision } from "../../enterprise-contracts";
import type { MultimodalSqlClient, MultimodalSqlTransaction } from "../../postgres";
import { SITE_APPLICATIONS, type createApplicationServices } from "./services";
import { InvalidApplicationInput } from "./service";
import { applicantPartition } from "./applicant";

const scope = z.object({
  siteId:PlatformId,siteRevision:Revision,tenantId:PlatformId,visitorRef:PlatformId,
  bindingId:PlatformId,authorizedAction:z.enum(["read","submit"])
}).strict();
type Action = z.infer<typeof scope>["authorizedAction"];
type Window = {limit:number;windowSeconds:number};
type Service = ReturnType<typeof createApplicationServices>["siteAccountApplications"];
export interface IntakeHost<Tx extends MultimodalSqlTransaction,Request extends Parameters<typeof clientAddress>[0]> {
  database:MultimodalSqlClient<Tx>;
  /** 原宿主核实站点、来源、访问凭据和本次动作，不能以匿名内容读权批准提交。 */
  verify(request:Request,action:Action,tx?:Tx):Promise<z.infer<typeof scope>>;
  /** 读取同事务已锁定的租户授权、部署及数据绑定。 */
  currentIn(tx:Tx,tenantId:string):Promise<{grant:unknown;binding:unknown}>;
  requireNewBusiness(tx:Tx,tenantId:string):Promise<void>;
  limits:Record<Action,{address:Window;visitor:Window}>;
}
const denied=()=>new MultimodalError("denied","请使用提交申请的原站点和访问身份");
const validWindow=z.object({limit:Revision,windowSeconds:z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER/1000))}).strict();

/** 由受控站点宿主单独挂载。限流先独立提交，原申请、审计和末次复权在同一个业务事务。 */
export function createAccountSiteHandlers<Tx extends MultimodalSqlTransaction, Request extends Parameters<typeof clientAddress>[0]>(
  host:IntakeHost<Tx,Request>, service:Service
) {
  async function run<T>(request:Request,action:Action,work:(tx:Tx,context:Parameters<Service["submitIn"]>[0],
    identity:z.infer<typeof scope>)=>Promise<T>) {
    const initial=scope.parse(await host.verify(request,action));
    if(initial.authorizedAction!==action || !initial.visitorRef.trim() || !initial.siteId.trim())throw denied();
    const {tenantId,siteId,visitorRef}=initial;
    const address=clientAddress(request),now=Date.now();
    const store={ $transaction:<T>(work:(tx:Tx)=>Promise<T>)=>host.database.$transaction(work,{isolationLevel:"ReadCommitted"}) };
    for(const source of ["address","visitor"] as const){
      const {limit,windowSeconds}=validWindow.parse(host.limits[action][source]);
      const key=JSON.stringify([tenantId,siteId,source==="address"?address:visitorRef]);
      const hits=await consumeRateLimitBucket(store,{code:"multimodal_site_application_"+action+"_"+source,windowSeconds},key,now);
      if(hits>limit)throw new MultimodalError("denied","申请操作较频繁，请稍后再试");
    }
    return store.$transaction(async tx=>{
      if(!tx || "$transaction" in tx)throw denied();
      let stamp:string|undefined;
      const current=async(expected:Action)=>{
        if(action!==expected)throw denied();
        const verified=scope.parse(await host.verify(request,action,tx));
        if(JSON.stringify(verified)!==JSON.stringify(initial))throw denied();
        const originals=await host.currentIn(tx,tenantId);
        const grant=TenantCoreGrantSchema.parse(originals.grant),binding=CoreBindingSchema.parse(originals.binding);
        if(grant.state!=="enabled" || grant.tenantId!==tenantId || grant.coreId!==MULTIMODAL_CORE_ID
          || binding.tenantId!==tenantId || binding.coreId!==MULTIMODAL_CORE_ID || binding.bindingId!==initial.bindingId
          || binding.container || !isCoreVersionSupported(binding.dataVersion,MULTIMODAL_DATA_READABLE))throw denied();
        const version=JSON.stringify([grant.revision,grant.operationId,binding.revision,binding.dataVersion]);
        if(stamp!==undefined && stamp!==version)throw denied();
        stamp=version;
      };
      await current(action);
      if(action==="submit")await host.requireNewBusiness(tx,tenantId);
      const context={tenantId,visitorRef:hashRateLimitScope(JSON.stringify([tenantId,siteId,visitorRef])),tx,assertCurrent:current};
      const value=await work(tx,context,initial);
      // 审计已追加，仍在原提交点之前。访客或站点失效必须回滚本次申请。
      await current(action);
      return value;
    });
  }
  return {
    access:(request:Request)=>run(request,"read",async(tx,context,identity)=>{
      // 可查原件和可提交分开判断。这里只读准入，不生成申请，也不把响应当成后续授权。
      let submit=false;
      try {
        const write=scope.parse(await host.verify(request,"submit",tx));
        if(JSON.stringify(write)===JSON.stringify({...identity,authorizedAction:"submit"})) {
          await host.requireNewBusiness(tx,identity.tenantId);
          submit=true;
        }
      } catch { /* 仍允许核对原申请，提交时必须重新验证。 */ }
      return SITE_APPLICATIONS.access.response.parse({read:true,submit,partition:applicantPartition(context.visitorRef)});
    }),
    mine:(request:Request,query:unknown)=>run(request,"read",async(_,context)=>{
      const input=SITE_APPLICATIONS.mine.query.safeParse(query);
      if(!input.success)throw new InvalidApplicationInput("请核对分页定位");
      return SITE_APPLICATIONS.mine.response.parse(await service.mineIn(context,input.data.after));
    }),
    submit:(request:Request,body:unknown)=>run(request,"submit",async(_,context)=>{
      const parsed=SITE_APPLICATIONS.submit.body.safeParse(body);
      if(!parsed.success)throw new InvalidApplicationInput("请核对申请资料");
      return SITE_APPLICATIONS.submit.response.parse(await service.submitIn(context,parsed.data));
    }),
    version:(request:Request,params:unknown)=>run(request,"read",async(_,context)=>{
      const route=SITE_APPLICATIONS.version;
      const parsed=route.params.extend({revision:z.union([Revision,z.string().regex(/^[1-9][0-9]{0,15}$/)])}).safeParse(params);
      if(!parsed.success || !Number.isSafeInteger(Number(parsed.data.revision)))throw new InvalidApplicationInput("请核对提交编号及版本");
      return route.response.parse(await service.versionIn(context,{...parsed.data,revision:Number(parsed.data.revision)}));
    }),
    progress:(request:Request,params:unknown)=>run(request,"read",async(_,context)=>{
      const parsed=SITE_APPLICATIONS.progress.params.safeParse(params);
      if(!parsed.success)throw new InvalidApplicationInput("请核对提交编号");
      return SITE_APPLICATIONS.progress.response.parse(await service.progressIn(context,parsed.data));
    })
  };
}
