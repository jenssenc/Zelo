'use strict';
const { loadRental } = require('./fixtures/ai-native/rental-workspace-source.cjs');
const test = require('node:test'), assert = require('node:assert/strict');
require('./fixtures/ai-native/contract-consumer.cjs').blockNetwork(test);

const { PrismaProviderProfileRepository } = loadRental('@rental-os/rental-legacy-ai-server/runtime/provider-profile.repository');
const scope = { id: 'scope-1', kind: 'TENANT', tenantId: 'tenant-1' }, row = { id: 'profile-1', scopeId: 'scope-1', scopeKind: 'TENANT', profileKey: 'default', role: 'DEFAULT', serviceMode: 'tenant_managed', protocol: 'openai_chat_completions', provider: 'compatible', model: 'model-1', credentialRef: 'vault-1', configRevision: 1, enabled: true, allowedCapabilities: ['text'], disabledAt: null };
function harness() {
  const rows = [structuredClone(row)], calls = [];
  return { calls, rows, delegate: {
    findMany: async args => { calls.push(['findMany', args]); return rows.filter(x => x.scopeId === args.where.scopeId && x.scopeKind === args.where.scopeKind); },
    findFirst: async args => { calls.push(['findFirst', args]); return rows.find(x => x.scopeId === args.where.scopeId && x.scopeKind === args.where.scopeKind && x.profileKey === args.where.profileKey) ?? null; },
    create: async args => { calls.push(['create', args]); const value = { ...row, ...args.data, id: 'profile-new' }; rows.push(value); return value; },
    update: async args => {
      calls.push(['update', args]);
      const key = args.where.scopeId_scopeKind_profileKey;
      const found = rows.find(x => x.scopeId === key.scopeId && x.scopeKind === key.scopeKind && x.profileKey === key.profileKey && x.configRevision === args.where.configRevision);
      if (!found) {
        const { prismaRuntime: Prisma } = loadRental('@rental-os/platform-server/prisma-runtime');
        throw new Prisma.PrismaClientKnownRequestError('synthetic CAS conflict', { code: 'P2025', clientVersion: 'test' });
      }
      found.enabled = args.data.enabled ?? found.enabled;
      found.configRevision++;
      return structuredClone(found);
    }
  } };
}
test('repository scopes every read and writes profiles through the real Prisma delegate shape', async () => { const h = harness(), repository = new PrismaProviderProfileRepository({ aiProviderProfile: h.delegate }); assert.equal((await repository.get(scope, 'default')).id, 'profile-1'); assert.equal((await repository.list(scope)).length, 1); assert.ok(h.calls.every(([kind, args]) => args.where.scopeId === 'scope-1' && args.where.scopeKind === 'TENANT')); });
test('CAS revision conflict does not overwrite the profile', async () => { const h = harness(), repository = new PrismaProviderProfileRepository({ aiProviderProfile: h.delegate }); assert.equal(await repository.update(scope, 'default', { expectedRevision: 9, enabled: false }), null); assert.equal(h.rows[0].enabled, true); assert.equal(h.rows[0].configRevision, 1); });
test('CAS success increments revision and returns fresh row', async () => { const h = harness(), repository = new PrismaProviderProfileRepository({ aiProviderProfile: h.delegate }); const updated = await repository.update(scope, 'default', { expectedRevision: 1, enabled: false }); assert.equal(updated.enabled, false); assert.equal(updated.configRevision, 2); });
test('profile rows cannot be silently accepted without stable identity or revision', async () => { const h = harness(); h.delegate.findFirst = async () => ({ ...row, configRevision: '1' }); const repository = new PrismaProviderProfileRepository({ aiProviderProfile: h.delegate }); await assert.rejects(repository.get(scope, 'default'), /AI_PROFILE_INVALID_ROW/); });
