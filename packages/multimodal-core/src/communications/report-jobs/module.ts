/** 原报告作业的非HTTP贡献；工厂只建一份jobs供Publishing及原自动化参加者共用，不注册运行器或授权。 */
import type { CoreAutomationAction, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import type { ReportingSources } from "../publishing/ports";
import { MultimodalReportJobs } from "./jobs";
import { createReportJobParticipant } from "./participant";
import { REPORT_SUBSCRIPTION_ACTION } from "./plan";
import type { ReportJobAuthority, ReportJobNatives, ReportRuleCommands } from "./ports";

export interface ReportJobsModuleContext<Native extends AutomationTransaction> {
  readonly natives: ReportJobNatives<Native>;
  readonly commands: ReportRuleCommands<Native>;
  readonly reporting: ReportingSources;
  readonly authority: ReportJobAuthority<Native>;
  readonly clock: () => Date;
}
export interface ReportJobsModuleServices<Native extends AutomationTransaction> {
  readonly jobs: MultimodalReportJobs<Native>;
  readonly participant: CoreAutomationActionParticipant<Native>;
}
export function createReportJobsServices<Native extends AutomationTransaction>(
  context: ReportJobsModuleContext<Native>
): ReportJobsModuleServices<Native> {
  const jobs = new MultimodalReportJobs(context.natives, context.commands, context.reporting);
  const participant = createReportJobParticipant({ jobs, authority: context.authority, clock: context.clock });
  return { jobs, participant };
}

/** 供根合入同一个multimodal自动化actions；不另建CoreAutomationContribution或注册第二个Core。 */
export const REPORT_JOBS_AUTOMATION_ACTIONS = [REPORT_SUBSCRIPTION_ACTION] as const satisfies readonly CoreAutomationAction[];
const modules = ["index", "module", "natives", "ports", "plan", "records", "rule-commands", "jobs", "participant", "platform", "access", "result"];
export const reportJobsModule = {
  id: "communications-report-jobs",
  createServices: createReportJobsServices,
  http: {},
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [],
  providers: [],
  adminEntry: "admin/communications/publishing/index.tsx",
  assets: ["src/communications/report-jobs/README.md",
    ...modules.flatMap(name => [`src/communications/report-jobs/${name}.ts`, `dist/communications/report-jobs/${name}.js`, `dist/communications/report-jobs/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<ReportJobsModuleContext<AutomationTransaction>, ReportJobsModuleServices<AutomationTransaction>, {}>;
