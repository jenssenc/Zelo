/** 持久发现排期只调用登记来源；短事务固化原查询，事务外运输，原页经同一ServiceIdentity接回候选用例。 */
import { randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreTransaction, PlatformCoreBusinessAudit } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceAudit } from "@rental-os/platform-server/service-identities";
import { CrmError, CRM_CORE_ID, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmAcquisition } from "./acquisition-postgres";
import { CrmAcquisitionPlanSchema, CrmAcquisitionReceiptSchema, CrmAcquisitionIngressReceiptSchema,
  type CrmAcquisitionPlan, type CrmAcquisitionReceipt } from "./acquisition-contracts";
import type { CrmAcquisitionService } from "./acquisition-service";
import type { CrmAcquisitionProof, CrmAcquisitionAction, createCrmAcquisitionAuthority } from "./acquisition-platform";
import { PostgresCrmAcquisitionDiscovery, claimCrmAcquisitionDiscovery, type CrmDiscoveryClaim } from "./acquisition-discovery-postgres";
import { requireCrmDiscoverySource, type CrmAcquisitionDiscoverySource, type CrmPreparedDiscoverySource } from "./acquisition-discovery-source";
import { ScheduleCrmDiscoverySchema, ControlCrmDiscoverySchema, CrmDiscoveryRunSchema, CrmDiscoveryQuerySchema,
  CrmDiscoveryPageSchema, CrmDiscoveryViewSchema, CrmDiscoveryOptionsSchema,
  type CrmDiscoveryRun, type CrmDiscoveryQuery, type CrmDiscoveryPage } from "./acquisition-discovery-contracts";

async function clock<Tx extends PlatformCoreTransaction>(tx: Tx) {
  const rows = await tx.$queryRaw<Array<{ at: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS at`;
  if (rows.length !== 1 || !(rows[0].at instanceof Date) || !Number.isFinite(rows[0].at.getTime())) throw new CrmError("state_conflict", "原发现时钟不可核定");
  return rows[0].at;
}
type Patch = Partial<Pick<CrmDiscoveryRun, "state" | "notice" | "nextAt" | "pendingQueryId" | "queriesReserved" | "cycle" | "cursor">>;
export class CrmAcquisitionDiscoveryService<Tx extends PlatformCoreTransaction> {
  private readonly sources: ReadonlyMap<string, CrmAcquisitionDiscoverySource<Tx>>;
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authorization: ReturnType<typeof createCrmAcquisitionAuthority<Tx>>;
    acquisition: CrmAcquisitionService<Tx>; audit: PlatformCoreBusinessAudit<Tx>; sources?: readonly CrmAcquisitionDiscoverySource<Tx>[];
    workerState?: () => "disabled" | "stopped" | "running" }) {
    const sources = input.sources ?? [];
    if (sources.length > 20 || new Set(sources.map(source => source.descriptor.id)).size !== sources.length) throw new Error("crm_discovery_source_catalogue_invalid");
    this.sources = new Map(sources.map(source => [source.descriptor.id, requireCrmDiscoverySource(source)]));
  }
  get configured() { return this.sources.size !== 0; }
  private worker() { return this.input.workerState?.() ?? "disabled"; }
  private async lock(tx: Tx, tenantId: string) { await new PostgresCrmRepository(tx,tenantId,async()=>{throw Error("Discovery cannot change settings");}).lockSettings(); }
  private acquisition(tx: Tx, tenantId: string) {
    return new PostgresCrmAcquisition(tx,tenantId,(userId,fingerprint,result)=>this.input.audit.recordCoreBusinessReceipt(tx,{
      tenantId,userId,coreId:CRM_CORE_ID,targetType:"crm-acquisition-discovery",targetId:result.discoveryId??result.planId,
      operationId:result.operationId,revision:result.revision,fingerprint,state:result.action }));
  }
  private async plan(store: PostgresCrmAcquisition<Tx>, planId: string, ownerId: string) {
    const plan = await store.readPlan(CrmIdSchema.parse(planId),ownerId);
    if (!plan) throw new CrmError("not_found", "发现计划不在当前本人范围");
    return plan;
  }
  private changed(run: CrmDiscoveryRun, patch: Patch, at: Date) {
    if (run.revision >= Number.MAX_SAFE_INTEGER) throw new CrmError("state_conflict", "原发现修订已达上限");
    return CrmDiscoveryRunSchema.parse({ ...run,...patch,revision:run.revision+1,updatedAt:at.toISOString() });
  }
  private async human<T>(principal: CorePrincipal, action: CrmAcquisitionAction, purpose: "business" | "original_receipt",
    work: (tx: Tx, store: PostgresCrmAcquisition<Tx>, proof: CrmAcquisitionProof) => Promise<T>) {
    return this.input.database.$transaction(tx=>this.input.authorization.human(tx,principal,action,purpose,async proof=>{
      await this.lock(tx,principal.tenantId);return work(tx,this.acquisition(tx,principal.tenantId),proof);
    }),{isolationLevel:"ReadCommitted",timeout:30_000});
  }
  private async operation(principal: CorePrincipal, planId: string, action: CrmAcquisitionAction, operationId: string, fingerprint: string,
    work: (tx: Tx, store: PostgresCrmAcquisition<Tx>, proof: CrmAcquisitionProof, checks: Array<()=>Promise<void>>) => Promise<CrmAcquisitionReceipt>) {
    const original = async (store: PostgresCrmAcquisition<Tx>) => {
      const value=await store.originalOperation(operationId);if(!value)return;
      if(value.actorId!==principal.subjectId||value.fingerprint!==fingerprint||value.result.planId!==planId)
        throw new CrmError("operation_conflict","原发现操作键已有其他输入");
      await this.plan(store,planId,principal.subjectId);return value.result;
    };
    const prior=await this.human(principal,"read","original_receipt",async(_tx,store)=>original(store));if(prior)return prior;
    return this.human(principal,action,"business",async(tx,store,proof)=>{
      const prior=await original(store);if(prior)return prior;
      if(!proof.discoveryAvailable)throw new CrmError("denied","当前绑定尚未提供发现排期与原查询账");
      const checks:Array<()=>Promise<void>>=[],result=CrmAcquisitionReceiptSchema.parse(await work(tx,store,proof,checks));
      await store.saveOperation(principal.subjectId,fingerprint,result);for(const check of checks)await check();return result;
    });
  }
  private validPlan(plan: CrmAcquisitionPlan, run: CrmDiscoveryRun | undefined, proof: CrmAcquisitionProof, at: Date) {
    const publication=plan.publication;
    if(!publication||!["published","running"].includes(plan.state)||publication.delegationHash!==proof.delegationHash
      ||Date.parse(publication.definition.expiresAt)<=at.getTime()
      ||run&&(run.publishedVersion!==publication.version||run.publicationHash!==requestFingerprint(publication)||run.delegationHash!==proof.delegationHash))
      throw new CrmError("denied","原发现计划、期限或委托已停止，须明确处理原结果及重新发布");
    return publication;
  }
  private async prepared(tx: Tx, tenantId: string, run: CrmDiscoveryRun, purpose: "business" | "original_receipt") {
    const source=this.sources.get(run.source.sourceId);
    if(!source||source.descriptor.version!==run.source.sourceVersion)throw new CrmError("state_conflict","原发现来源尚未装配");
    const prepared=await source.prepare(tx,{tenantId,ownerId:run.ownerId,planId:run.planId,fields:run.fields,purpose,reference:run.source});
    if(!prepared)throw new CrmError("state_conflict","原发现连接不可用，不能改连接或查询键恢复");
    return prepared;
  }
  async options(principal: CorePrincipal, planId: string) {
    return this.human(principal,"read","business",async(tx,store,proof)=>{
      await this.plan(store,planId,principal.subjectId);
      const sources:Array<CrmAcquisitionDiscoverySource<Tx>["descriptor"]>=[];
      if(proof.discoveryAvailable)for(const source of this.sources.values()){
        const prepared=await source.prepare(tx,{tenantId:principal.tenantId,ownerId:principal.subjectId,planId,fields:["name"],purpose:"business"});
        if(prepared)await prepared.withIdentity(tx,async()=>{sources.push(source.descriptor);});
      }
      const settings=await new PostgresCrmRepository(tx,principal.tenantId,async()=>{throw Error("Discovery cannot change settings");}).settings();
      if(!settings)throw new CrmError("not_initialized","原CRM时区尚未提供");
      return CrmDiscoveryOptionsSchema.parse({available:proof.discoveryAvailable,worker:this.worker(),sources,timeZone:settings.timeZone,
        cumulativeQueriesReserved:proof.discoveryAvailable?await new PostgresCrmAcquisitionDiscovery(tx,principal.tenantId).cumulative(planId):0});
    });
  }
  private async view(tx: Tx, planId: string, ownerId: string, tenantId: string, available: boolean, id?: string) {
    const store=new PostgresCrmAcquisitionDiscovery(tx,tenantId),run=available?(id?(await store.read(id,ownerId))?.value:await store.latest(planId,ownerId)):undefined;
    if(id&&available&&(!run||run.planId!==planId))throw new CrmError("not_found","发现委托不在当前本人计划范围");
    const pending=run?.pendingQueryId?await store.query(run.pendingQueryId):undefined;
    if(run?.pendingQueryId&&(!pending||pending.runId!==run.id||pending.planId!==planId||pending.ownerId!==ownerId))
      throw new CrmError("state_conflict","原发现委托缺少匹配查询");
    const projected=run?(({cursor:_cursor,delegationHash:_delegation,publicationHash:_publication,source,...rest})=>
      ({...rest,source:{id:source.sourceId,version:source.sourceVersion}}))(run):null;
    return CrmDiscoveryViewSchema.parse({available,run:projected,worker:this.worker(),cumulativeQueriesReserved:available?await store.cumulative(planId):0,
      pending:pending?{id:pending.id,state:pending.state,issuedAt:pending.request.issuedAt,recordedAt:pending.page?.observedAt??null,
        receivedRows:pending.page?.status==="received"?pending.page.items.length:null,appliedRows:pending.receipts.length}:null});
  }
  read(principal: CorePrincipal, planId: string, id?: string) {
    if(id)CrmIdSchema.parse(id);
    return this.human(principal,"read","original_receipt",async(tx,store,proof)=>{
      await this.plan(store,planId,principal.subjectId);return this.view(tx,planId,principal.subjectId,principal.tenantId,proof.discoveryAvailable,id);
    });
  }
  schedule(principal: CorePrincipal, planId: string, input: unknown) {
    const command=ScheduleCrmDiscoverySchema.parse(input),fingerprint=requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.discovery.schedule",planId,command]);
    return this.operation(principal,planId,"discover",command.operationId,fingerprint,async(tx,acquisition,proof,checks)=>{
      if(this.worker()!=="running")throw new CrmError("state_conflict","当前宿主未启用真实发现消费，不能建立新排期");
      const plan=await this.plan(acquisition,planId,principal.subjectId),at=await clock(tx),publication=this.validPlan(plan,undefined,proof,at);
      if(plan.revision!==command.expectedRevision)throw new CrmError("revision_conflict","原获客计划已变化");
      if(new Date(command.firstAt).toISOString()!==command.firstAt||Date.parse(command.firstAt)<=at.getTime()||command.firstAt>=publication.definition.expiresAt)
        throw new CrmError("state_conflict","发现排期须为原期限内明确的未来时间");
      const store=new PostgresCrmAcquisitionDiscovery(tx,principal.tenantId);
      if((await store.blockers(planId)).active)throw new CrmError("state_conflict","请先停止原发现委托并核定未决查询，不能重复排期");
      if(await store.cumulative(planId)>=command.queryLimit)throw new CrmError("state_conflict","原计划累计查询额度已达本次上限，不能恢复清零");
      const source=this.sources.get(command.sourceId);
      if(!source||source.descriptor.version!==command.sourceVersion)throw new CrmError("state_conflict","发现来源未实际装配");
      const prepared=await source.prepare(tx,{tenantId:principal.tenantId,ownerId:principal.subjectId,planId,fields:command.fields,purpose:"business"});
      if(!prepared)throw new CrmError("state_conflict","真实发现连接或来源额度不可用");
      await this.input.authorization.requireNewBusiness(tx,principal.tenantId);
      return prepared.withIdentity(tx,async lease=>{
        const value=CrmDiscoveryRunSchema.parse({id:`dq${requestFingerprint([principal.tenantId,planId,command.operationId]).slice(0,32)}`,planId,ownerId:principal.subjectId,
          revision:1,publishedVersion:publication.version,publicationHash:requestFingerprint(publication),delegationHash:proof.delegationHash,source:prepared.reference,
          fields:command.fields,intervalMinutes:command.intervalMinutes,pageSize:command.pageSize,queryLimit:command.queryLimit,
          state:"running",notice:"none",queriesReserved:0,cycle:1,cursor:null,pendingQueryId:null,nextAt:command.firstAt,createdAt:at.toISOString(),updatedAt:at.toISOString()});
        await store.insert(value);
        const next=CrmAcquisitionPlanSchema.parse({...plan,discoveryStarted:true,revision:plan.revision+1,updatedAt:at.toISOString()});
        await acquisition.updatePlan(plan,next);await acquisition.version("plan",next,"discovery_scheduled",principal.subjectId,at,command.reason);
        checks.push(lease.revalidate,()=>prepared.assertCurrent(tx));
        return {operationId:command.operationId,planId,candidateId:null,discoveryId:value.id,revision:value.revision,action:"discovery_scheduled"};
      });
    });
  }
  control(principal: CorePrincipal, planId: string, id: string, input: unknown) {
    CrmIdSchema.parse(id);const command=ControlCrmDiscoverySchema.parse(input),fingerprint=requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.discovery.control",planId,id,command]);
    return this.operation(principal,planId,command.action==="resume"?"discover":"control",command.operationId,fingerprint,async(tx,acquisition,proof,checks)=>{
      const plan=await this.plan(acquisition,planId,principal.subjectId),store=new PostgresCrmAcquisitionDiscovery(tx,principal.tenantId),run=(await store.read(id,principal.subjectId))?.value,at=await clock(tx);
      if(!run||run.planId!==planId)throw new CrmError("not_found","原发现委托不在本人计划范围");
      if(run.revision!==command.expectedRevision)throw new CrmError("revision_conflict","原发现委托已变化");
      let patch:Patch;
      if(command.action==="resume"){
        // 继续同时是控制与新发现；直接领域调用也须核两项权限，并在保存原收据后复权。
        await this.input.authorization.member(tx,principal.tenantId,principal.subjectId,"control","business",async control=>{checks.push(control.revalidate);});
        if(this.worker()!=="running")throw new CrmError("state_conflict","当前发现消费已停止，不能继续新查询");
        const publication=this.validPlan(plan,run,proof,at);
        const pending=run.pendingQueryId?await store.query(run.pendingQueryId):undefined;
        const last=!pending&&run.queriesReserved?await store.lastQuery(run.id,run.queriesReserved):undefined;
        if(last&&(!["applied","not_started"].includes(last.state)||last.ownerId!==run.ownerId||last.planId!==planId))
          throw new CrmError("state_conflict","原末次查询不可继续；已放弃的页须另建明确排期");
        const newCycle=last?.state==="not_started";
        if(newCycle&&(last.cycle!==run.cycle||last.request.cursor!==run.cursor))
          throw new CrmError("state_conflict","未开始证明不属于原游标及查询周期");
        if(!["paused","requires_review","stopped"].includes(run.state)||run.pendingQueryId&&(!pending||pending.state!=="received"||pending.runId!==run.id
          ||pending.planId!==planId||pending.ownerId!==principal.subjectId)||!command.firstAt
          ||new Date(command.firstAt).toISOString()!==command.firstAt||Date.parse(command.firstAt)<=at.getTime()||command.firstAt>=publication.definition.expiresAt
          ||!pending&&await store.cumulative(planId)>=run.queryLimit)throw new CrmError("state_conflict","继续须先核原查询，给出有效未来时间且保留剩余额度");
        await this.input.authorization.requireNewBusiness(tx,principal.tenantId);const prepared=await this.prepared(tx,principal.tenantId,run,pending?"original_receipt":"business");
        await prepared.withIdentity(tx,async lease=>{checks.push(lease.revalidate,()=>prepared.assertCurrent(tx));});
        // 原查询终态是恢复依据；暂停/停止等显示原因不能证明未消耗或授权重搜。
        patch={state:"running",notice:"none",nextAt:command.firstAt,...(newCycle?{cycle:run.cycle+1,cursor:null}:{})};
      }else{
        if(command.firstAt)throw new CrmError("state_conflict","本次控制不接受新排期");
        if(command.action==="pause"&&run.state!=="running"||command.action==="stop"&&["stopped","completed"].includes(run.state))
          throw new CrmError("state_conflict","原发现状态不接受本次控制");
        if(command.action==="discard"){
          const query=run.pendingQueryId?await store.query(run.pendingQueryId):undefined;
          if(!query||query.state!=="received"||query.runId!==run.id||query.planId!==planId||query.ownerId!==principal.subjectId)
            throw new CrmError("state_conflict","只有已取得原页且未接纳的结果可明确放弃，unknown不能丢弃");
          await store.updateQuery(query,CrmDiscoveryQuerySchema.parse({...query,revision:query.revision+1,state:"discarded",updatedAt:at.toISOString()}));
          patch={state:"stopped",notice:"page_discarded",pendingQueryId:null,nextAt:null};
        }else patch={state:command.action==="pause"?"paused":"stopped",notice:run.pendingQueryId?"original_result_unknown":run.notice==="query_not_started"?"query_not_started":"none",nextAt:null};
      }
      const value=this.changed(run,patch,at);await store.update(run,value,true);
      return {operationId:command.operationId,planId,candidateId:null,discoveryId:id,revision:value.revision,
        action:({pause:"discovery_paused",resume:"discovery_resumed",stop:"discovery_stopped",discard:"discovery_discarded"} as const)[command.action]};
    });
  }
  private async withClaim<T>(claim: CrmDiscoveryClaim, work: (tx: Tx, store: PostgresCrmAcquisitionDiscovery<Tx>, run: CrmDiscoveryRun,
    plan: CrmAcquisitionPlan, at: Date) => Promise<T>) {
    return this.input.database.$transaction(tx=>this.input.authorization.member(tx,claim.tenantId,claim.ownerId,"discover","business",async proof=>{
      if(!proof.discoveryAvailable||this.worker()!=="running")throw new CrmError("denied","发现消费已停止");
      await this.lock(tx,claim.tenantId);const acquisition=this.acquisition(tx,claim.tenantId),plan=await this.plan(acquisition,claim.planId,claim.ownerId);
      const store=new PostgresCrmAcquisitionDiscovery(tx,claim.tenantId),row=await store.read(claim.id,claim.ownerId),at=await clock(tx);
      if(!row||row.value.planId!==plan.id||row.leaseToken!==claim.token||!row.leaseUntil||row.leaseUntil<=at||row.value.state!=="running")
        throw new CrmError("denied","原发现领取或排期已变化");
      this.validPlan(plan,row.value,proof,at);return work(tx,store,row.value,plan,at);
    }),{isolationLevel:"ReadCommitted",timeout:30_000});
  }
  private async halt(claim: CrmDiscoveryClaim, notice: CrmDiscoveryRun["notice"]) {
    await this.input.database.$transaction(async tx=>{
      await this.lock(tx,claim.tenantId);const store=new PostgresCrmAcquisitionDiscovery(tx,claim.tenantId),row=await store.read(claim.id,claim.ownerId);
      if(!row||row.leaseToken!==claim.token)return;
      await store.update(row.value,this.changed(row.value,{state:row.value.state==="running"?"requires_review":row.value.state,notice,nextAt:null},await clock(tx)),true);
      await serviceAudit(tx,claim.tenantId,null,"crm.acquisition.discovery-blocked",claim.id,{notice});
    },{isolationLevel:"ReadCommitted"});
  }
  private page(query: CrmDiscoveryQuery, input: unknown, at: Date) {
    const page=CrmDiscoveryPageSchema.parse(input);
    if(page.queryId!==query.id||page.queryHash!==query.requestHash||new Date(page.observedAt).toISOString()!==page.observedAt
      ||page.observedAt<query.request.issuedAt||Date.parse(page.observedAt)>at.getTime()
      ||page.status==="received"&&(page.items.length>query.request.pageSize||new Set(page.items.map(item=>item.externalId)).size!==page.items.length
        ||page.nextCursor!==null&&page.nextCursor===query.request.cursor||page.items.some(item=>Object.entries(item.fields).some(([name,field])=>
          !query.request.fields.includes(name as typeof query.request.fields[number])||new Date(field.obtainedAt).toISOString()!==field.obtainedAt||field.obtainedAt>page.observedAt))))
      throw new CrmError("state_conflict","来源原页不符合固定查询、字段或观察时间");
    return page;
  }
  private async transport(tenantId: string, prepared: CrmPreparedDiscoverySource<Tx>, query: CrmDiscoveryQuery, dispatch: boolean) {
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,raw:unknown;
    // 运输超时或取消只产生unknown。已保存围栏与额度保留，不能据abort重新派发。
    try{raw=await Promise.race([dispatch?prepared.discover(query.request,controller.signal):prepared.reconcile(query.request,controller.signal),
      new Promise<null>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},30_000);timer.unref();})]);}
    catch{raw=null;}finally{clearTimeout(timer);}
    await this.input.database.$transaction(async tx=>{
      await this.lock(tx,tenantId);const store=new PostgresCrmAcquisitionDiscovery(tx,tenantId),current=await store.query(query.id),row=await store.read(query.runId,query.ownerId),at=await clock(tx);
      if(!current||!row||current.planId!==row.value.planId||current.requestHash!==query.requestHash||current.ownerId!==row.value.ownerId)
        throw new CrmError("state_conflict","原发现运输缺少唯一围栏");
      let page:CrmDiscoveryPage;
      try{page=raw?this.page(current,raw,at):{queryId:query.id,queryHash:query.requestHash,status:"unknown",observedAt:at.toISOString(),evidenceRef:"crm:source-result-unavailable"};}
      catch{page={queryId:query.id,queryHash:query.requestHash,status:"unknown",observedAt:at.toISOString(),evidenceRef:"crm:source-result-invalid"};}
      if(current.page?.status!=="unknown"&&current.page){
        if(page.status!=="unknown"&&requestFingerprint(page)!==requestFingerprint(current.page))throw new CrmError("state_conflict","来源给出了互相冲突的原结果");
        return;
      }
      if(!["issued","unknown"].includes(current.state))throw new CrmError("state_conflict","原发现查询不接受新的运输证据");
      const value=CrmDiscoveryQuerySchema.parse({...current,page,state:page.status==="received"?"received":page.status,revision:current.revision+1,updatedAt:at.toISOString()});
      await store.updateQuery(current,value);
      if(row.value.pendingQueryId!==current.id)throw new CrmError("state_conflict","原发现查询已失去待核关联");
      const patch:Patch=page.status==="not_started"?{pendingQueryId:null,state:row.value.state==="running"?"requires_review":row.value.state,notice:"query_not_started",nextAt:null}
        :page.status==="received"?{notice:"page_pending",nextAt:row.value.state==="running"?at.toISOString():null}
          :{state:row.value.state==="running"?"requires_review":row.value.state,notice:"original_result_unknown",nextAt:null};
      await store.update(row.value,this.changed(row.value,patch,at),true);
      await serviceAudit(tx,tenantId,null,"crm.acquisition.discovery-result",query.id,{runId:query.runId,status:page.status,requestHash:query.requestHash});
    },{isolationLevel:"ReadCommitted"});
  }
  async reconcile(principal: CorePrincipal, planId: string, id: string, queryId: string) {
    CrmIdSchema.parse(id);CrmIdSchema.parse(queryId);
    const ready=await this.human(principal,"read","original_receipt",async(tx,acquisition,proof)=>{
      await this.plan(acquisition,planId,principal.subjectId);
      if(!proof.discoveryAvailable)throw new CrmError("denied","当前绑定不可核原发现查询");
      const store=new PostgresCrmAcquisitionDiscovery(tx,principal.tenantId),run=(await store.read(id,principal.subjectId))?.value,query=await store.query(queryId);
      if(!run||run.planId!==planId||run.pendingQueryId!==queryId||!query||query.runId!==id||query.ownerId!==principal.subjectId
        ||!["issued","unknown"].includes(query.state))throw new CrmError("state_conflict","只核当前委托的原未决查询，不能重新搜索");
      const prepared=await this.prepared(tx,principal.tenantId,run,"original_receipt");
      return prepared.withIdentity(tx,async()=>({prepared,query}));
    });
    await this.transport(principal.tenantId,ready.prepared,ready.query,false);return this.read(principal,planId,id);
  }
  async advanceOnce() {
    if(!this.configured||this.worker()!=="running")return false;
    const claim=await this.input.database.$transaction(tx=>claimCrmAcquisitionDiscovery(tx,randomUUID()),{isolationLevel:"ReadCommitted"});
    if(!claim)return false;
    try{
      const ready=await this.withClaim(claim,async(tx,store,run,plan,at)=>{
        if(run.pendingQueryId){
          const query=await store.query(run.pendingQueryId);
          if(!query||query.runId!==run.id||query.ownerId!==run.ownerId||query.planId!==run.planId
            ||query.request.publishedVersion!==run.publishedVersion||requestFingerprint(query.request.source)!==requestFingerprint(run.source)
            ||requestFingerprint(query.request.target)!==requestFingerprint(plan.publication!.definition.target))
            throw new CrmError("state_conflict","原发现待核页与委托不一致");
          const prepared=await this.prepared(tx,claim.tenantId,run,"original_receipt");
          return prepared.withIdentity(tx,async lease=>{
            if(["issued","unknown"].includes(query.state))return {prepared,query,dispatch:false};
            if(query.state!=="received"||query.page?.status!=="received")throw new CrmError("state_conflict","原待核页尚不可接纳");
            const receipts=[];
            for(let index=0;index<query.page.items.length;index++){
              const item=query.page.items[index];
              receipts.push(CrmAcquisitionIngressReceiptSchema.parse(await this.input.acquisition.receiveDiscovery(tx,lease,{
                planId:plan.id,publishedVersion:run.publishedVersion,sourceEventId:`discovery:${query.id}:${index}`,externalId:item.externalId,
                observedAt:query.page.observedAt,fields:item.fields })));
            }
            const result=CrmDiscoveryQuerySchema.parse({...query,state:"applied",receipts,revision:query.revision+1,updatedAt:(await clock(tx)).toISOString()});
            await store.updateQuery(query,result);
            const latest=await this.plan(this.acquisition(tx,claim.tenantId),plan.id,run.ownerId),count=await store.cumulative(plan.id),finished=await clock(tx);
            const complete=count>=run.queryLimit||latest.state==="completed"||Date.parse(plan.publication!.definition.expiresAt)<=finished.getTime();
            await store.update(run,this.changed(run,{state:complete?"completed":"running",notice:complete&&count>=run.queryLimit?"query_limit":"none",pendingQueryId:null,
              cursor:query.page.nextCursor,cycle:query.page.nextCursor===null?run.cycle+1:run.cycle,
              nextAt:complete?null:new Date(finished.getTime()+(query.page.nextCursor===null?run.intervalMinutes*60_000:1000)).toISOString()},finished),true);
            await serviceAudit(tx,claim.tenantId,null,"crm.acquisition.discovery-page-applied",query.id,{runId:run.id,rows:receipts.length,requestHash:query.requestHash});
            await lease.revalidate();return;
          });
        }
        if(await store.cumulative(plan.id)>=run.queryLimit){await store.update(run,this.changed(run,{state:"completed",notice:"query_limit",nextAt:null},at),true);return;}
        if(await store.cursorUsed(run.id,run.cycle,run.cursor))throw new CrmError("state_conflict","原来源游标循环，不能重复消耗查询额度");
        const prepared=await this.prepared(tx,claim.tenantId,run,"business");
        return prepared.withIdentity(tx,async lease=>{
          await this.input.authorization.requireNewBusiness(tx,claim.tenantId);
          const publication=plan.publication!,pageSize=Math.min(run.pageSize,publication.definition.reportLimit-plan.reportCount,publication.definition.candidateLimit-plan.candidateCount);
          if(pageSize<1)throw new CrmError("state_conflict","原计划候选或报告额度已用完");
          const id=`dp${requestFingerprint([claim.tenantId,run.id,run.queriesReserved+1]).slice(0,32)}`;
          const request={queryId:id,planId:plan.id,publishedVersion:run.publishedVersion,source:run.source,target:publication.definition.target,
            fields:run.fields,cursor:run.cursor,pageSize,issuedAt:at.toISOString()};
          const query=CrmDiscoveryQuerySchema.parse({id,runId:run.id,planId:plan.id,ownerId:run.ownerId,sequence:run.queriesReserved+1,cycle:run.cycle,
            revision:1,request,requestHash:requestFingerprint(request),state:"issued",page:null,receipts:[],updatedAt:at.toISOString()});
          await store.insertQuery(query);await store.update(run,this.changed(run,{pendingQueryId:id,queriesReserved:run.queriesReserved+1,
            nextAt:new Date(at.getTime()+60_000).toISOString()},at));
          await serviceAudit(tx,claim.tenantId,null,"crm.acquisition.discovery-fenced",id,{runId:run.id,planId:plan.id,requestHash:query.requestHash});
          await lease.revalidate();return {prepared,query,dispatch:true};
        });
      });
      if(ready)await this.transport(claim.tenantId,ready.prepared,ready.query,ready.dispatch);
    }catch(error){
      if(!(error instanceof CrmError)&&!(error instanceof HttpException&&[401,403,404,409,503].includes(error.getStatus())))throw error;
      await this.halt(claim,error instanceof HttpException||error.code==="denied"?"authority_changed":error.message.includes("游标")?"cursor_conflict":"source_unavailable");
    }
    return true;
  }
}
