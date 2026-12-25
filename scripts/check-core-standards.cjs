/** 仓内宿主为存量路径提供精确证据；独立 Core 和零 Core 发行不包含业务特判。 */
const path = require('node:path');
const { runCoreGateCli } = require('../packages/core-contracts/dist/gate-cli.js');
function reviewedHost(directory) {
  if (directory !== path.resolve(__dirname, '../packages/rental-core')) return;
  const { createRentalHostHttpPolicy, RENTAL_HOST_CONTROLLERS } = require('../apps/rental-api/dist/http-policy.js');
  const { createRentalHostOpenApiContribution, createRentalHostPortableHttp } = require('../apps/rental-api/dist/openapi.js');
  const { createRentalManifest } = require('../packages/rental-core/dist/manifest.js');
  const policy = createRentalHostHttpPolicy();
  const { contribution, legacyRoutes } = createRentalHostOpenApiContribution(policy);
  const { RENTAL_PORTABLE_OPENAPI_FILE } = require('@rental-os/rental-core/http-openapi');
  const portable = { file: RENTAL_PORTABLE_OPENAPI_FILE, contribution: createRentalHostPortableHttp(policy).contribution };
  const manifest = createRentalManifest({
    source: { repository: 'https://github.com/JinPen-G/Zelo', commit: '0'.repeat(40) }, assets: [],
    contributions: { openapi: 'dist/http-openapi.json' },
  });
  return { id: 'rental', manifest, mountedControllers: RENTAL_HOST_CONTROLLERS, reviewedRoutes: policy.routes, legacyApiRoutes: legacyRoutes, openApi: contribution, portable,
    // 旧 L1 基线含三个反向引用。仅锁定这份不可变 SQL，后续版本无此例外。
    baseline: { file: 'prisma/migrations/20261219000000_pg_rental_initial/migration.sql',
      sha256: 'ba367a7a49c15b151b0a771a06f51b88f7be0b61b6776370a207b84dee79283d', alteredTables: ['auth_sessions', 'operationlog'] } };
}
runCoreGateCli(reviewedHost);
