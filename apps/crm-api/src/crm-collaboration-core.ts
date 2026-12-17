/** 已选 CRM 的固定包、唯一绑定和原协作参加者。未选择时不加载；不另造业务服务或自动发布规则。 */
import { dirname, resolve } from "node:path";
import { coreDeploymentHostVersions, coreOpenApiSchema } from "@rental-os/core-contracts";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { CrmPlatformHost } from "@rental-os/crm-core/platform-host";
import type { createCrmServiceCollaboration } from "@rental-os/crm-core/collaboration";
import type { CrmBinding, CrmHttpFactory, PrepareCrmHost } from "./crm-host-selection";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
class BoundCrmHost implements CrmBinding {
  readonly coreId = "crm";
  constructor(readonly host: CrmPlatformHost<Tx>) {}
}

export const prepareCrmHost: PrepareCrmHost = (lock, handoff) => {
  const pin = lock.cores.find(value => value.manifest.id === "crm");
  if (!pin) throw new Error("固定部署锁未选择CRM");
  const entry = require.resolve("@rental-os/crm-core");
  const fixed = requireCorePackagePin(resolve(dirname(entry), ".."), pin, coreDeploymentHostVersions(lock));
  const core: typeof import("@rental-os/crm-core") = require("@rental-os/crm-core");
  const data: typeof import("@rental-os/crm-core/mysql") = require("@rental-os/crm-core/mysql");
  const adapter: typeof import("@rental-os/crm-core/platform-host") = require("@rental-os/crm-core/platform-host");
  const collaboration: typeof import("@rental-os/crm-core/collaboration") = require("@rental-os/crm-core/collaboration");
  let connection: ReturnType<typeof createCrmServiceCollaboration<Tx>> | undefined;
  let bound: BoundCrmHost | undefined;
  const timeline = () => {
    if (!connection) throw new Error("CRM原协作尚未完成静态装配");
    return connection.timelineParticipants;
  };
  const setup: RentalHostCoreSetup<CrmBinding> = { coreId: "crm", entry,
    dataPlan: { data: fixed.manifest.data, migrationNames: fixed.manifest.data.migrations.map(m => corePrismaMigrationName("crm", m.id)),
      readPhysical: data.readCrmPhysicalData }, http: core.createCrmHttpContribution(),
    bind(context) {
      if (bound || !handoff) throw new Error("CRM业务绑定须使用唯一协作实例和原事件交接");
      const host = adapter.composeCrmPlatformHost<Tx>({ ...context, timelineParticipants: {
        confirmSource: (...args) => timeline().confirmSource(...args), confirmFollowUp: (...args) => timeline().confirmFollowUp(...args),
        observeSource: (...args) => timeline().observeSource(...args), committed: (...args) => timeline().committed(...args)
      } });
      bound = new BoundCrmHost(host);
      return { server: host.server, binding: bound };
    }
  };
  return { setup,
    connect(binding, input) {
      if (!handoff || !bound || binding !== bound || connection) throw new Error("CRM协作须连接同宿主唯一原绑定");
      connection = collaboration.createCrmServiceCollaboration<Tx>({ ...input, manifest: fixed.manifest, handoff,
        object: bound.host.collaborationObjects, timeline: bound.host.timeline, serviceReads: bound.host.serviceReads });
      if (!connection.services) throw new Error("固定CRM组合缺少显式服务事实读口");
      return { ...connection, services: connection.services };
    },
    openapi: { manifest: fixed.manifest, contribution: core.createCrmOpenApi() },
    serviceOpenapi: { coreId: "crm", operation: "service.recorded", schema: coreOpenApiSchema(collaboration.CrmServiceRecordedReadSchema) },
    registerHttp<Host>(options: CrmHttpFactory<Host>) {
      const { CrmHttpModule }: typeof import("@rental-os/crm-core/nest") = require("@rental-os/crm-core/nest");
      return CrmHttpModule.registerFactory({ ...options, useFactory: (host: Host) => {
        const binding = options.useFactory(host);
        if (!(binding instanceof BoundCrmHost)) throw new Error("CRM HTTP缺少由同一适配器创建的原绑定");
        return binding.host;
      } });
    }
  };
};
