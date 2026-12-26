'use strict';
/** Produce one customer-contract bundle in memory. Only canonical shared code,
 * its declared public AI contracts and existing validator may enter; no services, arbitrary
 * shared entry, node_modules copy, browser global shim or output cache. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { declaredSource } = require('./miniprogram-shared-types.cjs');

const exportsAllowed = Object.freeze([
  'AI_CLIENT_PUBLIC_HTTP', 'aiClientPublicSessionRequestSchema', 'aiClientPublicReadRequestSchema',
  'aiClientPublicPreparationRequestSchema', 'aiClientPublicOperationRequestSchema', 'aiClientPublicContinuationRequestSchema',
  'aiClientPublicContinuationReadRequestSchema', 'aiClientPublicSessionResponseSchema', 'aiClientPublicReadResponseSchema',
  'aiClientPublicPreparationResponseSchema', 'aiClientPublicOperationResponseSchema', 'aiClientPublicContinuationResponseSchema',
  'createAiClientPublicContinuitySession',
  'aiClientGoalPreparationRequestSchema', 'aiClientGoalPreparationReadRequestSchema', 'aiClientGoalPreparationResponseSchema',
  'aiClientGoalCandidatesRequestSchema', 'aiClientGoalProjectionSchema', 'aiClientGoalQuoteRequestSchema',
  'aiClientGoalQuoteReferenceSchema', 'aiClientGoalQuoteReadResponseSchema', 'aiClientTaskInputReferenceRequestSchema', 'clientTaskInputReference', 'minimizeClientRecoveryRecord',
  'createClientGoalSession', 'clientGoalStorageKey', 'clientGoalSelectedInput', 'clientGoalTimeOptions', 'clientGoalTextHash',
  'createClientQuoteSession', 'createClientQuoteBookingSession', 'clientQuoteStorageKey', 'clientQuoteOwner', 'clientQuoteRecoveryLocator',
  'aiClientBookingReadRequestSchema', 'aiClientQuoteReadRequestSchema', 'clientRecoveryKey',
  'enterpriseOrderDelegationMatches',
  'AI_CLIENT_ENTRY_HTTP_DRAFT', 'AI_CLIENT_HOST_CAPABILITIES_VERSION', 'AI_CLIENT_QUOTE_PREPARATION_VERSION',
  'AI_CLIENT_QUOTE_BOOKING_VERSION', 'aiClientHostCapabilitiesRequestSchema', 'aiClientHostCapabilitiesSchema',
  'aiClientQuotePreparationRequestSchema', 'aiClientQuoteConfirmationRequestSchema', 'aiClientQuotePreparationResponseSchema',
  'aiClientQuotePreparationReadResponseSchema', 'aiClientQuoteResultReadResponseSchema', 'aiClientQuoteBookingRequestSchema',
  'aiClientQuoteParameterReviewSchema', 'RENTAL_PRICING_UNIT_LABELS',
  'AI_CLIENT_BOOKING_TRANSFER_VERSION', 'aiClientBookingTransferIssueRequestSchema', 'aiClientBookingTransferRequestSchema',
  'aiClientBookingTransferIssueResponseSchema', 'aiClientBookingTransferReceiptSchema',
  'aiClientQuoteBookingPreparationResponseSchema', 'aiClientQuoteBookingOperationResponseSchema',
  'aiBookingSelectionSchema', 'aiEntryActionSchema', 'aiBookingDraftSchema', 'aiBookingHandoffSchema',
  'aiBookingCreateResponseSchema', 'aiBookingChoiceResponseSchema', 'aiBookingHandoffResponseSchema', 'aiBookingOperationReadResponseSchema',
  'AI_TASK_DRAFT_VERSION', 'AI_TASK_INPUT_DRAFT_VERSION', 'AI_TASK_INPUT_FIELD_IDS_DRAFT',
  'isAiTaskInputContractDraft', 'isAiTaskInputSubmissionDraft',
  'aiClientOrderMaterialRequestSchema', 'aiClientOrderMaterialReceiptSchema',
  'aiClientOrderActionSourceSchema', 'aiClientOrderActionSchema', 'aiClientOrderActionRevalidationSchema',
  'aiClientTaskReadRequestSchema', 'aiClientTaskCreationReceiptSchema',
  'aiClientTaskEventsReadRequestSchema', 'aiClientTaskSnapshotReadResponseSchema', 'aiClientTaskEventsReadResponseSchema',
  'aiClientTaskModelControlResponseSchema', 'aiClientTaskModelResultReadResponseSchema',
  'aiClientTaskInputReadResponseSchema', 'aiClientTaskInputSubmissionRequestSchema',
  'aiClientTaskInputSubmissionReceiptSchema', 'aiClientTaskInputReceiptReadResponseSchema',
  'aiClientTaskCancelRequestSchema', 'aiClientTaskCancelReceiptSchema', 'aiClientTaskCancellationObservationSchema',
  'aiClientTaskInputCancellationReceiptSchema', 'aiClientTaskUnstartedCancellationReceiptSchema'
]);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const entryActionExports = Object.freeze(['AI_REGISTERED_ENTRY_ACTION_VERSION', 'AI_REGISTERED_ENTRY_ACTION_HTTP',
  'aiRegisteredEntryActionOrderSourceSchema', 'aiRegisteredEntryActionOrderResponseSchema',
  'aiRegisteredEntryActionReadSchema', 'aiRegisteredEntryActionRevalidationSchema']);
const bundles = {
  customer: { entry: 'miniprogram-client.ts', output: 'index.js', exports: exportsAllowed },
  entry_actions: { entry: 'miniprogram-entry-actions.ts', output: 'entry-action-runtime.js', exports: entryActionExports },
  scene_catalog: { entry: 'miniprogram-scene-catalog.ts', output: 'scene-catalog-runtime.js', exports: [
    'AI_ENTRY_SCENE_CATALOG_VERSION', 'AI_ENTRY_SCENE_CATALOG_HTTP', 'isAiEntrySceneCatalogRequest',
    'isAiEntrySceneCatalogResponse', 'entrySceneAvailabilityLabel'] },
};
async function buildNativeContractRuntime(appRoot, kind) {
  appRoot = path.resolve(appRoot);
  const projectRoot = path.resolve(appRoot, '../..');
  if (!Object.hasOwn(bundles, kind)
    || ![path.join(projectRoot, 'apps', 'miniprogram'), ...(kind !== 'customer'
      ? [path.join(projectRoot, 'apps', 'staff-miniprogram')] : [])].includes(appRoot)) throw Error('Unexpected native contract root');
  const resolve = name => require.resolve(name, { paths: [appRoot, projectRoot] });
  const webpack = require(resolve('webpack')), TerserPlugin = require(resolve('terser-webpack-plugin'));
  const { Volume, createFsFromVolume } = require(resolve('memfs'));
  const sourceRoot = fs.realpathSync(path.join(projectRoot, 'packages/shared/src'));
  const zodRoot = fs.realpathSync(path.dirname(resolve('zod/package.json')));
  const rentalRootEntry = declaredSource(projectRoot, '@rental-os/rental-core', true);
  const compiledRental = rentalRootEntry.endsWith('.js');
  // The installed contracts export contains the same public values without
  // evaluating the Core root's server and administrative contributions.
  const rentalEntry = compiledRental
    ? declaredSource(projectRoot, '@rental-os/rental-core/contracts', true) : rentalRootEntry;
  const rentalExtension = compiledRental ? '.js' : '.ts';
  const rentalSources = new Set([rentalEntry,
    path.join(path.dirname(rentalEntry), 'contracts' + rentalExtension),
    path.join(path.dirname(rentalEntry), 'rental-category-code' + rentalExtension),
    declaredSource(projectRoot, '@rental-os/rental-core/client-contracts', true),
    declaredSource(projectRoot, '@rental-os/rental-core/enterprise-order-delegation', true)].map(file => fs.realpathSync(file)));
  if (compiledRental) {
    const packageRoot = path.dirname(path.dirname(rentalEntry));
    const { corePackageFiles } = require('@rental-os/core-contracts/package');
    const lockedFiles = new Set(corePackageFiles(JSON.parse(fs.readFileSync(path.join(packageRoot, 'core.manifest.json'), 'utf8'))));
    for (const file of rentalSources) {
      if (!lockedFiles.has(path.relative(packageRoot, file).replace(/\\/g, '/')))
        throw Error('Native contract runtime source is absent from the locked package');
    }
  }
  // Source builds resolve these three actual package exports once. A missing
  // declaration or canonical source fails before webpack, with no fallback.
  const rentalExports = new Map([
    ['@rental-os/rental-core', rentalEntry],
    ['@rental-os/rental-core/client-contracts', declaredSource(projectRoot, '@rental-os/rental-core/client-contracts', true)],
    ['@rental-os/rental-core/enterprise-order-delegation', declaredSource(projectRoot, '@rental-os/rental-core/enterprise-order-delegation', true)]
  ]);
  // Shared re-exports the original AI leaf contracts from their public owner.
  // Follow only these three declared entries and their pure relative closure;
  // admitting the whole platform package would also expose unrelated code.
  const platformRoot = fs.realpathSync(path.join(projectRoot, 'packages/platform-contracts/src'));
  const platformExports = new Map(['ai-gateway', 'ai-task', 'ai-task-metadata'].map(name => {
    const specifier = '@rental-os/platform-contracts/' + name;
    return [specifier, fs.realpathSync(declaredSource(projectRoot, specifier, true))];
  }));
  const ts = require(resolve('typescript')), platformSources = new Set(), pending = [...platformExports.values()];
  while (pending.length) {
    const file = pending.pop();
    if (platformSources.has(file)) continue;
    if (!inside(platformRoot, file) || !file.endsWith('.ts') || !fs.lstatSync(file).isFile())
      throw Error('Public native contract leaves its canonical source');
    platformSources.add(file);
    const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file,
      compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.ESNext } }).outputText;
    const parsed = ts.createSourceFile(file + '.js', compiled, ts.ScriptTarget.Latest, true);
    for (const statement of parsed.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier) continue;
      if (!ts.isStringLiteral(specifier) || !specifier.text.startsWith('.'))
        throw Error('Public native contract has an undeclared runtime dependency');
      pending.push(fs.realpathSync(path.resolve(path.dirname(file), specifier.text + '.ts')));
    }
  }
  const bundle = bundles[kind], entry = path.join(sourceRoot, bundle.entry);
  const license = fs.readFileSync(path.join(zodRoot, 'LICENSE'), 'utf8');
  const outputPath = kind === 'customer' ? path.join(appRoot, 'dist', 'vendor', 'shared-ai-client')
    : path.join(appRoot, 'dist', 'components', 'ai-native');
  const outputName = bundle.output;
  const memory = createFsFromVolume(new Volume());
  memory.join = path.join.bind(path);
  const sources = new Set();
  const compiler = webpack({
    mode: 'production', context: projectRoot, target: ['web', 'es2019'], cache: false, devtool: false,
    entry, output: { path: outputPath, filename: outputName, library: { type: 'commonjs2' },
      chunkLoading: false, wasmLoading: false, clean: false },
    resolve: { extensions: ['.ts', '.js', '.mjs', '.cjs'], mainFields: ['module', 'browser', 'main'],
      conditionNames: ['import', 'module', 'default'], modules: [path.dirname(zodRoot), 'node_modules'],
      plugins: [{ apply(resolver) {
        resolver.getHook('described-resolve').tapAsync('DeclaredRentalNativeExports', (request, context, callback) => {
          if (request.request?.startsWith('@rental-os/platform-contracts')) {
            const file = platformExports.get(request.request);
            if (!file) return callback(Error('Undeclared public export in native contract runtime'));
            return resolver.doResolve(resolver.ensureHook('resolve'), { ...request, request: file }, 'declared public native source', context, callback);
          }
          if (!request.request?.startsWith('@rental-os/rental-core')) return callback();
          const file = rentalExports.get(request.request);
          if (!file) return callback(Error('Undeclared Rental export in native contract runtime'));
          resolver.doResolve(resolver.ensureHook('resolve'), { ...request, request: file }, 'declared Rental native source', context, callback);
        });
      } }] },
    module: { rules: [{ test: /\.(?:ts|js)$/u, include: [sourceRoot, ...rentalSources, ...platformSources],
      use: [{ loader: path.join(projectRoot, 'apps/miniprogram/scripts/shared-runtime-loader.cjs'),
        options: { rentalEntry } }] }] },
    optimization: { minimize: true, splitChunks: false, runtimeChunk: false,
      minimizer: [new TerserPlugin({ parallel: false, extractComments: false, terserOptions: { format: { comments: /^!/u } } })] },
    plugins: [new webpack.BannerPlugin({ banner: `Canonical Rental OS customer contract runtime.\nIncludes Zod under its original license:\n${license}`,
      entryOnly: true }), {
      apply(instance) {
        instance.hooks.compilation.tap('ClientContractSourceBoundary', compilation => {
          compilation.hooks.finishModules.tap('ClientContractSourceBoundary', modules => {
            for (const module of modules) {
              if (module.externalType) { compilation.errors.push(Error('External dependency in native client runtime')); continue; }
              if (!module.resource) continue;
              const real = fs.realpathSync(module.resource.split('?')[0]);
              if (!inside(sourceRoot, real) && !inside(zodRoot, real) && !rentalSources.has(real) && !platformSources.has(real))
                compilation.errors.push(Error(`Unapproved client runtime source: ${real}`));
              else sources.add(real);
            }
          });
        });
      }
    }], infrastructureLogging: { level: 'error' }, stats: 'errors-only'
  });
  compiler.outputFileSystem = memory;
  await new Promise((resolveRun, reject) => {
    compiler.run((error, stats) => {
      compiler.close(closeError => {
        if (error || closeError) { reject(error || closeError); return; }
        if (!stats || stats.hasErrors()) { reject(Error(stats?.toString({ all: false, errors: true }) || 'Native runtime build failed')); return; }
        resolveRun();
      });
    });
  });
  const code = memory.readFileSync(path.join(outputPath, outputName), 'utf8');
  const bytes = Buffer.byteLength(code, 'utf8');
  if (bytes > 400000 || /\brequire\s*\(/u.test(code) || /(?:node:|@rental-os\/shared)/u.test(code))
    throw Error('Native runtime is oversized or retains an external runtime dependency');
  // No synthetic browser/Node polyfills: module evaluation must be inert on a
  // host without these globals. Actual schema behavior has separate smoke evidence.
  const sandbox = { module: { exports: {} }, exports: {}, URL: undefined, TextEncoder: undefined,
    Buffer: undefined, process: undefined, window: undefined, document: undefined, structuredClone: undefined };
  vm.runInNewContext(code, sandbox, { timeout: 2000, filename: 'shared-ai-client/index.js' });
  const names = Object.keys(sandbox.module.exports).sort();
  if (JSON.stringify(names) !== JSON.stringify([...bundle.exports].sort()))
    throw Error('Native contract export whitelist mismatch');
  const sourceHashes = [...sources].sort().map(file => ({ file: inside(sourceRoot, file)
    ? `shared/${path.relative(sourceRoot, file).replace(/\\/g, '/')}`
    : rentalSources.has(file) ? `rental-core/${path.relative(path.dirname(rentalEntry), file).replace(/\\/g, '/')}`
    : platformSources.has(file) ? `platform-contracts/${path.relative(platformRoot, file).replace(/\\/g, '/')}`
    : `zod/${path.relative(zodRoot, file).replace(/\\/g, '/')}`,
  sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }));
  return { code, bytes, sha256: crypto.createHash('sha256').update(code).digest('hex'), sourceHashes };
}
const buildMiniprogramAiRuntime = appRoot => buildNativeContractRuntime(appRoot, 'customer');
const buildEntryActionRuntime = appRoot => buildNativeContractRuntime(appRoot, 'entry_actions');
const buildSceneCatalogRuntime = appRoot => buildNativeContractRuntime(appRoot, 'scene_catalog');
module.exports = { buildMiniprogramAiRuntime, buildEntryActionRuntime, buildSceneCatalogRuntime, exportsAllowed, entryActionExports };
