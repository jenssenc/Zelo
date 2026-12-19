/** 显式存量公共 AI 启动叶；先核 v3 完整来源、所有 Core 与同次 Client，再启动原生命周期。
 * 导入不读环境/连接/监听；不会执行迁移、seed 或将 v1/v2/mixed 数据当成已启用。 */
import { isAbsolute, resolve } from "node:path";
import { ConfigService } from "@nestjs/config";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import { ActivatedRentalAiSelection } from "./ai-activation-selection";
import { CoreCapabilityActivationLockSchema } from "@rental-os/core-contracts/capability-activation";
import { createRentalAiHostModule, type RentalAiModuleOptions } from "./ai-app.module";
import { prepareRentalStandardConversations, type RentalStandardConversations } from "./ai-composition";
import { bootstrapActivatedRentalComposition, type RentalBootstrapExtension } from "./bootstrap";
import { requireActivatedRentalRuntimeEvidence, type ActivatedRentalRuntimeEvidence, type ActivatedRentalRuntimeHost }
  from "./ai-activation-runtime-evidence";
import { readActivatedRentalRuntimeExtension,
  readFreshRentalClientObservation } from "./ai-installation-observation";

/** 附加 Core/HTTP/标准模板只由受控宿主源码提供；环境和锁不携带可执行参加者。 */
export async function bootstrapActivatedRentalAi<Additional = unknown>(options: Omit<RentalAiModuleOptions<Additional>,
  "lock" | "fresh" | "legacy" | "activated"> = {}, ingress?: RentalBootstrapExtension,
  selectStandardConversations?: typeof readActivatedRentalStandardConversations) {
  if (selectStandardConversations && options.standardConversations) throw new Error("标准模板选择只能来自一个宿主配置入口");
  return bootstrapActivatedRentalComposition(async lock => {
    const directory = process.env.RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR ?? "";
    if (!isAbsolute(directory)) throw new Error("存量启用须指定完整公共 AI 固定包的绝对目录");
    const runtimeEvidence = await requireActivatedRentalStartupEvidence(lock);
    const activated = await readActivatedRentalAiSelection(lock, directory, options.additionalCores, runtimeEvidence);
    const standardConversations = selectStandardConversations ? selectStandardConversations(lock) : options.standardConversations;
    return { base: activated.base, register: () => createRentalAiHostModule({ ...options, lock: activated.base, activated, standardConversations }) };
  }, ingress);
}

/** 仅供显式 v3 进程入口选择原模板。解析值经原发布、资源上限及正式 Core 声明复核。 */
export function readActivatedRentalStandardConversations(value: unknown, environment: NodeJS.ProcessEnv = process.env): RentalStandardConversations | undefined {
  const raw = environment.RENTAL_AI_STANDARD_CONVERSATIONS;
  if (raw === undefined) return undefined;
  if (environment.RENTAL_AI_MODE !== "enabled" || Buffer.byteLength(raw) > 65536)
    throw new Error("RENTAL_AI_STANDARD_CONVERSATIONS 须由启用公共 AI 的进程提供有界 JSON");
  const lock = CoreCapabilityActivationLockSchema.parse(value);
  const rental = lock.base.cores.find(item => item.manifest.id === "rental")?.manifest;
  if (!rental?.entries.ai) throw new Error("原锁的 Rental 包未声明标准 AI 入口，先按原流程升级该 Core");
  let selected: RentalStandardConversations;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error();
    selected = parsed;
    const configuration = new ConfigService({ AI_NATIVE_RUNTIME_PUBLICATION: environment.AI_NATIVE_RUNTIME_PUBLICATION ?? "" });
    prepareRentalStandardConversations(lock.base, selected, configuration);
  } catch {
    // 配置含原政策与模型引用。只反馈固定原因，避免输出原值或 JSON 解析片段。
    throw new Error("标准 AI 模板、资源上限或原 Runtime 发布配置不可用");
  }
  return selected;
}

export async function requireActivatedRentalStartupEvidence(value: unknown, environment: NodeJS.ProcessEnv = process.env,
  host: ActivatedRentalRuntimeHost = { profile: "rental", entry: __filename }): Promise<ActivatedRentalRuntimeEvidence> {
  return requireActivatedRentalRuntimeEvidence(CoreCapabilityActivationLockSchema.parse(value), environment, host);
}

export async function readActivatedRentalAiSelection(value: unknown, publicAiDirectory: string,
  additionalCores: ConstructorParameters<typeof ActivatedRentalAiSelection>[0]["additionalCores"] = [],
  runtimeEvidence?: ActivatedRentalRuntimeEvidence) {
  const lock = CoreCapabilityActivationLockSchema.parse(value), root = resolve(__dirname, "..");
  const [extension, publicBytes] = await Promise.all([
    readActivatedRentalRuntimeExtension(lock),
    readCorePackageOrdinaryFile(resolve(root, "../platform-api/prisma/schema.prisma"), 32 * 1024 * 1024)
  ]);
  const activated = new ActivatedRentalAiSelection({ lock, publicAiDirectory, publicSchema: publicBytes.toString("utf8"),
    extension, additionalCores, runtimeEvidence });
  // 复用原语义/模型/字段核验；该函数只读 Client，不初始化任何业务数据。
  await readFreshRentalClientObservation(activated.schema);
  return activated;
}

if (require.main === module) {
  bootstrapActivatedRentalAi({}, undefined, readActivatedRentalStandardConversations).catch(() => {
    console.error("Rental 公共 AI 宿主启动失败。请核完整 v3 材料、所选 Client 与原数据状态。");
    process.exitCode = 1;
  });
}
