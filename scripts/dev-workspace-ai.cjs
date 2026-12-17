'use strict';
/** 同仓候选核对，复用存量装配、启动配置和 Client 观察。只有显式数据库观察命令建立只读连接。 */
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const { checkRuntimeClosure, readFixedCorePackages, readOrdinary, workspaceExport } = require('./package-rental-host.cjs');
const { collaborationCores, selectActivationHost, selectActivationWorkspaces, requireActivationDependencyLock } = require('./rental-host-lock.cjs');
const { publicDirectories } = require('./rental-platform-build.cjs');
const { rentalAiHttpPolicyFile, describeRentalAiHttpPolicy } = require('./rental-ai-http.cjs');
const { platformBaselineDirectory, readActivationDatabase, readActivationObservation,
  requireOrdinaryBaselineTransition, originalMigrationHistorySha256, loadCandidateActivationContract,
  activationContractFile, rentalBaselineFormat, readPreparedData } = require('./rental-platform-baseline.cjs');
const { candidateDirectory, requirePhysicalRuntime, requireSelectedClientRuntime, verifyWebBuild, deploymentDirectory, lockFile, previousFile, contextFile,
  provenanceFile, buildFile, runtimeSource, storage, storageDirectory, publicDataDirectory, clientDirectories, readCoreBaselineArchives,
  describeCoreArchives, requirePublicAiActivationArchive, requireOrdinaryBuildArchiveRecord,
  activationMaterialsFile, collaborationSelectionFile } = require('./rental-host-activation.cjs');

const root = path.resolve(__dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const samePath = (left, right) => path.relative(left, right) === '';
const webApiBase = '/api';
// 只在本进程保留原核对器签发的文件复核闭包，不把函数或第二份文件表写入 JSON 材料。
const verifiedMaterials = new WeakMap();
// 只有本核对器在完整材料复检后产生的配置失败才能带诊断输出；异常仍保持非零退出。
const startupFailures = new WeakMap();

function startupSummary(result) {
  const { profile, deployment, lockSha256, contextSha256, startup, httpPolicy, dataSelection, preparationTools, webTypes } = result;
  return { status: startup.conditions.blockers.length ? 'startup-conditions-unavailable' : 'startup-conditions-checked',
    profile, deployment, lockSha256, contextSha256, startup, preparationTools, webTypes,
    ...(httpPolicy ? { httpPolicy } : {}), ...(dataSelection ? { dataSelection } : {}) };
}

/** 从已核固定包和原读取器取得声明、选择与发布状态，不创建应用或把模板声明当作当前可执行性。 */
function inspectStandardStartup({ env, rental, lock, directory, read, fromHost, fromRental, fromLegacy }) {
  const raw = env.RENTAL_AI_STANDARD_CONVERSATIONS;
  const result = { declaration: { state: 'not_declared', coreId: rental.manifest.id, version: rental.manifest.version,
      entry: rental.manifest.entries.ai ?? null, presetIds: [], contributionFactory: 'not_checked' },
    configuration: { state: raw === undefined ? 'not_selected' : 'unavailable', requestedPresetIds: [] },
    publication: { state: 'not_checked' }, modelChoices: [], blockers: [] };
  const add = (scope, code, presetId) => {
    const issue = { scope, code, ...(presetId ? { presetId } : {}) };
    if (!result.blockers.some(item => isDeepStrictEqual(item, issue))) result.blockers.push(issue);
  };
  if (rental.manifest.entries.ai) {
    try {
      const expected = `packages/rental-core/${rental.manifest.entries.ai}`, resolved = fromHost.resolve('@rental-os/rental-core/ai');
      if (!samePath(resolved, path.join(directory, expected)) || !readOrdinary(resolved).equals(read(expected))) throw Error();
      const compiled = fromHost('@rental-os/rental-core/ai'), ids = compiled.RENTAL_STANDARD_AI_PRESET_IDS;
      if (!Array.isArray(ids) || !ids.length || ids.length > 64 || new Set(ids).size !== ids.length
        || ids.some(id => typeof id !== 'string' || !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u.test(id) || id.length > 80)
        || typeof compiled.createRentalStandardAiContribution !== 'function') throw Error();
      result.declaration = { ...result.declaration, state: 'declared', presetIds: [...ids], contributionFactory: 'present' };
    } catch { result.declaration = { ...result.declaration, state: 'unavailable' }; }
  }
  let configuration;
  try {
    const file = 'packages/rental-legacy-ai-server/dist/runtime/runtime-publication.configuration.js';
    const specifier = '@rental-os/rental-legacy-ai-server/runtime/runtime-publication.configuration', resolved = fromLegacy.resolve(specifier);
    if (!samePath(resolved, path.join(directory, file)) || !readOrdinary(resolved).equals(read(file))) throw Error();
    const { ConfigService } = fromRental('@nestjs/config');
    configuration = new ConfigService({ AI_NATIVE_RUNTIME_PUBLICATION: env.AI_NATIVE_RUNTIME_PUBLICATION ?? '' });
    const publication = fromLegacy(specifier).readRuntimePublication(configuration);
    if (!['configured', 'unconfigured'].includes(publication?.state)) throw Error();
    result.publication = { state: publication.state };
  } catch { result.publication = { state: 'unavailable' }; }
  if (raw === undefined) return result;
  if (env.RENTAL_AI_MODE !== 'enabled' || typeof raw !== 'string' || Buffer.byteLength(raw) > 65536) {
    add('configuration', 'standard_conversation_input_invalid');
    return result;
  }
  let requested;
  try {
    requested = JSON.parse(raw);
    if (!Array.isArray(requested) || !requested.length || requested.length > 64) throw Error();
  } catch {
    add('configuration', 'standard_conversation_json_invalid');
    return result;
  }
  // 只输出固定包已声明的标识和唯一允许的限制值，不回显未经审定的 JSON、模型引用或未知标识。
  const declared = new Set(result.declaration.presetIds);
  for (const item of requested) {
    if (!declared.has(item?.id)) { add('templates', 'standard_template_not_declared'); continue; }
    if (result.configuration.requestedPresetIds.includes(item.id)) add('configuration', 'standard_template_duplicate', item.id);
    else result.configuration.requestedPresetIds.push(item.id);
    if (item.modelChoice === 'organization_only') result.modelChoices.push({ id: item.id, modelChoice: item.modelChoice, state: 'not_checked' });
    else if (item.modelChoice !== undefined) add('models', 'standard_model_choice_invalid', item.id);
  }
  if (result.declaration.state !== 'declared') add('templates', result.declaration.state === 'not_declared'
    ? 'standard_ai_not_declared' : 'standard_ai_declaration_unavailable');
  if (result.publication.state !== 'configured') add('publication', result.publication.state === 'unconfigured'
    ? 'runtime_publication_not_configured' : 'runtime_publication_unavailable');
  if (result.blockers.length) return result;
  try {
    const selected = fromHost('@rental-os/rental-api/ai-activation-bootstrap').readActivatedRentalStandardConversations(lock, env);
    const prepared = fromRental('./dist-ai/ai-composition.js').prepareRentalStandardConversations(lock.base, selected, configuration);
    if (!Array.isArray(selected) || !selected.length || !isDeepStrictEqual(selected, requested)) throw Error();
    const models = new Map(prepared.standard.models.map(model => [model.id, model]));
    for (const item of selected) {
      const preset = prepared.aiContribution.presets.find(preset => preset.id === item.id);
      if (!preset?.modelPolicies.length || preset.modelPolicies.some(id => !models.has(id) || models.get(id).modelChoice !== item.modelChoice)) {
        add('models', 'standard_model_choice_not_preserved', item.id);
      }
    }
    if (result.blockers.length) return result;
    result.selected = selected;
    result.prepared = prepared;
    result.configuration = { state: 'validated', requestedPresetIds: selected.map(item => item.id) };
    result.modelChoices = result.modelChoices.map(item => ({ ...item, state: 'retained' }));
  } catch { add('configuration', 'original_standard_selection_unavailable'); }
  return result;
}

function requireVerifiedMaterialsUnchanged(result) {
  const requireUnchanged = verifiedMaterials.get(result);
  if (!requireUnchanged) throw Error('缺少本进程原候选核对器签发的完整材料复核');
  requireUnchanged();
}

function readCandidatePrevious(directory) {
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  return CoreDeploymentLockSchema.parse(JSON.parse(readOrdinary(path.join(directory, previousFile), 8 * 1024 * 1024)));
}

function candidateProfile(directory) {
  return selectActivationHost(readCandidatePrevious(directory).cores);
}

function launchEnvironment(env, web, directory, publicAi = true) {
  if (web && env.VITE_API_BASE_URL !== undefined && env.VITE_API_BASE_URL.trim() !== webApiBase)
    throw Error('固定候选后台只接受同源 /api，不能通过 VITE_API_BASE_URL 绕过本次 API 代理。');
  const local = path.join(directory, 'apps/rental-api/generated/client/index.d.ts');
  const selected = env.RENTAL_PRISMA_CLIENT?.trim();
  if (env.RENTAL_PRISMA_LEGACY || selected && (!path.isAbsolute(selected) || !samePath(selected, local)))
    throw Error('公共 AI 只消费同次候选中固定的 Rental Client。');
  const pinned = (name, relative) => {
    const expected = path.join(directory, relative), value = env[name]?.trim();
    if (value && (!path.isAbsolute(value) || !samePath(value, expected))) throw Error(`${name} 须指向同次候选的 ${relative}。`);
    return expected;
  };
  const lock = pinned('RENTAL_DEPLOYMENT_LOCK', lockFile);
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  const releaseLock = publicAi ? readCandidatePrevious(directory)
    : CoreDeploymentLockSchema.parse(JSON.parse(readOrdinary(lock, 8 * 1024 * 1024)));
  const reference = `platform-${releaseLock.platform.sha256}`;
  const registeredRoot = env[storage]?.trim() || path.join(directory, storageDirectory);
  const registeredReference = env.CORE_PLATFORM_PACKAGE_REFERENCE?.trim();
  if (!path.isAbsolute(registeredRoot) || !samePath(registeredRoot, path.join(directory, storageDirectory)) && !registeredReference)
    throw Error('使用原受管归档存储时须提供绝对路径和已有归档引用。');
  return {
    RENTAL_AI_MODE: publicAi ? 'enabled' : 'disabled', RENTAL_PRISMA_CLIENT: local, RENTAL_DEPLOYMENT_LOCK: lock,
    ...(publicAi ? { RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR: pinned('RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR', publicDataDirectory) } : {}),
    [storage]: registeredRoot,
    CORE_PLATFORM_PACKAGE_REFERENCE: registeredReference || reference,
    CORE_DEPLOYMENT_LOCK: web ? pinned('CORE_DEPLOYMENT_LOCK', publicAi ? previousFile : lockFile) : lock,
    ...(web ? { VITE_API_BASE_URL: webApiBase } : {}),
  };
}

function requireWebEntry(directory, evidence, profile) {
  const index = `${profile.web}/index.html`;
  const entry = profile.id === 'rental-collaboration' ? 'rental-collaboration-main.tsx' : 'main.tsx';
  // 协作配置用原 HTML 的 main 入口切换到双 Core；单 Rental 直接使用该 HTML 入口。
  const html = readOrdinary(path.join(directory, index));
  const scripts = html.toString('utf8').match(/<script\b[^>]*>/giu) ?? [];
  const modules = scripts.filter(tag => /\btype\s*=\s*(["'])module\1/iu.test(tag));
  if (modules.length !== 1 || !modules[0].includes('src="/src/main.tsx"')
    || !evidence.files.some(item => item.file === index && item.sha256 === hash(html))
    || !evidence.files.some(item => item.file === `${profile.web}/src/${entry}`))
    throw Error('候选缺少与已选宿主配对的固定 Web 入口：' + profile.web);
}

async function verifyMaterials(env, web, directory, { publicAi, checkRuntimeSelection, startupConfiguration, requireStandardConversations,
  baselineProof, databaseLockSha256 }) {
  if (!publicAi && baselineProof) throw Error('重采基线只用于公共 AI 增量材料核验。');
  if (startupConfiguration && baselineProof || requireStandardConversations && (!startupConfiguration || !publicAi))
    throw Error('启动配置与重采基线分开核对；必选标准对话只用于明确选择公共 AI 的启动预检。');
  if (databaseLockSha256 !== undefined && (!publicAi || web || checkRuntimeSelection || startupConfiguration || baselineProof
    || !/^[a-f0-9]{64}$/u.test(databaseLockSha256))) throw Error('数据库观察须显式指定公共 AI 候选与实际 v3 锁摘要。');
  // 原库观察与重采基线核验不构造 HTTP 服务图；坏的装配不能阻断其原只读诊断。
  const inspectAiHttp = publicAi && (checkRuntimeSelection || startupConfiguration)
    && databaseLockSha256 === undefined && baselineProof === undefined;
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  const profile = candidateProfile(directory), collaborationHost = profile.id === 'rental-collaboration';
  const apiEntry = publicAi ? profile.apiEntry : profile.ordinaryEntry;
  const bootstrap = publicAi ? 'dist-ai/bootstrap.js' : 'dist/bootstrap.js';
  const fromRental = createRequire(path.join(directory, 'apps/rental-api/package.json'));
  const fromHost = createRequire(path.join(directory, apiEntry));
  const fromLegacy = createRequire(path.join(directory, 'packages/rental-legacy-ai-server/package.json'));
  const checkedStartup = (standardConversations, templates = [], modelChoices = [], standardSelection, templateDiagnostic) => {
    if (!startupConfiguration) return {};
    const startup = fromRental('./' + bootstrap);
    const blockers = [...templateDiagnostic?.blockers ?? []];
    const add = (scope, code) => {
      if (!blockers.some(item => item.scope === scope && item.code === code)) blockers.push({ scope, code });
    };
    let configuration = 'checked', settings;
    try { startup.requirePinnedRentalPrismaRuntime(env); }
    catch { configuration = 'unavailable'; add('runtime', 'pinned_client_runtime_configuration_unavailable'); }
    try { settings = startup.readRentalStartupConfiguration(env, publicAi ? 'enabled' : 'disabled'); }
    catch { configuration = 'unavailable'; add('configuration', 'host_startup_configuration_unavailable'); }
    if (web && settings && (env.VITE_API_BASE_URL !== webApiBase || settings.host !== '127.0.0.1'
      || env.API_PROXY_TARGET !== `http://127.0.0.1:${settings.port}`)) {
      configuration = 'unavailable'; add('web', 'same_origin_api_proxy_unavailable');
    }
    let standardConversationExpectation, contribution = { state: publicAi ? 'not_constructed' : 'not_applicable' };
    if (standardSelection?.length) {
      const prepared = templateDiagnostic.prepared;
      contribution = { state: 'constructed', registration: 'not_checked',
        presets: prepared.aiContribution.presets.map(item => ({ presetId: item.id, templateVersion: item.version })),
        artifactRenderers: prepared.aiContribution.artifactRenderers.map(({ kind, view }) => ({ kind, view })) };
      if (typeof startup.describeRentalStandardConversations !== 'function') add('runtime', 'standard_template_listening_receipt_not_supported');
      else {
        try {
          // 原工厂输出是配置预期；实际实例装配和同锁监听仍由进程回执另证。
          standardConversationExpectation = startup.describeRentalStandardConversations('enabled', prepared.aiContribution, prepared.standard.publication);
          if (standardConversationExpectation?.format !== 'rental-standard-conversations-1'
            || standardConversationExpectation.state !== 'bound') throw Error();
        } catch { add('runtime', 'standard_template_listening_expectation_unavailable'); }
      }
    } else standardConversationExpectation = typeof startup.describeRentalStandardConversations === 'function'
      ? startup.describeRentalStandardConversations(publicAi ? 'enabled' : 'disabled')
      : { format: 'rental-standard-conversations-1', state: publicAi ? 'not_selected' : 'not_applicable' };
    if (requireStandardConversations && !standardSelection?.length) add('templates', 'standard_conversations_required');
    if (modelChoices.length) {
      try {
        const specifier = '@rental-os/platform-contracts/ai-gateway';
        const file = 'packages/platform-contracts/dist/ai-gateway.js', resolved = fromHost.resolve(specifier);
        if (!samePath(resolved, path.join(directory, file)) || !readOrdinary(resolved).equals(read(file))) throw Error();
        require('./package-rental-host.cjs').requireRentalModelCataloguePolicy(fromHost(specifier));
      } catch { add('models', 'model_choice_catalogue_contract_unavailable'); }
    }
    const conditions = { format: 'rental-startup-conditions-1', state: blockers.length ? 'unavailable' : 'awaiting_runtime_verification',
      standardTemplates: publicAi ? {
        declaration: templateDiagnostic.declaration, configuration: templateDiagnostic.configuration,
        publication: templateDiagnostic.publication, modelRestrictions: templateDiagnostic.modelChoices, contribution,
        runtimeReceipt: { state: 'not_checked', support: typeof startup.describeRentalStandardConversations === 'function' ? 'supported' : 'not_supported' }
      } : { state: 'not_applicable' },
      data: { materials: 'verified', originalHistory: { state: 'not_checked',
        expectedCount: publicAi ? lock.originalMigrations.length : prepared.originalHistoryCount,
        expectedSha256: publicAi ? originalMigrationHistorySha256(lock.originalMigrations) : prepared.originalHistorySha256 },
        additionalHistory: { state: 'not_checked', preparedMigrations: pending.map((item, index) => ({ order: index + 1,
          migrationName: item.migrationName, checksum: item.checksum })) },
        physical: { state: 'not_checked', platform: base.platform.data.version,
          cores: base.cores.map(({ manifest }) => ({ coreId: manifest.id, dataVersion: manifest.data.version })),
          capabilities: (base.dataCapabilities ?? []).map(item => ({ capabilityId: item.id, dataVersion: item.data.version })),
          postCapability: publicAi ? lock.postCapability.map(item => ({ coreId: item.coreId, migrationId: item.migration.id })) : [] } },
      installation: { preparation: 'prepared', platformInitialization: 'not_checked',
        cores: base.cores.map(({ manifest }) => ({ coreId: manifest.id, initialization: 'not_checked', initializationScope: 'not_checked',
          deploymentAdmission: 'not_checked', bindingReadiness: 'not_checked' })) },
      availability: { tenantGrant: 'not_checked', memberAssignment: 'not_checked', businessScope: 'not_checked',
        gatewayProfile: 'not_checked', modelCapabilities: 'not_checked', modelPrice: 'not_checked', budget: 'not_checked' },
      runtime: { assembly: 'not_checked', listening: 'not_checked', lifecycleDrain: 'not_checked' }, blockers };
    return { startup: { configuration, standardConversations, database: 'not_checked', listening: 'not_checked',
      ...(templates.length ? { standardConversationTemplates: templates } : {}),
      ...(modelChoices.length ? { standardConversationModelChoices: modelChoices } : {}),
      ...(standardConversationExpectation ? { standardConversationExpectation } : {}), conditions,
      ...(web ? { webApi: 'same_origin' } : {}) } };
  };
  const imports = publicAi ? [
    [fromHost, '@rental-os/rental-api/ai-activation-bootstrap', 'apps/rental-api/dist-ai/ai-activation-main.js'],
    [fromHost, '@rental-os/rental-api/ai-app-module', 'apps/rental-api/dist-ai/ai-app.module.js'],
    [fromRental, '@rental-os/public-ai-data/public-data-package', 'packages/ai-native-data/dist/public-data-package.js'],
    [fromRental, '@rental-os/rental-legacy-ai-server/runtime/conversation.application', 'packages/rental-legacy-ai-server/dist/runtime/conversation.application.js'],
    [fromLegacy, '@rental-os/ai-native-server/task-transitions', 'packages/ai-native-server/dist/task-transitions.js'],
  ] : [];
  const contextBytes = readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024);
  const context = JSON.parse(contextBytes);
  if (databaseLockSha256 !== undefined && databaseLockSha256 !== context?.deploymentLockSha256)
    throw Error('数据库观察指定的摘要与候选 v3 锁不同。');
  const required = [apiEntry, 'package-lock.json', lockFile, previousFile, provenanceFile, buildFile, activationContractFile,
    ...(startupConfiguration || databaseLockSha256 !== undefined ? [`apps/rental-api/${bootstrap}`] : []),
    ...(publicAi ? ['apps/rental-api/dist-ai/ai-installation-observation.js', runtimeSource] : []),
    ...(inspectAiHttp ? [rentalAiHttpPolicyFile] : []),
    ...(publicAi && startupConfiguration && env.RENTAL_AI_STANDARD_CONVERSATIONS !== undefined
      ? ['apps/rental-api/dist-ai/ai-composition.js'] : []),
    ...(collaborationHost ? [`apps/crm-api/dist-collaboration${publicAi ? '-ai' : ''}/rental-collaboration-host.js`] : []),
    ...imports.map(([, , file]) => file)];
  if (context?.format !== 'rental-host-context-1' || context.host !== 'rental'
    || (publicAi ? context.installation !== 'activate-capability' || context.ledgerVersion !== 3
    : context.installation !== undefined || context.ledgerVersion !== undefined)
    || context.profile !== profile.id || context.entry !== apiEntry || context.aiMode !== (publicAi ? 'enabled' : 'disabled')
    || context.deployment !== 'pending'
    || !Number.isSafeInteger(context.runtime?.files) || context.runtime.files < 1
    || !Array.isArray(context.runtime.clients) || !context.runtime.clients.includes('apps/rental-api/generated/client')
    || !Array.isArray(context.files) || context.files.length >= CORE_ARCHIVE_LIMITS.files
    || new Set(context.files.map(item => item?.file)).size !== context.files.length
    || required.some(file => !context.files.some(item => item?.file === file)))
    throw Error('缺少与实际部署锁及宿主入口配对的运行上下文。');

  const files = new Map(readPackageArtifacts(directory, context.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes).files);
  const read = file => {
    const bytes = files.get(file);
    if (!bytes) throw Error('上下文缺少实际材料：' + file);
    return Buffer.from(bytes);
  };
  const readJson = file => JSON.parse(read(file));
  const requireUnchangedReceipt = () => {
    if (!contextBytes.equals(readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024))
      || !read(lockFile).equals(readOrdinary(path.join(directory, lockFile), 8 * 1024 * 1024)))
      throw Error('核对期间固定候选的锁或上下文已变化。');
  };
  const previous = CoreDeploymentLockSchema.parse(readJson(previousFile));
  const ordinary = publicAi ? undefined : CoreDeploymentLockSchema.parse(readJson(lockFile));
  const prepared = publicAi ? undefined : readJson(provenanceFile);
  if (ordinary) requireOrdinaryBaselineTransition(previous, ordinary, prepared.format);
  const lockedCores = ordinary?.cores ?? previous.cores;
  const corePackages = readFixedCorePackages(directory, ordinary ?? previous);
  for (const { workspace, files: coreFiles } of corePackages) for (const [file, bytes] of coreFiles) {
    const name = `${workspace}/${file}`;
    if (files.has(name)) throw Error('业务 Core 文件须沿原包 pin 唯一核对：' + name);
    files.set(name, bytes);
  }
  const npmLock = readJson('package-lock.json');
  if (hash(read('package-lock.json')) !== context.originalNpmLockSha256) throw Error('候选 npm 锁与同次构建不同。');
  const requireCurrentDependencyLock = () => requireActivationDependencyLock(npmLock,
    JSON.parse(readOrdinary(path.join(root, 'package-lock.json'))));
  requireCurrentDependencyLock();
  const collaboration = selectActivationWorkspaces(npmLock, file => readJson(file + '/package.json'), lockedCores, publicDirectories, publicAi);
  if (collaboration.host !== profile) throw Error('核对期间原 Core 宿主选择已变化。');
  const ts = require('typescript');
  if (ts.version !== context.platformBuild?.compiler?.version
    || hash(readOrdinary(require.resolve('typescript'))) !== context.platformBuild?.compiler?.sha256)
    throw Error('当前依赖中的 TypeScript 与同次底座构建不同。');
  const runtime = checkRuntimeClosure(files, collaboration.workspaces, npmLock, apiEntry, ts,
    { collaboration, expectedClients: clientDirectories });
  if (!isDeepStrictEqual(runtime, context.runtime)) throw Error('当前运行闭包与同次构建不同。');
  const requireCurrentRuntimePaths = () => {
    requirePhysicalRuntime(directory, runtime, npmLock);
    for (const [owner, specifier, file] of imports) {
      if (!samePath(owner.resolve(specifier), path.join(directory, file)))
        throw Error('公共 AI 运行出口须使用同一开发候选：' + specifier);
    }
  };
  requireCurrentRuntimePaths();
  const activation = loadCandidateActivationContract(directory);
  const lock = publicAi ? activation.CoreCapabilityActivationLockSchema.parse(readJson(lockFile)) : ordinary;
  const base = publicAi ? lock.base : lock;
  const data = base.dataCapabilities?.find(release => release.id === 'ai-native');
  if (hash(read(lockFile)) !== context.deploymentLockSha256 || publicAi && (!data || base.dataCapabilities.length !== 1
    || data.sha256 !== context.aiDataSha256 || !isDeepStrictEqual(previous, lock.previous)))
    throw Error('前置 v1、当前锁或选装数据包与同次候选不同。');
  const rental = lockedCores.find(({ manifest }) => manifest.id === 'rental');
  if (context.coreSha256 !== rental.sha256 || !isDeepStrictEqual(context.additionalCorePackages,
    lockedCores.filter(pin => pin !== rental).map(({ manifest, sha256 }) => ({ id: manifest.id, sha256 }))))
    throw Error('运行上下文与当前锁的全部 Core pin 不同。');
  const build = readJson(buildFile);
  const preparationTools = build.preparationTools === undefined ? undefined
    : require('./development-candidate-integrity.cjs').readCandidatePreparationTools(build.preparationTools);
  if (preparationTools && (preparationTools.scope.publicAi !== publicAi
    || preparationTools.scope.standardRental !== (!publicAi && prepared.format === rentalBaselineFormat)))
    throw Error('候选的制备工具选择与实际普通或公共 AI 入口不同');
  const completeCoreArchives = !publicAi && requireOrdinaryBuildArchiveRecord(build, base.cores);
  const pending = publicAi ? activation.coreCapabilityActivationMigrations(lock) : [];
  const previousLockSha256 = hash(read(previousFile));
  if ((publicAi && build?.format !== 'rental-host-activation-build-1') || context.buildProvenance?.file !== buildFile
    || context.buildProvenance.sha256 !== hash(read(buildFile)) || build.previousLockSha256 !== previousLockSha256
    || !/^[a-f0-9]{64}$/u.test(build.baselineSha256 ?? '')
    || (build.baselineLockSha256 !== undefined && build.baselineLockSha256 !== previousLockSha256)
    || (build.previousContextSha256 !== undefined && (typeof build.previousContextSha256 !== 'string'
      || !/^[a-f0-9]{64}$/u.test(build.previousContextSha256) || build.baselineLockSha256 !== previousLockSha256))
    || build.platformArchiveSha256 !== base.platform.sha256 || build.npmLockSha256 !== context.originalNpmLockSha256
    || !isDeepStrictEqual(build.clients, context.clients) || !isDeepStrictEqual(build.publicAi, data)
    || !isDeepStrictEqual(build.pending, pending))
    throw Error('协作 AI 固定构建来源与材料不同。');
  const requireCurrentAiHttpPolicy = () => {
    const resolved = fromRental.resolve('./dist-ai/ai-http-policy.js');
    if (!samePath(resolved, path.join(directory, rentalAiHttpPolicyFile)))
      throw Error('AI HTTP 装配预检没有使用同一候选的实际模块');
    const bytes = readOrdinary(resolved, CORE_ARCHIVE_LIMITS.fileBytes);
    if (!bytes.equals(read(rentalAiHttpPolicyFile))) throw Error('AI HTTP 模块与固定上下文不同');
    const current = describeRentalAiHttpPolicy(fromRental(resolved), bytes);
    if (build.aiHttpPolicy !== undefined && !isDeepStrictEqual(build.aiHttpPolicy, current))
      throw Error('AI HTTP 处理器与同次构建记录的实际装配不同');
    if (!bytes.equals(readOrdinary(resolved, CORE_ARCHIVE_LIMITS.fileBytes)))
      throw Error('核对期间 AI HTTP 装配模块已变化');
    // 历史 v3 没有单独记录时只报告实际模块审定，不伪造同次构建字段或补写旧候选。
    return { ...current, buildReceipt: build.aiHttpPolicy === undefined ? 'not_recorded' : 'recorded' };
  };
  const aiHttpPolicy = inspectAiHttp ? requireCurrentAiHttpPolicy() : undefined;
  const requireFinalMaterials = migrations => {
    // 异步包读取、配置与观察可以让并行保存发生在首次核验之后。
    // 输出路径前重读同一上下文和原 pin，并核 Prisma 会发现的完整目录；
    // 只核锁/上下文不能证明 SQL、Client、归档或实际运行文件仍是刚才的字节。
    requireUnchangedReceipt();
    readPackageArtifacts(directory, context.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
    readFixedCorePackages(directory, base);
    for (const [file, bytes] of readPreparedData(path.join(directory, deploymentDirectory), migrations))
      if (!bytes.equals(read(`${deploymentDirectory}/${file}`)))
        throw Error('核对期间候选部署目录与同次运行上下文不同：' + file);
    if (web) verifyWebBuild(directory, build.web, profile, npmLock, base.cores);
    requireCurrentDependencyLock();
    requireCurrentRuntimePaths();
    if (inspectAiHttp && !isDeepStrictEqual(requireCurrentAiHttpPolicy(), aiHttpPolicy))
      throw Error('核对期间 AI HTTP 处理器装配已变化');
    requireUnchangedReceipt();
  };
  const complete = (result, migrations) => {
    requireFinalMaterials(migrations);
    verifiedMaterials.set(result, () => requireFinalMaterials(migrations));
    if (result.startup?.conditions?.blockers?.length) {
      const error = Error('候选启动配置或标准模板条件未满足；具体缺项见启动条件诊断，尚未连接数据库或确认运行。');
      startupFailures.set(error, result);
      throw error;
    }
    return result;
  };
  if (web) {
    verifyWebBuild(directory, build.web, profile, npmLock, base.cores);
    requireWebEntry(directory, build.web, profile);
    const { requireCorePackagePin } = fromRental('@rental-os/core-contracts/install');
    const { rentalHostLegacyApiRoutes } = fromRental(publicAi ? './dist-ai/openapi.js' : './dist/openapi.js');
    const fromWeb = createRequire(path.join(directory, profile.web, 'vite.config.ts'));
    for (const pin of base.cores) {
      const name = `@rental-os/${pin.manifest.id}-core`, coreDirectory = collaborationCores.get(pin.manifest.id);
      const workspace = path.join(directory, coreDirectory);
      const rootExport = workspaceExport(collaboration.workspaces.get(coreDirectory), name);
      if (!samePath(fromWeb.resolve(name), path.join(workspace, rootExport)))
        throw Error('Web 的 Core 根出口与同次固定包不同：' + pin.manifest.id);
      requireCorePackagePin(workspace, pin, base.platform.versions,
        pin.manifest.id === 'rental' ? rentalHostLegacyApiRoutes() : []);
      if (!pin.manifest.entries.admin || !samePath(fromWeb.resolve(name + '/admin'), path.join(workspace, pin.manifest.entries.admin)))
        throw Error('候选 Web 的 Core 后台出口与同一锁中登记的文件不同：' + pin.manifest.id);
    }
  }
  const webTypes = web ? build.web?.types ? { state: 'recorded', ...build.web.types } : { state: 'not_recorded' }
    : { state: 'not_checked' };
  const deploymentSchemaBytes = read(`${deploymentDirectory}/schema.prisma`), deploymentSchema = deploymentSchemaBytes.toString('utf8');
  if (publicAi) {
    const { describeActivationClientSource } = require('./prepare-selected-prisma-schema.cjs');
    if (!isDeepStrictEqual(build.source, data.source) || !isDeepStrictEqual(build.source, lock.postCapability[0]?.migration.source)
      || !isDeepStrictEqual(build.activationClientSource, describeActivationClientSource(build.source?.commit, previous,
        read(previousFile), read('package-lock.json'), deploymentSchemaBytes, build.previousContextSha256)))
      throw Error('候选的隔离 Rental Client 来源与实际锁、前任上下文、固定源码或完整 schema 不符。');
  }
  verifyClients(context, deploymentSchema, read, publicAi);
  const { CorePackageArchiveIndexSchema } = fromRental('@rental-os/platform-core-host/core-package-preflight');
  const { readCoreArchive } = fromRental('@rental-os/core-contracts/archive');
  const archiveContracts = { CorePackageArchiveIndexSchema, readCoreArchive };
  const originalCoreArchives = readCoreBaselineArchives(corePackages, read, archiveContracts,
    publicAi || completeCoreArchives ? 'all' : prepared.format === rentalBaselineFormat ? 'rental' : undefined);
  if (publicAi) requirePublicAiActivationArchive(data, read, archiveContracts);
  const summary = { profile: profile.id, deployment: 'pending', lockSha256: context.deploymentLockSha256, webTypes,
    preparationTools: preparationTools ? { state: 'recorded', sha256: preparationTools.sha256,
      scope: preparationTools.scope, files: preparationTools.files.length } : { state: 'not_recorded' },
    ...(publicAi ? { httpPolicy: aiHttpPolicy ? { state: 'handlers_reviewed', ...aiHttpPolicy } : { state: 'not_checked' } } : {}),
    coreArchives: describeCoreArchives(directory, lockedCores, originalCoreArchives),
    previousLockSha256, contextSha256: hash(contextBytes), schema: path.join(directory, deploymentDirectory, 'schema.prisma'),
    migrations: pending.map(item => ({ ...item, file: path.join(directory, deploymentDirectory, 'migrations', item.migrationName, 'migration.sql') })),
    ...(publicAi ? { originalMigrations: lock.originalMigrations.length,
      originalHistorySha256: originalMigrationHistorySha256(lock.originalMigrations) } : {}) };
  if (!publicAi) {
    const originalMigrations = activation.coreActivationBasePlans(base).flatMap(plan => plan.names.map((migrationName, index) => ({
      migrationName, checksum: plan.data.migrations[index].sha256 })));
    if (prepared.status !== 'prepared' || prepared.deployment !== 'pending'
      || prepared.previousLockSha256 !== previousLockSha256 || prepared.candidateLockSha256 !== context.deploymentLockSha256
      || prepared.baselineSha256 !== build.baselineSha256 || !isDeepStrictEqual(prepared.platform, base.platform)
      || !/^[a-f0-9]{64}$/u.test(prepared.originalHistorySha256 ?? '') || prepared.originalHistoryCount !== originalMigrations.length
      || !isDeepStrictEqual(prepared.migrations, [])) throw Error('普通基线准备记录与同次候选不同。');
    await verifyOrdinaryPlatform(fromRental, directory, base, env);
    const startup = checkedStartup('not_applicable');
    return complete({ ...summary, ...startup,
      originalHistorySha256: prepared.originalHistorySha256, originalHistoryCount: prepared.originalHistoryCount }, originalMigrations);
  }
  const { readActivatedRentalPlatformObservation, readActivatedRentalPreparation, readActivatedRentalExtensionObservation } =
    fromRental('./dist-ai/ai-installation-observation.js');
  const bundled = { [storage]: path.join(directory, storageDirectory), CORE_PLATFORM_PACKAGE_REFERENCE: `platform-${previous.platform.sha256}` };
  const requireCurrentPlatformEvidence = async () => {
    if (!await readActivatedRentalPlatformObservation({ get: name => bundled[name] }, lock))
      throw Error('实际底座归档或同次运行上下文缺失。');
    if ((!samePath(env[storage], bundled[storage]) || env.CORE_PLATFORM_PACKAGE_REFERENCE !== bundled.CORE_PLATFORM_PACKAGE_REFERENCE)
      && !await readActivatedRentalPlatformObservation({ get: name => env[name] }, lock))
      throw Error('原受管存储未提供与候选同一 pin 的底座归档。');
  };
  await requireCurrentPlatformEvidence();
  const preparation = readJson(provenanceFile);
  if (preparation?.format !== 'zelo-core-installation-preparation-1') throw Error('缺少存量启用准备器的通用材料清单。');
  const preparationEvidence = await readActivatedRentalPreparation(lock);
  if (preparationEvidence.lockSha256 !== summary.lockSha256 || preparationEvidence.sha256 !== hash(read(provenanceFile))
    || preparationEvidence.contextSha256 !== hash(contextBytes))
    throw Error('原准备材料未绑定同次完整运行上下文，或在候选核对期间已变化。');
  const isolatedAiReader = files.has(activationMaterialsFile);
  const isolatedCoreReader = collaborationHost && files.has(collaborationSelectionFile);
  if (build.aiHttpPolicy !== undefined && (!isolatedAiReader || collaborationHost && !isolatedCoreReader))
    throw Error('新 v3 候选缺少与同次构建配对的免启动数据选择模块');
  const dataSelection = { ai: isolatedAiReader ? activationMaterialsFile : 'apps/rental-api/dist-ai/ai-activation-main.js',
    cores: collaborationHost ? isolatedCoreReader ? collaborationSelectionFile
      : 'apps/crm-api/dist-collaboration-ai/rental-collaboration-host.js' : null };
  const checked = { ...summary, preparationSha256: preparationEvidence.sha256, schemaSha256: hash(deploymentSchemaBytes),
    migrationLockSha256: hash(read(`${deploymentDirectory}/migrations/migration_lock.toml`)), dataSelection };
  const extension = await readActivatedRentalExtensionObservation(lock);
  if (extension.files.some(({ file, sha256 }) => !context.files.some(item => item.file === `apps/rental-api/${file}` && item.sha256 === sha256)))
    throw Error('完整运行上下文缺少固定 Rental AI 扩展材料。');

  // 新材料从独立数据叶读取；历史材料继续使用其实际冻结入口，不补写或假称具有新隔离边界。
  const { readActivatedRentalAiSelection } = isolatedAiReader
    ? fromRental('./dist-ai/ai-activation-materials.js') : fromHost('@rental-os/rental-api/ai-activation-bootstrap');
  const setups = collaborationHost ? fromHost(isolatedCoreReader ? './rental-collaboration-selection.js'
    : './rental-collaboration-host.js').prepareRentalCrmCollaborationCores(lock.base).setups : [];
  const selection = await readActivatedRentalAiSelection(lock, env.RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR, setups);
  // 所选宿主按候选内的原底座、Core、公共发行及扩展重算。再与实际部署 schema 和 Client 交叉核验。
  if (selection.schema !== deploymentSchema) throw Error('公共 AI 候选 schema 与同次固定包组合不一致。');
  if (databaseLockSha256 !== undefined) {
    const inspected = await readActivationDatabase(directory, deploymentSchema, transaction => selection.inspect(transaction));
    requireUnchangedReceipt();
    // 原公共观察会重新核对上下文登记的实际运行文件。数据观察不能挂到查询期间被替换的归档、Client 或目录上。
    await requireCurrentPlatformEvidence();
    const currentPreparation = await readActivatedRentalPreparation(lock);
    const current = selection.readInstalled();
    if (inspected.packageReason !== 'verified' || !isDeepStrictEqual(inspected.lock, lock)
      || current.packageReason !== 'verified' || !isDeepStrictEqual(current.installed, inspected.installed)
      || !isDeepStrictEqual(currentPreparation, preparationEvidence))
      throw Error('数据库观察期间固定候选的材料已变化。');
    const observation = inspected.observation;
    return complete({ ...checked, database: {
      state: observation.reason === 'verified' && observation.data ? 'verified' : 'unavailable',
      reason: observation.reason,
      originalHistory: observation.originalMigrations ? 'verified' : 'not_checked',
      physical: observation.physical.map(item => ({ owner: item.owner, state: item.observation ? 'observed' : 'not_checked' })),
      initialization: 'not_checked',
    } }, [...lock.originalMigrations, ...pending]);
  }
  const templateDiagnostic = startupConfiguration ? inspectStandardStartup({ env, rental, lock, directory, read,
    fromHost, fromRental, fromLegacy }) : undefined;
  const standardConversations = templateDiagnostic ? templateDiagnostic.selected : inspectAiHttp
    ? fromHost('@rental-os/rental-api/ai-activation-bootstrap').readActivatedRentalStandardConversations(lock, env) : undefined;
  const modelChoices = templateDiagnostic ? templateDiagnostic.modelChoices.map(({ id, modelChoice }) => ({ id, modelChoice }))
    : (standardConversations ?? []).filter(item => item.modelChoice !== undefined).map(item => {
    if (item.modelChoice !== 'organization_only') throw Error('固定标准模板返回了未登记的模型选择限制');
    return { id: item.id, modelChoice: item.modelChoice };
  }).sort((left, right) => left.id.localeCompare(right.id));
  if (modelChoices.length && !startupConfiguration) {
    const specifier = '@rental-os/platform-contracts/ai-gateway';
    const file = 'packages/platform-contracts/dist/ai-gateway.js', resolved = fromHost.resolve(specifier);
    if (!samePath(resolved, path.join(directory, file)) || !readOrdinary(resolved).equals(read(file)))
      throw Error('标准模板的模型选择政策没有使用同次候选的正式底座合同');
    require('./package-rental-host.cjs').requireRentalModelCataloguePolicy(fromHost(specifier));
  }
  if (!baselineProof) {
    const selectionState = templateDiagnostic?.configuration.state === 'unavailable' ? 'unavailable'
      : standardConversations?.length ? 'selected' : 'not_selected';
    const startup = checkedStartup(selectionState, standardConversations?.map(item => item.id).sort(),
      modelChoices, standardConversations, templateDiagnostic);
    return complete({ ...checked, ...startup, baselineCheck: { state: 'not_checked' } }, [...lock.originalMigrations, ...pending]);
  }
  const proof = readActivationObservation(baselineProof, previousLockSha256, true);
  const original = activation.requireCoreActivationHistory(previous, proof.observed.originalMigrations);
  activation.requireCoreActivationBaseline(previous, proof.observed.observed);
  if (!isDeepStrictEqual(original, lock.originalMigrations)) throw Error('重采的原迁移账与 v3 固定的原账不同。');
  const result = complete({ ...checked, baselineCheck: { state: 'matched', lockSha256: proof.baselineLockSha256, sha256: proof.baselineSha256 } },
    [...lock.originalMigrations, ...pending]);
  if (hash(readOrdinary(baselineProof, 8 * 1024 * 1024)) !== proof.baselineSha256)
    throw Error('核对期间原采集文件已变化，不能输出匹配的基线证明。');
  return result;
}

async function verifyOrdinaryPlatform(fromRental, directory, lock, env) {
  const { CorePackageArtifactSchema, createPlatformCorePackageArchiveIndexSource, inspectCorePackageArtifact } =
    fromRental('@rental-os/platform-core-host/core-package-preflight');
  const { readCoreArchive } = fromRental('@rental-os/core-contracts/archive');
  const { readPlatformRuntimeEvidence } = fromRental('@rental-os/platform-core-host/core-package-deployment');
  const entries = ['@rental-os/platform-contracts', '@rental-os/core-contracts', '@rental-os/core-host', '@rental-os/platform-server',
    '@rental-os/platform-core-host', '@rental-os/platform-api/data-plan'].map(name => fromRental.resolve(name));
  const runtimeEntries = new Map(publicDirectories.map((file, index) => [file, entries[index]]));
  const runtimeDirectories = new Map([...runtimeEntries].map(([file, entry]) => [file, path.resolve(path.dirname(entry), '..')]));
  const localStorage = path.join(directory, storageDirectory), localReference = `platform-${lock.platform.sha256}`;
  const verify = async (root, reference) => {
    const source = createPlatformCorePackageArchiveIndexSource({ directory: path.join(root, 'archives') });
    const artifact = CorePackageArtifactSchema.parse(await source.read(reference));
    if (artifact.kind !== 'platform' || !isDeepStrictEqual(artifact.release, lock.platform)
      || !inspectCorePackageArtifact(artifact, undefined, {}).ok
      || !readPlatformRuntimeEvidence({ directory, runtimeEntries, runtimeDirectories, lock,
        platformFiles: readCoreArchive(artifact.bytes, lock.platform.sha256).files,
        receiptFile: contextFile, deploymentLockFile: lockFile })) throw Error('普通 v1 归档与实际底座运行材料不同。');
  };
  await verify(localStorage, localReference);
  if (!samePath(env[storage], localStorage) || env.CORE_PLATFORM_PACKAGE_REFERENCE !== localReference)
    await verify(env[storage], env.CORE_PLATFORM_PACKAGE_REFERENCE);
}

function verifyClients(context, rentalSchema, read, publicAi) {
  const platformSchema = read('apps/platform-api/prisma/schema.prisma').toString('utf8');
  const { samePrismaSchema, selectedCompilerOptions } = require('./build-selected-prisma.cjs');
  const expected = [['platform-api', 'platform', platformSchema], ['rental-api', publicAi ? 'rental-ai' : 'rental', rentalSchema]];
  const ts = require('typescript');
  if (!Array.isArray(context.clients) || context.clients.length !== expected.length) throw Error('运行上下文缺少同次两个所选 Client。');
  for (const [host, mode, schema] of expected) {
    const directory = `apps/${host}/generated/client`;
    const record = context.clients.find(item => item?.directory === directory);
    const actual = read(`${directory}/schema.prisma`), declarations = read(`${directory}/index.d.ts`);
    const engine = requireSelectedClientRuntime(ts, read(`${directory}/index.js`), actual, directory);
    if (!read(`${directory}/${engine}`).byteLength) throw Error('同次候选的 Prisma 随包引擎为空：' + directory);
    const pinned = context.files.filter(item => item.file.startsWith(directory + '/')).map(item => ({
      file: item.file.slice(directory.length + 1), sha256: item.sha256 }));
    const client = path.join(root, directory, 'index.d.ts');
    const checked = selectedCompilerOptions(ts, path.join(root, 'apps', host, 'tsconfig.json'), {}, { mode, client },
      file => file.endsWith('/index.d.ts') ? declarations.toString('utf8') : actual.toString('utf8'));
    if (record?.mode !== mode || record.models !== checked.models || record.schemaSha256 !== hash(schema)
      || !isDeepStrictEqual(record.files, pinned)
      || !samePrismaSchema(actual.toString('utf8'), schema)
      || mode === 'platform' && context.platformBuild.client.declarationsSha256 !== hash(declarations))
      throw Error(`所选 ${host} Client 与同次运行上下文和 schema 不一致。`);
  }
}

if (require.main === module) {
  (async () => {
    const [name, ...flags] = process.argv.slice(2);
    const proofIndex = flags.indexOf('--baseline-proof'), hasProof = proofIndex >= 0;
    const baselineProof = hasProof ? flags.splice(proofIndex, 2)[1] : undefined;
    const databaseIndex = flags.indexOf('--database-lock-sha256'), observeDatabase = databaseIndex >= 0;
    const databaseLockSha256 = observeDatabase ? flags.splice(databaseIndex, 2)[1] : undefined;
    const web = flags.includes('--web'), migrationPlan = flags.includes('--migration-plan'), ordinary = flags.includes('--baseline');
    const startupConfiguration = flags.includes('--startup-configuration'), requireStandardConversations = flags.includes('--require-standard-conversations');
    if (flags.some(flag => !['--web', '--baseline', '--migration-plan', '--startup-configuration', '--require-standard-conversations'].includes(flag))
      || new Set(flags).size !== flags.length
      || hasProof && (!migrationPlan || ordinary || !path.isAbsolute(baselineProof ?? '') || !/\.json$/iu.test(baselineProof))
      || observeDatabase && (web || ordinary || migrationPlan || hasProof || !/^[a-f0-9]{64}$/u.test(databaseLockSha256 ?? ''))
      || startupConfiguration && (migrationPlan || observeDatabase) || requireStandardConversations && (!startupConfiguration || ordinary))
      throw Error('候选核对参数无效。请使用 dev-workspace.cjs --help 查看原入口。');
    const publicAi = !ordinary, directory = publicAi ? candidateDirectory(name) : platformBaselineDirectory(name);
    const env = { ...process.env, ...launchEnvironment(process.env, web, directory, publicAi) };
    const summary = await verifyMaterials(env, web, directory, { publicAi, checkRuntimeSelection: !migrationPlan && !observeDatabase,
      startupConfiguration, requireStandardConversations, baselineProof, databaseLockSha256 });
    if (startupConfiguration) {
      console.log(JSON.stringify(startupSummary(summary), null, 2));
    } else console.log(JSON.stringify(migrationPlan || observeDatabase ? summary : {
      ...summary, status: 'materials-verified', web: web ? 'verified' : 'not_checked',
      database: 'not_checked', listening: 'not_checked'
    }, null, 2));
    if (observeDatabase && summary.database.state !== 'verified') process.exitCode = 1;
  })().catch(error => {
    const diagnostic = startupFailures.get(error);
    if (diagnostic) console.log(JSON.stringify(startupSummary(diagnostic), null, 2));
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { candidateProfile, launchEnvironment, verifyMaterials, requireVerifiedMaterialsUnchanged };
