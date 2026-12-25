'use strict';
/** 把 dev:prepare 的同一个 Rental 归档交给独立宿主，重新核包和迁移。不剪裁三 Core 锁，不授权发行。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readCoreArchive } = require('@rental-os/core-contracts/archive');
const { createPublicPlatformDataPlan } = require('@rental-os/platform-api/data-plan');
const { createRentalDeploymentFiles } = require('../../apps/rental-api/dist/prepare-deployment.js');
const { readSourceDevelopmentReceipt } = require('../../scripts/rental-platform-baseline.cjs');

module.exports = function rentalWorkspaceDeployment() {
  const { previous: { platform: release, cores }, coreArchives } = readSourceDevelopmentReceipt();
  const pin = cores.find(entry => entry.manifest.id === 'rental');
  assert.ok(pin && coreArchives.has('rental'));
  const { files: coreFiles } = readCoreArchive(fs.readFileSync(coreArchives.get('rental')), pin.sha256);
  const { migrationNames, data } = createPublicPlatformDataPlan();
  const root = path.resolve(__dirname, '../../apps/platform-api');
  const { files, lock } = createRentalDeploymentFiles({ release, pin, coreFiles,
    publicSchema: fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8'),
    publicMigrations: migrationNames.map((name, i) => ({ name, sql: fs.readFileSync(path.join(root, data.migrations[i].file)) })) });
  assert.deepEqual(lock.cores, [pin]);
  return { files, lock, coreFiles };
};
