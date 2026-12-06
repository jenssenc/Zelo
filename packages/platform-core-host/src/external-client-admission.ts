/** 同一固定部署的客户HTTP/Agent目录；当前租户政策与Core客户关系分别复验，不借员工角色。 */
import { isDeepStrictEqual } from "node:util";
import { ForbiddenException } from "@nestjs/common";
import { CoreAccessError, type CoreDeployedCatalogue, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { corePermissionCode } from "@rental-os/core-contracts";
import { CoreCustomerAgentSchema, type CoreCustomerAgentContribution, type CorePublicPortalContribution,
  type CorePublicMediaParticipant } from "@rental-os/core-contracts/public-portal";
import type { ExternalCustomerService, CustomerLifecycleParticipant, PublicGrantRow } from "@rental-os/platform-server/external-clients";
import { PlatformClientPrincipalAuthority } from "@rental-os/platform-server/client-auth";
import type { CoreHostSqlClient } from "@rental-os/core-host/mysql";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { ExternalClientPolicy, CustomerCorePolicy, ExternalClientCoreCatalogue } from "@rental-os/platform-contracts/external-client";
import type { PlatformCoreTermPolicy, PlatformCoreTransaction, PlatformCoreUsers } from "./ports";
import { PlatformCoreAccess } from "./platform-core-access";
import { composePlatformClientCoreHttpAccess } from "./platform-client-core-http-access";

export function createExternalClientAdmission<Tx extends PlatformCoreTransaction>(input: {
  catalogue: CoreDeployedCatalogue; term: PlatformCoreTermPolicy<Tx>;
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  customerAgents?: readonly CoreCustomerAgentContribution<Tx>[];
}) {
  const access = new PlatformCoreAccess(input.term, input.catalogue.availability, input.deploymentForTransaction);
  const agents = new Map<string, Omit<CoreCustomerAgentContribution<Tx>, "declaration"> & { declaration: ReturnType<typeof CoreCustomerAgentSchema.parse> }>();
  for (const participant of input.customerAgents ?? []) {
    const declaration = CoreCustomerAgentSchema.parse(participant.declaration), registered = input.catalogue.registrations.get(declaration.coreId);
    const declared = new Set(participant.manifest.permissions.map(value => corePermissionCode(participant.manifest.id, value)));
    if (!registered || !isDeepStrictEqual(registered.manifest, participant.manifest) || declaration.implementationVersion !== registered.manifest.version
      || participant.manifest.id !== declaration.coreId || typeof participant.resolvePermissions !== "function" || agents.has(declaration.coreId)
      || [...declaration.businessPermissions, ...declaration.receiptPermissions].some(code => !declared.has(code))
      || new Set(declaration.businessPermissions).size !== declaration.businessPermissions.length
      || new Set(declaration.receiptPermissions).size !== declaration.receiptPermissions.length
      || new Set(declaration.newBusinessPermissions).size !== declaration.newBusinessPermissions.length
      || declaration.newBusinessPermissions.some(code => !declaration.businessPermissions.includes(code))
      || declaration.businessPermissions.some(code => declaration.receiptPermissions.includes(code)))
      throw new CoreAccessError("denied", "客户Agent必须登记同版Core的精确权限与真实客户关系参加者");
    agents.set(declaration.coreId, { manifest: registered.manifest, declaration, resolvePermissions: participant.resolvePermissions.bind(participant) });
  }
  const catalogue: readonly ExternalClientCoreCatalogue[] = [...input.catalogue.registrations.values()].map(({ manifest }) => {
    const routes = input.catalogue.http.entries.filter(route => route.coreId === manifest.id && route.audiences.includes("client"));
    const names = new Map(manifest.permissions.map(value => [corePermissionCode(manifest.id, value), value.name]));
    const labelled = (codes: readonly string[]) => [...new Set(codes)].map(code => ({ code, name: names.get(code) ?? code }));
    const agent = agents.get(manifest.id)?.declaration;
    return { coreId: manifest.id, name: manifest.name, version: manifest.version,
      businessPermissions: labelled(routes.filter(route => route.purpose === "business").flatMap(route => route.permissionCodes)),
      receiptPermissions: labelled(routes.filter(route => route.purpose === "original_receipt").flatMap(route => route.permissionCodes)),
      agentPermissions: labelled(agent?.businessPermissions ?? []), agentReceiptPermissions: labelled(agent?.receiptPermissions ?? []) };
  }).filter(core => [core.businessPermissions, core.receiptPermissions, core.agentPermissions, core.agentReceiptPermissions].some(values => values.length));
  return {
    coreCatalogue: () => structuredClone(catalogue),
    async validateCorePolicy(transaction: Tx, policy: ExternalClientPolicy, tenantId: string): Promise<void> {
      for (const core of policy.cores) {
        const source = catalogue.find(value => value.coreId === core.coreId);
        if (!source) throw new CoreAccessError("denied", "该Core没有已登记的客户分面");
        if ([[core.permissions, source.businessPermissions], [core.receiptPermissions, source.receiptPermissions],
          [core.agentPermissions ?? [], source.agentPermissions], [core.agentReceiptPermissions ?? [], source.agentReceiptPermissions]]
          .some(([codes, declared]) => (codes as readonly string[]).some(code => !(declared as ExternalClientCoreCatalogue["businessPermissions"]).some(value => value.code === code))))
          throw new CoreAccessError("denied", "客户政策引用未登记的对应目的权限");
        if (policy.enabled && (core.permissions.length || core.agentPermissions?.length)) await access.requireTenant(transaction, tenantId, core.coreId);
      }
    },
    async requirePublicCore(transaction: Tx, tenantId: string, coreId: string, purpose: "business" | "original_receipt", startsNewBusiness: boolean) {
      if (!input.catalogue.registrations.has(coreId)) throw new CoreAccessError("core_unavailable", "公开Core不在当前固定部署中");
      if (purpose === "business") {
        await access.requireTenant(transaction, tenantId, coreId);
        await access.requireBusinessAdmission(transaction, coreId);
        if (startsNewBusiness) await access.requireNewBusiness(transaction, tenantId);
      }
    },
    async agentPermissions(transaction: Tx, subject: { tenantId: string; userId: string }, policies: readonly CustomerCorePolicy[]) {
      const result = new Set<string>();
      for (const policy of policies) {
        const business = policy.agentPermissions ?? [], receipts = policy.agentReceiptPermissions ?? [];
        if (!business.length && !receipts.length) continue;
        const participant = agents.get(policy.coreId);
        if (!participant) throw new CoreAccessError("core_unavailable", "客户Agent关系参加者未装配");
        const current = await participant.resolvePermissions(transaction, subject);
        if (!current || !Array.isArray(current.businessPermissions) || !Array.isArray(current.receiptPermissions)
          || current.businessPermissions.some(code => !participant.declaration.businessPermissions.includes(code))
          || current.receiptPermissions.some(code => !participant.declaration.receiptPermissions.includes(code)))
          throw new CoreAccessError("denied", "Core客户关系返回未声明的Agent权限");
        for (const code of receipts) if (current.receiptPermissions.includes(code)) result.add(code);
        if (!business.length) continue;
        try {
          await access.requireTenant(transaction, subject.tenantId, policy.coreId);
          await access.requireBusinessAdmission(transaction, policy.coreId);
        } catch (error) {
          // 原业务准入关闭只移除新Agent工作权限；原收据仍由Core当前关系和自身读取权威核定。
          if (error instanceof ForbiddenException || error instanceof CoreAccessError && ["denied", "core_unavailable"].includes(error.code)) continue;
          throw error;
        }
        let allowed = business.filter(code => current.businessPermissions.includes(code));
        if (allowed.some(code => participant.declaration.newBusinessPermissions.includes(code))) {
          try { await access.requireNewBusiness(transaction, subject.tenantId); }
          catch (error) {
            if (!(error instanceof ForbiddenException)) throw error;
            allowed = allowed.filter(code => !participant.declaration.newBusinessPermissions.includes(code));
          }
        }
        if (allowed.length) {
          await transaction.$executeRaw`INSERT IGNORE INTO platform_client_core_admissions (tenantId,userId,coreId,createdAt)
            VALUES (${subject.tenantId},${subject.userId},${policy.coreId},NOW(3))`;
          allowed.forEach(code => result.add(code));
        }
      }
      return [...result].sort();
    },
  };
}

/** 直接供原createPublicClientTaskAuthority.clientPermissions消费；根读和Native读共用同一身份/客户政策。 */
export function createExternalClientAgentPermissions<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; users: PlatformCoreUsers<Tx>;
  customers: { agentPolicy(transaction: Tx, user: SystemUserRow): Promise<readonly CustomerCorePolicy[]> };
  admission: ReturnType<typeof createExternalClientAdmission<Tx>>;
}) {
  const principals = new PlatformClientPrincipalAuthority(input.users);
  const read = async (transaction: Tx, subject: { tenantId: string; userId: string }) => {
    const actor = principals.current();
    if (actor.tenantId !== subject.tenantId || actor.subjectId !== subject.userId) throw new CoreAccessError("denied", "客户Agent主体不匹配");
    const lease = await principals.lock(transaction, actor, subject.tenantId);
    const policy = await input.customers.agentPolicy(transaction, lease.user);
    const permissions = await input.admission.agentPermissions(transaction, subject, policy);
    const current = await lease.revalidate(), finalPolicy = await input.customers.agentPolicy(transaction, current);
    const finalPermissions = await input.admission.agentPermissions(transaction, subject, finalPolicy);
    if (!isDeepStrictEqual(permissions, finalPermissions)) throw new CoreAccessError("denied", "客户Agent权威在本次读取中已变化");
    return permissions;
  };
  return async (reader: Pick<Tx, "$queryRaw">, subject: { tenantId: string; userId: string }, transaction?: Tx) => {
    if (transaction) {
      if (reader !== transaction || "$transaction" in transaction) throw new CoreAccessError("denied", "客户Agent必须使用同一Native事务");
      return read(transaction, subject);
    }
    if (reader !== input.database) throw new CoreAccessError("denied", "客户Agent根读取源不匹配");
    return input.database.$transaction(tx => read(tx, subject), { isolationLevel: "ReadCommitted" });
  };
}

/** 同版Core组合的唯一接线：HTTP、公开发布和客户Agent使用相同目录/准入，不生成客户关系。 */
export function createPlatformExternalClientParticipants<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; users: PlatformCoreUsers<Tx>;
  catalogue: CoreDeployedCatalogue; term: PlatformCoreTermPolicy<Tx>;
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  cores?: readonly CorePublicPortalContribution<Tx>[]; publications?: readonly CorePublicMediaParticipant<Tx>[];
  lifecycle?: readonly CustomerLifecycleParticipant<Tx>[]; customerAgents?: readonly CoreCustomerAgentContribution<Tx>[];
  checkGrant?: (transaction: Tx, grant: PublicGrantRow, purpose: "business" | "original_receipt") => Promise<void>;
}) {
  for (const core of input.cores ?? []) {
    const registered = input.catalogue.registrations.get(core.manifest.id);
    if (!registered || !isDeepStrictEqual(registered.manifest, core.manifest)) throw new CoreAccessError("denied", "公开Core必须使用当前固定部署的同一清单");
  }
  for (const participant of [...input.lifecycle ?? [], ...input.publications ?? []]) {
    if (!input.catalogue.registrations.has(participant.coreId)) throw new CoreAccessError("core_unavailable", "客户责任/发布参加者不在当前固定部署中");
  }
  const admission = createExternalClientAdmission(input);
  // 公开操作在宿主externalClients.cores静态登记。工厂只返回权威参加者，不能另带一份运行目录。
  return { publications: input.publications, lifecycle: input.lifecycle, checkGrant: input.checkGrant,
    coreCatalogue: admission.coreCatalogue, validateCorePolicy: admission.validateCorePolicy, requireCore: admission.requirePublicCore,
    clientCoreHttp: (customers: ExternalCustomerService<Tx>) => composePlatformClientCoreHttpAccess({ ...input, externalCustomers: customers }),
    /** 原Task authority的clientPermissions参数；创建/恢复/工具仍由原Runtime逐次核准。 */
    customerAgentPermissions: (customers: ExternalCustomerService<Tx>) => createExternalClientAgentPermissions({ ...input, customers, admission }),
  };
}
