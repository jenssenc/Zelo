/** 已有多Core组合的公共AI启动入口；沿完整协作服务图和同一dist-ai令牌。
 * 只读已准备的v3锁、固定包和同次Client；不迁移、初始化、授权或自动调用模型。 */
import { isAbsolute } from "node:path";
import type { PrepareCrmHost } from "./crm-host-selection";
import { readActivatedRentalAiSelection, readActivatedRentalStandardConversations,
  requireActivatedRentalStartupEvidence } from "@rental-os/rental-api/ai-activation-bootstrap";
import { bootstrapActivatedRentalComposition, composeRentalAiApplication, createRentalHostModule,
  createRentalAiHttpModule, createRentalAiHttpPolicy, createRentalAiOpenApi, RENTAL_HOST_ASSEMBLY,
  type RentalStandardConversations, type RentalActivationInitialization } from "@rental-os/rental-api/ai-app-module";
import { createRentalCrmCollaborationHost, prepareRentalCrmCollaborationCores,
  type RentalCrmAdditionalBinding, type RentalCrmModuleOptions } from "./rental-collaboration-host";

export async function bootstrapRentalCrmActivatedAi(options: RentalCrmModuleOptions & {
  /** 只选已发布的正式模板及原限额；此选项不自动给租户启用或给员工分配能力。 */
  standardConversations?: RentalStandardConversations;
  activationInitialization?: readonly RentalActivationInitialization[];
} = {}, selectStandardConversations?: typeof readActivatedRentalStandardConversations) {
  if (selectStandardConversations && options.standardConversations) throw new Error("标准模板选择只能来自一个宿主配置入口");
  return bootstrapActivatedRentalComposition(async lock => {
    const directory = process.env.RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR ?? "";
    if (!isAbsolute(directory)) throw new Error("公共AI须指定完整固定数据包的绝对目录");
    const runtimeEvidence = await requireActivatedRentalStartupEvidence(lock, process.env, { profile: "rental-collaboration", entry: __filename });
    const { setups } = prepareRentalCrmCollaborationCores(lock.base);
    const activated = await readActivatedRentalAiSelection(lock, directory, setups, runtimeEvidence);
    const standardConversations = selectStandardConversations ? selectStandardConversations(lock) : options.standardConversations;
    // 本宿主已核的 CRM / 多式联运通过原绑定读就绪；不能用租户配置代替全局安装状态。
    // 其他 Core 不按名称或是否有表推断。显式覆盖仍须通过安装观察器的唯一性与范围校验。
    const bindingScopes: RentalActivationInitialization[] = ["crm", "multimodal"]
      .filter(coreId => setups.some(setup => setup.coreId === coreId))
      .map(coreId => ({ coreId, scope: "binding" }));
    const supplied = options.activationInitialization ?? [];
    const activationInitialization = [...bindingScopes.filter(source => !supplied.some(item => item.coreId === source.coreId)), ...supplied];
    const host = createRentalCrmCollaborationHost({
      assemblyToken: RENTAL_HOST_ASSEMBLY,
      prepareCrm: setups.some(item => item.coreId === "crm")
        ? (require("./crm-collaboration-ai") as { prepareCrmAiHost: PrepareCrmHost }).prepareCrmAiHost : undefined,
      select: value => activated.select(value),
      compose: input => composeRentalAiApplication({ ...input, activated, standardConversations,
        activationInitialization }),
      createModule: createRentalHostModule,
      createPolicy: createRentalAiHttpPolicy,
      openApi: createRentalAiOpenApi,
      installationStatus: true,
      ai: createRentalAiHttpModule<RentalCrmAdditionalBinding>()
    });
    return { base: activated.base, register: () => host.module(activated.base, options) };
  });
}

if (require.main === module) {
  const publicOrigin = process.env.FEDERATION_PUBLIC_ORIGIN;
  const localBrowserOrigin = publicOrigin && process.env.NODE_ENV === "development"
    && publicOrigin === `http://127.0.0.1:${process.env.REACT_ADMIN_PORT}` ? publicOrigin : undefined;
  bootstrapRentalCrmActivatedAi({
    ...(publicOrigin ? { federation: { publicOrigin, localBrowserOrigin } } : {})
  }, readActivatedRentalStandardConversations).catch(() => {
    console.error("多Core公共AI宿主启动失败；请核完整存量启用材料、同次Client和实际数据状态。");
    process.exitCode = 1;
  });
}
