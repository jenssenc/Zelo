/** 业务任务入口只消费原权威/Task/Runner/成果；普通入口不依赖AI已启用。 */
import { CarrierScopePage, CarrierScopeQuery, Selection, denied, unavailable } from "./contracts";
import { operatorIdentity, withOperator } from "./authority";
import { readOperatorPublication } from "./contribution";
import { createOperatorTaskConsumer } from "./tasks";
import { createOperatorProposalConsumer } from "./proposals";
import { operatorManualEntries } from "./navigation";
import type { OperatorIntegration } from "./ports";
export function createMultimodalOperatorAssistant(integration: OperatorIntegration) {
  const tasks = createOperatorTaskConsumer(integration);
  const proposals = createOperatorProposalConsumer(integration, tasks.authorizeOriginalTask);
  return Object.freeze({ ...tasks,
    proposals: proposals.list, proposal: proposals.read, decideProposal: proposals.decide, decisionReceipt: proposals.observe,
    async enterprises(raw: unknown) {
      const query = CarrierScopeQuery.parse(raw), { session, scopes } = integration;
      const before = operatorIdentity(integration, await session.authority.identities.resolve());
      if (!scopes.enterprises) unavailable("原本人企业成员选择器尚未接入");
      const result = CarrierScopePage.parse(await scopes.enterprises(session.principal, query));
      if (operatorIdentity(integration, await session.authority.identities.resolve()) !== before) denied();
      return result;
    },
    async context(raw: unknown) {
      const selection = Selection.parse(raw);
      return withOperator(integration, selection, async (context, scope) => {
        const contribution = integration.contributions.forRole(selection.role);
        const publication = await readOperatorPublication(integration, context, scope, "inspect");
        return { scope, scene: contribution.spec, publication,
          preparation: integration.inputs ? "connected" as const : "not_connected" as const,
          continuation: integration.continuation ? "connected" as const : "not_connected" as const,
          variants: Object.entries(contribution.template.variants).map(([value, nodes]) => ({ value,
            state: nodes.length ? "not_connected" as const : "available" as const, specialists: nodes.map(node => node.definitionCode),
            reason: nodes.length ? "公共多Agent当前委托、有限DAG、根子资源和成果出口尚未接通" : "负责人单任务" })),
          manualEntries: operatorManualEntries(selection), multiAgent: "not_connected" as const };
      });
    }
  });
}
