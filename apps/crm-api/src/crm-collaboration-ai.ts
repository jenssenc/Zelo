/** 仅由已选择 CRM 的公共 AI 组合装入，普通客户端无需 AI 模型或运行时。 */
import { PlatformCoreAccess } from "@rental-os/platform-core-host";
import { lockDelegatedOperatorRead } from "@rental-os/platform-server/principal";
import { parseRegisteredCoreEvent } from "@rental-os/core-contracts/events";
import type { PrepareCrmHost } from "./crm-host-selection";
import { prepareCrmHost } from "./crm-collaboration-core";
import { createCrmPlatformData } from "./crm-platform-data";

export const prepareCrmAiHost: PrepareCrmHost = (lock, handoff) => prepareCrmHost(lock, handoff, (context, host, manifest) => {
  const agent: typeof import("@rental-os/crm-core/ai") = require("@rental-os/crm-core/ai");
  const contribution = agent.createCrmRenewalContribution(manifest);
  const authorize = (tx: Parameters<NonNullable<typeof context.requireAgentRead>>[0], principal: Parameters<typeof agent.authorizeCrmAgent>[2]) =>
    agent.authorizeCrmAgent(host.principals, tx, principal);
  const history = context.agentHistory;
  if (!history || !agent.CRM_RENEWAL_SCENE || !agent.CRM_FOLLOWUP_PRESET) return { contribution, authorize };
  const { createCrmRenewalHistory }: typeof import("@rental-os/crm-ai-adapters") = require("@rental-os/crm-ai-adapters");
  const collaboration: typeof import("@rental-os/crm-core/collaboration") = require("@rental-os/crm-core/collaboration");
  const rental: typeof import("@rental-os/rental-core/collaboration") = require("@rental-os/rental-core/collaboration");
  const access = new PlatformCoreAccess(context.term, context.deployment, context.deploymentForTransaction);
  const watchConfiguration = history.readWatchConfiguration;
  const platformData = createCrmPlatformData<Parameters<typeof authorize>[0]>();
  return { contribution, authorize, tasks(mapping, cipher, source, definition) {
    return createCrmRenewalHistory({ db: context.database, auth: history.auth, assertDataAvailable: history.assertDataAvailable,
      mapping, cipher, subscriptions: history.subscriptions, workspacePrincipal: history.workspacePrincipal,
      taskMembers: {
        async revision(tx, tenantId, userId) {
          const rows = await platformData(tx).readCrmMemberAssignment3<{ revision: bigint | number }[]>([tenantId, "crm", userId]);
          if (rows.length !== 1) throw Error("AI_ACCESS_DENIED");
          return Number(rows[0].revision);
        },
        lock(tx, tenantId, userId) {
          return platformData(tx).lockServiceMember({ tenantId, userId }, id => context.users.findUserByIdInPostgresTransaction(id, tx));
        },
        candidates(tx, tenantId, query) {
          return platformData(tx).readAvailableCrmMembers2<{ id: string }[]>([
            "crm", tenantId, query.after ?? "", query.search ?? "", query.limit + 1]);
        },
        user: (tx, id) => context.users.findUserByIdInPostgresTransaction(id, tx),
      },
      configurationOn: tx => history.requireApproval(tx, agent.CRM_FOLLOWUP_PRESET,
        agent.CRM_FOLLOWUP_CREATE, agent.CRM_FOLLOWUP_RECEIPT, agent.CRM_RENEWAL_READ),
      watch: watchConfiguration && typeof source.memberReader === "function" ? {
        enabled: process.env.CRM_RENEWAL_WATCH_ENABLED === "1",
        lock: (tx, actor) => lockDelegatedOperatorRead(tx, context.users, actor),
        configuration: (tx, lease) => watchConfiguration(tx, agent.CRM_RENEWAL_PRESET, agent.CRM_RENEWAL_READ, lease),
        mapping(principals) {
          return collaboration.createCrmRenewalMappingReader({ customer: { principals, access, audit: context.audit },
            ownOnly: true, definition, rental: { memberObject: source.memberReader(principals),
              projection: rental.RENTAL_MEMBER_ORDER_PROJECTION_V1 } });
        },
        async verifyEvent(tx, row) {
          const event = parseRegisteredCoreEvent(source.events, row.envelope);
          if (event.id !== row.id || event.tenantId !== row.tenantId || event.type !== source.trigger.type
            || event.coreId !== source.trigger.coreId || event.version !== source.trigger.version
            || event.depth !== 0 || event.rootEventId !== event.id || event.causeEventId !== null
            || event.occurredAt !== row.occurredAt.toISOString()) throw Error("AI_INVALID_WAKEUP_EVENT");
          await source.authority.confirm(tx, event, row.receiptReference);
          return { workspaceId: event.object.container?.id, orderId: event.object.objectId };
        }
      } : undefined,
      crm: { principals: host.principals, audit: context.audit, access } });
  } };
});
