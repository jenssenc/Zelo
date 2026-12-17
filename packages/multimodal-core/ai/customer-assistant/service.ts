/** 同一请求绑定的本人任务、原业务卡片及人工批准。装配只消费宿主已有生产者，不创建运行器。 */
import { z } from "zod";
import { createCustomerBusinessSources } from "./business";
import { createCustomerTaskConsumer } from "./tasks";
import { createCustomerProposalConsumer } from "./proposals";
import { createCustomerFinanceReviews } from "./finance";
import { withCustomer } from "./authority";
import type { CustomerActionReviewSource, CustomerAssistantSession, CustomerBusinessServices, CustomerOriginalSnapshots,
  CustomerOriginalStart, CustomerResultRelease, CustomerTaskBindings } from "./ports";
export function createCustomerAssistantService(input: {
  session: CustomerAssistantSession; scenes: readonly string[]; business: CustomerBusinessServices;
  db: Parameters<typeof createCustomerProposalConsumer>[0]["db"];
  catalogue: Parameters<typeof createCustomerProposalConsumer>[0]["catalogue"];
  bindings?: CustomerTaskBindings; start?: CustomerOriginalStart; results?: CustomerResultRelease;
  snapshots?: CustomerOriginalSnapshots; transportReviews?: readonly CustomerActionReviewSource[];
  clock?: () => Date;
}) {
  const business = createCustomerBusinessSources(input.business);
  const tasks = createCustomerTaskConsumer({ ...input, business });
  const proposals = createCustomerProposalConsumer({ ...input, assertTask: tasks.assertTask,
    sources: [...(input.transportReviews ?? []), ...(input.snapshots ? createCustomerFinanceReviews(input.snapshots, input.business) : [])] });
  return Object.freeze({
    listTasks: tasks.list, task: tasks.snapshot, events: tasks.events, start: tasks.start, creation: tasks.observeCreation, result: tasks.result,
    source: (raw: unknown) => withCustomer(input.session, () => business.read(input.session.principal, raw)),
    editDemand: (raw: unknown) => withCustomer(input.session, () => business.reviseDemand(input.session.principal, raw)),
    demandReceipt(raw: unknown) {
      const value = z.object({ operationId: z.string().uuid(), demandId: z.string().uuid() }).strict().parse(raw);
      return withCustomer(input.session, () => business.observeDraft(input.session.principal, value.operationId, value.demandId));
    },
    listProposals: proposals.list, review: proposals.read, decide: proposals.decide, decisionReceipt: proposals.observe, decisions: proposals.observeMany
  });
}
export type CustomerAssistantService = ReturnType<typeof createCustomerAssistantService>;
