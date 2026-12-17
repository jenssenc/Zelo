/** 已有多 Core 安装启用公共 AI 的固定选择；公共校验仍在 core-contracts/core-host。
 * Rental 只提供自己的 schema/外键扩展，额外 Core 继续使用原完整包和真实数据计划。 */
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { CoreDeploymentLock, CoreManifest, CorePlatformDataCapabilityRelease } from "@rental-os/core-contracts";
import { compareCoreReleaseVersions } from "@rental-os/core-contracts";
import { CoreCapabilityActivationLockSchema } from "@rental-os/core-contracts/capability-activation";
import { readPlatformDataCapabilityPackage } from "@rental-os/core-contracts/platform-data-package";
import { readPublicAiDataPackage } from "@rental-os/public-ai-data/public-data-package";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import { createMysqlCoreCapabilityActivationObservation } from "@rental-os/core-host/mysql-capability-activation";
import type { CoreMysqlDataPlan } from "@rental-os/core-host/mysql-deployment";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/mysql";
import { requireRentalDeploymentPackage } from "./deployment-package";
import { prepareRentalAdditionalCores, type RentalHostCoreSetup } from "./additional-cores";
import { isActivatedRentalRuntimeEvidence, type ActivatedRentalRuntimeEvidence } from "./ai-activation-runtime-evidence";
import { createRentalAiActivationPlan, composeRentalPublicAiPrismaSchema, readRentalAiDataExtension } from "./ai-data-extension";

type FixedMcpData = { plan: CoreMysqlDataPlan; readDataPackage(): { root: string; release: CorePlatformDataCapabilityRelease } };

export class ActivatedRentalAiSelection {
  readonly #lock: ReturnType<typeof CoreCapabilityActivationLockSchema.parse>;
  readonly #schema: string;
  readonly #readDataPackages: () => { root: string; release: CorePlatformDataCapabilityRelease }[];
  readonly #verifyCorePackages: () => CoreDeploymentLock["cores"];
  readonly #observe: ReturnType<typeof createMysqlCoreCapabilityActivationObservation>;
  readonly #dataPlan: CoreMysqlDataPlan;
  readonly #runtimeEvidence?: ActivatedRentalRuntimeEvidence;
  get base() { return structuredClone(this.#lock.base); }
  get lock() { return structuredClone(this.#lock); }
  get schema() { return this.#schema; }

  constructor(input: { lock: unknown; publicAiDirectory: string; publicSchema: string;
    extension: { source: CoreManifest["source"]; files: ReadonlyMap<string, Uint8Array> };
    additionalCores?: readonly RentalHostCoreSetup[]; mcp?: FixedMcpData; runtimeEvidence?: ActivatedRentalRuntimeEvidence }) {
    if (input.runtimeEvidence !== undefined && !isActivatedRentalRuntimeEvidence(input.runtimeEvidence))
      throw new Error("存量启用运行证据须来自同一原启动核对器");
    const lock = CoreCapabilityActivationLockSchema.parse(input.lock), base = lock.base;
    const releases = base.dataCapabilities ?? [], ai = releases.find(item => item.id === "ai-native"), mcp = releases.find(item => item.id === "mcp");
    const rentalPin = base.cores.find(pin => pin.manifest.id === "rental");
    if (!rentalPin || !ai || (lock.previous.dataCapabilities?.length ?? 0) > 0
      || releases.length !== (input.mcp ? 2 : 1) || Boolean(mcp) !== Boolean(input.mcp)
      || lock.postCapability.length !== 1 || lock.postCapability[0].coreId !== "rental")
      throw new Error("存量公共 AI 选择须保留原 Core 并准确选择公共 AI、可选 MCP 与 Rental 扩展");
    if (compareCoreReleaseVersions(rentalPin.manifest.version, "0.2.3") < 0)
      throw new Error("此公共 AI 宿主需要 Rental 0.2.3 或更高版本的任务历史读合同；先沿普通 Core 前进流程采用兼容包");
    const additionalSetups = (input.additionalCores ?? []).map(item => ({ ...item,
      dataPlan: { data: structuredClone(item.dataPlan.data), migrationNames: [...item.dataPlan.migrationNames],
        readPhysical: item.dataPlan.readPhysical.bind(item.dataPlan) }, bind: item.bind.bind(item) }));
    const additional = prepareRentalAdditionalCores(base, additionalSetups);
    const rental = requireRentalDeploymentPackage(rentalPin, base.platform.versions);
    const publicRoot = resolve(dirname(require.resolve("@rental-os/platform-api/data-plan")), "..");
    if (input.publicSchema !== readFileSync(resolve(publicRoot, "prisma/schema.prisma"), "utf8"))
      throw new Error("存量 AI 的公共 schema 与当前实际宿主来源不同");
    const data = readPlatformDataCapabilityPackage(input.publicAiDirectory, ai);
    const { contribution } = readPublicAiDataPackage(data.files, data.release);
    const extension = readRentalAiDataExtension(input.extension.files), post = lock.postCapability[0];
    const { mysql: plans, postCapability } = createRentalAiActivationPlan(contribution, data.release, extension,
      input.extension.source, rental.manifest.data.version);
    if (!isDeepStrictEqual(post, postCapability))
      throw new Error("存量 AI 扩展缺少准确来源和原迁移前置");
    const fixedMcp = input.mcp && { readDataPackage: input.mcp.readDataPackage.bind(input.mcp),
      plan: { data: structuredClone(input.mcp.plan.data), migrationNames: [...input.mcp.plan.migrationNames],
        readPhysical: input.mcp.plan.readPhysical.bind(input.mcp.plan) } };
    const verifyMcp = () => {
      if (!fixedMcp) return [];
      const actual = fixedMcp.readDataPackage();
      if (!isDeepStrictEqual(actual.release, mcp)) throw new Error("实际 MCP 数据包与存量启用锁不一致");
      return [actual];
    };
    verifyMcp();
    this.#observe = createMysqlCoreCapabilityActivationObservation({ lock,
      platform: createPublicPlatformDataPlan(rental.dataPlan.publicForeignKeys),
      cores: [{ coreId: "rental", ...rental.dataPlan }, ...additional.map(item => ({ coreId: item.coreId, ...item.dataPlan }))],
      dataCapabilities: [{ capabilityId: ai.id, ...plans.publicAi }, ...(mcp && fixedMcp ? [{ capabilityId: mcp.id, ...fixedMcp.plan }] : [])],
      postCapability: [{ coreId: "rental", migration: { id: post.migration.id, sha256: post.migration.sha256 },
        version: ai.data.version, readPhysical: plans.extension.readPhysical }] });
    this.#schema = composeRentalPublicAiPrismaSchema(input.publicSchema, contribution, rental.schema, extension);
    this.#dataPlan = plans.publicAi;
    this.#lock = lock;
    this.#runtimeEvidence = input.runtimeEvidence;
    this.#readDataPackages = () => [readPlatformDataCapabilityPackage(data.root, ai), ...verifyMcp()];
    this.#verifyCorePackages = () => {
      const actualRental = requireRentalDeploymentPackage(rentalPin, base.platform.versions);
      const actualAdditional = prepareRentalAdditionalCores(base, additionalSetups);
      return base.cores.map(pin => {
        const actual = pin.manifest.id === "rental" ? actualRental
          : actualAdditional.find(item => item.coreId === pin.manifest.id)!;
        return { manifest: actual.manifest, sha256: actual.sha256 };
      });
    };
  }

  select(value: CoreDeploymentLock) {
    if (!isDeepStrictEqual(value, this.#lock.base)) throw new Error("运行登记与存量 AI 完整选择不一致");
    return this.base;
  }

  async observeRuntime(): Promise<"verified" | "changed" | "unavailable"> {
    return this.#runtimeEvidence?.observe(this.#lock) ?? "unavailable";
  }

  data() {
    return { dataPlan: { data: structuredClone(this.#dataPlan.data), migrationNames: [...this.#dataPlan.migrationNames],
      readPhysical: this.#dataPlan.readPhysical.bind(this.#dataPlan) }, phasedData: this.#observe,
      readDataPackages: this.#readDataPackages,
      verifyDataPackage: () => { this.#verifyCorePackages(); this.#readDataPackages(); } };
  }

  /** 每次重核实际完整包；失败只返回缺依据，不用启动时的锁声明替代当前包。 */
  readInstalled() {
    let installed: { cores: CoreDeploymentLock["cores"];
      dataCapabilities: NonNullable<CoreDeploymentLock["dataCapabilities"]> } | null = null;
    try {
      const cores = this.#verifyCorePackages(), data = this.#readDataPackages();
      const expected = this.#lock.base.dataCapabilities ?? [];
      if (data.length !== expected.length || new Set(data.map(item => item.release.id)).size !== expected.length
        || expected.some(release => !data.some(item => isDeepStrictEqual(item.release, release))))
        throw new Error("实际能力包与存量启用锁不同");
      installed = { cores, dataCapabilities: data.map(item => item.release) };
    } catch { /* 诊断不输出底层路径、连接信息或错误正文。 */ }
    return { lock: this.lock, installed, packageReason: installed ? "verified" as const : "package_unavailable" as const };
  }

  /** 同一数据库观察前后核完整原包；材料缺失时不使用构造时缓存的物理计划。 */
  async inspect(database: Pick<CoreHostSqlTransaction, "$queryRaw">) {
    const before = this.readInstalled();
    if (!before.installed) throw new Error("存量 AI 观察缺少当前完整 Core 或数据能力包");
    const observation = await this.#observe.inspect(database);
    const after = this.readInstalled();
    if (!after.installed || !isDeepStrictEqual(before, after))
      throw new Error("存量 AI 观察期间完整 Core 或数据能力包已变化");
    return { ...after, observation };
  }
}
