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
const query = (database, sql) => cp.execFileSync(psql, [
  '-X', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database,
  '-v', 'ON_ERROR_STOP=1', '-q', '-At'
], { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();

const id = () => crypto.randomUUID();
const evidence = '仅本进程独占 PG17 库的优化与监管报送协同验证';

const { PrismaClient } = require(path.join(root, 'apps/platform-api/generated/client'));
const { MultimodalService, EnterpriseSchema } = require('@rental-os/multimodal-core');
const { createPostgresMultimodalRepository } = require('@rental-os/multimodal-core/postgres');

function createPrincipal(tenantId, subjectId, roleCode, permissions, extra = {}) {
  return {
    tenantId,
    subjectId,
    audience: 'operator',
    roleCode,
    permissions,
    ...extra
  };
}

function createAccess(tenantId, principal, enterpriseId, overrides = {}) {
  return {
    tenantId,
    userId: principal.subjectId,
    roleCode: principal.roleCode,
    dataScope: overrides.dataScope ?? 'all',
    organizationId: null,
    globalRead: false,
    isEnterpriseAdministrator: overrides.isEnterpriseAdministrator ?? true,
    supervisionRead: overrides.supervisionRead ?? false,
    operationsRead: overrides.operationsRead ?? false,
    operationsPermissions: overrides.operationsPermissions ?? [],
    operationsEnterpriseIds: overrides.operationsEnterpriseIds ?? [],
    carrierPermissions: [],
    paymentIntegrationPermissions: [],
    publishingPermissions: [],
    portalPermissions: [],
    profilePermissions: [],
    settlementPermissions: [],
    invoicePermissions: [],
    reportingPermissions: overrides.reportingPermissions ?? [],
    billingPermissions: [],
    transportPermissions: overrides.transportPermissions ?? [],
    resourceSafetyPermissions: overrides.resourceSafetyPermissions ?? [],
    communicationPermissions: [],
    benefitsPermissions: [],
    orderPermissions: overrides.orderPermissions ?? [],
    planPermissions: overrides.planPermissions ?? [],
    waybillPermissions: overrides.waybillPermissions ?? [],
    handoverPermissions: [],
    exceptionPermissions: [],
    optimizationPermissions: overrides.optimizationPermissions ?? [],
    policyPermissions: overrides.policyPermissions ?? [],
    permissions: principal.permissions,
    enterpriseIds: [enterpriseId],
    ...overrides
  };
}

function createServiceForSchema(client, tenantId, accessFor) {
  const execution = {
    run: (request, work) => client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const access = accessFor(request.principal);
      const repository = createPostgresMultimodalRepository(native, tenantId, request.write === true, {
        audit: async () => {},
        actor: { id: access.userId, audit: async () => {} }
      });
      return work(repository, { ...access, principal: request.principal });
    }, { isolationLevel: 'ReadCommitted' })
  };
  return new MultimodalService(execution, () => new Date('2026-12-24T08:00:00.000Z'));
}

async function runSchema(database, schema) {
  const baseline = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/001-postgres-baseline.sql'), 'utf8');
  const business = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/002-postgres-business.sql'), 'utf8');
  const setupSql = (schema === 'public' ? '' : `CREATE SCHEMA "${schema}"; SET search_path TO "${schema}";\n`)
    + baseline + '\n' + business;
  query(database, setupSql);

  const connection = `postgresql://${encodeURIComponent(username)}@127.0.0.1:5432/${database}?schema=${encodeURIComponent(schema)}`;
  const client = new PrismaClient({ datasources: { db: { url: connection } } });
  const tenantId = 'pg17-mm-opt-sup';
  const enterpriseId = id();
  const adminUserId = 'mm-admin-1';
  const govUserId = 'mm-gov-1';
  const plainOperatorId = 'mm-plain-op-1';

  const adminPrincipal = createPrincipal(tenantId, adminUserId, 'tenant_admin', [
    'multimodal:optimization:read', 'multimodal:optimization:manage',
    'multimodal:optimization:policy-read', 'multimodal:optimization:policy-manage',
    'multimodal:optimization:policy-approve', 'multimodal:optimization:policy-pause',
    'multimodal:reporting:read', 'multimodal:reporting:manage',
    'multimodal:reporting:supervision-reply',
    'multimodal:transport-resources:read', 'multimodal:orders:read',
    'multimodal:plans:read', 'multimodal:waybills:read'
  ]);
  const govPrincipal = createPrincipal(tenantId, govUserId, 'government_supervisor', [
    'multimodal:reporting:read', 'multimodal:reporting:supervision-note'
  ]);
  const plainOperatorPrincipal = createPrincipal(tenantId, plainOperatorId, 'plain_operator', [
    'multimodal:reporting:read'
  ]);

  const accessByUser = new Map([
    [adminUserId, createAccess(tenantId, adminPrincipal, enterpriseId, {
      reportingPermissions: ['reporting:read', 'reporting:period', 'reporting:supervision-reply'],
      settlementPermissions: ['settlements:read'],
      invoicePermissions: ['invoices:read'],
      transportPermissions: ['transport:read'],
      resourceSafetyPermissions: ['resource-safety:read'],
      orderPermissions: ['orders:read'],
      planPermissions: ['plans:read'],
      waybillPermissions: ['waybills:read', 'waybills:manage'],
      optimizationPermissions: ['optimization:read', 'optimization:manage'],
      policyPermissions: [
        'optimization:policy-read', 'optimization:policy-manage',
        'optimization:policy-approve', 'optimization:policy-pause'
      ]
    })],
    [govUserId, createAccess(tenantId, govPrincipal, enterpriseId, {
      isEnterpriseAdministrator: false,
      globalRead: true,
      supervisionRead: true,
      reportingPermissions: ['reporting:read', 'reporting:supervision-note']
    })],
    [plainOperatorId, createAccess(tenantId, plainOperatorPrincipal, enterpriseId, {
      isEnterpriseAdministrator: false,
      supervisionRead: false,
      operationsRead: true,
      operationsPermissions: ['reporting:read'],
      operationsEnterpriseIds: [enterpriseId],
      reportingPermissions: ['reporting:read']
    })]
  ]);

  try {
    // 种子企业与管理员成员（沿原仓储写入）
    const now = '2026-12-24T08:00:00.000Z';
    const enterprise = EnterpriseSchema.parse({
      tenantId, id: enterpriseId, legalName: '星川多式联运有限公司',
      creditCode: '91330100MA00000088', contactName: '林川', contactPhone: '18000000088',
      evidence, createdBy: adminUserId, organizationId: null, state: 'active',
      revision: 1, reviewNote: null, reviewedBy: adminUserId, reviewedAt: now,
      administratorId: adminUserId, createdAt: now, updatedAt: now
    });
    await client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const repo = createPostgresMultimodalRepository(native, tenantId, true, { audit: async () => {} });
      await repo.insert(enterprise);
      await repo.setMember({
        enterpriseId, userId: adminUserId, role: 'administrator', active: true,
        evidence, revision: 1, updatedAt: now
      }, 0);
    }, { isolationLevel: 'ReadCommitted' });

    const service = createServiceForSchema(client, tenantId, principal => accessByUser.get(principal.subjectId));

    // 1. 路径排序默认值（multimodal_route_preferences + multimodal_optimization_receipts + operationReceipt 按需读取）
    const prefOpId = id();
    const prefBefore = await service.routePreferences.get(adminPrincipal, enterpriseId);
    assert.equal(prefBefore.status, 'not_configured');
    const savedPref = await service.routePreferences.save(adminPrincipal, enterpriseId, {
      operationId: prefOpId,
      expectedRevision: 0,
      definition: { sort: 'weighted', weights: { arrival: 40, cost: 40, transfers: 20 }, maxLegs: 4, bufferMinutes: 60 },
      evidence
    });
    assert.equal(savedPref.action, 'save_route_preference');
    assert.equal(savedPref.revision, 1);
    const prefAfter = await service.routePreferences.get(adminPrincipal, enterpriseId);
    assert.equal(prefAfter.status, 'configured');
    assert.equal(prefAfter.value.definition.maxLegs, 4);
    const prefReceipt = await service.receipt(adminPrincipal, prefOpId);
    assert.equal(prefReceipt.status, 'recorded');
    assert.equal(prefReceipt.receipt.operationId, prefOpId);

    // 2. 路径搜索列表查询（确认新表可读）
    const searchesPage = await service.routeSearches.page(adminPrincipal, enterpriseId, { offset: 0, limit: 10 });
    assert.equal(searchesPage.total, 0);

    // 3. 运力预测预览与保存（multimodal_capacity_forecasts + multimodal_optimization_receipts）
    const forecastScope = {
      mode: 'road', unit: 'tonne', region: null, route: null, task: 'all',
      window: { from: '2026-12-25T00:00:00.000Z', until: '2027-01-01T00:00:00.000Z' }
    };
    const forecastPreview = await service.capacityForecasts.preview(adminPrincipal, enterpriseId, { scope: forecastScope });
    assert.equal(forecastPreview.method, 'four-period-mean-v1');
    const forecastOpId = id();
    const savedForecast = await service.capacityForecasts.save(adminPrincipal, enterpriseId, {
      operationId: forecastOpId,
      request: { scope: forecastScope },
      observedBasisHash: forecastPreview.basisHash,
      evidence
    });
    assert.equal(savedForecast.action, 'save_forecast');
    const forecastDetail = await service.capacityForecasts.get(adminPrincipal, enterpriseId, savedForecast.forecastId);
    assert.equal(forecastDetail.state, 'open');
    const forecastReceipt = await service.receipt(adminPrincipal, forecastOpId);
    assert.equal(forecastReceipt.status, 'recorded');
    assert.equal(forecastReceipt.receipt.operationId, forecastOpId);

    // 4. 承运商有限政策草稿、提审与独立结果表回查（multimodal_carrier_policies + multimodal_carrier_policy_results）
    const policyOpId = id();
    const policyDefinition = {
      name: '公路常规单有限接单政策',
      validFrom: '2026-12-24T00:00:00.000Z',
      validUntil: '2027-06-30T00:00:00.000Z',
      timeZone: 'Asia/Shanghai',
      priority: 10,
      responsibilityRole: 'administrator',
      responsibleUserId: adminUserId,
      actions: ['waybill.create'],
      triggerTypes: ['plan.confirmed'],
      maximumEventAgeMinutes: 120,
      counterparties: [{ kind: 'enterprise', id: enterpriseId }],
      routes: [{ id: id(), version: 1 }],
      nodes: [{ id: id(), version: 1 }, { id: id(), version: 1 }],
      modes: ['road'],
      cargoClasses: ['general'],
      quantityUnit: 'tonne',
      minimumQuantity: '1',
      maximumQuantity: '100',
      serviceFrom: '2026-12-24T00:00:00.000Z',
      serviceUntil: '2027-06-30T00:00:00.000Z',
      maximumTransitMinutes: 2880,
      pricing: {
        currency: 'CNY',
        minimumAmount: '100.00',
        maximumAmount: '50000.00',
        rules: { status: 'not_applicable', evidence },
        margin: { status: 'not_applicable', evidence }
      },
      perAction: [{
        action: 'waybill.create',
        perOrder: { amount: '50000.00', quantity: '100', count: 1 },
        perPeriod: { amount: '500000.00', quantity: '1000', count: 20 }
      }],
      businessPerOrder: { amount: '50000.00', quantity: '100', count: 1 },
      businessPerPeriod: { amount: '500000.00', quantity: '1000', count: 20 },
      periods: [{ from: '2026-12-24T00:00:00.000Z', until: '2027-06-30T00:00:00.000Z' }],
      resources: { status: 'required', resources: [{ id: id(), version: 1 }], personnel: [], schedules: [] },
      hosting: { system: 'core' },
      notification: { status: 'not_applicable', evidence },
      escalation: {
        userId: adminUserId,
        on: ['unknown', 'authority_revoked', 'quota_exceeded'],
        pauseOn: ['unknown'],
        evidence
      }
    };
    const savedPolicy = await service.carrierPolicies.save(adminPrincipal, enterpriseId, {
      operationId: policyOpId,
      expectedRevision: 0,
      definition: policyDefinition,
      evidence
    });
    assert.equal(savedPolicy.action, 'save_policy');
    assert.equal(savedPolicy.state, 'draft');
    const policyReceipt = await service.receipt(adminPrincipal, policyOpId);
    assert.equal(policyReceipt.status, 'recorded');
    assert.equal(policyReceipt.receipt.operationId, policyOpId);

    // 未完成真实样本模拟前提审必须 fail closed
    await assert.rejects(
      service.carrierPolicies.submit(adminPrincipal, enterpriseId, savedPolicy.policyId, {
        operationId: id(),
        expectedRevision: savedPolicy.revision,
        evidence
      }),
      error => error.code === 'state_conflict'
    );
    const policiesPage = await service.carrierPolicies.page(adminPrincipal, enterpriseId, { offset: 0, limit: 10 });
    assert.equal(policiesPage.total, 1);

    // 5. 政府监管说明协同（multimodal_supervision_request_terms 期限落库、角色隔离与闭环）
    const periodSaved = await service.reporting.savePeriod(adminPrincipal, enterpriseId, {
      operationId: id(),
      expectedRevision: 0,
      from: '2026-11-01T00:00:00.000Z',
      until: '2026-12-01T00:00:00.000Z',
      timeZone: 'Asia/Shanghai',
      currency: 'CNY',
      accountingBasis: '权责发生制',
      coverage: { revenue: true, cost: true, expenses: true, taxes: true, otherPnl: false },
      items: [
        { category: 'external_revenue', amount: '0.00', sourceReference: 'REV-2026-11', coreExclusionConfirmed: true, evidence },
        { category: 'external_cost', amount: '0.00', sourceReference: 'COST-2026-11', coreExclusionConfirmed: true, evidence },
        { category: 'period_expense', amount: '1200.00', sourceReference: 'EXP-2026-11-01', coreExclusionConfirmed: true, evidence },
        { category: 'tax_paid', amount: '108.00', sourceReference: 'TAX-2026-11', coreExclusionConfirmed: true, evidence },
        { category: 'other_gain', amount: null, sourceReference: 'OG-2026-11', coreExclusionConfirmed: true, evidence },
        { category: 'other_loss', amount: null, sourceReference: 'OL-2026-11', coreExclusionConfirmed: true, evidence }
      ],
      replacesId: null,
      evidence
    });
    const periodId = periodSaved.reporting.value.id;
    const periodConfirmed = await service.reporting.confirmPeriod(adminPrincipal, enterpriseId, periodId, {
      operationId: id(),
      expectedRevision: periodSaved.reporting.value.revision,
      evidence
    });
    const periodRef = {
      enterpriseId,
      kind: 'period',
      id: periodId,
      version: String(periodConfirmed.reporting.value.revision)
    };

    const reqOpId = id();
    const dueAt = '2026-12-31T08:00:00.000Z';
    // 普通运营人员不能冒充政府监管发起说明要求
    await assert.rejects(
      service.supervisionSubmissions.prepare(plainOperatorPrincipal, {
        kind: 'request',
        enterpriseId,
        operationId: reqOpId,
        reference: periodRef,
        question: '请说明 11 月期间费用凭证来源',
        dueAt,
        evidence
      }),
      error => error.code === 'denied'
    );

    const preparedReq = await service.supervisionSubmissions.prepare(govPrincipal, {
      kind: 'request',
      enterpriseId,
      operationId: reqOpId,
      reference: periodRef,
      question: '请说明 11 月期间费用凭证来源',
      dueAt,
      evidence
    });
    assert.equal(preparedReq.preview.businessExecution, false);
    assert.equal(preparedReq.preview.dueAt, dueAt);

    const submittedReq = await service.supervisionSubmissions.submit(govPrincipal, preparedReq.command);
    assert.equal(submittedReq.reporting.kind, 'supervision_case');
    const caseId = submittedReq.reporting.value.id;
    assert.equal(submittedReq.reporting.value.state, 'awaiting_reply');

    // 同操作号幂等重放
    const replayedReq = await service.supervisionSubmissions.submit(govPrincipal, preparedReq.command);
    assert.equal(replayedReq.reporting.value.id, caseId);

    // 企业管理员可读含期限的详情
    const detailOpen = await service.supervisionSubmissions.detail(adminPrincipal, enterpriseId, caseId);
    assert.equal(detailOpen.terms?.dueAt, dueAt);
    assert.equal(detailOpen.terms?.operationId, reqOpId);

    // 企业回复原监管事项
    const replied = await service.reporting.supervisionCases.reply(adminPrincipal, enterpriseId, caseId, {
      operationId: id(),
      expectedRevision: submittedReq.reporting.value.revision,
      text: '已核对原始费用单据并排除 Core 重复入账',
      evidence,
      attachments: [],
      corrections: [periodRef]
    });
    assert.equal(replied.reporting.value.state, 'awaiting_review');

    // 政府监管预览并复核结案
    const reviewOpId = id();
    const preparedReview = await service.supervisionSubmissions.prepare(govPrincipal, {
      kind: 'review',
      enterpriseId,
      caseId,
      operationId: reviewOpId,
      expectedRevision: replied.reporting.value.revision,
      decision: 'close',
      text: '回复依据完整，同意结案',
      evidence
    });
    assert.equal(preparedReview.preview.businessExecution, false);
    assert.equal(preparedReview.preview.dueAt, dueAt);

    const closed = await service.supervisionSubmissions.submit(govPrincipal, preparedReview.command);
    assert.equal(closed.reporting.value.state, 'closed');

    const detailClosed = await service.supervisionSubmissions.detail(govPrincipal, enterpriseId, caseId);
    assert.equal(detailClosed.record.state, 'closed');
    assert.equal(detailClosed.terms?.dueAt, dueAt);

    console.log(JSON.stringify({
      schema,
      routePreferenceRevision: prefAfter.value.revision,
      capacityForecastId: savedForecast.forecastId,
      policyId: savedPolicy.policyId,
      policyState: savedPolicy.state,
      supervisionCaseId: caseId,
      supervisionFinalState: detailClosed.record.state,
      supervisionDueAt: detailClosed.terms.dueAt
    }));
  } finally {
    await client.$disconnect();
  }
}

test('MM 双 Schema PG17 优化子域（偏好/搜索/预测/政策）与政府监管报送协同闭环', { timeout: 120000 }, async () => {
  const database = `zelo_pg_mm_opt_sup_${process.pid}`;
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
    const exists = query('postgres', `SELECT datname FROM pg_database WHERE datname='${database}'`);
    assert.equal(exists, '');
  }
  if (failure) throw failure;
});
