'use strict';
// 独占 PG17 双 Schema 验证 MM-A06 用箱、A07 纸签、A17 保单理赔、A22 检修质检及 A24 部分交付和接回。
// 1. 资源安全缺陷→维修→复检闭环阻断失败车辆调度 + 场站设备/培训 + 质检阈值隔离；
// 2. 集装箱提还用箱周期（独立于货物交付）；
// 3. 100t 合同只首接 50t，以三辆额定 28t 的车辆分别承运 20/20/10t。
//    其中 20t 纸签须异体核验，50t 交付后整单仍未完成，纸签批次实际接回 5t 后净交付 15t。
// 4. 保险缺保单不伪造承保、登记核实保单后覆盖生效、货损异常→客户索赔→企业赔付要约→客户确认。
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PrismaClient } = require('../../platform-api/generated/client');
const { EnterpriseSchema, MultimodalService } = require('@rental-os/multimodal-core');
const { createPostgresMultimodalRepository } = require('@rental-os/multimodal-core/postgres');

const root = path.resolve(__dirname, '../../..');
const username = process.env.PGUSER || os.userInfo().username;
const psqlBin = process.env.MM_POSTGRES_PSQL_BIN || (process.platform === 'darwin'
  ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
const id = () => randomUUID();
const evidence = '本库PG17履约交接与异常实测留痕';

function query(database, sql) {
  return execFileSync(psqlBin, ['-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database], {
    input: sql, encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' }
  });
}

function makePrincipal(tenantId, subjectId, audience, roleCode) {
  return { tenantId, subjectId, audience, roleCode, permissions: ['*'] };
}

function makeEnterpriseAccess(tenantId, principal, enterpriseIds, overrides = {}) {
  return {
    tenantId, userId: principal.subjectId, roleCode: principal.roleCode,
    dataScope: overrides.dataScope ?? 'all', organizationId: null,
    globalRead: overrides.globalRead ?? false, supervisionRead: false,
    operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [],
    enterpriseRead: true, membersRead: true,
    carrierPermissions: [], paymentIntegrationPermissions: [], publishingPermissions: [],
    portalPermissions: [], profilePermissions: [],
    directoryPermissions: ['parties:read', 'parties:manage', 'qualifications:read', 'qualifications:manage', 'accounts:read', 'accounts:manage', 'customer-members:read', 'customer-members:manage'],
    settlementPermissions: ['settlements:read', 'settlements:prepare', 'settlements:confirm'],
    invoicePermissions: ['invoices:read'],
    reportingPermissions: ['reporting:read'],
    billingPermissions: ['billing:read', 'billing:manage', 'billing:publish', 'billing:calculate'],
    transportPermissions: ['transport:read', 'transport:manage', 'transport:publish', 'transport-public:manage', 'transport-public:review'],
    resourceSafetyPermissions: ['resource-safety:read', 'resource-safety:manage', 'resource-safety:inspect', 'resource-safety:maintain', 'resource-safety:review'],
    communicationPermissions: ['communications:read'],
    benefitsPermissions: ['benefits:read'],
    orderPermissions: ['orders:read', 'orders:manage', 'orders:review', 'inquiries:assign'],
    planPermissions: ['plans:read', 'plans:manage', 'plans:confirm', 'commissions:respond'],
    waybillPermissions: ['waybills:read', 'waybills:manage', 'waybills:execute'],
    handoverPermissions: ['handovers:read', 'handovers:manage', 'handovers:confirm', 'handovers:inspect', 'containers:read', 'containers:manage'],
    exceptionPermissions: ['exceptions:read', 'exceptions:manage', 'exceptions:confirm', 'claims:manage', 'insurance:manage'],
    optimizationPermissions: ['optimization:read'], policyPermissions: [],
    permissions: principal.permissions, enterpriseIds, ...overrides
  };
}

function makeClientAccess(tenantId, principal) {
  return {
    tenantId, userId: principal.subjectId, roleCode: principal.roleCode,
    dataScope: 'own', organizationId: null, globalRead: false, supervisionRead: false,
    operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [],
    enterpriseRead: false, membersRead: false, carrierPermissions: [], paymentIntegrationPermissions: [],
    publishingPermissions: [], portalPermissions: ['portal:self'], profilePermissions: [],
    directoryPermissions: [], settlementPermissions: ['settlements:self'], invoicePermissions: ['invoices:self'],
    reportingPermissions: [], billingPermissions: [], transportPermissions: [], resourceSafetyPermissions: [],
    communicationPermissions: [], benefitsPermissions: ['benefits:self'], orderPermissions: ['orders:self'],
    planPermissions: [], waybillPermissions: [], handoverPermissions: [], exceptionPermissions: ['exceptions:self'],
    optimizationPermissions: [], policyPermissions: [], permissions: principal.permissions, enterpriseIds: []
  };
}

const rec = (receipt, kind) => {
  const list = receipt.records || receipt.exception?.records || receipt.handover?.records || receipt.waybill?.records || receipt.container?.records || [];
  const found = list.find(item => item.kind === kind);
  assert.ok(found, `missing record kind ${kind}`);
  return found.value ?? found;
};

async function runSchema(database, schema) {
  const baseline = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/001-postgres-baseline.sql'), 'utf8');
  const business = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/002-postgres-business.sql'), 'utf8');
  query(database, (schema === 'public' ? '' : `CREATE SCHEMA "${schema}"; SET search_path TO "${schema}";\n`) + baseline + '\n' + business);

  const connection = `postgresql://${encodeURIComponent(username)}@127.0.0.1:5432/${database}?schema=${encodeURIComponent(schema)}`;
  const client = new PrismaClient({ datasources: { db: { url: connection } } });
  const tenantId = `tenant-fhe-${schema}`;
  const baseTime = Date.parse('2026-12-24T08:00:00.000Z');
  const iso = (offsetMs = 0) => new Date(baseTime + offsetMs).toISOString();
  const now = iso(0), past = iso(-86400000), due = iso(30 * 86400000);

  const entA = id();
  const platformAdmin = makePrincipal(tenantId, 'user-admin', 'operator', 'tenant_admin');
  const cityOperator = makePrincipal(tenantId, 'user-city-operations', 'operator', 'city_operations');
  const userA = makePrincipal(tenantId, 'user-ent-a', 'operator', 'carrier_admin');
  const receiver = makePrincipal(tenantId, 'user-station-receiver', 'operator', 'carrier_operations');
  const customer = makePrincipal(tenantId, 'client-shipper', 'client', 'client_user');
  const otherCustomer = makePrincipal(tenantId, 'client-other', 'client', 'client_user');

  const accessMap = new Map([
    [platformAdmin.subjectId, makeEnterpriseAccess(tenantId, platformAdmin, [entA], { globalRead: true, admissionRead: true })],
    [cityOperator.subjectId, makeEnterpriseAccess(tenantId, cityOperator, [], {
      operationsRead: true, operationsPermissions: ['platform-operations:read'], operationsEnterpriseIds: [entA]
    })],
    [userA.subjectId, makeEnterpriseAccess(tenantId, userA, [entA])],
    [receiver.subjectId, makeEnterpriseAccess(tenantId, receiver, [entA])],
    [customer.subjectId, makeClientAccess(tenantId, customer)],
    [otherCustomer.subjectId, makeClientAccess(tenantId, otherCustomer)]
  ]);

  const execution = {
    run: (request, work) => client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const access = accessMap.get(request.principal.subjectId);
      const repository = createPostgresMultimodalRepository(native, tenantId, request.write === true, {
        audit: async () => {},
        actor: { id: access.userId, audit: async () => {} },
        append: async () => {}
      });
      const result = await work(repository, { ...access, principal: request.principal, authorizedAdministratorId: request.administratorId });
      await repository.flushCommunications();
      return result;
    }, { isolationLevel: 'ReadCommitted', maxWait: 10000, timeout: 30000 })
  };

  const service = new MultimodalService(execution, () => new Date(baseTime));
  const source = { origin: 'self_owned', method: 'manual', provider: '本库星川物流', observedAt: iso(-180000), confirmedAt: iso(-175000), confirmation: 'confirmed', externalReference: null, evidence };
  const limits = {
    cargoDescription: '普通工业品与集装箱货物', maximumWeightTonnes: '500', maximumVolumeM3: '500',
    containerTypes: ['20GP', '40HQ'], dangerousGoods: 'not_supported', temperatureRequirements: '常温', evidence
  };
  const measurement = (net, measuredAt, ref) => ({
    net, gross: null, tare: null, weightUnit: 'tonne', volumeM3: null,
    measuredAt, source: '本库地磅-01', externalReference: ref, evidence
  });
  const occurrence = (ref, offsetMs = -60000) => ({
    occurredAt: iso(offsetMs), source: 'direct_record', originalReference: ref, evidence
  });

  try {
    // 1. 建企业、节点、计价规则
    const entId = entA;
    await client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const repo = createPostgresMultimodalRepository(native, tenantId, true, { audit: async () => {} });
      await repo.insert(EnterpriseSchema.parse({
        tenantId, id: entId, legalName: '星川多式联运有限公司',
        creditCode: `91310115MA1FHE000${schema === 'public' ? '1' : '2'}`,
        contactName: '陈经办', contactPhone: '13800008001', evidence,
        createdBy: userA.subjectId, organizationId: null, state: 'active', revision: 1,
        reviewNote: null, reviewedBy: platformAdmin.subjectId, reviewedAt: now,
        administratorId: userA.subjectId, createdAt: now, updatedAt: now
      }));
      await repo.setMember({
        enterpriseId: entId, userId: userA.subjectId, role: 'administrator',
        active: true, evidence, revision: 1, updatedAt: now
      }, 0);
      await repo.setMember({
        enterpriseId: entId, userId: receiver.subjectId, role: 'operations',
        active: true, evidence, revision: 1, updatedAt: now
      }, 0);
    }, { isolationLevel: 'ReadCommitted' });

    const party = await service.directory.saveParty(userA, entId, {
      operationId: id(), expectedRevision: 0, kind: 'customer', entityKind: 'organization',
      legalName: '海通制造有限公司', registrationCode: `91310115MA1HT0000${schema === 'public' ? '1' : '2'}`,
      contactName: '王货主', contactPhone: '13900008001', address: '浙江省宁波市北仑区保税西区', serviceScopes: [], evidence
    });
    await service.directory.decideParty(userA, entId, party.party.id, {
      operationId: id(), expectedRevision: party.party.revision, state: 'active', evidence
    });
    await service.directory.setCustomerMember(userA, entId, party.party.id, {
      operationId: id(), expectedRevision: 0, userId: customer.subjectId, role: 'administrator', active: true, evidence
    });
    const partyId = party.party.id;
    const qual = await service.directory.saveQualification(userA, entId, {
      operationId: id(), expectedRevision: 0, partyId: null, category: 'business-license',
      title: '道路货物运输经营许可证', certificateNumber: 'ROAD-FHE-01', issuer: '交通厅',
      scopes: ['road', 'warehouse', 'handling'], validFrom: '2020-01-01', validUntil: null, validityNote: evidence, evidence
    });
    await service.directory.verifyQualification(userA, entId, qual.qualification.id, {
      operationId: id(), expectedRevision: qual.qualification.revision, decision: 'verify', evidence
    });
    const tax = await service.billing.saveTax(userA, entId, {
      operationId: id(), expectedRevision: 0, baseVersionId: null, code: 'TAX9',
      name: '运输9%', sellerPartyId: null, taxpayerIdentity: '一般纳税人', taxCategory: '交通运输服务',
      treatment: 'standard', rate: '0.09', rounding: 'half_up', validFrom: past, validUntil: null, evidence
    });
    await service.billing.changeTaxState(userA, entId, tax.billing.value.id, {
      operationId: id(), expectedRevision: tax.billing.value.revision, decision: 'publish', evidence
    });
    const chDef = await service.billing.saveCharge(userA, entId, {
      operationId: id(), expectedRevision: 0, code: 'FREIGHT_TONNE', name: '公路普货运费',
      category: 'transport', serviceScope: 'road', revenueAccount: 'SALES-FRT', expenseAccount: 'COST-FRT', evidence
    });
    await service.billing.changeChargeState(userA, entId, chDef.billing.value.id, {
      operationId: id(), expectedRevision: chDef.billing.value.revision, state: 'active', evidence
    });
    const rule = await service.billing.saveRule(userA, entId, {
      operationId: id(), expectedRevision: 0, baseVersionId: null, code: 'RULE_TONNE', name: '每吨100元',
      direction: 'sales', chargeDefinitionId: chDef.billing.value.id, taxProfileId: tax.billing.value.id,
      currency: 'CNY', unit: 'tonne', quantityScale: 3, quantityRounding: 'half_up', quantityIncrement: '1',
      volumetricKgPerCubicMetre: null, storage: null, pricing: { kind: 'unit', unitPrice: '100' },
      minimumAmount: null, priceBasis: 'inclusive', amountRounding: 'half_up', validFrom: past, validUntil: null, evidence
    });
    const rulePub = await service.billing.changeRuleState(userA, entId, rule.billing.value.id, {
      operationId: id(), expectedRevision: rule.billing.value.revision, decision: 'publish', evidence
    });

    const saveNode = async title => {
      const saved = await service.transportResources.save(platformAdmin, {
        operationId: id(), expectedRevision: 0, enterpriseId: null, title, source,
        data: {
          kind: 'node', nodeType: 'transfer', region: '浙江省宁波市', address: `${title}1号`,
          modes: ['road', 'rail'], operatorName: '市级多式联运场站公司', operatingHours: '00:00-24:00',
          handlingConditions: '支持散货、集装箱及公路铁路装卸', latitude: 29.88, longitude: 121.85,
          coordinateSystem: 'GCJ02', limits
        }
      });
      const pub = await service.transportResources.decide(platformAdmin, saved.record.id, { operationId: id(), expectedRevision: saved.record.revision, action: 'publish', evidence });
      return { id: saved.record.id, version: pub.record.publishedVersion };
    };
    const originNode = await saveNode('宁波北仑始发场站');
    const destNode = await saveNode('义乌西到达场站');

    const saveResource = async (resourceType, identifier, capTonnes = '28') => {
      const saved = await service.transportResources.save(userA, {
        operationId: id(), expectedRevision: 0, enterpriseId: entId, title: identifier, source,
        data: {
          kind: 'resource', resourceType, registry: '星川车队', identifier, operatorPartyId: null,
          controlBasis: 'owned', controlEvidence: evidence, qualificationEvidence: evidence,
          qualificationValidUntil: due, specification: '重型半挂牵引车', availableFrom: past, availableUntil: due, limits,
          capacities: resourceType === 'road_vehicle' ? [
            { unit: 'tonne', confirmed: capTonnes, declared: capTonnes },
            { unit: 'm3', confirmed: '60', declared: '60' }
          ] : []
        }
      });
      const pub = await service.transportResources.decide(userA, saved.record.id, { operationId: id(), expectedRevision: saved.record.revision, action: 'publish', evidence });
      return { id: saved.record.id, version: pub.record.publishedVersion };
    };
    const vehicle = await saveResource('road_vehicle', `浙B9910${schema === 'public' ? '1' : '2'}`);
    const driver = await saveResource('road_driver', `王师傅-${schema}`);

    const saveSafety = async (title, data, decision = 'activate', reviewInspection = null) => {
      const saved = await service.resourceSafety.save(userA, { operationId: id(), expectedRevision: 0, enterpriseId: entId, title, data, source });
      const decided = await service.resourceSafety.decide(userA, saved.safety.id, {
        operationId: id(), expectedRevision: saved.safety.revision, action: decision, evidence, occurredAt: null, reviewInspection
      });
      return decided.safety;
    };

    // 2. MM-A22：安全检查失败阻断调度 → 缺陷检修(start/complete) → 复检通过 → 检修复核(review) → 解锁调度 + 场站设备/培训
    const stdSafety = await saveSafety('出车前安全检查标准', {
      kind: 'standard', purpose: 'resource_safety', cargoCategories: [], modes: ['road'],
      criteria: [{ code: 'brake', title: '制动系统气压及刹车片', valueType: 'pass_fail', unit: '项', minimum: null, maximum: null, required: true, samplesRequired: 1, method: '逐项检验' }],
      samplingMethod: '全检', validFrom: past, validUntil: due, authorityEvidence: evidence
    });
    const stdSafetyRef = { id: stdSafety.id, version: stdSafety.revision };
    const driverPlan = await saveSafety('驾驶员安全检查计划', {
      kind: 'plan', target: { kind: 'transport', reference: driver }, standard: stdSafetyRef, nextDueAt: due, intervalDays: null, ownerUserId: userA.subjectId, instruction: evidence
    });
    await saveSafety('驾驶员合格检查', {
      kind: 'inspection', target: { kind: 'transport', reference: driver }, plan: { id: driverPlan.id, version: driverPlan.revision },
      performedAt: iso(-150000), performedBy: '安全员甲', responsiblePartyId: null, professionalEvidence: evidence,
      observations: [{ code: 'brake', unit: '项', values: ['pass'], evidence }], evaluation: null
    }, 'record');

    const vehPlan = await saveSafety('车辆出车安全检查计划', {
      kind: 'plan', target: { kind: 'transport', reference: vehicle }, standard: stdSafetyRef, nextDueAt: due, intervalDays: null, ownerUserId: userA.subjectId, instruction: evidence
    });
    const failedInsp = await saveSafety('车辆首次制动不合格检查', {
      kind: 'inspection', target: { kind: 'transport', reference: vehicle }, plan: { id: vehPlan.id, version: vehPlan.revision },
      performedAt: iso(-140000), performedBy: '安全员甲', responsiblePartyId: null, professionalEvidence: evidence,
      observations: [{ code: 'brake', unit: '项', values: ['fail'], evidence }], evaluation: null
    }, 'record');
    assert.equal(failedInsp.data.evaluation.outcome, 'failed');
    assert.equal(failedInsp.connectionStatus, 'not_connected');

    const driverPolicy = await saveSafety('公路工时规则', {
      kind: 'driver_policy', maximumDutyMinutes24h: 600, maximumDrivingMinutes24h: 480,
      minimumRestMinutesBeforeDuty: 480, validFrom: past, validUntil: due, authorityEvidence: evidence
    });
    await saveSafety('驾驶员25小时前至10小时前休息', {
      kind: 'driver_work', driver, phase: 'actual', activity: 'rest',
      from: iso(-25 * 3600000), until: iso(-10 * 3600000), verified: true, verifier: '调度长', verificationEvidence: evidence
    }, 'record');
    await saveSafety('驾驶员连续休息10小时', {
      kind: 'driver_work', driver, phase: 'actual', activity: 'rest',
      from: iso(-10 * 3600000), until: iso(-90000), verified: true, verifier: '调度长', verificationEvidence: evidence
    }, 'record');

    const tripSaved = await service.waybills.trips.save(userA, entId, {
      operationId: id(), number: `FHE-TRIP-${schema}`, expectedRevision: 0,
      assignment: { mode: 'road', vehicle, trailer: null, drivers: [{ resource: driver, policy: { id: driverPolicy.id, version: driverPolicy.revision } }] },
      from: originNode, to: destNode, loadFrom: iso(-90000), departureAt: iso(3600000), arrivalAt: iso(7200000), releaseUntil: iso(10800000),
      actualCarrierPartyId: null, carrierAuthorization: evidence, sourceEvidence: evidence, observedAt: iso(-62000)
    });
    const trip0 = rec(tripSaved, 'trip');
    // 失败检查未维修复检前，必须阻断调度
    await assert.rejects(
      service.waybills.trips.schedule(userA, entId, trip0.id, { operationId: id(), expectedRevision: trip0.revision, evidence }),
      error => error.code === 'state_conflict' && /检查|不合格|安全|维修/.test(error.message)
    );

    // 检修工单 start -> complete -> 复检合格 -> review 闭环
    const maintSaved = await service.resourceSafety.save(userA, {
      operationId: id(), expectedRevision: 0, enterpriseId: entId, title: '制动系统更换与调试', source,
      data: {
        kind: 'maintenance', target: { kind: 'transport', reference: vehicle },
        failedInspection: { id: failedInsp.id, version: failedInsp.revision },
        severity: 'high', defect: '刹车片磨损超标', ownerUserId: userA.subjectId,
        plannedFrom: iso(-130000), plannedUntil: iso(-100000), emergencyPlan: '停运换件',
        startedAt: null, completedAt: null, completionEvidence: null, reviewedAt: null, reviewedBy: null, reviewInspection: null, reviewEvidence: null
      }
    });
    const maintActive = (await service.resourceSafety.decide(userA, maintSaved.safety.id, {
      operationId: id(), expectedRevision: maintSaved.safety.revision, action: 'activate', evidence, occurredAt: null, reviewInspection: null
    })).safety;
    const maintStart = (await service.resourceSafety.decide(userA, maintActive.id, {
      operationId: id(), expectedRevision: maintActive.revision, action: 'start', evidence, occurredAt: iso(-125000), reviewInspection: null
    })).safety;
    const maintDone = (await service.resourceSafety.decide(userA, maintStart.id, {
      operationId: id(), expectedRevision: maintStart.revision, action: 'complete', evidence, occurredAt: iso(-115000), reviewInspection: null
    })).safety;
    const recheckInsp = await saveSafety('车辆维修后复检合格', {
      kind: 'inspection', target: { kind: 'transport', reference: vehicle }, plan: { id: vehPlan.id, version: vehPlan.revision },
      performedAt: iso(-110000), performedBy: '安全员乙', responsiblePartyId: null, professionalEvidence: evidence,
      observations: [{ code: 'brake', unit: '项', values: ['pass'], evidence }], evaluation: null
    }, 'record');
    assert.equal(recheckInsp.data.evaluation.outcome, 'passed');
    const maintReviewed = (await service.resourceSafety.decide(userA, maintDone.id, {
      operationId: id(), expectedRevision: maintDone.revision, action: 'review', evidence, occurredAt: iso(-105000),
      reviewInspection: { id: recheckInsp.id, version: recheckInsp.revision }
    })).safety;
    assert.equal(maintReviewed.state, 'reviewed');

    // 复检闭环完成后，重新调度成功
    const tripSched = await service.waybills.trips.schedule(userA, entId, trip0.id, { operationId: id(), expectedRevision: trip0.revision, evidence });
    const trip = rec(tripSched, 'trip');

    // 场站设备 + 培训 + 货物质检标准（湿度超阈值触发隔离）
    const eq = await saveSafety('门式起重机-01', {
      kind: 'equipment', node: originNode, category: 'handling', registry: '场站特种设备', identifier: `CRANE-${schema}`,
      specification: '40吨龙门吊', operatorName: '李操作员', operatingEvidence: evidence
    });
    assert.equal(eq.state, 'active');
    const trn = await saveSafety('场站危防与装卸安全培训', {
      kind: 'training', node: originNode, course: '多式联运场站安全实操', instructor: '张安全讲师',
      participants: [userA.subjectId], heldAt: iso(-500000), validUntil: due, proof: evidence
    }, 'record');
    assert.equal(trn.state, 'recorded');
    const qcStd = await saveSafety('大宗散货含水率质检标准', {
      kind: 'standard', purpose: 'cargo_quality', cargoCategories: ['普通钢卷'], modes: ['road'],
      criteria: [{ code: 'moisture', title: '含水率', valueType: 'decimal', unit: '%', minimum: '0', maximum: '15', required: true, samplesRequired: 1, method: '烘干称重法' }],
      samplingMethod: '逐批抽检', validFrom: past, validUntil: due, authorityEvidence: evidence
    });
    assert.equal(qcStd.state, 'active');

    // 3. MM-A06：集装箱提还用箱周期（独立于货物交付）
    const saveStation = async (title, node) => {
      const saved = await service.handovers.stations.save(userA, entId, {
        operationId: id(), expectedRevision: 0, title, node, operatingEvidence: evidence, contact: '场站值班长',
        windows: [{ from: past, until: due }],
        storage: [{ unit: 'tonne', quantity: '1000' }, { unit: 'teu', quantity: '100' }],
        handling: [{ process: 'unload', unit: 'tonne', perHour: '50' }, { process: 'load', unit: 'tonne', perHour: '50' }],
        evidence
      });
      const st = rec(saved, 'station');
      const act = await service.handovers.stations.setActive(userA, entId, st.id, { operationId: id(), expectedRevision: st.revision, evidence }, true);
      const activeSt = rec(act, 'station');
      return { id: activeSt.id, version: activeSt.revision };
    };
    const pickupStation = await saveStation('北仑空箱堆场', originNode);
    const returnStation = await saveStation('义乌西还箱堆场', destNode);

    const contSaved = await service.containers.registry.save(userA, entId, {
      operationId: id(), expectedRevision: 0, registry: 'ZELO-BOX', identifier: `ZECU2026${schema === 'public' ? '01' : '02'}`,
      containerType: '40HQ', ownerLegalName: '星川多式联运有限公司', controlBasis: 'owned', controlEvidence: evidence,
      availableFrom: past, availableUntil: due, maximumWeightTonnes: '28', maximumVolumeM3: '68', teu: '2', source
    });
    const cont0 = rec(contSaved, 'container');
    const contAct = await service.containers.registry.state(userA, entId, cont0.id, { operationId: id(), expectedRevision: cont0.revision, evidence }, false);
    const cont = rec(contAct, 'container');
    const usageIssued = await service.containerUsage.issue(userA, entId, {
      operationId: id(), container: { id: cont.id, version: cont.revision }, grant: null,
      pickupStation, returnStation, issue: { occurredAt: iso(-90000), condition: 'intact', evidence },
      dueAt: due, agreement: { reference: 'BOX-AGR-01', version: 'v1', evidence, freeUntil: iso(7 * 86400000) }
    });
    const usage0 = await service.containerUsage.read(userA, entId, usageIssued.record.id);
    assert.equal(usage0.state, 'in_use');
    await service.containerUsage.present(userA, entId, usage0.id, {
      operationId: id(), expectedRevision: usage0.revision, station: returnStation,
      occurredAt: iso(-30000), condition: 'intact', evidence
    });
    const usage1 = await service.containerUsage.read(userA, entId, usage0.id);
    assert.equal(usage1.state, 'awaiting_receipt');
    const receiveContainer = {
      operationId: id(), expectedRevision: usage1.revision, station: returnStation,
      occurredAt: iso(-10000), condition: 'intact', decision: 'receive', evidence
    };
    await assert.rejects(service.containerUsage.decide(userA, entId, usage1.id, receiveContainer),
      error => error.code === 'denied' && /异人/.test(error.message));
    const returnReceipt = await service.containerUsage.decide(receiver, entId, usage1.id, receiveContainer);
    assert.deepEqual(await service.containerUsage.decide(receiver, entId, usage1.id, receiveContainer), returnReceipt);
    const usage2 = await service.containerUsage.read(userA, entId, usage0.id);
    assert.equal(usage2.state, 'returned');

    // 4. 创建 100 吨单主承运合同并装运到达
    const cargoId = id();
    const originPlace = { node: originNode, region: '宁波', address: '北仑港区1号', contactName: '发货人', contactPhone: '13800001111' };
    const destPlace = { node: destNode, region: '义乌', address: '义乌西站1号', contactName: '王货主', contactPhone: '13900008001' };
    const payload = {
      kind: 'transport', origin: originPlace, destination: destPlace,
      readyFrom: iso(3600000), readyUntil: iso(7200000), requestedArrivalAt: iso(14400000),
      serviceRoute: null, preferredModes: ['road'], servicePreferences: [],
      cargo: [{ lineId: cargoId, title: '普通钢卷', category: '普通钢卷', unit: 'tonne', quantity: '100',
        weightTonnes: '100', volumeM3: '40', cargoSaleValue: null, declaredValue: null,
        dangerousGoods: 'no', coldChain: 'no', oversize: 'no', specialRequirements: '', evidence }]
    };
    const demandSaved = await service.orders.demands.save(customer, {
      operationId: id(), expectedRevision: 0, payload, evidence
    });
    const demand = rec(demandSaved, 'demand');
    const submitted = await service.orders.demands.submit(customer, demand.id, {
      operationId: id(), expectedRevision: demand.revision, targetEnterpriseId: null, evidence
    });
    const demandSub = rec(submitted, 'demand'), rootShare = rec(submitted, 'share');
    const segId = id(), scopeId = id(), includedScopeId = id(), flowId = id();
    const boundary = { from: originNode, to: destNode, fromAt: payload.readyFrom, untilAt: payload.requestedArrivalAt, boundaryEvidence: evidence };
    const configured = await service.orders.projects.configure(customer, {
      operationId: id(), demandId: demand.id, sourceShareId: rootShare.id,
      expectedDemandRevision: demandSub.revision, expectedShareRevision: rootShare.revision, expectedProjectRevision: 0,
      mode: 'SINGLE_LEAD', coordinator: null,
      segments: [{ ...boundary, id: segId, title: '宁波至义乌', mode: 'road' }],
      services: [{ ...boundary, id: scopeId, title: '全程运输', category: 'full_transport', segmentId: null, serviceCode: null, includedInScopeId: null },
        { ...boundary, id: includedScopeId, title: '公路运输', category: 'transport_segment', segmentId: segId, serviceCode: null, includedInScopeId: scopeId }], evidence
    });
    const scopedShare = configured.records.find(row => row.kind === 'share' && row.state === 'open');
    const projectId = configured.projects[0].id;
    const assigned = await service.orders.demands.assign(cityOperator, scopedShare.id, {
      operationId: id(), expectedRevision: scopedShare.revision, enterpriseIds: [entId], evidence
    });
    const inquiry = rec(assigned, 'inquiry');
    const received = await service.orders.quotes.receive(userA, entId, inquiry.id, {
      operationId: id(), expectedRevision: inquiry.revision, customerId: partyId, evidence
    });
    const orderId = rec(received, 'order').id;
    const account = await service.directory.saveAccount(userA, entId, {
      operationId: id(), expectedRevision: 0, partyId: null, accountName: '星川多式联运有限公司',
      bankName: '本库测试银行', accountNumber: '0000012345', currency: 'CNY', evidence
    });
    await service.directory.verifyAccount(userA, entId, account.account.id, {
      operationId: id(), expectedRevision: account.account.revision, decision: 'verify', evidence
    });
    const billingInput = { lineId: 'frt', ruleId: rulePub.billing.value.id, measurements: {
      quantity: '100', weightTonnes: '100', actualWeightKg: null, volumeCubicMetres: null, distanceKm: null,
      storageStart: null, storageEnd: null, evidence
    } };
    const calculation = await service.billing.calculate(userA, entId, { direction: 'sales', lines: [billingInput] });
    assert.equal(calculation.status, 'ready');
    const quoteDraft = rec(await service.orders.quotes.save(userA, entId, {
      operationId: id(), expectedRevision: 0, inquiryId: inquiry.id, customerId: partyId, customerUserId: customer.subjectId,
      baseQuoteId: null, validUntil: due, planSummary: evidence, promisedArrivalAt: payload.requestedArrivalAt,
      collectionAccountId: account.account.id,
      terms: { paymentMode: 'monthly', paymentMilestones: [{ code: 'DUE', title: '月结运费', gate: 'due', amount: calculation.totals.gross, dueAt: due, terms: evidence }],
        invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '由双方明确保单覆盖',
        customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence },
      lines: [{ lineId: 'frt', title: '100吨运费', demandLineIds: [cargoId], routeReferences: [], billingInput,
        contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence } }]
    }), 'quote');
    const quoteSub = rec(await service.orders.quotes.submit(userA, entId, quoteDraft.id, {
      operationId: id(), expectedRevision: quoteDraft.revision, couponIds: [], evidence
    }), 'quote');
    const quoteRev = rec(await service.orders.quotes.review(userA, entId, quoteSub.id, {
      operationId: id(), expectedRevision: quoteSub.revision, decision: 'approve', evidence
    }), 'quote');
    const share = (await service.orders.get(customer, 'share', scopedShare.id, 'customer')).value;
    await service.orders.quotes.accept(customer, quoteRev.id, {
      operationId: id(), expectedRevision: quoteRev.revision, expectedShareRevision: share.revision, evidence
    });
    const contract = (await service.orders.get(userA, 'order', orderId, 'enterprise', entId)).value;
    assert.equal(contract.state, 'customer_confirmed');

    const cargoLines = [{ lineId: cargoId, unit: 'tonne', quantity: '100' }];
    const project = (await service.orders.projects.lookup(customer, rootShare.id)).project;
    const planSaved = await service.transportPlans.projects.plans.save(userA, entId, {
      operationId: id(), expectedRevision: 0, projectId, expectedProjectRevision: project.revision, basePlanId: null,
      segments: [{ id: segId, title: '宁波至义乌', mode: 'road', from: originNode, to: destNode,
        departureFrom: payload.readyFrom, departureUntil: payload.readyUntil, arrivalUntil: payload.requestedArrivalAt, handlingEvidence: evidence }],
      flows: [{ id: flowId, title: '100吨运输批次', segmentId: segId, sources: [], cargo: cargoLines }],
      bindings: [{ orderId, orderRevision: contract.revision, quoteId: quoteRev.id, quoteVersion: contract.quoteVersion,
        scopeId: contract.projectScope.scopeId, scopeRevision: contract.projectScope.scopeRevision, flowIds: [flowId] }], evidence
    });
    const plan0 = rec(planSaved, 'plan');
    await service.transportPlans.projects.plans.confirm(userA, entId, plan0.id, {
      operationId: id(), expectedRevision: plan0.revision, orderIds: [orderId], evidence
    });
    const plan = await service.transportPlans.projects.plan(userA, entId, plan0.id);
    const commission = rec(await service.transportPlans.commissions.save(userA, entId, {
      operationId: id(), expectedRevision: 0, orderId, planId: plan.id, segmentId: segId, arrangement: 'self',
      supplierPartyId: null, baseCommissionId: null, cargo: cargoLines, pricingLines: [],
      evidenceRequirements: evidence, responsibility: evidence, evidence
    }), 'commission');
    await service.transportPlans.commissions.issue(userA, entId, commission.id, {
      operationId: id(), expectedRevision: commission.revision, evidence
    });
    const issuedCommission = (await service.transportPlans.get(userA, entId, 'commission', commission.id)).value;
    const waybillFields = {
      operationId: id(), expectedRevision: 0, number: `FHE-WB-${schema}`, orderId, flowId, commissionId: commission.id,
      projectExecution: { projectId, orderId, planId: plan.id, planVersion: plan.version, flowId,
        basis: { kind: 'commission', id: commission.id, version: issuedCommission.version } },
      cargo: [{ ...cargoLines[0], quantity: '20', title: '普通钢卷', packaging: '防水包装', weightTonnes: '20', volumeM3: '8',
        pieces: null, containerIds: [], containerType: null }], sender: originPlace, receiver: destPlace,
      airChargeableWeightKg: null, chargeableWeightEvidence: null, evidence
    };
    const wbSaved = await service.waybills.lifecycle.save(userA, entId, waybillFields);
    const wb0 = rec(wbSaved, 'waybill');

    await service.transportPlans.projects.cargo.receive(userA, entId, {
      operationId: id(), projectId, planId: plan.id, orderId, expectedOrderRevision: contract.revision, node: originNode,
      cargo: { ...cargoLines[0], quantity: '50' }, batchTitle: '合同首批50吨', receivedAt: iso(-100000),
      measurement: measurement('50', iso(-100000), '首接磅单-50'), evidence
    });
    const [choice] = (await service.waybills.cargoOptions(userA, entId, wb0.id)).rows;
    assert.equal(choice.available, '50');

    // MM-A22：按货类阈值质检超标（含水率 18% > 上限 15%）自动判定 failed 并需隔离
    const qcSaved = await service.handovers.quality.save(userA, entId, {
      operationId: id(), expectedRevision: 0, orderId, positionId: choice.positionId, expectedPositionRevision: choice.revision,
      quantity: '10', mode: 'road', standard: { id: qcStd.id, version: qcStd.revision },
      observations: [{ code: 'moisture', unit: '%', values: ['18'], evidence: '抽检受潮18%' }],
      performedAt: iso(-95000), performedBy: '质检员丙', evidence, previousQualityId: null, sourceHoldId: null
    });
    const qc0 = rec(qcSaved, 'quality');
    const qcRec = await service.handovers.quality.record(userA, entId, qc0.id, {
      operationId: id(), expectedRevision: qc0.revision, evidence
    });
    const qc1 = (await service.handovers.get(userA, entId, 'quality', rec(qcRec, 'quality').id)).value;
    assert.equal(qc1.evaluation.outcome, 'failed');
    assert.equal(qc1.evaluation.requiresCargoIsolation, true);
    assert.ok(qc1.holdId, 'failed QC must create quarantine hold');
    // 复检合格后解除隔离，使已首接的 50 吨可装运
    const [choiceAfterQc] = (await service.waybills.cargoOptions(userA, entId, wb0.id)).rows;
    assert.equal(choiceAfterQc.available, '40');
    const qcPassSaved = await service.handovers.quality.save(userA, entId, {
      operationId: id(), expectedRevision: 0, orderId, positionId: choiceAfterQc.positionId, expectedPositionRevision: choiceAfterQc.revision,
      quantity: '10', mode: 'road', standard: { id: qcStd.id, version: qcStd.revision },
      observations: [{ code: 'moisture', unit: '%', values: ['12'], evidence: '烘干后复检12%' }],
      performedAt: iso(-92000), performedBy: '质检员丙', evidence, previousQualityId: qc1.id, sourceHoldId: qc1.holdId
    });
    const qcPass0 = rec(qcPassSaved, 'quality');
    const qcPassRecorded = await service.handovers.quality.record(userA, entId, qcPass0.id, {
      operationId: id(), expectedRevision: qcPass0.revision, evidence
    });
    const qcPass1 = (await service.handovers.get(userA, entId, 'quality', rec(qcPassRecorded, 'quality').id)).value;
    assert.equal(qcPass1.evaluation.outcome, 'passed');

    const [choiceReady] = (await service.waybills.cargoOptions(userA, entId, wb0.id)).rows;
    assert.equal(choiceReady.available, '50');
    async function dispatch(bill, assignedTrip, assignedVehicle, quantity, volumeM3) {
      const [available] = (await service.waybills.cargoOptions(userA, entId, bill.id)).rows;
      const assignedBill = rec(await service.waybills.lifecycle.assign(userA, entId, bill.id, {
        operationId: id(), expectedRevision: bill.revision, tripId: assignedTrip.id, expectedTripRevision: assignedTrip.revision,
        allocations: [{ positionId: available.positionId, expectedRevision: available.revision, lineId: cargoId, quantity }],
        capacities: [{ target: assignedVehicle, unit: 'tonne', quantity }, { target: assignedVehicle, unit: 'm3', quantity: volumeM3 }], evidence
      }), 'waybill');
      const loadEvent = occurrence(`装车-${bill.id}`, -80000);
      const loadCommand = {
        operationId: id(), expectedRevision: assignedBill.revision, occurrence: loadEvent,
        measurements: [{ lineId: cargoId, measurement: { ...measurement(quantity, loadEvent.occurredAt, `磅单-${bill.id}`), volumeM3 } }], evidence
      };
      const loaded = await service.waybills.lifecycle.load(userA, entId, bill.id, loadCommand);
      assert.deepEqual(await service.waybills.lifecycle.load(userA, entId, bill.id, loadCommand), loaded);
      const departed = rec(await service.waybills.trips.depart(userA, entId, assignedTrip.id, {
        operationId: id(), expectedRevision: assignedTrip.revision, occurrence: occurrence(`发车-${bill.id}`, -70000), evidence
      }), 'trip');
      await service.waybills.trips.arrive(userA, entId, departed.id, {
        operationId: id(), expectedRevision: departed.revision, occurrence: occurrence(`到达-${bill.id}`, -50000), evidence
      });
    }
    await dispatch(wb0, trip, vehicle, '20', '8');
    const shipmentBills = [wb0];
    for (const spec of [{ quantity: '20', volumeM3: '8' }, { quantity: '10', volumeM3: '4' }]) {
      const index = shipmentBills.length + 1;
      const nextVehicle = await saveResource('road_vehicle', `浙B${index}991${schema === 'public' ? '1' : '2'}`);
      const nextDriver = await saveResource('road_driver', `驾驶员${index}-${schema}`);
      for (const reference of [nextVehicle, nextDriver]) {
        const inspectionPlan = await saveSafety(`第${index}趟安全检查计划`, {
          kind: 'plan', target: { kind: 'transport', reference }, standard: stdSafetyRef,
          nextDueAt: due, intervalDays: null, ownerUserId: userA.subjectId, instruction: evidence
        });
        await saveSafety(`第${index}趟合格检查`, {
          kind: 'inspection', target: { kind: 'transport', reference }, plan: { id: inspectionPlan.id, version: inspectionPlan.revision },
          performedAt: iso(-150000), performedBy: '安全员乙', responsiblePartyId: null, professionalEvidence: evidence,
          observations: [{ code: 'brake', unit: '项', values: ['pass'], evidence }], evaluation: null
        }, 'record');
      }
      await saveSafety(`第${index}趟驾驶员完整休息记录`, {
        kind: 'driver_work', driver: nextDriver, phase: 'actual', activity: 'rest',
        from: iso(-25 * 3600000), until: iso(-90000), verified: true, verifier: '调度长', verificationEvidence: evidence
      }, 'record');
      const nextTripDraft = rec(await service.waybills.trips.save(userA, entId, {
        operationId: id(), number: `FHE-TRIP-${schema}-${index}`, expectedRevision: 0,
        assignment: { mode: 'road', vehicle: nextVehicle, trailer: null, drivers: [{ resource: nextDriver, policy: { id: driverPolicy.id, version: driverPolicy.revision } }] },
        from: originNode, to: destNode, loadFrom: iso(-90000), departureAt: iso(3600000), arrivalAt: iso(7200000), releaseUntil: iso(10800000),
        actualCarrierPartyId: null, carrierAuthorization: evidence, sourceEvidence: evidence, observedAt: iso(-62000)
      }), 'trip');
      const nextTrip = rec(await service.waybills.trips.schedule(userA, entId, nextTripDraft.id, {
        operationId: id(), expectedRevision: nextTripDraft.revision, evidence
      }), 'trip');
      const nextBill = rec(await service.waybills.lifecycle.save(userA, entId, {
        ...waybillFields, operationId: id(), number: `FHE-WB-${schema}-${index}`,
        cargo: [{ ...waybillFields.cargo[0], quantity: spec.quantity, weightTonnes: spec.quantity, volumeM3: spec.volumeM3 }]
      }), 'waybill');
      await dispatch(nextBill, nextTrip, nextVehicle, spec.quantity, spec.volumeM3);
      shipmentBills.push(nextBill);
    }

    // 5. MM-A17：缺保单时不伪造承保；登记并核实保单后覆盖生效且诚实标记 externalConnection=not_connected
    const covBefore = await service.exceptions.insurance.coverage(userA, entId, { orderId });
    assert.equal(covBefore.externalConnection, 'not_connected');
    assert.equal(covBefore.segments[0].cargo[0].status, 'uncovered');
    const polSaved = await service.exceptions.insurance.save(userA, entId, {
      operationId: id(), expectedRevision: 0, orderId, expectedOrderRevision: contract.revision,
      scope: 'contract', planId: plan.id, expectedPlanRevision: plan.revision, segmentIds: [segId],
      cargo: cargoLines, shareCoverageWithProject: false,
      policyNumber: `POL-2026-${schema}`,
      insurer: { legalName: '平安财产保险', identityEvidence: evidence },
      policyholder: { legalName: '星川多式联运有限公司', identityEvidence: evidence },
      insured: { legalName: '海通制造有限公司', identityEvidence: evidence },
      currency: 'CNY', insuredValue: '500000.00', validFrom: past, validUntil: due, issuedAt: iso(-120000),
      insuranceType: '国内公路货物运输一切险', deductible: '每次事故免赔500元', exclusions: '战争及核风险除外',
      claimInstructions: '48小时内报案', policyEvidence: evidence
    });
    const pol0 = rec(polSaved, 'policy');
    const polVer = rec(await service.exceptions.insurance.verify(userA, entId, pol0.id, {
      operationId: id(), expectedRevision: pol0.revision, issuerConfirmedAt: iso(-110000), documentReference: 'INS-VERIFY-01', evidence
    }), 'policy');
    assert.equal(polVer.state, 'documented');
    const covAfter = await service.exceptions.insurance.coverage(userA, entId, { orderId });
    assert.equal(covAfter.segments[0].cargo[0].status, 'documented_scope');

    // 6. 首批 50t 中两张运单分别在线签收 20t/10t，余下一张 20t 待纸签核验。
    const authRes = await service.exceptions.deliveries.grantAuthority(customer, null, {
      operationId: id(), orderId, expectedOrderRevision: contract.revision, signerName: '王货主',
      signerUserId: customer.subjectId, lineIds: [cargoId], validFrom: iso(-45000), validUntil: due,
      basis: 'contract_receiver', authorityEvidence: evidence, customerSignedBy: '王货主', customerSignedAt: iso(-45000), identityEvidence: evidence
    });
    const auth = rec(authRes, 'authority');
    for (const { bill, quantity } of [{ bill: shipmentBills[0], quantity: '20' }, { bill: shipmentBills[2], quantity: '10' }]) {
      const option = (await service.exceptions.deliveryOptions(userA, entId, orderId, bill.id)).rows[0];
      const offered = rec(await service.exceptions.deliveries.offer(userA, entId, {
        operationId: id(), waybillId: bill.id, expectedWaybillRevision: option.waybillRevision, occurredAt: iso(-40000), evidence,
        lines: [{ positionId: option.positions[0].positionId, expectedRevision: option.positions[0].revision, quantity }]
      }), 'delivery');
      const released = rec(await service.exceptions.deliveries.issueRelease(userA, entId, offered.id, {
        operationId: id(), expectedRevision: offered.revision, authorityId: auth.id, expectedAuthorityRevision: auth.revision, evidence
      }), 'delivery');
      await service.exceptions.deliveries.confirm(customer, null, released.id, {
        operationId: id(), expectedRevision: released.revision, authorityId: auth.id, expectedAuthorityRevision: auth.revision,
        signedAt: iso(0), signatureEvidence: evidence, identityEvidence: evidence, evidence,
        lines: [{ positionId: option.positions[0].positionId, delivered: quantity, refused: '0', shortage: '0', damagedDelivered: '0',
          measurement: measurement(quantity, iso(0), `签收-${quantity}t`), evidence }]
      });
    }
    const beforePaper = await service.exceptions.fulfillment(customer, null, orderId);
    assert.equal(beforePaper.fulfillmentComplete, false);
    assert.equal(beforePaper.balances[0].delivered, '30');
    assert.equal(beforePaper.balances[0].inCustody, '20');

    // 7. MM-A07：20t 离线纸签代录强制录审分离（未接附件 fail-closed → 承运代录 → 承运自审拒绝 → 货主异体复核通过）
    const paperBill = shipmentBills[1];
    const opt2 = (await service.exceptions.deliveryOptions(userA, entId, orderId, paperBill.id)).rows[0];
    const off20 = rec(await service.exceptions.deliveries.offer(userA, entId, {
      operationId: id(), waybillId: paperBill.id, expectedWaybillRevision: opt2.waybillRevision, occurredAt: iso(-30000), evidence,
      lines: [{ positionId: opt2.positions[0].positionId, expectedRevision: opt2.positions[0].revision, quantity: '20' }]
    }), 'delivery');
    const rel20 = rec(await service.exceptions.deliveries.issueRelease(userA, entId, off20.id, {
      operationId: id(), expectedRevision: off20.revision, authorityId: auth.id, expectedAuthorityRevision: auth.revision, evidence
    }), 'delivery');
    const proxyCmd = {
      operationId: id(), expectedRevision: rel20.revision, receiptFileId: `paper-file-${schema}`,
      signedBy: '王货主', signedAt: iso(0), signatureEvidence: evidence, identityEvidence: evidence,
      authorityEvidence: evidence, reason: '收货现场无信号采用纸签回单', evidence,
      lines: [{ positionId: opt2.positions[0].positionId, delivered: '20', refused: '0', shortage: '0', damagedDelivered: '0',
        measurement: measurement('20', iso(0), '纸签-20t'), evidence }]
    };
    await assert.rejects(
      service.exceptions.deliveries.proxies.record(userA, entId, rel20.id, proxyCmd),
      error => error.code === 'state_conflict' && /纸签附件核验尚未接通/.test(error.message)
    );
    service.exceptions.workflow.dependencies.deliveryDocuments = {
      readIn: async (context, delivery, proxy) => ({
        tenantId: context.access.tenantId, orderId: delivery.orderId, deliveryId: delivery.id,
        status: 'available',
        proof: { fileId: proxy.receiptFileId, fileName: 'paper-receipt-20t.pdf', mimeType: 'application/pdf', sizeBytes: 4096, version: iso(0), sha256: 'c'.repeat(64) },
        evidence: '独占验证夹具内的纸签文件版本摘要'
      })
    };
    const proxyRec = rec(await service.exceptions.deliveries.proxies.record(userA, entId, rel20.id, { ...proxyCmd, operationId: id() }), 'delivery');
    assert.equal(proxyRec.state, 'proxy_pending_verify');
    const proxyPreview = await service.exceptions.deliveries.proxies.preview(customer, null, proxyRec.id);
    // 承运商严禁自录自审
    await assert.rejects(
      service.exceptions.deliveries.proxies.decide(userA, entId, proxyRec.id, {
        operationId: id(), expectedRevision: proxyRec.revision, decision: 'verify',
        previewHash: proxyPreview.previewHash, authorityId: auth.id, expectedAuthorityRevision: auth.revision, evidence
      }),
      error => ['denied', 'state_conflict'].includes(error.code)
    );
    // 无关客户严禁复核
    await assert.rejects(
      service.exceptions.deliveries.proxies.decide(otherCustomer, null, proxyRec.id, {
        operationId: id(), expectedRevision: proxyRec.revision, decision: 'verify',
        previewHash: proxyPreview.previewHash, authorityId: auth.id, expectedAuthorityRevision: auth.revision, evidence
      }),
      error => error.code === 'denied'
    );
    // 原货主异体复核通过
    const proxyVerified = rec(await service.exceptions.deliveries.proxies.decide(customer, null, proxyRec.id, {
      operationId: id(), expectedRevision: proxyRec.revision, decision: 'verify',
      previewHash: proxyPreview.previewHash, authorityId: auth.id, expectedAuthorityRevision: auth.revision, evidence
    }), 'delivery');
    assert.equal(proxyVerified.state, 'confirmed');
    const ful50 = await service.exceptions.fulfillment(customer, null, orderId);
    assert.equal(ful50.balances[0].delivered, '50');
    assert.equal(ful50.balances[0].inCustody, '0');
    assert.equal(ful50.fulfillmentComplete, false);

    // 8. MM-A24：纸签批次 20t 中实际接回 5t，批次净交付 15t，全合同净交付 45t。
    const retInc = rec(await service.exceptions.incidents.report(customer, null, {
      operationId: id(), orderId, waybillId: paperBill.id, category: 'return',
      occurredAt: iso(0), description: '20吨纸签批次中有5吨需退回始发站', evidence
    }), 'incident');
    const returnOptions = await service.exceptions.dispositionOptions(userA, entId, retInc.id);
    const deliveredPositions = returnOptions.positions.filter(p => p.location.kind === 'delivered' && p.location.evidenceId === proxyVerified.id);
    assert.equal(deliveredPositions.length, 1);
    const pos20 = deliveredPositions[0];
    const revSegId = id(), revFlowId = id();
    const dispProp = rec(await service.exceptions.incidents.propose(userA, entId, {
      operationId: id(), incidentId: retInc.id, expectedIncidentRevision: retInc.revision, kind: 'reverse_delivery',
      lines: [{ positionId: pos20.id, expectedRevision: pos20.revision, quantity: '5', holdId: null }],
      reason: '客户确认退回5吨回北仑', evidence, node: destNode, reversePlanId: null, reverseWaybillId: null,
      reverseArrangement: {
        carrierEnterpriseId: entId, pickupSignerName: '王货主', pickupAuthorityEvidence: evidence,
        receiver: { node: originNode, name: '北仑始发收货员', authorityEvidence: evidence },
        fees: { payer: 'customer', basis: '按原公路费率结算退运运费' },
        segments: [{ id: revSegId, title: '义乌退运至宁波', mode: 'road', from: destNode, to: originNode,
          departureFrom: iso(0), departureUntil: iso(7200000), arrivalUntil: iso(14400000), handlingEvidence: evidence }],
        flows: [{ id: revFlowId, title: '5吨实际接回批次', segmentId: revSegId, sources: [], cargo: [{ lineId: cargoId, unit: 'tonne', quantity: '5' }] }]
      }
    }), 'disposition');
    // 退回提案尚未实际接回前，净交付必须仍为 50。
    assert.equal((await service.exceptions.fulfillment(customer, null, orderId)).balances[0].delivered, '50');
    const dispAcc = rec(await service.exceptions.incidents.decide(customer, dispProp.id, {
      operationId: id(), expectedRevision: dispProp.revision, decision: 'accept', evidence
    }), 'disposition');
    assert.equal(dispAcc.state, 'accepted');
    const dispExec = rec(await service.exceptions.incidents.execute(userA, entId, dispAcc.id, {
      operationId: id(), expectedRevision: dispAcc.revision, occurredAt: iso(0),
      counterpartyReceipt: { signedBy: '王货主', signedAt: iso(0), identityEvidence: evidence, evidence }, evidence
    }), 'disposition');
    assert.equal(dispExec.state, 'executed');
    const afterPickup = await service.exceptions.fulfillment(customer, null, orderId);
    assert.equal(afterPickup.balances[0].delivered, '45');
    assert.equal(afterPickup.balances[0].atNodes, '5');
    const afterPickupOptions = await service.exceptions.dispositionOptions(userA, entId, retInc.id);
    assert.equal(afterPickupOptions.positions.find(p => p.id === pos20.id).quantity, '15');

    // 9. MM-A17：货损异常 → 客户关联保单提交索赔 → 企业发出赔付要约 → 客户确认赔付
    const dmgInc = rec(await service.exceptions.incidents.report(customer, null, {
      operationId: id(), orderId, waybillId: wb0.id, category: 'damage',
      occurredAt: iso(0), description: '部分外包装受潮受损', evidence
    }), 'incident');
    const claimSub = rec(await service.exceptions.claims.submit(customer, null, {
      operationId: id(), incidentId: dmgInc.id, expectedIncidentRevision: dmgInc.revision,
      cargo: [{ lineId: cargoId, unit: 'tonne', quantity: '5' }], requestedAmount: '3000.00', currency: 'CNY',
      reason: '外包装及表层受损索赔', evidence, deadlineAt: due, deadlineEvidence: evidence,
      policy: { id: polVer.id, revision: polVer.revision }, originEvidence: evidence
    }), 'claim');
    assert.equal(claimSub.state, 'submitted');
    const claimOff = rec(await service.exceptions.claims.offer(userA, entId, claimSub.id, {
      operationId: id(), expectedRevision: claimSub.revision, amount: '2400.00', currency: 'CNY', dueAt: due,
      liabilityEvidence: evidence, handoverEvidence: evidence, evidence
    }), 'claim');
    assert.equal(claimOff.state, 'offered');
    const claimConf = rec(await service.exceptions.claims.decide(customer, claimOff.id, {
      operationId: id(), expectedRevision: claimOff.revision, decision: 'accept', evidence
    }), 'claim');
    assert.equal(claimConf.state, 'confirmed');

    console.log(JSON.stringify({
      schema,
      safetyBlockedThenReviewed: maintReviewed.state,
      qcFailedIsolatedThenPassed: { failedHold: Boolean(qc1.holdId), passed: qcPass1.evaluation.outcome },
      containerUsageLifecycle: usage2.state,
      partial50Incomplete: !ful50.fulfillmentComplete,
      proxySeparationVerified: proxyVerified.state,
      reversePickupNetDelivered: afterPickup.balances[0].delivered,
      insuranceClaimConfirmed: (await service.exceptions.get(customer, null, 'claim', claimConf.id)).value.offer.amount
    }));
  } finally {
    await client.$disconnect();
  }
}

test('MM 双 Schema PG17 安全检修闭环、质检隔离、用箱周期、纸签录审分离、逆向接回与保险理赔验证', { timeout: 180000 }, async () => {
  const database = `zelo_pg_mm_fhe_${process.pid}`;
  query('postgres', `CREATE DATABASE "${database}"`);
  let failure;
  try {
    for (const schema of ['public', 'core_multimodal']) {
      await runSchema(database, schema);
    }
  } catch (error) {
    failure = error;
  } finally {
    try { query('postgres', `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`); }
    catch (cleanupError) { failure = failure || cleanupError; }
  }
  if (failure) throw failure;
});
