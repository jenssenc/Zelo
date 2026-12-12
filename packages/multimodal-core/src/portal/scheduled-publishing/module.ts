/** 非HTTP子域贡献，只建一份预约参加者；原Portal实例延迟引用，根合入同一multimodal动作目录。 */
import type { CoreAutomationAction } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import type { PortalContentService } from "../content";
import { createScheduledPublishingParticipant } from "./participant";
import { PORTAL_SCHEDULED_PUBLISH_ACTION } from "./plan";
import type { ScheduledPublishingAuthority, ScheduledPublishingNatives, ScheduledPublishingRuleCommands } from "./ports";
import { MultimodalScheduledPublishing } from "./service";

export interface ScheduledPublishingModuleContext<Native extends AutomationTransaction> {
  content(): PortalContentService;
  natives: ScheduledPublishingNatives<Native>;
  commands: ScheduledPublishingRuleCommands<Native>;
  authority: ScheduledPublishingAuthority<Native>;
}
export function createScheduledPublishingServices<Native extends AutomationTransaction>(context: ScheduledPublishingModuleContext<Native>) {
  const publishing = new MultimodalScheduledPublishing(() => context.content(), context.natives, context.commands);
  return { scheduledPublishing: publishing, publishGuard: publishing.publishGuard,
    participant: createScheduledPublishingParticipant({ publishing, authority: context.authority }) };
}
/** 待根合入原唯一Core贡献，不注册第二个Core、Scheduler、AsyncJob或运行器。 */
export const PORTAL_SCHEDULED_PUBLISHING_ACTIONS = [PORTAL_SCHEDULED_PUBLISH_ACTION] as const satisfies readonly CoreAutomationAction[];
const files = ["contracts", "index", "module", "natives", "participant", "plan", "platform", "ports", "records", "rule-commands", "service"];
export const scheduledPublishingModule = {
  id: "portal-scheduled-publishing", createServices: createScheduledPublishingServices, http: {}, serviceHttp: {}, permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined, controllers: [], providers: [], adminEntry: "admin/portal/index.tsx",
  assets: ["src/portal/scheduled-publishing/README.md", ...files.flatMap(name => [
    `src/portal/scheduled-publishing/${name}.ts`, `dist/portal/scheduled-publishing/${name}.js`, `dist/portal/scheduled-publishing/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<ScheduledPublishingModuleContext<AutomationTransaction>,
  ReturnType<typeof createScheduledPublishingServices<AutomationTransaction>>, {}>;
