import { createCrmPlatformData } from "./crm-platform-data";
/** 已选 CRM 的固定包、唯一绑定和原协作参加者。未选择时不加载；不另造业务服务或自动发布规则。 */
import { PlatformCoreAccess } from "@rental-os/platform-core-host";
import * as rentalCollaboration from "@rental-os/rental-core/collaboration";
import { dirname, resolve } from "node:path";
import { coreDeploymentHostVersions, coreOpenApiSchema } from "@rental-os/core-contracts";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { CoreAiContribution } from "@rental-os/core-contracts/ai";
import type { CoreManifest, CorePrincipal } from "@rental-os/core-contracts";
import type { CrmPlatformHost } from "@rental-os/crm-core/platform-host";
import type { CrmHttpApplication } from "@rental-os/crm-core/nest";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { createCrmServiceCollaboration } from "@rental-os/crm-core/collaboration";
import type { CrmBinding, CrmHostConnection, CrmHostSelection, CrmHttpFactory, PrepareCrmHost } from "./crm-host-selection";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
type RenewalTasks = NonNullable<CrmHttpApplication["renewalTasks"]> & {
  watch?: { onApplicationBootstrap(): void; onModuleDestroy(): Promise<void> };
};
class BoundCrmHost implements CrmBinding {
  readonly coreId = "crm";
  renewalReview?: CrmHttpApplication["renewalReview"];
  renewalTasks?: RenewalTasks;
  constructor(readonly host: CrmPlatformHost<Tx>) {}
}

type AgentBinding = {
  contribution: CoreAiContribution;
  authorize(tx: Tx, principal: CorePrincipal): Promise<{ revalidate(): Promise<void> }>;
  tasks?(mapping: NonNullable<CrmHostConnection["renewalReads"]>,
    cipher: NonNullable<Parameters<CrmHostSelection["connect"]>[2]>,
    source: ReturnType<typeof rentalCollaboration.createRentalServiceCompletion>,
    definition: Parameters<typeof import("@rental-os/crm-core/collaboration").createCrmRenewalMappingReader<Tx>>[0]["definition"]
  ): RenewalTasks;
};
export function prepareCrmHost(lock: Parameters<PrepareCrmHost>[0], handoff: Parameters<PrepareCrmHost>[1],
  bindAgent?: (context: RentalHostCoreContext, host: CrmPlatformHost<Tx>, manifest: CoreManifest) => AgentBinding
): ReturnType<PrepareCrmHost> {
  const pin = lock.cores.find(value => value.manifest.id === "crm");
  if (!pin) throw new Error("固定部署锁未选择CRM");
  const entry = require.resolve("@rental-os/crm-core");
  const fixed = requireCorePackagePin(resolve(dirname(entry), ".."), pin, coreDeploymentHostVersions(lock));
  const core: typeof import("@rental-os/crm-core") = require("@rental-os/crm-core");
  const data: typeof import("@rental-os/crm-core/postgres") = require("@rental-os/crm-core/postgres");
  const adapter: typeof import("@rental-os/crm-core/platform-host") = require("@rental-os/crm-core/platform-host");
  const collaboration: typeof import("@rental-os/crm-core/collaboration") = require("@rental-os/crm-core/collaboration");
  let connection: ReturnType<typeof createCrmServiceCollaboration<Tx>> | undefined;
  let bound: BoundCrmHost | undefined;
  let memberContext: RentalHostCoreContext | undefined;
  let agent: AgentBinding | undefined;
  type Review = NonNullable<CrmHttpApplication["renewalReview"]>;
  let reviewOn: ((tx: Tx, ...request: Parameters<Review>) => ReturnType<Review>) | undefined;
  const timeline = () => {
    if (!connection) throw new Error("CRM原协作尚未完成静态装配");
    return connection.timelineParticipants;
  };
  const setup: RentalHostCoreSetup<CrmBinding> = { coreId: "crm", entry,
    dataPlan: { data: fixed.manifest.data, migrationNames: fixed.manifest.data.migrations.map(m => corePrismaMigrationName("crm", m.id)),
      readPhysical: data.readCrmPhysicalData }, http: core.createCrmHttpContribution(),
    bind(context) {
      if (bound || !handoff) throw new Error("CRM业务绑定须使用唯一协作实例和原事件交接");
      const host = adapter.composeCrmPlatformHost<Tx>({ ...context, platformData: createCrmPlatformData<Tx>(), automationManifest: fixed.manifest,
        async verifyRenewalOn(tx, principal, customerId, check) {
          if (!reviewOn) throw new core.CrmError("denied", "当前宿主未装配续租依据核对");
          try { await reviewOn(tx, principal, customerId, check); }
          catch (error) {
            // 这里仍在原事务的写入前。只将权威明确拒绝映射为 CRM 确定拒绝，超时仍须核原键。
            if (error instanceof ForbiddenException || error instanceof NotFoundException)
              throw new core.CrmError("denied", "原客户、订单或助手当前不可用，请重新核对");
            throw error;
          }
        },
        automationHandoff: handoff, timelineParticipants: {
        confirmSource: (...args) => timeline().confirmSource(...args), confirmFollowUp: (...args) => timeline().confirmFollowUp(...args),
        observeSource: (...args) => timeline().observeSource(...args), committed: (...args) => timeline().committed(...args)
      } });
      memberContext = context;
      bound = new BoundCrmHost(host);
      if (bindAgent && context.requireAgentRead && fixed.manifest.entries.ai && typeof collaboration.projectCrmRenewalReview === "function"
        && rentalCollaboration.RENTAL_MEMBER_ORDER_PROJECTION_V1) {
        agent = bindAgent(context, host, fixed.manifest);
      }
      return { server: host.server, binding: bound, ai: agent?.contribution };
    }
  };
  return { setup,
    connect(binding, input, aiCipher) {
      if (!handoff || !bound || binding !== bound || connection) throw new Error("CRM协作须连接同宿主唯一原绑定");
      connection = collaboration.createCrmServiceCollaboration<Tx>({ ...input, manifest: fixed.manifest, handoff,
        object: bound.host.collaborationObjects, timeline: bound.host.timeline, serviceReads: bound.host.serviceReads });
      if (!connection.services) throw new Error("固定CRM组合缺少显式服务事实读口");
      // Old ordinary packages still use service-completion rules. Only paired
      // member readers from the same binding may supply a renewal observation.
      const mapping = memberContext && "memberObject" in input.source && "RENTAL_MEMBER_ORDER_PROJECTION_V1" in rentalCollaboration
        && typeof collaboration.createCrmRenewalMappingReader === "function"
        ? collaboration.createCrmRenewalMappingReader<Tx>({
          customer: { principals: bound.host.principals, audit: memberContext.audit,
            access: new PlatformCoreAccess<Tx>(memberContext.term, memberContext.deployment, memberContext.deploymentForTransaction) },
          definition: connection.definition,
          rental: { memberObject: input.source.memberObject, projection: rentalCollaboration.RENTAL_MEMBER_ORDER_PROJECTION_V1 }
        }) : undefined;
      // A relationship can change while the window of orders is being read.
      // Revalidate the complete original window before handing it to a consumer.
      const renewalReads = mapping && {
        async readOn(...args: Parameters<NonNullable<typeof mapping>["readOn"]>) {
          const [tx, actor, customerId] = args;
          const principal = structuredClone(actor);
          const snapshot = await mapping.readOn(tx, principal, customerId);
          return mapping.revalidateOn(tx, principal, snapshot);
        },
        revalidateOn: mapping.revalidateOn
      };
      if (renewalReads && typeof collaboration.projectCrmRenewalReview === "function") {
        const requireRead = memberContext?.requireAgentRead, selectedAgent = agent;
        if (aiCipher && selectedAgent?.tasks) bound.renewalTasks = selectedAgent.tasks(renewalReads, aiCipher, input.source, connection.definition);
        const review: NonNullable<typeof reviewOn> = async (tx, principal, customerId, query) => {
          if (principal.audience !== "operator") throw new ForbiddenException("当前主体无法读取续租依据");
          const member = { ...principal, audience: principal.audience };
          let lease;
          const { presetId, ...review } = query;
          if (presetId && !query.configuration) throw new core.CrmError("denied", "请重新核对跟进计划版本");
          if (query.configuration) {
            const preset = presetId ? core.CRM_FOLLOWUP_PRESET : core.CRM_RENEWAL_PRESET;
            if (!requireRead || !selectedAgent || query.configuration.templateVersion !== preset.templateVersion)
              throw new core.CrmError("denied", "当前宿主未装配对应的续租核对技能");
            lease = await selectedAgent.authorize(tx, member);
            await requireRead(tx, { ...query.configuration, presetId: preset.presetId }, core.CRM_RENEWAL_READ);
          }
          const observation = await renewalReads.readOn(tx, member, customerId);
          await lease?.revalidate();
          return collaboration.projectCrmRenewalReview(observation, customerId, review);
        };
        reviewOn = review;
        bound.renewalReview = (...args) => input.database.$transaction(tx => review(tx, ...args), { isolationLevel: "ReadCommitted" });
      }
      const { automation, outreachAutomation, segmentAutomation } = bound.host;
      const jobs = automation && outreachAutomation && segmentAutomation ? {
        participants: [automation.cores, outreachAutomation.cores, segmentAutomation.cores],
        events: [automation.eventRetention],
        executions: [automation.executionRetention, outreachAutomation.executionRetention, segmentAutomation.executionRetention]
      } : undefined;
      return { ...connection, services: connection.services, renewalReads, automation: jobs, renewalWatch: bound.renewalTasks?.watch };
    },
    openapi: { manifest: fixed.manifest, contribution: core.createCrmOpenApi() },
    serviceOpenapi: { coreId: "crm", operation: "service.recorded", schema: coreOpenApiSchema(collaboration.CrmServiceRecordedReadSchema) },
    registerHttp<Host>(options: CrmHttpFactory<Host>) {
      const { CrmHttpModule }: typeof import("@rental-os/crm-core/nest") = require("@rental-os/crm-core/nest");
      return CrmHttpModule.registerFactory({ ...options, useFactory: (host: Host) => {
        const binding = options.useFactory(host);
        if (!(binding instanceof BoundCrmHost)) throw new Error("CRM HTTP缺少由同一适配器创建的原绑定");
        return { ...binding.host, renewalReview: binding.renewalReview, renewalTasks: binding.renewalTasks };
      } });
    }
  };
}
