import { crmPlatformData } from "./platform-data-port";
/** 人类沿原签名会话发布委托；后台沿持久委托及公共当前账号/角色锁，仅在原事务开放原触达用例。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { isCoreVersionSupported, MemberCoreAssignmentSchema, TenantCoreGrantSchema } from "@rental-os/core-contracts";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { withAutomationDelegate, type AutomationIdentityReader } from "@rental-os/platform-server/automation";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import { createCrmOutreachAuthority } from "./outreach-platform";
import type { CrmAnyOutreachRun, CrmOutreachRunScope } from "./lead-outreach-run-contracts";
import { sameCrmOutreachRunScope } from "./lead-outreach-run-contracts";
import { createCrmLeadAuthority } from "./lead-platform";
import type { CrmLeadRequest } from "./lead-ports";
import { assertCrmOutreachRuleDispatch } from "./outreach-automation-observation";
import { assertCrmMaintenanceRunAuthority } from "./maintenance-action-observation";
const explicitRun = ["crm:outreach-run:read", "crm:outreach-run:schedule", "crm:automation:read", "crm:automation:run",
  "crm:outreach:read", "crm:outreach:prepare", "crm:outreach:send", "crm:outreach-template:read", "crm:outreach-template:use"];

export function createCrmOutreachRunAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}, clock: () => Date = () => new Date()) {
  async function member(tx: Tx, user: SystemUserRow) {
    const rows = await crmPlatformData(tx).readCrmMemberAssignment6<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
    const value = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0],revision:Number(rows[0].revision),tenantId:user.tenantId,coreId:CRM_CORE_ID,userId:user.id });
    if (rows.length !== 1 || value?.state !== "assigned") throw new CrmError("denied", "原触达委托成员资格已撤回");
    return value;
  }
  async function binding(tx: Tx, user: SystemUserRow, lead = false) {
    const value = await input.access.binding(tx,{tenantId:user.tenantId,coreId:CRM_CORE_ID});
    if (!value || value.container || !isCoreVersionSupported(value.dataVersion,{...CRM_DATA_READABLE,minInclusive:lead ? "0.6.0" : "0.1.40"}))
      throw new CrmError("denied", "当前CRM数据未提供持续触达委托");
    return value;
  }
  async function delegation(tx: Tx, user: SystemUserRow, scope: CrmOutreachRunScope) {
    const lead = "leadId" in scope;
    const effective = lead ? ["crm:lead:read", "crm:lead-contact-point:read", PLATFORM_AUTOMATION_PERMISSION]
      : ["crm:customer:read", "crm:contact-point:read", PLATFORM_AUTOMATION_PERMISSION, ...(scope.contactId ? ["crm:contact:read"] : [])];
    if (user.isSaasAdmin || !user.isActive || user.mustChangePassword || !["own","all"].includes(user.dataScope)
      || explicitRun.some(code=>!user.permissions.includes(code)) || effective.some(code=>!hasEffectivePermission(user.permissions,code)))
      throw new CrmError("denied", "当前账号缺少原有限触达委托与本人关系权限");
    await input.access.requireMember(tx,user,CRM_CORE_ID); await input.access.requireBusinessAdmission(tx,CRM_CORE_ID);
    const currentBinding = await binding(tx,user,lead), assignment = await member(tx,user);
    const grants = await crmPlatformData(tx).readPlatformFact6<Array<{state:string;revision:number|bigint;operationId:string}>>([user.tenantId, CRM_CORE_ID]);
    const grant = grants[0] && TenantCoreGrantSchema.parse({...grants[0],revision:Number(grants[0].revision),tenantId:user.tenantId,coreId:CRM_CORE_ID});
    const admission = await createPostgresCoreDeploymentAdmission(tx).readCurrent(CRM_CORE_ID);
    if (grants.length!==1 || grant?.state!=="enabled" || admission.state!=="accepting") throw new CrmError("denied", "原CRM触达准入已变化");
    const [controls] = await tx.$queryRaw<Array<{revision:number|bigint}>>`SELECT revision FROM "crm_outreach_controls" WHERE "tenant_id"=${user.tenantId} FOR UPDATE`;
    // 记录原修订而非仅enabled布尔值，停用再开/撤员再分配不能自动续跑旧委托。
    return requestFingerprint([user.id,user.tenantId,user.isActive,user.mustChangePassword,user.dataScope,assignment,grant,admission,currentBinding,
      Number(controls?.revision??0),explicitRun.map(code=>[code,user.permissions.includes(code)]),effective.map(code=>[code,hasEffectivePermission(user.permissions,code)]),
      user.permissions.includes("crm:outreach:approve")]);
  }
  type Scope = CrmOutreachRunScope;
  type Proof = { principal: CorePrincipal; ownerId: string; scope: Scope; user: SystemUserRow; revalidate(): Promise<SystemUserRow> };
  const proofs = new WeakMap<Tx,Proof>();
  const delegatedPrincipals: Pick<PlatformPrincipalAuthority<Tx>, "lock"> = {async lock(tx,actor,tenantId) {
    const proof=proofs.get(tx);
    if (!proof || proof.principal!==actor || tenantId!==proof.principal.tenantId
      || actor.tenantId!==proof.principal.tenantId || actor.subjectId!==proof.ownerId || actor.audience!=="operator")
      throw new CrmError("denied", "触达后台必须持有当前原事务委托，不能构造会话或跨范围");
    return { principal:{tenantId:actor.tenantId,subjectId:actor.subjectId,audience:"operator"},user:proof.user,revalidate:proof.revalidate };
  }};
  const underlying = createCrmOutreachAuthority<Tx>({access:input.access,principals:delegatedPrincipals});
  const underlyingLead = createCrmLeadAuthority<Tx>({access:input.access,principals:delegatedPrincipals});
  const scopeProof = (tx: Tx, scope: Scope | undefined) => {
    const proof = proofs.get(tx);
    if (!proof || !scope || !sameCrmOutreachRunScope(proof.scope, scope))
      throw new CrmError("denied", "后台触达仅限原委托的一个联系关系");
  };
  const delegated = {
    authorize(tx: Tx, request: Parameters<typeof underlying.authorize>[1]) { scopeProof(tx, request.scope); return underlying.authorize(tx, request); },
    authorizeTemplate(tx: Tx, request: Parameters<typeof underlying.authorizeTemplate>[1]) { scopeProof(tx, request.scope); return underlying.authorizeTemplate(tx, request); },
    authorizeDelivery(tx: Tx, request: Parameters<typeof underlying.authorizeDelivery>[1]) { scopeProof(tx, request.scope!); return underlying.authorizeDelivery(tx, request); }
  };
  async function human(tx:Tx,principal:CorePrincipal,action:"read"|"schedule"|"control"|"resume",scope:Scope) {
      if(principal.audience!=="operator") throw new CrmError("denied","有限触达仅接受原运营会话");
      const signed=await input.principals.lock(tx,principal,principal.tenantId),user=await signed.revalidate();
      const code=`crm:outreach-run:${action==="resume"?"control":action}`;
      if(user.isSaasAdmin||!["own","all"].includes(user.dataScope)||!user.permissions.includes(code)) throw new CrmError("denied","缺少本人持续触达动作权");
      await member(tx,user);const currentBinding = await binding(tx,user,"leadId" in scope);
      const hash=action==="schedule"||action==="resume"?await delegation(tx,user,scope):undefined;
      return { user,hash,productionAvailable: isCoreVersionSupported(currentBinding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" }),revalidate:async()=>{
        const current=await signed.revalidate();await member(tx,current);await binding(tx,current,"leadId" in scope);
        if(!current.permissions.includes(code)||current.dataScope!==user.dataScope||hash&&await delegation(tx,current,scope)!==hash)
          throw new CrmError("denied","持续触达释放或提交前的当前资格已变化");
      }};
  }
  return { delegated,
    authorizeLead(tx: Tx, leadId: string, request: CrmLeadRequest) {
      scopeProof(tx, { leadId }); return underlyingLead.authorize(tx, request);
    },
    human: (tx:Tx,principal:CorePrincipal,action:"read"|"schedule"|"control"|"resume",contactId?:string) =>
      human(tx,principal,action,{customerId:"",contactId}),
    humanLead: (tx:Tx,principal:CorePrincipal,action:"read"|"schedule"|"control"|"resume",leadId:string) =>
      human(tx,principal,action,{leadId}),
    async withDelegate<T>(tx:Tx,tenantId:string,run:CrmAnyOutreachRun,work:(actor:CorePrincipal)=>Promise<T>) {
      const actor:CorePrincipal={tenantId,subjectId:run.ownerId,audience:"operator"};
      return withAutomationDelegate(tx,input.users,{tenantId,userId:run.ownerId,audience:"operator"},async()=>{
        const originals=await tx.$queryRaw<Array<{ownerId:string;value:unknown}>>`SELECT "owner_id" AS "ownerId",value FROM "crm_outreach_runs"
          WHERE "tenant_id"=${tenantId} AND id=${run.id} FOR UPDATE`;
        const original=originals[0]&&(typeof originals[0].value==="string"?JSON.parse(originals[0].value):originals[0].value);
        if(originals.length!==1||originals[0].ownerId!==run.ownerId||requestFingerprint(original)!==requestFingerprint(run))
          throw new CrmError("denied","后台执行缺少原已提交委托，不接受自造运行事实");
        const user=await lockCrmServiceMember(tx,input.users,{tenantId,userId:run.ownerId});
        if(await delegation(tx,user,run)!==run.delegationHash) throw new CrmError("denied","原持续触达委托修订已变化，必须显式重新预览继续");
        const source = async () => {
          if (!run.source) return;
          if ("leadId" in run) throw new CrmError("denied", "当前线索序列未接入公共规则生产，不能伪造来源");
          if (!isCoreVersionSupported((await binding(tx,user)).dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" }))
            throw new CrmError("denied", "当前绑定未提供原公共规则触达来源");
          try { await assertCrmMaintenanceRunAuthority(tx, input.access, await lockCrmServiceMember(tx, input.users, { tenantId, userId: run.ownerId }), run);
            await assertCrmOutreachRuleDispatch(tx, tenantId, run, clock()); }
          catch (error) {
            if (error instanceof CrmError && ["denied", "not_found", "state_conflict"].includes(error.code))
              throw new CrmError("denied", "原公共规则或执行已停止，不能派发后继");
            throw error;
          }
        };
        await source();
        const revalidate=async()=>{
          const current=await lockCrmServiceMember(tx,input.users,{tenantId,userId:run.ownerId});
          if(await delegation(tx,current,run)!==run.delegationHash) throw new CrmError("denied","派发或提交前的原持续触达资格已变化");
          await source();
          return current;
        };
        proofs.set(tx,{principal:actor,ownerId:run.ownerId,scope:run,user,revalidate});
        try { const result=await work(actor);await revalidate();return result; } finally { proofs.delete(tx); }
      });
    },
    /** 仅由实际公共动作参加者在原执行事务内消费；来源/原执行由该参加者另核，不把actor输入当委托。 */
    async withProduction<T>(tx: Tx, actor: CorePrincipal, scope: { customerId: string; contactId?: string }, purpose: "business" | "original_receipt",
      work: (lease: { principal: CorePrincipal; hash: string; revalidate(): Promise<void> }) => Promise<T>) {
      if (actor.audience !== "operator") throw new CrmError("denied", "公共规则触达仅接受原运营委托");
      return withAutomationDelegate(tx, input.users, { tenantId: actor.tenantId, userId: actor.subjectId, audience: actor.audience }, async () => {
        const observe = async () => {
          const user = await lockCrmServiceMember(tx, input.users, { tenantId: actor.tenantId, userId: actor.subjectId });
          const currentBinding = await binding(tx, user);
          if (!isCoreVersionSupported(currentBinding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" }))
            throw new CrmError("denied", "当前CRM数据未提供公共规则触达生产");
          if (purpose === "business") return { user, hash: await delegation(tx, user, scope) };
          const explicit = ["crm:outreach-run:read", "crm:outreach:read", "crm:outreach-template:read"];
          const effective = ["crm:customer:read", "crm:contact-point:read", ...(scope.contactId ? ["crm:contact:read"] : [])];
          if (!user.isActive || user.mustChangePassword || user.isSaasAdmin || !["own", "all"].includes(user.dataScope)
            || explicit.some(code => !user.permissions.includes(code)) || effective.some(code => !hasEffectivePermission(user.permissions, code)))
            throw new CrmError("denied", "当前原触达结果读取资格已撤回");
          const assignment = await member(tx, user);
          return { user, hash: requestFingerprint([user.id, user.tenantId, user.dataScope, assignment, currentBinding,
            explicit.map(code => user.permissions.includes(code)), effective.map(code => hasEffectivePermission(user.permissions, code))]) };
        };
        const initial = await observe(), revalidate = async () => {
          const current = await observe();
          if (current.hash !== initial.hash) throw new CrmError("denied", "公共规则触达的当前资格已变化");
          return current.user;
        };
        proofs.set(tx, { principal: actor, ownerId: actor.subjectId, scope, user: initial.user, revalidate });
        try { const result = await work({ principal: actor, hash: initial.hash, revalidate: async () => { await revalidate(); } }); await revalidate(); return result; }
        finally { proofs.delete(tx); }
      });
    }
  };
}
