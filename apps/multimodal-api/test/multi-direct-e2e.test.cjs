'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const psql = process.env.MM_POSTGRES_PSQL_BIN || (process.platform === 'darwin'
  ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
const username = os.userInfo().username;
const query = (database, sqlText) => cp.execFileSync(psql, [
  '-X', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database,
  '-v', 'ON_ERROR_STOP=1', '-q', '-At'
], { input: sqlText, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();

const id = () => crypto.randomUUID();
const evidence = '仅本进程独占 PG17 库的多合同直签 MULTI_DIRECT 100吨 5-1-3 九运单闭环验证';

const { PrismaClient } = require(path.join(root, 'apps/platform-api/generated/client'));
const { MultimodalService, EnterpriseSchema } = require('@rental-os/multimodal-core');
const { createPostgresMultimodalRepository } = require('@rental-os/multimodal-core/postgres');
const { readPublicTrackingIn } = require('@rental-os/multimodal-core/portal-public-contracts');

function makePrincipal(tenantId, subjectId, audience, roleCode, permissions) {
  return { tenantId, subjectId, audience, roleCode, permissions };
}

function makeOperatorAccess(tenantId, principal, enterpriseIds, overrides = {}) {
  return {
    tenantId,
    userId: principal.subjectId,
    roleCode: principal.roleCode,
    dataScope: overrides.dataScope ?? 'all',
    organizationId: null,
    globalRead: overrides.globalRead ?? false,
    supervisionRead: false,
    operationsRead: false,
    operationsPermissions: [],
    operationsEnterpriseIds: [],
    enterpriseRead: overrides.enterpriseRead ?? true,
    membersRead: true,
    carrierPermissions: [],
    paymentIntegrationPermissions: [],
    publishingPermissions: [],
    portalPermissions: [],
    profilePermissions: [],
    directoryPermissions: ['parties:read', 'parties:manage', 'qualifications:read', 'qualifications:manage', 'accounts:read', 'accounts:manage', 'customer-members:read', 'customer-members:manage'],
    settlementPermissions: ['settlements:read', 'settlements:prepare', 'settlements:confirm', 'settlements:money', 'settlements:allocate', 'settlements:refund'],
    invoicePermissions: ['invoices:read', 'invoices:prepare', 'invoices:review', 'invoices:register', 'invoices:match', 'invoices:tax-facts'],
    reportingPermissions: ['reporting:read'],
    billingPermissions: ['billing:read', 'billing:manage', 'billing:publish', 'billing:calculate'],
    transportPermissions: ['transport:read', 'transport:manage', 'transport:publish', 'transport-public:manage', 'transport-public:review'],
    resourceSafetyPermissions: ['resource-safety:read'],
    communicationPermissions: ['communications:read'],
    benefitsPermissions: [],
    orderPermissions: ['orders:read', 'orders:manage', 'orders:review', 'inquiries:assign'],
    planPermissions: ['plans:read', 'plans:manage', 'plans:confirm', 'commissions:respond'],
    waybillPermissions: ['waybills:read', 'waybills:manage', 'waybills:execute'],
    handoverPermissions: ['handovers:read', 'handovers:manage'],
    exceptionPermissions: ['exceptions:read'],
    optimizationPermissions: ['optimization:read'],
    policyPermissions: [],
    permissions: principal.permissions,
    enterpriseIds,
    ...overrides
  };
}

function makeClientAccess(tenantId, principal) {
  return {
    tenantId,
    userId: principal.subjectId,
    roleCode: principal.roleCode,
    dataScope: 'own',
    organizationId: null,
    globalRead: false,
    supervisionRead: false,
    operationsRead: false,
    operationsPermissions: [],
    operationsEnterpriseIds: [],
    enterpriseRead: false,
    membersRead: false,
    carrierPermissions: [],
    paymentIntegrationPermissions: [],
    publishingPermissions: [],
    portalPermissions: ['portal:self'],
    profilePermissions: [],
    directoryPermissions: [],
    settlementPermissions: ['settlements:self'],
    invoicePermissions: ['invoices:self'],
    reportingPermissions: [],
    billingPermissions: [],
    transportPermissions: [],
    resourceSafetyPermissions: [],
    communicationPermissions: [],
    benefitsPermissions: [],
    orderPermissions: ['orders:self'],
    planPermissions: [],
    waybillPermissions: [],
    handoverPermissions: [],
    exceptionPermissions: [],
    optimizationPermissions: [],
    policyPermissions: [],
    permissions: principal.permissions,
    enterpriseIds: []
  };
}

async function runSchema(database, schema) {
  const baseline = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/001-postgres-baseline.sql'), 'utf8');
  const business = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/002-postgres-business.sql'), 'utf8');
  query(database, (schema === 'public' ? '' : `CREATE SCHEMA "${schema}"; SET search_path TO "${schema}";\n`) + baseline + '\n' + business);

  const connection = `postgresql://${encodeURIComponent(username)}@127.0.0.1:5432/${database}?schema=${encodeURIComponent(schema)}`;
  const client = new PrismaClient({ datasources: { db: { url: connection } } });
  const tenantId = 'pg17-mm-multi-direct';
  const baseTime = Date.parse('2026-12-24T08:00:00.000Z');
  const iso = offsetMs => new Date(baseTime + offsetMs).toISOString();
  const now = iso(0), past = iso(-86400000), due = iso(7 * 86400000);

  const entA = id(), entB = id(), entC = id();
  const platformAdmin = makePrincipal(tenantId, 'admin-root', 'operator', 'tenant_admin', []);
  const userA = makePrincipal(tenantId, 'carrier-a', 'operator', 'carrier_admin', []);
  const userB = makePrincipal(tenantId, 'carrier-b', 'operator', 'carrier_admin', []);
  const userC = makePrincipal(tenantId, 'carrier-c', 'operator', 'carrier_admin', []);
  const customer = makePrincipal(tenantId, 'shipper-1', 'client', 'customer', ['orders:self']);
  const otherCustomer = makePrincipal(tenantId, 'shipper-other', 'client', 'customer', ['orders:self']);

  const accessMap = new Map([
    ['admin-root', makeOperatorAccess(tenantId, platformAdmin, [entA, entB, entC], {
      globalRead: true,
      operationsRead: true,
      operationsPermissions: ['platform-operations:read'],
      operationsEnterpriseIds: [entA, entB, entC]
    })],
    ['carrier-a', makeOperatorAccess(tenantId, userA, [entA])],
    ['carrier-b', makeOperatorAccess(tenantId, userB, [entB])],
    ['carrier-c', makeOperatorAccess(tenantId, userC, [entC])],
    ['shipper-1', makeClientAccess(tenantId, customer)],
    ['shipper-other', makeClientAccess(tenantId, otherCustomer)]
  ]);

  const emittedEvents = [];
  const execution = {
    run: (request, work) => client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const access = accessMap.get(request.principal.subjectId);
      const repository = createPostgresMultimodalRepository(native, tenantId, request.write === true, {
        audit: async () => {},
        actor: { id: access.userId, audit: async () => {} },
        append: async event => { emittedEvents.push(event); }
      });
      const result = await work(repository, { ...access, principal: request.principal, authorizedAdministratorId: request.administratorId });
      await repository.flushCommunications();
      return result;
    }, { isolationLevel: 'ReadCommitted' })
  };
  const service = new MultimodalService(execution, () => new Date(baseTime));

  try {
    // 1. 种子三家独立承运商（A 公路、B 铁路干线、C 公路）及各自管理员
    const specs = [
      { enterpriseId: entA, userId: 'carrier-a', name: '甲起运公路物流', code: '91330100MA00000101', mode: 'road' },
      { enterpriseId: entB, userId: 'carrier-b', name: '乙干线铁路联运', code: '91330100MA00000102', mode: 'rail' },
      { enterpriseId: entC, userId: 'carrier-c', name: '丙到达公路配送', code: '91330100MA00000103', mode: 'road' }
    ];
    await client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const repo = createPostgresMultimodalRepository(native, tenantId, true, { audit: async () => {} });
      for (const spec of specs) {
        await repo.insert(EnterpriseSchema.parse({
          tenantId, id: spec.enterpriseId, legalName: spec.name, creditCode: spec.code,
          contactName: '负责人', contactPhone: '18000001111', evidence,
          createdBy: spec.userId, organizationId: null, state: 'active', revision: 1,
          reviewNote: null, reviewedBy: 'admin-root', reviewedAt: now,
          administratorId: spec.userId, createdAt: now, updatedAt: now
        }));
        await repo.setMember({
          enterpriseId: spec.enterpriseId, userId: spec.userId, role: 'administrator',
          active: true, evidence, revision: 1, updatedAt: now
        }, 0);
      }
    }, { isolationLevel: 'ReadCommitted' });

    // 2. 三家各自建货主客户档案、认证资质与结算账户、发布计费规则
    const enterpriseContext = {};
    const principalByEnt = { [entA]: userA, [entB]: userB, [entC]: userC };
    for (const spec of specs) {
      const p = principalByEnt[spec.enterpriseId];
      const party = await service.directory.saveParty(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, kind: 'customer', entityKind: 'organization',
        legalName: '华东智造货主', registrationCode: '91310000MA00000999',
        contactName: '货主李总', contactPhone: '13988886677', address: '上海市浦东新区张江路100号',
        serviceScopes: [], evidence
      });
      await service.directory.decideParty(p, spec.enterpriseId, party.party.id, {
        operationId: id(), expectedRevision: party.party.revision, state: 'active', evidence
      });
      await service.directory.setCustomerMember(p, spec.enterpriseId, party.party.id, {
        operationId: id(), expectedRevision: 0, userId: customer.subjectId, role: 'administrator', active: true, evidence
      });
      const qual = await service.directory.saveQualification(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, partyId: null, category: 'business-license',
        title: `${spec.name}承运资质`, certificateNumber: `CERT-${spec.mode.toUpperCase()}-${spec.code.slice(-4)}`,
        issuer: '监管部门', scopes: [spec.mode], validFrom: '2020-01-01', validUntil: null, validityNote: evidence, evidence
      });
      await service.directory.verifyQualification(p, spec.enterpriseId, qual.qualification.id, {
        operationId: id(), expectedRevision: qual.qualification.revision, decision: 'verify', evidence
      });
      const acct = await service.directory.saveAccount(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, partyId: null, accountName: spec.name,
        bankName: '中国工商银行', accountNumber: `62220000${spec.code.slice(-4)}`, currency: 'CNY', evidence
      });
      await service.directory.verifyAccount(p, spec.enterpriseId, acct.account.id, {
        operationId: id(), expectedRevision: acct.account.revision, decision: 'verify', evidence
      });
      const charge = await service.billing.saveCharge(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, code: `FEE_${spec.mode.toUpperCase()}`, name: `${spec.name}运费`,
        category: 'transport', serviceScope: spec.mode, revenueAccount: 'SALES-01', expenseAccount: 'COST-01', evidence
      });
      await service.billing.changeChargeState(p, spec.enterpriseId, charge.billing.value.id, {
        operationId: id(), expectedRevision: charge.billing.value.revision, state: 'active', evidence
      });
      const tax = await service.billing.saveTax(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `TAX_${spec.code.slice(-4)}`,
        name: '运输9%专票', sellerPartyId: null, taxpayerIdentity: '一般纳税人', taxCategory: '货物运输服务',
        treatment: 'standard', rate: '0.09', rounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeTaxState(p, spec.enterpriseId, tax.billing.value.id, {
        operationId: id(), expectedRevision: tax.billing.value.revision, decision: 'publish', evidence
      });
      const amount = spec.enterpriseId === entA ? '20000' : spec.enterpriseId === entB ? '50000' : '18000';
      const rule = await service.billing.saveRule(p, spec.enterpriseId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `RULE_${spec.code.slice(-4)}`,
        name: `${spec.name}固定价`, direction: 'sales', chargeDefinitionId: charge.billing.value.id,
        taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0,
        quantityRounding: 'half_up', quantityIncrement: '1', volumetricKgPerCubicMetre: null, storage: null,
        pricing: { kind: 'fixed', amount }, minimumAmount: null, priceBasis: 'exclusive',
        amountRounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeRuleState(p, spec.enterpriseId, rule.billing.value.id, {
        operationId: id(), expectedRevision: rule.billing.value.revision, decision: 'publish', evidence
      });
      enterpriseContext[spec.enterpriseId] = {
        principal: p, spec, partyId: party.party.id, accountId: acct.account.id, ruleId: rule.billing.value.id
      };
    }

    // 3. 发布 4 个公共物理节点：起点工厂 → 起点铁路站 → 终点铁路站 → 终点仓库
    const limits = { cargoDescription: '大宗工业件', maximumWeightTonnes: null, maximumVolumeM3: null,
      containerTypes: [], dangerousGoods: 'not_supported', temperatureRequirements: '', evidence };
    const createNode = async (title, region, nodeType, modes) => {
      const saved = await service.transportResources.save(platformAdmin, {
        operationId: id(), expectedRevision: 0, enterpriseId: null, title,
        data: { kind: 'node', nodeType, region, address: title, modes, operatorName: title,
          operatingHours: '00:00-24:00', handlingConditions: evidence,
          latitude: null, longitude: null, coordinateSystem: null, limits },
        source: { origin: 'enterprise_report', method: 'manual', provider: '公共节点台账',
          observedAt: iso(-120000), evidence, externalReference: null, confirmation: 'unconfirmed', confirmedAt: null }
      });
      const published = await service.transportResources.decide(platformAdmin, saved.record.id, {
        operationId: id(), expectedRevision: saved.record.revision, action: 'publish', evidence
      });
      return { id: published.record.id, version: published.record.publishedVersion };
    };
    const nodeOrigin = await createNode('宁波北仑工厂', '浙江省宁波市', 'factory', ['road']);
    const nodeRailStart = await createNode('宁波北铁路货站', '浙江省宁波市', 'rail_station', ['road', 'rail']);
    const nodeRailEnd = await createNode('成都青白江铁路港', '四川省成都市', 'rail_station', ['road', 'rail']);
    const nodeDest = await createNode('成都双流收货仓', '四川省成都市', 'delivery', ['road']);

    // 4. 货主提交 100 吨需求，配置 MULTI_DIRECT 三段三独立范围，指定企业 A 为协同方
    const cargoId = id();
    const originAddr = { region: '浙江省宁波市', address: '宁波北仑工厂', contactName: '发货周工', contactPhone: '13800001122', node: nodeOrigin };
    const destAddr = { region: '四川省成都市', address: '成都双流收货仓', contactName: '收货陈总', contactPhone: '13988886677', node: nodeDest };
    const readyFrom = iso(3600000), readyUntil = iso(7200000);
    const t1 = iso(14400000), t2 = iso(43200000), t3 = iso(57600000);
    const demandPayload = {
      kind: 'transport',
      cargo: [{ lineId: cargoId, title: '工业精密构件', category: 'general', unit: 'tonne', quantity: '100',
        weightTonnes: '100', volumeM3: null, cargoSaleValue: null, declaredValue: null,
        dangerousGoods: 'no', coldChain: 'no', oversize: 'no', specialRequirements: '', evidence }],
      origin: originAddr, destination: destAddr,
      readyFrom, readyUntil, requestedArrivalAt: t3,
      serviceRoute: null, preferredModes: ['road', 'rail'], servicePreferences: []
    };
    const draftDemand = await service.orders.demands.save(customer, { operationId: id(), expectedRevision: 0, payload: demandPayload, evidence });
    const demandId = draftDemand.records[0].id;
    const submitted = await service.orders.demands.submit(customer, demandId, {
      operationId: id(), expectedRevision: draftDemand.records[0].revision, targetEnterpriseId: null, evidence
    });
    const rootShare = submitted.records.find(r => r.kind === 'share');
    const subDemand = submitted.records.find(r => r.kind === 'demand');

    const segA = id(), segB = id(), segC = id();
    const scopeA = id(), scopeB = id(), scopeC = id();
    const configured = await service.orders.projects.configure(customer, {
      operationId: id(), demandId, sourceShareId: rootShare.id,
      expectedDemandRevision: subDemand.revision, expectedShareRevision: rootShare.revision,
      expectedProjectRevision: 0, mode: 'MULTI_DIRECT',
      coordinator: { enterpriseId: entA, scope: 'plan_and_progress', validFrom: now, validUntil: iso(14 * 86400000), evidence },
      segments: [
        { id: segA, title: '起运公路段（100t）', from: nodeOrigin, to: nodeRailStart, mode: 'road', fromAt: readyFrom, untilAt: t1, boundaryEvidence: evidence },
        { id: segB, title: '铁路干线段（100t）', from: nodeRailStart, to: nodeRailEnd, mode: 'rail', fromAt: t1, untilAt: t2, boundaryEvidence: evidence },
        { id: segC, title: '到达公路段（100t）', from: nodeRailEnd, to: nodeDest, mode: 'road', fromAt: t2, untilAt: t3, boundaryEvidence: evidence }
      ],
      services: [
        { id: scopeA, title: '起运公路直签范围', category: 'transport_segment', segmentId: segA, serviceCode: null, from: nodeOrigin, to: nodeRailStart, fromAt: readyFrom, untilAt: t1, boundaryEvidence: evidence, includedInScopeId: null },
        { id: scopeB, title: '铁路干线直签范围', category: 'transport_segment', segmentId: segB, serviceCode: null, from: nodeRailStart, to: nodeRailEnd, fromAt: t1, untilAt: t2, boundaryEvidence: evidence, includedInScopeId: null },
        { id: scopeC, title: '到达公路直签范围', category: 'transport_segment', segmentId: segC, serviceCode: null, from: nodeRailEnd, to: nodeDest, fromAt: t2, untilAt: t3, boundaryEvidence: evidence, includedInScopeId: null }
      ],
      evidence
    });
    const projectId = configured.projects[0].id;
    const openShares = configured.records.filter(r => r.kind === 'share' && r.state === 'open');
    assert.equal(openShares.length, 3);

    // 企业 A 接受协同方授权
    const projectBeforeCoord = await service.orders.projects.lookup(customer, rootShare.id);
    assert.equal(projectBeforeCoord.status, 'configured');
    await service.orders.projects.coordination.respond(userA, entA, projectId, {
      operationId: id(),
      expectedRevision: projectBeforeCoord.project.revision,
      authorization: projectBeforeCoord.project.coordinator.authorization,
      decision: 'accept',
      evidence
    });

    // 5. 分别派单、受理、报价、货主逐份签署三份独立直签合同
    const scopeToEnt = new Map([[scopeA, entA], [scopeB, entB], [scopeC, entC]]);
    const shareToEnt = new Map(projectBeforeCoord.project.scopes
      .filter(s => s.rootShareId)
      .map(s => [s.rootShareId, scopeToEnt.get(s.id)]));
    const promisedByEnt = { [entA]: t1, [entB]: t2, [entC]: t3 };
    const contractsByEnt = {};
    for (const share of openShares) {
      const targetEnt = shareToEnt.get(share.id);
      assert.ok(targetEnt, '每个开放份额应精确对应一家直签企业');
      const ctx = enterpriseContext[targetEnt];
      const assigned = await service.orders.demands.assign(platformAdmin, share.id, {
        operationId: id(), expectedRevision: share.revision, enterpriseIds: [targetEnt], evidence
      });
      const inquiry = assigned.records.find(r => r.kind === 'inquiry');
      const received = await service.orders.quotes.receive(ctx.principal, targetEnt, inquiry.id, {
        operationId: id(), expectedRevision: inquiry.revision, customerId: ctx.partyId, evidence
      });
      const orderId = received.records.find(r => r.kind === 'order').id;
      const measurements = { quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null,
        distanceKm: null, storageStart: null, storageEnd: null, evidence };
      const billingInput = { lineId: 'segment_fee', ruleId: ctx.ruleId, measurements };
      const calc = await service.billing.calculate(ctx.principal, targetEnt, { direction: 'sales', lines: [billingInput] });
      assert.equal(calc.status, 'ready');
      const quote = await service.orders.quotes.save(ctx.principal, targetEnt, {
        operationId: id(), expectedRevision: 0, inquiryId: inquiry.id, customerId: ctx.partyId, customerUserId: customer.subjectId,
        baseQuoteId: null, validUntil: iso(86400000), planSummary: evidence, promisedArrivalAt: promisedByEnt[targetEnt], collectionAccountId: ctx.accountId,
        terms: {
          paymentMode: 'monthly',
          paymentMilestones: [{ code: 'DUE', title: '月结节点', gate: 'due', amount: calc.totals.gross, dueAt: due, terms: evidence }],
          invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '货主自理',
          customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence
        },
        lines: [{
          lineId: 'segment_fee', title: `${ctx.spec.name}段运费`, demandLineIds: [cargoId], routeReferences: [],
          billingInput, contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence }
        }]
      });
      const qId = quote.records[0].id;
      const qSub = await service.orders.quotes.submit(ctx.principal, targetEnt, qId, {
        operationId: id(), expectedRevision: quote.records[0].revision, couponIds: [], evidence
      });
      const qPub = await service.orders.quotes.review(ctx.principal, targetEnt, qId, {
        operationId: id(), expectedRevision: qSub.records[0].revision, decision: 'approve', evidence
      });
      const latestShare = await service.orders.get(customer, 'share', share.id, 'customer');
      await service.orders.quotes.accept(customer, qId, {
        operationId: id(), expectedRevision: qPub.records[0].revision, expectedShareRevision: latestShare.value.revision, evidence
      });
      const contract = await service.orders.get(ctx.principal, 'order', orderId, 'enterprise', targetEnt);
      assert.equal(contract.value.state, 'customer_confirmed');
      contractsByEnt[targetEnt] = contract.value;
    }

    const projectLocked = await service.orders.projects.lookup(customer, rootShare.id);
    assert.equal(projectLocked.project.mode, 'MULTI_DIRECT');
    assert.equal(projectLocked.project.contractIds.length, 3);
    assert.ok(projectLocked.project.modeLockedAt, '首份直签合同成立后必须锁定运输模式');

    // 6. 协同方企业 A 制定三段 100 吨 5→1→3 批次项目计划，三方分别确认自己合同范围
    const flowsA = [20, 20, 20, 20, 20].map((qty, idx) => ({
      id: id(), title: `起运公路第${idx + 1}车(${qty}t)`, segmentId: segA, sources: [],
      cargo: [{ lineId: cargoId, unit: 'tonne', quantity: String(qty) }]
    }));
    const flowB = {
      id: id(), title: '铁路干线整列(100t)', segmentId: segB,
      sources: flowsA.map(f => ({ flowId: f.id, cargo: f.cargo })),
      cargo: [{ lineId: cargoId, unit: 'tonne', quantity: '100' }]
    };
    const flowsC = [40, 30, 30].map((qty, idx) => ({
      id: id(), title: `到达公路第${idx + 1}车(${qty}t)`, segmentId: segC,
      sources: [{ flowId: flowB.id, cargo: [{ lineId: cargoId, unit: 'tonne', quantity: String(qty) }] }],
      cargo: [{ lineId: cargoId, unit: 'tonne', quantity: String(qty) }]
    }));

    const planSaved = await service.transportPlans.projects.plans.save(userA, entA, {
      operationId: id(), expectedRevision: 0, projectId,
      expectedProjectRevision: projectLocked.project.revision, basePlanId: null,
      segments: [
        { id: segA, title: '起运公路段', from: nodeOrigin, to: nodeRailStart, mode: 'road', departureFrom: readyFrom, departureUntil: readyUntil, arrivalUntil: t1, handlingEvidence: evidence },
        { id: segB, title: '铁路干线段', from: nodeRailStart, to: nodeRailEnd, mode: 'rail', departureFrom: t1, departureUntil: iso(18000000), arrivalUntil: t2, handlingEvidence: evidence },
        { id: segC, title: '到达公路段', from: nodeRailEnd, to: nodeDest, mode: 'road', departureFrom: t2, departureUntil: iso(46800000), arrivalUntil: t3, handlingEvidence: evidence }
      ],
      flows: [...flowsA, flowB, ...flowsC],
      bindings: [
        { orderId: contractsByEnt[entA].id, orderRevision: contractsByEnt[entA].revision, quoteId: contractsByEnt[entA].quoteId, quoteVersion: contractsByEnt[entA].quoteVersion, scopeId: scopeA, scopeRevision: 1, flowIds: flowsA.map(f => f.id) },
        { orderId: contractsByEnt[entB].id, orderRevision: contractsByEnt[entB].revision, quoteId: contractsByEnt[entB].quoteId, quoteVersion: contractsByEnt[entB].quoteVersion, scopeId: scopeB, scopeRevision: 1, flowIds: [flowB.id] },
        { orderId: contractsByEnt[entC].id, orderRevision: contractsByEnt[entC].revision, quoteId: contractsByEnt[entC].quoteId, quoteVersion: contractsByEnt[entC].quoteVersion, scopeId: scopeC, scopeRevision: 1, flowIds: flowsC.map(f => f.id) }
      ],
      evidence
    });
    const planId = planSaved.records[0].id;
    let planRevision = planSaved.records[0].revision;

    // 企业 A 不能代企业 B 确认合同范围
    await assert.rejects(
      service.transportPlans.projects.plans.confirm(userA, entA, planId, {
        operationId: id(), expectedRevision: planRevision, orderIds: [contractsByEnt[entB].id], evidence
      }),
      error => error.code === 'state_conflict' || error.code === 'denied'
    );

    for (const targetEnt of [entA, entB, entC]) {
      const confirmedStep = await service.transportPlans.projects.plans.confirm(principalByEnt[targetEnt], targetEnt, planId, {
        operationId: id(), expectedRevision: planRevision, orderIds: [contractsByEnt[targetEnt].id], evidence
      });
      planRevision = confirmedStep.records[0].revision;
    }
    const confirmedPlan = await service.transportPlans.projects.plan(userA, entA, planId);
    assert.equal(confirmedPlan.state, 'confirmed');

    // 7. 三家承运商按 direct_contract 分别生成 5 + 1 + 3 = 9 份直签运单
    const waybillPlan = [
      ...flowsA.map((f, idx) => ({ ent: entA, flow: f, number: `WB-MD-A-${idx + 1}`, sender: originAddr, receiver: { ...originAddr, address: '宁波北铁路货站', node: nodeRailStart } })),
      { ent: entB, flow: flowB, number: 'WB-MD-B-1', sender: { ...originAddr, address: '宁波北铁路货站', node: nodeRailStart }, receiver: { ...destAddr, address: '成都青白江铁路港', node: nodeRailEnd } },
      ...flowsC.map((f, idx) => ({ ent: entC, flow: f, number: `WB-MD-C-${idx + 1}`, sender: { ...destAddr, address: '成都青白江铁路港', node: nodeRailEnd }, receiver: destAddr }))
    ];
    const createdWaybills = [];
    for (const item of waybillPlan) {
      const qty = item.flow.cargo[0].quantity;
      const savedWb = await service.waybills.lifecycle.save(principalByEnt[item.ent], item.ent, {
        operationId: id(), expectedRevision: 0,
        orderId: contractsByEnt[item.ent].id,
        flowId: item.flow.id,
        commissionId: null,
        number: item.number,
        projectExecution: {
          projectId,
          orderId: contractsByEnt[item.ent].id,
          planId,
          planVersion: confirmedPlan.version,
          flowId: item.flow.id,
          basis: { kind: 'direct_contract' }
        },
        cargo: [{
          lineId: cargoId, unit: 'tonne', quantity: qty, title: '工业精密构件',
          packaging: '托盘', weightTonnes: qty, volumeM3: null, pieces: null,
          containerIds: [], containerType: null
        }],
        sender: item.sender,
        receiver: item.receiver,
        airChargeableWeightKg: null,
        chargeableWeightEvidence: null,
        evidence
      });
      createdWaybills.push(savedWb.records[0]);
    }
    assert.equal(createdWaybills.length, 9);

    // 8. 跨企业与跨客户隔离核验
    await assert.rejects(
      service.orders.get(userA, 'order', contractsByEnt[entB].id, 'enterprise', entA),
      error => error.code === 'not_found' || error.code === 'denied'
    );
    await assert.rejects(
      service.orders.get(otherCustomer, 'order', contractsByEnt[entA].id, 'customer'),
      error => error.code === 'denied'
    );
    const pageA = await service.waybills.page(userA, entA, { kind: 'waybill', offset: 0, limit: 20 });
    const pageB = await service.waybills.page(userB, entB, { kind: 'waybill', offset: 0, limit: 20 });
    const pageC = await service.waybills.page(userC, entC, { kind: 'waybill', offset: 0, limit: 20 });
    assert.equal(pageA.rows.length, 5);
    assert.equal(pageB.rows.length, 1);
    assert.equal(pageC.rows.length, 3);
    await assert.rejects(
      service.waybills.get(userA, entA, 'waybill', pageB.rows[0].value.id),
      error => error.code === 'not_found' || error.code === 'denied'
    );

    // 9. 货主项目级聚合进度 + 官网脱敏公开运踪校验
    const projectProgress = await service.customerProjectTransport.read(customer, projectId, { offset: 0 });
    assert.equal(projectProgress.projectId, projectId);
    assert.equal(projectProgress.mode, 'MULTI_DIRECT');
    assert.equal(projectProgress.rows.length, 3);
    const totalWaybills = projectProgress.rows.reduce((sum, row) => sum + row.progress.totalWaybills, 0);
    assert.equal(totalWaybills, 0, '未分派草稿运单不应向货主泄露');

    await client.$transaction(async native => {
      const repo = createPostgresMultimodalRepository(native, tenantId, false);
      const publicTrack = await readPublicTrackingIn({ tenantId, store: repo }, {
        orderNo: contractsByEnt[entA].internalNumber,
        code: '6677'
      });
      assert.equal(publicTrack.tradeMode, '多方直签模式');
      assert.equal(publicTrack.origin, '浙江省宁波市');
      assert.equal(publicTrack.destination, '四川省成都市');
      assert.equal(publicTrack.currentStatus, '合同生效履约中');
      assert.equal(publicTrack.nodes.length, 1);
      assert.equal(JSON.stringify(publicTrack).includes('13988886677'), false);
      await assert.rejects(
        readPublicTrackingIn({ tenantId, store: repo }, { orderNo: contractsByEnt[entA].internalNumber, code: '0000' }),
        error => error.code === 'not_found'
      );
    }, { isolationLevel: 'ReadCommitted' });

    console.log(JSON.stringify({
      schema,
      projectId,
      mode: projectLocked.project.mode,
      contracts: 3,
      waybills: createdWaybills.length,
      waybillsPerEnterprise: { entA: pageA.rows.length, entB: pageB.rows.length, entC: pageC.rows.length },
      projectProgressWaybills: totalWaybills,
      publicTrackingVerified: true
    }));
  } finally {
    await client.$disconnect();
  }
}

test('MM 双 Schema PG17 多合同直签（MULTI_DIRECT）三企 100 吨 5-1-3 九运单与隔离验证', { timeout: 180000 }, async () => {
  const database = `zelo_pg_mm_multi_direct_${process.pid}`;
  query('postgres', `CREATE DATABASE "${database}"`);
  let failure;
  try {
    for (const schema of ['public', 'core_multimodal']) {
      await runSchema(database, schema);
    }
  } catch (error) {
    failure = error;
  } finally {
    query('postgres', `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    assert.equal(query('postgres', `SELECT datname FROM pg_database WHERE datname='${database}'`), '');
  }
  if (failure) throw failure;
});
