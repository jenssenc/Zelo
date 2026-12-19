/** 原Portal定时发布的宿主装配；与报告共用原数据库Native登记，仅贡献一份持久委托和原动作参加者。 */
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { createCoreAutomationDelegation, type AutomationDatabase, type AutomationIdentityReader, type AutomationIdentityTransaction } from "@rental-os/platform-server/automation";
import type { MultimodalSqlTransaction } from "./postgres";
import type { MultimodalCommunicationCatalog } from "./communications/platform";
import type { PortalContentService } from "./portal/content";
import { createScheduledPublishingServices } from "./portal/scheduled-publishing/module";
import { createScheduledPublishingAuthority } from "./portal/scheduled-publishing/platform";
import { createPostgresScheduledPublishingNatives } from "./portal/scheduled-publishing/natives";
import { createScheduledPublishingRuleCommands } from "./portal/scheduled-publishing/rule-commands";
import { PORTAL_SCHEDULED_PUBLISH_ACTION } from "./portal/scheduled-publishing/plan";
import { createPortalSchedulingContext } from "./portal-scheduling-context";
import { createPortalSchedulingAccess } from "./portal-scheduling-access";

export function createPortalSchedulingHost<Native extends MultimodalSqlTransaction & AutomationIdentityTransaction>(input: {
  source: { database: AutomationDatabase<Native>; nativeIn(native: MultimodalSqlTransaction): Promise<Native | undefined> };
  identities: AutomationIdentityReader<Native>; principals: PlatformPrincipalAuthority<Native>;
  catalog: MultimodalCommunicationCatalog; content(): PortalContentService;
  accessForUser: Parameters<typeof createPortalSchedulingContext<Native>>[0]["accessForUser"];
  original: Parameters<typeof createPortalSchedulingContext<Native>>[0]["original"];
}) {
  const withContextIn = createPortalSchedulingContext(input);
  const access = createPortalSchedulingAccess({ content: input.content, withContextIn });
  const delegation = createCoreAutomationDelegation({ actions: input.catalog.actions, coreId: "multimodal",
    actionId: PORTAL_SCHEDULED_PUBLISH_ACTION.id, version: PORTAL_SCHEDULED_PUBLISH_ACTION.version,
    originalResultPermissionCodes: ["multimodal:portal:read"], disablePermissionCodes: ["multimodal:portal:read"],
    // 正式委托分别核完整动作权限及停用/结果读权；这里核原Core准入，不能让取消又依赖新发布权限。
    authorizeCurrent: async (native: Native, user, purpose) => { await input.accessForUser(native, user, purpose, "operator", "portal:read"); } });
  const authority = createScheduledPublishingAuthority({ database: input.source.database, identities: input.identities,
    actions: input.catalog.actions, delegation, core: { withCurrentIn: (native, user, _invocation, purpose, work) => withContextIn(native, user, purpose, work) } });
  const commands = createScheduledPublishingRuleCommands({ authority: delegation.management(input.principals),
    events: input.catalog.ruleEvents, actions: input.catalog.actions, access: access.scoped });
  const services = createScheduledPublishingServices({ content: input.content,
    natives: createPostgresScheduledPublishingNatives<Native>({ nativeIn: native => input.source.nativeIn(native) }), commands, authority });
  return { ...services, access, delegation };
}
