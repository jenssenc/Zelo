/** 仅由已选择 CRM 的公共 AI 组合装入，普通客户端无需 AI 模型或运行时。 */
import { PlatformCoreAccess } from "@rental-os/platform-core-host";
import type { PrepareCrmHost } from "./crm-host-selection";
import { prepareCrmHost } from "./crm-collaboration-core";

export const prepareCrmAiHost: PrepareCrmHost = (lock, handoff) => prepareCrmHost(lock, handoff, (context, host, manifest) => {
  const agent: typeof import("@rental-os/crm-core/ai") = require("@rental-os/crm-core/ai");
  const contribution = agent.createCrmRenewalContribution(manifest);
  const authorize = (tx: Parameters<NonNullable<typeof context.requireAgentRead>>[0], principal: Parameters<typeof agent.authorizeCrmAgent>[2]) =>
    agent.authorizeCrmAgent(host.principals, tx, principal);
  const history = context.agentHistory;
  if (!history || !agent.CRM_RENEWAL_SCENE || !agent.CRM_FOLLOWUP_PRESET) return { contribution, authorize };
  const { createCrmRenewalHistory }: typeof import("@rental-os/crm-ai-adapters") = require("@rental-os/crm-ai-adapters");
  return { contribution, authorize, tasks(mapping, cipher) {
    return createCrmRenewalHistory({ db: context.database, auth: history.auth, assertDataAvailable: history.assertDataAvailable,
      mapping, cipher, subscriptions: history.subscriptions, workspacePrincipal: history.workspacePrincipal,
      configurationOn: tx => history.requireApproval(tx, agent.CRM_FOLLOWUP_PRESET,
        agent.CRM_FOLLOWUP_CREATE, agent.CRM_FOLLOWUP_RECEIPT, agent.CRM_RENEWAL_READ),
      crm: { principals: host.principals, audit: context.audit,
        access: new PlatformCoreAccess(context.term, context.deployment, context.deploymentForTransaction) } });
  } };
});
