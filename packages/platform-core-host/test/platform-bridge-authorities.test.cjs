"use strict";
/** 显式原账 metadata fixture，实际调用原 client Auth/Principal、ServiceIdentities 和 opaque CoreAutomationDelegation。
 * 验主体分派、缺配拒绝及前后复权；不替代主代理的原生四主体/Ed25519 端到端验收。 */
const {test}=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const {PlatformClientAuthService,PlatformClientPrincipalAuthority}=require("@rental-os/platform-server/client-auth");
const {PlatformPrincipalAuthority}=require("@rental-os/platform-server/principal");
const {ServiceIdentitiesApplication,PlatformServiceIdentityManagement}=require("@rental-os/platform-server/service-identities");
const {createCoreAutomationDelegation}=require("@rental-os/platform-server/automation");
const {registerCoreAutomationActions}=require("@rental-os/core-contracts/automation");
const {requestFingerprint}=require("@rental-os/platform-contracts/request-fingerprint");
const {PlatformBridgeError,platformBridgeSha256}=require("@rental-os/core-contracts/platform-bridge");
const {createPlatformBridgeDataSource}=require("@rental-os/platform-core-host/platform-bridge");
const {PlatformCoreAccess}=require("../dist/platform-core-access.js");
const {createPlatformBridgeClientAuthority,createPlatformBridgeServiceAuthority,createPlatformBridgeAutomationAuthority}=require("../dist/platform-bridge-authorities.js");
const {withPlatformBridgeAuthorization}=require("../dist/platform-bridge-context.js");
const coreId="example-tickets",permission=coreId+":records:read",kind="records.read";
const scope={tenantId:"t1",coreId};
const scopeKey=crypto.createHash("sha256").update(require("@rental-os/core-host").coreBindingScopeKey(scope)).digest("hex");
function request(principalKind,subjectId,overrides={}){return {principalKind,audience:principalKind==="client"?"client":principalKind==="service"?"service":"operator",
 tenantId:"t1",subjectId,coreId,operationId:"operation-1",itemKey:"default",kind,targetVersion:"0.1.0",payloadHash:platformBridgeSha256({input:"saved"}),scope,startsNewBusiness:true,...overrides};}
function user(id){return {id,tenantId:"t1",account:id,displayName:id,roleIds:["role-1"],scope:"operator",permissions:[permission],dataScope:"own",
 isActive:true,isSaasAdmin:false,isPlatformAdmin:false,mustChangePassword:false};}
function denied(error){return error?.code==="denied";}
function changed(error){return error?.code==="version_conflict";}
function sqlText(first){return (Array.isArray(first)?first.join("?"):first.sql).replace(/\s+/gu," ").trim();}
function baseNative(state){const queries=[],writes=[];const tx={
 async $queryRaw(first,...values){const sql=sqlText(first);queries.push({sql,values});
  if(sql.includes("platform_core_bindings"))return state.binding&&values[0]==="t1"&&values[1]===coreId&&values[2]===scopeKey?[{bindingId:"binding-1",revision:state.binding,dataVersion:"0.1.0",containerType:null,containerId:null}]:[];
  if(sql.includes('FROM "Tenant"'))return values[0]==="t1"?[{id:"t1",status:state.tenantStatus??"active"}]:[];
  if(sql.includes('FROM "User"'))return values.includes(state.user.id)&&values.includes("t1")?[{id:state.user.id,roleId:"role-1",isActive:state.user.isActive,isSaasAdmin:state.user.isSaasAdmin,mustChangePassword:state.user.mustChangePassword}]:[];
  if(sql.includes('FROM "UserRole"'))return [{roleId:"role-1"}];
  if(sql.includes('FROM "Role"'))return [{id:"role-1"}];
  if(sql.includes('FROM "RolePermission"'))return [{permissionId:"permission-1"}];
  if(sql.includes('FROM "Permission"'))return [{id:"permission-1"}];
  if(sql.includes("auth_sessions"))return [{id:state.session?.id??"unused"}];
  throw new Error("未登记的fixture读取: "+sql);
 },
 async $executeRaw(first,...values){const sql=sqlText(first);writes.push({sql,values});assert.doesNotMatch(sql,/INSERT INTO (?:"?User"?|auth_sessions)/u);return 1;}
 };return {tx,queries,writes};}
function bindingIn(tx,req,principal){assert.equal(principal.tenantId,req.tenantId);assert.equal(principal.subjectId??principal.serviceId??principal.userId,req.subjectId);
 const access=new PlatformCoreAccess({requireNewBusiness:async()=>{throw Error("本测试不调用新业务政策");}},{requireAvailable:async()=>{throw Error("本测试不调用部署政策");}});
 return access.binding(tx,req.scope).then(value=>value?.revision);}
function clientFixture(){const now=Date.now(),state={user:user("client-1"),binding:1,session:{id:"zc1.session-1",userId:"client-1",audience:"client",currentWorkspaceId:null,
 expiresAt:new Date(now+600000),revokedAt:null}};const native=baseNative(state),calls={auth:0,lock:0};
 native.tx.authSession={findFirst:async()=>state.session.revokedAt||state.session.expiresAt<=new Date()?null:{...state.session}};
 const users={findUserById:async id=>id===state.user.id?{...state.user,permissions:[...state.user.permissions]}:undefined};
 const identity={...users,getAuthSession:async id=>id===state.session.id?{...state.session}:undefined,findTenantByIdForAuth:async()=>({tenantId:"t1",tenantCode:"demo",tenantName:"fixture",tenantStatus:state.tenantStatus??"active"})};
 const secret=crypto.randomBytes(32).toString("hex"),auth=new PlatformClientAuthService(identity,{get:name=>name==="AUTH_TOKEN_SECRET"?secret:undefined});
 const token=()=>"Bearer "+auth.signAccessToken({sub:state.user.id,tid:"t1",sid:state.session.id,aud:"client",iat:Math.floor(now/1000),exp:Math.floor((now+300000)/1000)});
 const originalAuth=auth.resolveAccessContext.bind(auth);auth.resolveAccessContext=(...args)=>{calls.auth++;return originalAuth(...args);};
 const principals=new PlatformClientPrincipalAuthority(users),originalLock=principals.lock.bind(principals);principals.lock=(...args)=>{calls.lock++;return originalLock(...args);};
 const input={auth,principals,authorization:token,bindingRevisionIn:bindingIn};return {state,...native,calls,input,token,adapter:createPlatformBridgeClientAuthority(input)};}

test("client 使用原 Auth 和本人 Principal，无员工 assignment，原权限摘要不含操作/对象/会话定位",async()=>{
 const f=clientFixture(),a=request("client",f.state.user.id,{object:{tenantId:"t1",coreId,objectType:"ticket",objectId:"ticket-1"}});
 const first=await f.adapter.withCurrent(f.tx,a,[permission],async value=>value);
 assert.equal(first.principalKind,"client");assert.equal(first.audience,"client");assert.equal(first.subjectId,f.state.user.id);assert.equal(first.bindingRevision,1);assert.match(first.authorityRevision,/^[a-f0-9]{64}$/u);
 assert.ok(Date.parse(first.expiresAt)<=f.state.session.expiresAt.getTime());
 f.state.session.id="zc1.session-2";const second=await f.adapter.withCurrent(f.tx,{...a,operationId:"operation-2",object:{...a.object,objectId:"ticket-2"}},[permission],async value=>value);
 assert.equal(second.authorityRevision,first.authorityRevision);assert.ok(f.calls.auth>=2&&f.calls.lock>=2);
 for(const query of f.queries)assert.doesNotMatch(query.sql,/platform_member_core_assignments/u);
 const defaults=createPlatformBridgeClientAuthority({...f.input,authorization:undefined});
 await withPlatformBridgeAuthorization({principalKind:"client",audience:"client",authorization:f.token()},()=>defaults.withCurrent(f.tx,a,[permission],async()=>"ok"));
});

test("client 对缺证明、错主体、撤会话、缺权限和真实绑定缺失拒绝；返回前角色/绑定变化不出结果",async()=>{
 const f=clientFixture();let works=0;const work=async()=>{works++;};const a=request("client",f.state.user.id);
 await assert.rejects(()=>createPlatformBridgeClientAuthority({...f.input,authorization:()=>undefined}).withCurrent(f.tx,a,[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...a,subjectId:"other"},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent({...f.tx,$transaction:()=>{}},a,[permission],work),denied);
 f.state.session.revokedAt=new Date();await assert.rejects(()=>f.adapter.withCurrent(f.tx,a,[permission],work),denied);f.state.session.revokedAt=null;
 f.state.user.permissions=[];await assert.rejects(()=>f.adapter.withCurrent(f.tx,a,[permission],work),denied);f.state.user.permissions=[permission];
 f.state.binding=undefined;await assert.rejects(()=>f.adapter.withCurrent(f.tx,a,[permission],work),denied);assert.equal(works,0);f.state.binding=1;
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,a,[permission],async()=>{f.state.binding=2;return "must-not-return";}),changed);f.state.binding=1;
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,a,[permission],async()=>{f.state.user.permissions=[];return "must-not-return";}),denied);
});

function serviceFixture(){const now=new Date(),serviceId=crypto.randomUUID(),credentialId=crypto.randomUUID(),connectionId=crypto.randomUUID();
 const token="zsi1."+serviceId+"."+credentialId+"."+crypto.randomBytes(32).toString("base64url");
 const owner=user("owner-1"),state={user:owner,binding:1,now,entitled:true,ownerAllowed:true,connectionVersion:1,
 service:{id:serviceId,tenantId:"t1",name:"fixture",ownerUserId:owner.id,revision:1,scopes:[{coreId,operation:kind,version:1,fields:["id","status"],objects:{mode:"selected",ids:["ticket-1"]}}],
 expiresAt:new Date(now.getTime()+600000),revokedAt:null,createdAt:now,updatedAt:now},
 credential:{id:credentialId,tenantId:"t1",serviceId,tokenHash:crypto.scryptSync(token,"rental-os-refresh-token",32).toString("hex"),expiresAt:new Date(now.getTime()+300000),revokedAt:null,createdAt:now,lastUsedAt:null}};
 const native=baseNative(state),originalQuery=native.tx.$queryRaw.bind(native.tx),calls={credential:0,connection:0,core:0,entitlement:0};
 native.tx.$queryRaw=async(first,...values)=>{const sql=sqlText(first);
  if(sql.includes('AS "now"')){native.queries.push({sql,values});return [{now:state.now}];}
  if(sql.includes("FROM service_identities")){native.queries.push({sql,values});return [{...state.service}];}
  if(sql.includes("FROM service_identity_credentials")){native.queries.push({sql,values});return [{...state.credential}];}
  return originalQuery(first,...values);};
 const target={coreId,operation:kind,version:1,fields:["id"],objectId:"ticket-1",purpose:"business"};
 const core={coreId,operations:[{id:kind,version:1,fields:["id","status"]}],assertGrant:async()=>{throw Error("不签发服务配置");},
 assertCurrent:async(tx,principal,granted,actual)=>{calls.core++;assert.equal(tx,native.tx);assert.equal(principal.serviceId,serviceId);assert.equal(principal.ownerUserId,owner.id);assert.equal(actual.operation,kind);
  if(!state.ownerAllowed)throw new (require("@nestjs/common").ForbiddenException)("owner denied");}};
 const principals=new PlatformPrincipalAuthority({findUserById:async()=>owner});const management=new PlatformServiceIdentityManagement(principals);
 const services=new ServiceIdentitiesApplication({$transaction:async work=>work(native.tx)},management,[core],{
 synchronize:async()=>{throw Error("不创建或更新服务身份");},assertUse:async()=>{calls.entitlement++;if(!state.entitled)throw new (require("@nestjs/common").ForbiddenException)("entitlement denied");}});
 const originalCredential=services.withCredential.bind(services),originalConnection=services.withConnection.bind(services);
 services.withCredential=(...args)=>{calls.credential++;return originalCredential(...args);};services.withConnection=(...args)=>{calls.connection++;return originalConnection(...args);};
 const connectionFor=async()=>({input:{tenantId:"t1",serviceId,connectionId,version:1},assertBinding:async tx=>{assert.equal(tx,native.tx);if(state.connectionVersion!==1)throw new (require("@nestjs/common").ForbiddenException)("connection version changed");}});
 const input={services,authorization:()=>"Bearer "+token,serviceTargetFor:()=>target,bindingRevisionIn:bindingIn};
 const a=request("service",serviceId,{object:{tenantId:"t1",coreId,objectType:"ticket",objectId:"ticket-1"}});
 return {state,...native,calls,input,connectionFor,request:a,adapter:createPlatformBridgeServiceAuthority(input)};}

test("service 实际调用原 withCredential 与显式 withConnection，主体是 serviceId 且保留 owner/权益/字段/版本复验",async()=>{
 const f=serviceFixture();const first=await f.adapter.withCurrent(f.tx,f.request,[permission],async snapshot=>snapshot);
 assert.equal(first.subjectId,f.state.service.id);assert.notEqual(first.subjectId,f.state.user.id);assert.equal(first.principalKind,"service");assert.equal(first.audience,"service");
 assert.equal(first.expiresAt,f.state.credential.expiresAt.toISOString());assert.ok(f.calls.credential===1&&f.calls.core>=2&&f.calls.entitlement>=2);
 const connected=createPlatformBridgeServiceAuthority({...f.input,authorization:undefined,connectionFor:f.connectionFor});
 const second=await connected.withCurrent(f.tx,{...f.request,operationId:"another-operation"},[permission],async snapshot=>snapshot);
 assert.equal(second.authorityRevision,first.authorityRevision);assert.equal(f.calls.connection,1);assert.equal(second.expiresAt,f.state.service.expiresAt.toISOString());
 for(const write of f.writes){assert.doesNotMatch(write.sql,/INSERT INTO (?:"User"|auth_sessions)/u);if(write.sql.includes('INSERT INTO "OperationLog"'))assert.equal(write.values[2],null);}
});

test("service 没有凭据不能使用声明连接，错误凭据不降级；scope/object/fields/owner/权益/连接撤权均拒绝",async()=>{
 const f=serviceFixture();let works=0,connections=0;const work=async()=>{works++;};
 const missing=createPlatformBridgeServiceAuthority({...f.input,authorization:()=>undefined});
 await assert.rejects(()=>missing.withCurrent(f.tx,{...f.request,authorityReference:{connectionId:"declared"}},[permission],work),denied);
 const bad=createPlatformBridgeServiceAuthority({...f.input,authorization:()=>"Bearer invalid",connectionFor:async()=>{connections++;return f.connectionFor();}});
 await assert.rejects(()=>bad.withCurrent(f.tx,f.request,[permission],work),denied);assert.equal(connections,0);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,subjectId:"owner-1"},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,kind:"unregistered"},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,object:{...f.request.object,objectId:"ticket-2"}},[permission],work),denied);
  const objects=createPlatformBridgeServiceAuthority({...f.input,serviceTargetFor:req=>({...f.input.serviceTargetFor(),objectId:req.object.objectId})});
  await assert.rejects(()=>objects.withCurrent(f.tx,{...f.request,object:{...f.request.object,objectId:"ticket-2"}},[permission],work),denied);
  const version=createPlatformBridgeServiceAuthority({...f.input,serviceTargetFor:()=>({...f.input.serviceTargetFor(),version:2})});
  await assert.rejects(()=>version.withCurrent(f.tx,f.request,[permission],work),denied);
 const fields=createPlatformBridgeServiceAuthority({...f.input,serviceTargetFor:()=>({...f.input.serviceTargetFor(),fields:["secret"]})});
 await assert.rejects(()=>fields.withCurrent(f.tx,f.request,[permission],work),denied);
 f.state.user.isActive=false;await assert.rejects(()=>f.adapter.withCurrent(f.tx,f.request,[permission],work),denied);f.state.user.isActive=true;
 f.state.entitled=false;await assert.rejects(()=>f.adapter.withCurrent(f.tx,f.request,[permission],work),denied);f.state.entitled=true;
 assert.equal(works,0);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,f.request,[permission],async()=>{f.state.credential.revokedAt=new Date();return "must-not-return";}),denied);f.state.credential.revokedAt=null;
 const connected=createPlatformBridgeServiceAuthority({...f.input,authorization:undefined,connectionFor:f.connectionFor});
 await assert.rejects(()=>connected.withCurrent(f.tx,f.request,[permission],async()=>{f.state.connectionVersion=2;return "must-not-return";}),denied);
});

function automationFixture(){const state={user:user("delegate-1"),binding:1},native=baseNative(state),originalQuery=native.tx.$queryRaw.bind(native.tx);
 const definition={name:"fixture",trigger:{kind:"event",coreId,type:"ticket.created",version:1},conditions:[],action:{kind:"core",coreId,id:kind,version:1,input:{}},
 limits:{maxAttempts:1,backoffSeconds:1,maxBackoffSeconds:1,concurrency:1,backlog:1,maxDepth:1,perMinute:1}};
 const ruleHash=requestFingerprint(definition),stored=new Map(),executions=new Map();let originalChecks=0;
 const add=(key,executionId)=>{const invocation={actor:{tenantId:"t1",userId:state.user.id,audience:"operator"},actionKey:key,executionId,ruleId:"rule-1",ruleVersion:1,ruleHash,actionVersion:1,attempt:1};
 stored.set(key,{request:{action:{coreId,id:kind,version:1},invocation,purpose:"business"},payloadHash:platformBridgeSha256({input:"saved"})});
 executions.set(executionId,{id:executionId,tenantId:"t1",ruleId:"rule-1",ruleVersion:1,actionKey:key,attempt:1,dispatchedAt:new Date()});};
 add("action-key-1","execution-1");add("action-key-2","execution-2");
 native.tx.$queryRaw=async(first,...values)=>{const sql=sqlText(first);
 if(sql.includes("FROM automation_executions")){native.queries.push({sql,values});return executions.has(values[1])?[{...executions.get(values[1])}]:[];}
 if(sql.includes("FROM automation_rule_versions")){native.queries.push({sql,values});return [{tenantId:"t1",ruleId:"rule-1",version:1,definition,definitionHash:ruleHash,delegateUserId:state.user.id,publishedAt:new Date()}];}
 return originalQuery(first,...values);};
 Object.defineProperty(native.tx,"authSession",{get:()=>{throw Error("automation 不需要人类会话");}});
 const actions=registerCoreAutomationActions([{manifest:{id:coreId,version:"0.1.0",permissions:[{resource:"records",action:"read"}]},
 contribution:{coreId,implementationVersion:"0.1.0",actions:[{id:kind,version:1,title:"fixture",input:[],permissions:[{resource:"records",action:"read"}],approval:"not_required",retry:"never"}]}}]);
 const delegation=createCoreAutomationDelegation({actions,coreId,actionId:kind,version:1,originalResultPermissionCodes:[permission],authorizeCurrent:async(tx,current)=>{
 originalChecks++;assert.equal(tx,native.tx);assert.equal(current.id,state.user.id);if(!state.binding)throw new (require("@nestjs/common").ForbiddenException)("binding missing");}});
 const users={findUserById:async()=>({...state.user,permissions:[...state.user.permissions]}),findUserByIdInPostgresTransaction:async()=>({...state.user,permissions:[...state.user.permissions]})};
 const input={delegation,actions,users,readInvocationIn:async(_tx,req)=>structuredClone(stored.get(req.operationId)),bindingRevisionIn:bindingIn};
 return {state,...native,stored,executions,input,originalChecks:()=>originalChecks,request:request("automation",state.user.id,{operationId:"action-key-1"}),adapter:createPlatformBridgeAutomationAuthority(input)};}

test('原主体通过后仍须过操作级审批，service 不能替代原用户', async () => {
  const client = clientFixture(), automation = automationFixture(), service = serviceFixture();
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  for (const [f, original] of [[client, request('client', client.state.user.id)], [automation, automation.request], [service, service.request]]) {
    let approvals = 0, issuanceQueries = 0;
    const query = f.tx.$queryRaw.bind(f.tx);
    f.tx.$queryRaw = async (first, ...values) => {
      const sql = sqlText(first);
      if (sql.includes('FROM "platform_tenant_core_grants"')) {
        assert.deepEqual(first.values, [original.tenantId, original.coreId]);
        return [{ state: 'enabled' }];
      }
      if (sql.includes('pg_try_advisory_xact_lock') || sql.includes('platform_execution_leases')) issuanceQueries++;
      return query(first, ...values);
    };
    const backend = createPlatformBridgeDataSource({
      database: { $transaction: async work => work(f.tx) }, users: {},
      access: { async requireBusinessAdmission(tx, id) { assert.equal(tx, f.tx); assert.equal(id, original.coreId); },
        async requireNewBusiness(tx, id) { assert.equal(tx, f.tx); assert.equal(id, original.tenantId); } },
      facts: [], operations: [{ coreId, targetVersion: original.targetVersion, kind, permissionCodes: [permission],
        async authorizeIn(tx, value, actor) {
          assert.equal(tx, f.tx); assert.deepEqual(value, original); assert.equal(actor.id, f.state.user.id);
          assert.equal(actor.tenantId, original.tenantId); approvals++;
          throw new PlatformBridgeError('denied', '原操作仍需审批');
        } }],
      authorities: { [original.principalKind]: f.adapter },
      leaseKeys: new Map([['approval-test', privateKey]]), signingKeyId: 'approval-test'
    });
    await assert.rejects(() => backend.issueLease(original), denied);
    assert.equal(approvals, original.principalKind === 'service' ? 0 : 1);
    assert.equal(issuanceQueries, 0);
  }
});

test("automation 使用 opaque 原 CoreDelegation 和保存 invocation，无 JWT/人类会话，权限摘要跨原操作稳定",async()=>{
 const f=automationFixture(),first=await f.adapter.withCurrent(f.tx,f.request,[permission],async value=>value);
 assert.equal(first.principalKind,"automation");assert.equal(first.audience,"operator");assert.equal(first.subjectId,f.state.user.id);
 const second=await f.adapter.withCurrent(f.tx,{...f.request,operationId:"action-key-2"},[permission],async value=>value);
 assert.equal(first.authorityRevision,second.authorityRevision);assert.ok(f.originalChecks()>=4);
 assert.ok(f.queries.filter(query=>query.sql.includes("FROM automation_executions")).length>=4);
});

test("automation 拒绝缺失/声明 invocation、错 actor/action/key/hash 和伪 delegation；返回前原调用/当前权限变化拒绝",async()=>{
 const f=automationFixture();let works=0;const work=async()=>{works++;};
 const missing=createPlatformBridgeAutomationAuthority({...f.input,readInvocationIn:async()=>undefined});
 await assert.rejects(()=>missing.withCurrent(f.tx,{...f.request,authorityReference:{actionKey:"action-key-1",executionId:"execution-1"}},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,subjectId:"another"},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,kind:"other-action"},[permission],work),denied);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,{...f.request,payloadHash:"0".repeat(64)},[permission],work),denied);
 const wrongKey=createPlatformBridgeAutomationAuthority({...f.input,readInvocationIn:async()=>structuredClone(f.stored.get("action-key-1"))});
 await assert.rejects(()=>wrongKey.withCurrent(f.tx,{...f.request,operationId:"changed"},[permission],work),denied);
 assert.throws(()=>createPlatformBridgeAutomationAuthority({...f.input,delegation:{...f.input.delegation}}),denied);assert.equal(works,0);
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,f.request,[permission],async()=>{f.state.user.permissions=[];return "must-not-return";}),denied);f.state.user.permissions=[permission];
 await assert.rejects(()=>f.adapter.withCurrent(f.tx,f.request,[permission],async()=>{f.stored.get("action-key-1").payloadHash="0".repeat(64);return "must-not-return";}),changed);
});
