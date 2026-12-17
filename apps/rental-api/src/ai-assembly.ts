/** 明确启用 AI 的 Rental 装配入口。实际完整数据包、原迁移账与物理观察分别核定；
 * 不在无 AI 入口导入原 Runtime，不生成 Client、连接数据库或启动生命周期。 */
import { dirname, resolve } from "node:path";
import { requireAiNativeDataPackage } from "@rental-os/rental-legacy-ai-data/data-package";
import { createAiNativeMysqlDataPlanFromContribution } from "@rental-os/rental-legacy-ai-data/mysql-data";
import { createRentalAiParticipants, requireRentalAiSelection, type RentalAiBinding, type RentalStandardConversations } from "./ai-composition";
import { composeRentalApplication, type RentalHostAssembly } from "./assembly";
import { createRentalAiFileCleanupSource } from "./ai-file-cleanup-source";
import { createRentalAiHttpPolicy, rentalAiDeploymentContinuationSelector, rentalAiOriginalReceiptSelector,
  rentalAiPlatformManagementSelector } from "./ai-http-policy";
import { createRentalAiRemovalDependencies } from "./core-removal-source";
import { FreshRentalAiSelection } from "./ai-fresh-selection";
import { ActivatedRentalAiSelection } from "./ai-activation-selection";
import { createFreshRentalInstallationStatus } from "./ai-installation-status";
import { createActivatedRentalInstallationStatus, type RentalActivationInitialization } from "./ai-activation-status";
import { readFreshRentalPlatformObservation, readActivatedRentalPlatformObservation } from "./ai-installation-observation";

export type RentalAiApplicationInput<Additional = unknown> = Omit<
  Parameters<typeof composeRentalApplication<RentalAiBinding, Additional>>[0], "aiMode" | "ai"
> & {
  fresh?: FreshRentalAiSelection;
  activated?: ActivatedRentalAiSelection;
  activationInitialization?: readonly RentalActivationInitialization[];
  /** Fixed-source preset selection with explicit original ceilings. Schemas and
   * model policies come from the original publication, not caller objects.
   * Default/legacy hosts retain their original conversation path. */
  standardConversations?: RentalStandardConversations;
};

/** 保留普通宿主的同事务事件、会话、HTTP 与卸载依赖接点；AI 不能另建或省略原服务图。 */
export function composeRentalAiApplication<Additional = unknown>(input: RentalAiApplicationInput<Additional>): RentalHostAssembly<RentalAiBinding, Additional> {
  const fresh = input.fresh instanceof FreshRentalAiSelection ? input.fresh : undefined;
  const activated = input.activated instanceof ActivatedRentalAiSelection ? input.activated : undefined;
  // 原显式旧库入口可借 fresh 提供固定数据计划，原账和物理准入仍归真实 Legacy 读取器；
  // 下方不会挂新装状态或初始化。v3 不能与这条旧账路径或新装选择混用。
  if (input.fresh !== undefined && !fresh || input.activated !== undefined && !activated
    || fresh && activated || activated && input.legacy)
    throw new Error("公共 AI 选择须使用真实固定材料，存量启用不能混用新装或旧 mixed 读取器");
  const publicSelection = activated ?? fresh;
  if (input.standardConversations && (!publicSelection || input.legacy)) throw new Error('标准能力对话只接受已核完整公共数据的宿主');
  if (fresh && input.additionalCores?.length) throw new Error("新装 AI 所选锁只支持单 Rental");
  const lock = publicSelection ? publicSelection.select(input.lock) : requireRentalAiSelection(input.lock);
  const data = publicSelection?.data() ?? (() => {
    const root = resolve(dirname(require.resolve("@rental-os/rental-legacy-ai-data/data-package")), "..");
    const installed = requireAiNativeDataPackage(root, lock.dataCapabilities![0]);
    return { dataPlan: createAiNativeMysqlDataPlanFromContribution(installed.contribution),
      readDataPackages: () => [requireAiNativeDataPackage(root, lock.dataCapabilities![0])] };
  })();
  const participants = createRentalAiParticipants({ ...input, lock });
  const policy = createRentalAiHttpPolicy();
  const continuation = rentalAiDeploymentContinuationSelector(policy), receipts = rentalAiOriginalReceiptSelector(policy);
  const management = rentalAiPlatformManagementSelector(policy);
  return composeRentalApplication<RentalAiBinding, Additional>({ ...input, lock, aiMode: "enabled", ai: { ...participants, ...data,
    ...(fresh && !input.legacy ? { installation: (host: Pick<Parameters<typeof createFreshRentalInstallationStatus>[0],
      "database" | "authentication" | "catalogue">) =>
      createFreshRentalInstallationStatus({ ...host, fresh,
        readPlatform: () => readFreshRentalPlatformObservation(input.configuration, fresh.lock) }) } : {}),
    ...(activated ? { installation: (host: Pick<Parameters<typeof createActivatedRentalInstallationStatus>[0],
      "database" | "authentication" | "catalogue">) =>
      createActivatedRentalInstallationStatus({ ...host, activated, initialization: input.activationInitialization,
        readPlatform: () => readActivatedRentalPlatformObservation(input.configuration, activated.lock) }) } : {}),
    deploymentContinuation: (method, path) => continuation.isRoute({ method, url: path }),
    taskHistoryRead: (method, path) => continuation.isTaskHistoryRoute({ method, url: path }),
    originalReceiptRead: (method, path) => receipts.isRoute({ method, url: path }),
    platformManagement: (method, path) => management.isRoute({ method, url: path }),
    removalDependencies: createRentalAiRemovalDependencies(input.database),
    fileCleanupKnowledge: createRentalAiFileCleanupSource() } });
}

export type RentalAiHostAssembly<Additional = unknown> = RentalHostAssembly<RentalAiBinding, Additional>;
