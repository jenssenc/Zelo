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
const id = () => crypto.randomUUID();
const evidence = 'PG17 财务税票与权益双 Schema 实库验收证据';

const { PrismaClient } = require(path.join(root, 'apps/platform-api/generated/client'));
const { MultimodalService, EnterpriseSchema } = require('@rental-os/multimodal-core');
const { createPostgresMultimodalRepository } = require('@rental-os/multimodal-core/postgres');

function query(database, sqlText) {
  return cp.execFileSync(
    psql,
    ['-X', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database, '-v', 'ON_ERROR_STOP=1', '-qAt'],
    { input: sqlText, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  ).trim();
}

function makePrincipal(tenantId, subjectId, audience, roleCode, permissions = []) {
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
    enterpriseRead: true,
    membersRead: true,
    carrierPermissions: [],
    paymentIntegrationPermissions: [],
    publishingPermissions: [],
    portalPermissions: [],
    profilePermissions: [],
    directoryPermissions: ['parties:read', 'parties:manage', 'qualifications:read', 'qualifications:manage', 'accounts:read', 'accounts:manage', 'customer-members:read', 'customer-members:manage'],
    settlementPermissions: ['settlements:read', 'settlements:prepare', 'settlements:confirm', 'settlements:reconcile', 'settlements:money', 'settlements:allocate', 'settlements:refund', 'settlements:close', 'settlements:cost', 'settlements:revenue'],
    invoicePermissions: ['invoices:read', 'invoices:prepare', 'invoices:review', 'invoices:register', 'invoices:match', 'invoices:tax-facts'],
    reportingPermissions: ['reporting:read'],
    billingPermissions: ['billing:read', 'billing:manage', 'billing:publish', 'billing:calculate'],
    transportPermissions: ['transport:read', 'transport:manage', 'transport:publish', 'transport-public:manage', 'transport-public:review'],
    resourceSafetyPermissions: ['resource-safety:read'],
    communicationPermissions: ['communications:read'],
    benefitsPermissions: ['benefits:read', 'benefits:manage', 'benefits:publish', 'benefits:issue', 'benefits:reward', 'benefits:preview'],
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
    benefitsPermissions: ['benefits:self'],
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
  const tenantId = `tenant-fin-${schema}`;
  const baseTime = Date.parse('2026-12-24T08:00:00.000Z');
  const iso = (offsetMs = 0) => new Date(baseTime + offsetMs).toISOString();
  const now = iso(0), past = iso(-86400000), future = iso(30 * 86400000), due = iso(10 * 86400000);

  const entA = id(), entB = id();
  const platformAdmin = makePrincipal(tenantId, 'user-platform-admin', 'operator', 'tenant_admin');
  const userA = makePrincipal(tenantId, 'user-ent-a', 'operator', 'carrier_admin');
  const userB = makePrincipal(tenantId, 'user-ent-b', 'operator', 'carrier_admin');
  const customer = makePrincipal(tenantId, 'user-shipper', 'client', 'customer', ['orders:self', 'settlements:self', 'invoices:self', 'benefits:self']);

  const accessMap = new Map([
    ['user-platform-admin', makeOperatorAccess(tenantId, platformAdmin, [entA, entB], {
      globalRead: true, operationsRead: true, operationsPermissions: ['platform-operations:read'], operationsEnterpriseIds: [entA, entB]
    })],
    ['user-ent-a', makeOperatorAccess(tenantId, userA, [entA])],
    ['user-ent-b', makeOperatorAccess(tenantId, userB, [entB])],
    ['user-shipper', makeClientAccess(tenantId, customer)]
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
    }, { isolationLevel: 'ReadCommitted' })
  };
  const service = new MultimodalService(execution, () => new Date(baseTime));

  try {
    const specs = [
      { key: 'A', entId: entA, user: userA, name: '星航仓储物流有限公司', code: '91330100MA2F00001A', bankAcct: '6222080000000011' },
      { key: 'B', entId: entB, user: userB, name: '远帆口岸通关有限公司', code: '91330100MA2F00002B', bankAcct: '6222080000000022' }
    ];
    await client.$transaction(async native => {
      await native.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const repo = createPostgresMultimodalRepository(native, tenantId, true, { audit: async () => {} });
      for (const spec of specs) {
        await repo.insert(EnterpriseSchema.parse({
          tenantId, id: spec.entId, legalName: spec.name, creditCode: spec.code,
          contactName: `${spec.key}经办`, contactPhone: '18000001001', evidence,
          createdBy: spec.user.subjectId, organizationId: null, state: 'active', revision: 1,
          reviewNote: null, reviewedBy: platformAdmin.subjectId, reviewedAt: now,
          administratorId: spec.user.subjectId, createdAt: now, updatedAt: now
        }));
        await repo.setMember({
          enterpriseId: spec.entId, userId: spec.user.subjectId, role: 'administrator',
          active: true, evidence, revision: 1, updatedAt: now
        }, 0);
      }
    }, { isolationLevel: 'ReadCommitted' });

    const entCtx = {};
    for (const spec of specs) {
      const entId = spec.entId;
      const party = await service.directory.saveParty(spec.user, entId, {
        operationId: id(), expectedRevision: 0, kind: 'customer', entityKind: 'organization',
        legalName: '宁波精密制造股份有限公司', registrationCode: '91330200MA2F0N999X',
        contactName: '陈财务', contactPhone: '13966668888', address: '浙江省宁波市北仑区保税西区', serviceScopes: [], evidence
      });
      await service.directory.decideParty(spec.user, entId, party.party.id, {
        operationId: id(), expectedRevision: party.party.revision, state: 'active', evidence
      });
      await service.directory.setCustomerMember(spec.user, entId, party.party.id, {
        operationId: id(), expectedRevision: 0, userId: customer.subjectId, role: 'administrator', active: true, evidence
      });
      const qual = await service.directory.saveQualification(spec.user, entId, {
        operationId: id(), expectedRevision: 0, partyId: null, category: 'business-license',
        title: `${spec.name}仓储通关资质`, certificateNumber: `CERT-FIN-${spec.key}`,
        issuer: '监管部门', scopes: ['warehouse', 'customs'], validFrom: '2020-01-01', validUntil: null, validityNote: evidence, evidence
      });
      await service.directory.verifyQualification(spec.user, entId, qual.qualification.id, {
        operationId: id(), expectedRevision: qual.qualification.revision, decision: 'verify', evidence
      });
      const acct = await service.directory.saveAccount(spec.user, entId, {
        operationId: id(), expectedRevision: 0, partyId: null,
        accountName: spec.name, bankName: '中国建设银行宁波分行', accountNumber: spec.bankAcct, currency: 'CNY', evidence
      });
      await service.directory.verifyAccount(spec.user, entId, acct.account.id, {
        operationId: id(), expectedRevision: acct.account.revision, decision: 'verify', evidence
      });

      const ch1 = await service.billing.saveCharge(spec.user, entId, {
        operationId: id(), expectedRevision: 0, code: `STORAGE_${spec.key}`, name: '保税仓储服务费',
        category: 'storage', serviceScope: 'warehouse', revenueAccount: 'SALES-ST', expenseAccount: 'COST-ST', evidence
      });
      await service.billing.changeChargeState(spec.user, entId, ch1.billing.value.id, {
        operationId: id(), expectedRevision: ch1.billing.value.revision, state: 'active', evidence
      });
      const ch2 = await service.billing.saveCharge(spec.user, entId, {
        operationId: id(), expectedRevision: 0, code: `CUSTOMS_${spec.key}`, name: '口岸报关代理费',
        category: 'other', serviceScope: 'customs', revenueAccount: 'SALES-CU', expenseAccount: 'COST-CU', evidence
      });
      await service.billing.changeChargeState(spec.user, entId, ch2.billing.value.id, {
        operationId: id(), expectedRevision: ch2.billing.value.revision, state: 'active', evidence
      });
      const tax = await service.billing.saveTax(spec.user, entId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `TAX6_${spec.key}`,
        name: '物流辅助6%专票', sellerPartyId: null, taxpayerIdentity: '一般纳税人', taxCategory: '物流辅助服务',
        treatment: 'standard', rate: '0.06', rounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeTaxState(spec.user, entId, tax.billing.value.id, {
        operationId: id(), expectedRevision: tax.billing.value.revision, decision: 'publish', evidence
      });
      const rule600 = await service.billing.saveRule(spec.user, entId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `RULE600_${spec.key}`,
        name: '仓储固定600含税', direction: 'sales', chargeDefinitionId: ch1.billing.value.id,
        taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0,
        quantityRounding: 'half_up', quantityIncrement: '1', volumetricKgPerCubicMetre: null, storage: null,
        pricing: { kind: 'fixed', amount: '600' }, minimumAmount: null, priceBasis: 'inclusive',
        amountRounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeRuleState(spec.user, entId, rule600.billing.value.id, {
        operationId: id(), expectedRevision: rule600.billing.value.revision, decision: 'publish', evidence
      });
      const rule400 = await service.billing.saveRule(spec.user, entId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `RULE400_${spec.key}`,
        name: '报关固定400含税', direction: 'sales', chargeDefinitionId: ch2.billing.value.id,
        taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0,
        quantityRounding: 'half_up', quantityIncrement: '1', volumetricKgPerCubicMetre: null, storage: null,
        pricing: { kind: 'fixed', amount: '400' }, minimumAmount: null, priceBasis: 'inclusive',
        amountRounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeRuleState(spec.user, entId, rule400.billing.value.id, {
        operationId: id(), expectedRevision: rule400.billing.value.revision, decision: 'publish', evidence
      });
      const ch3 = await service.billing.saveCharge(spec.user, entId, {
        operationId: id(), expectedRevision: 0, code: `STORAGE_MONTH_${spec.key}`, name: '包月恒温仓储费',
        category: 'storage', serviceScope: 'warehouse', revenueAccount: 'SALES-STM', expenseAccount: 'COST-STM', evidence
      });
      await service.billing.changeChargeState(spec.user, entId, ch3.billing.value.id, {
        operationId: id(), expectedRevision: ch3.billing.value.revision, state: 'active', evidence
      });
      const rule1200 = await service.billing.saveRule(spec.user, entId, {
        operationId: id(), expectedRevision: 0, baseVersionId: null, code: `RULE1200_${spec.key}`,
        name: '仓储包月1200含税', direction: 'sales', chargeDefinitionId: ch3.billing.value.id,
        taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0,
        quantityRounding: 'half_up', quantityIncrement: '1', volumetricKgPerCubicMetre: null, storage: null,
        pricing: { kind: 'fixed', amount: '1200' }, minimumAmount: null, priceBasis: 'inclusive',
        amountRounding: 'half_up', validFrom: past, validUntil: null, evidence
      });
      await service.billing.changeRuleState(spec.user, entId, rule1200.billing.value.id, {
        operationId: id(), expectedRevision: rule1200.billing.value.revision, decision: 'publish', evidence
      });

      entCtx[spec.key] = {
        id: entId, user: spec.user, name: spec.name, partyId: party.party.id, accountId: acct.account.id,
        rule600: rule600.billing.value.id, rule400: rule400.billing.value.id, rule1200: rule1200.billing.value.id
      };
    }

    // 2. MM-A23：企业 A 发布 100 元优惠券（预算 500，单客限 1），发给货主；跨企业 B 无法使用；在 600/400 两行中按 60/40 分摊
    const couponRuleSaved = await service.benefits.saveRule(userA, entCtx.A.id, {
      kind: 'coupon', operationId: id(), expectedRevision: 0, baseVersionId: null,
      code: 'COUPON-100', name: '独立仓储通关立减100券',
      validFrom: past, validUntil: future, evidence,
      discount: { kind: 'fixed', amount: '100.00' },
      minimumEligibleGross: '500.00',
      customerIds: [entCtx.A.partyId], routeIds: [], chargeDefinitionIds: [],
      maximumIssues: 5, maximumBudget: '500.00', perCustomerLimit: 1,
      stacking: 'exclusive', cancellationReturn: 'full_unconsumed', claimable: false
    });
    const couponRulePub = await service.benefits.changeRule(userA, entCtx.A.id, couponRuleSaved.benefits.value.id, {
      operationId: id(), expectedRevision: couponRuleSaved.benefits.value.revision, decision: 'publish', evidence
    });
    const issuedCoupon = await service.benefits.issueCoupon(userA, entCtx.A.id, {
      operationId: id(), ruleId: couponRulePub.benefits.value.id,
      customerId: entCtx.A.partyId, recipientId: customer.subjectId, evidence
    });
    const couponId = issuedCoupon.benefits.value.id;
    assert.equal(issuedCoupon.benefits.value.state, 'available');
    await assert.rejects(
      service.benefits.issueCoupon(userA, entCtx.A.id, {
        operationId: id(), ruleId: couponRulePub.benefits.value.id,
        customerId: entCtx.A.partyId, recipientId: customer.subjectId, evidence
      }),
      error => error.code === 'state_conflict'
    );

    // 3. MM-A26：独立仓储+报关服务需求（kind='service'，无运单），两行 600 + 400 使用 100 元券，核验 60.00 / 40.00 分摊并并发互斥成交
    const svcLine1 = id(), svcLine2 = id();
    const svcDemand = await service.orders.demands.save(customer, {
      operationId: id(), expectedRevision: 0,
      payload: {
        kind: 'service',
        services: [
          { lineId: svcLine1, category: 'storage', title: '保税区暂存10天', unit: 'lot', quantity: '1', description: evidence, completionCondition: '出库核销完成' },
          { lineId: svcLine2, category: 'customs', title: '出口报关放行', unit: 'declaration', quantity: '1', description: evidence, completionCondition: '海关放行回执' }
        ],
        contact: { region: '浙江省宁波市', address: '宁波北仑保税西区1号库', contactName: '陈财务', contactPhone: '13966668888', node: null },
        serviceFrom: iso(3600000), serviceUntil: iso(10 * 86400000), documents: [evidence]
      },
      evidence
    });
    const svcSub = await service.orders.demands.submit(customer, svcDemand.records[0].id, {
      operationId: id(), expectedRevision: svcDemand.records[0].revision, targetEnterpriseId: null, evidence
    });
    const svcShare = svcSub.records.find(r => r.kind === 'share');
    const svcAssigned = await service.orders.demands.assign(platformAdmin, svcShare.id, {
      operationId: id(), expectedRevision: svcShare.revision, enterpriseIds: [entCtx.A.id, entCtx.B.id], evidence
    });
    const inqPageA = await service.orders.page(userA, { kind: 'inquiry', enterpriseId: entCtx.A.id, offset: 0, limit: 10 }, 'enterprise', entCtx.A.id);
    const inqPageB = await service.orders.page(userB, { kind: 'inquiry', enterpriseId: entCtx.B.id, offset: 0, limit: 10 }, 'enterprise', entCtx.B.id);
    const inqA = inqPageA.rows[0].value;
    const inqB = inqPageB.rows[0].value;
    const recA = await service.orders.quotes.receive(userA, entCtx.A.id, inqA.id, {
      operationId: id(), expectedRevision: inqA.revision, customerId: entCtx.A.partyId, evidence
    });
    await service.orders.quotes.receive(userB, entCtx.B.id, inqB.id, {
      operationId: id(), expectedRevision: inqB.revision, customerId: entCtx.B.partyId, evidence
    });
    const measurements = { quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null,
      distanceKm: null, storageStart: null, storageEnd: null, evidence };
    const billingInputsA = [
      { lineId: 'storage_line', ruleId: entCtx.A.rule600, measurements },
      { lineId: 'customs_line', ruleId: entCtx.A.rule400, measurements }
    ];
    const calcA = await service.billing.calculate(userA, entCtx.A.id, { direction: 'sales', lines: billingInputsA });
    assert.equal(calcA.totals.gross, '1000.00');

    const quoteA = await service.orders.quotes.save(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, inquiryId: inqA.id, customerId: entCtx.A.partyId, customerUserId: customer.subjectId,
      baseQuoteId: null, validUntil: iso(86400000), planSummary: evidence, promisedArrivalAt: null, collectionAccountId: entCtx.A.accountId,
      terms: {
        paymentMode: 'monthly',
        paymentMilestones: [{ code: 'DUE', title: '服务月结', gate: 'due', amount: '900.00', dueAt: due, terms: evidence }],
        invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '货主自理',
        customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence
      },
      lines: [
        { lineId: 'storage_line', title: '保税区暂存费', demandLineIds: [svcLine1], routeReferences: [], billingInput: billingInputsA[0], contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence } },
        { lineId: 'customs_line', title: '出口报关费', demandLineIds: [svcLine2], routeReferences: [], billingInput: billingInputsA[1], contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence } }
      ]
    });
    const billingInputsB = [{ lineId: 'storage_b', ruleId: entCtx.B.rule600, measurements }];
    const quoteB = await service.orders.quotes.save(userB, entCtx.B.id, {
      operationId: id(), expectedRevision: 0, inquiryId: inqB.id, customerId: entCtx.B.partyId, customerUserId: customer.subjectId,
      baseQuoteId: null, validUntil: iso(86400000), planSummary: evidence, promisedArrivalAt: null, collectionAccountId: entCtx.B.accountId,
      terms: {
        paymentMode: 'monthly',
        paymentMilestones: [{ code: 'DUE', title: '服务月结', gate: 'due', amount: '600.00', dueAt: due, terms: evidence }],
        invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '货主自理',
        customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence
      },
      lines: [
        { lineId: 'storage_b', title: '口岸暂存费', demandLineIds: [svcLine1, svcLine2], routeReferences: [], billingInput: billingInputsB[0], contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence } }
      ]
    });
    await assert.rejects(
      service.orders.quotes.submit(userB, entCtx.B.id, quoteB.records[0].id, {
        operationId: id(), expectedRevision: quoteB.records[0].revision, couponIds: [couponId], evidence
      }),
      error => ['denied', 'not_found', 'state_conflict'].includes(error.code)
    );

    const qASub = await service.orders.quotes.submit(userA, entCtx.A.id, quoteA.records[0].id, {
      operationId: id(), expectedRevision: quoteA.records[0].revision, couponIds: [couponId], evidence
    });
    const qAView = (await service.orders.get(userA, 'quote', quoteA.records[0].id, 'enterprise', entCtx.A.id)).value;
    assert.ok(qAView.benefitReservation, '提交含券报价应生成正式优惠占用');
    const resView = await service.benefits.reservation(userA, entCtx.A.id, qAView.benefitReservation.id);
    assert.equal(resView.reservation.snapshot.discountGross, '100.00');
    assert.equal(resView.reservation.snapshot.discounted.gross, '900.00');
    const lineStorage = resView.reservation.snapshot.lines.find(l => l.lineId === 'storage_line');
    const lineCustoms = resView.reservation.snapshot.lines.find(l => l.lineId === 'customs_line');
    assert.equal(lineStorage.discountGross, '60.00');
    assert.equal(lineCustoms.discountGross, '40.00');
    const qAPub = await service.orders.quotes.review(userA, entCtx.A.id, quoteA.records[0].id, {
      operationId: id(), expectedRevision: qASub.records[0].revision, decision: 'approve', evidence
    });
    const qBSub = await service.orders.quotes.submit(userB, entCtx.B.id, quoteB.records[0].id, {
      operationId: id(), expectedRevision: quoteB.records[0].revision, couponIds: [], evidence
    });
    const qBPub = await service.orders.quotes.review(userB, entCtx.B.id, quoteB.records[0].id, {
      operationId: id(), expectedRevision: qBSub.records[0].revision, decision: 'approve', evidence
    });
    const shareBeforeAccept = await service.orders.get(customer, 'share', svcShare.id, 'customer');
    const acceptA = await service.orders.quotes.accept(customer, quoteA.records[0].id, {
      operationId: id(), expectedRevision: qAPub.records[0].revision, expectedShareRevision: shareBeforeAccept.value.revision, evidence
    });
    assert.ok(acceptA.records.some(r => r.kind === 'order' && r.state === 'customer_confirmed'));
    await assert.rejects(
      service.orders.quotes.accept(customer, quoteB.records[0].id, {
        operationId: id(), expectedRevision: qBPub.records[0].revision, expectedShareRevision: shareBeforeAccept.value.revision, evidence
      }),
      error => ['state_conflict', 'revision_conflict'].includes(error.code)
    );
    const serviceOrderId = recA.records.find(r => r.kind === 'order').id;

    // 4. MM-A10 / A11 / A12 / A25：1,200 元独立服务合同 — 收款 1,200 退 200 净 1,000、逐行异议冻结蓝票额度、红票重开核验
    const svcLine1200 = id();
    const d1200 = await service.orders.demands.save(customer, {
      operationId: id(), expectedRevision: 0,
      payload: {
        kind: 'service',
        services: [{ lineId: svcLine1200, category: 'storage', title: '包月恒温仓储服务', unit: 'month', quantity: '1', description: evidence, completionCondition: '月度验收通过' }],
        contact: { region: '浙江省宁波市', address: '宁波北仑保税西区2号库', contactName: '陈财务', contactPhone: '13966668888', node: null },
        serviceFrom: iso(3600000), serviceUntil: iso(30 * 86400000), documents: [evidence]
      },
      evidence
    });
    const s1200 = await service.orders.demands.submit(customer, d1200.records[0].id, {
      operationId: id(), expectedRevision: d1200.records[0].revision, targetEnterpriseId: null, evidence
    });
    const sh1200 = s1200.records.find(r => r.kind === 'share');
    const as1200 = await service.orders.demands.assign(platformAdmin, sh1200.id, {
      operationId: id(), expectedRevision: sh1200.revision, enterpriseIds: [entCtx.A.id], evidence
    });
    const inq1200 = as1200.records.find(r => r.kind === 'inquiry');
    const rec1200 = await service.orders.quotes.receive(userA, entCtx.A.id, inq1200.id, {
      operationId: id(), expectedRevision: inq1200.revision, customerId: entCtx.A.partyId, evidence
    });
    const order1200Id = rec1200.records.find(r => r.kind === 'order').id;
    const bi1200 = { lineId: 'monthly_storage', ruleId: entCtx.A.rule1200, measurements };
    const q1200 = await service.orders.quotes.save(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, inquiryId: inq1200.id, customerId: entCtx.A.partyId, customerUserId: customer.subjectId,
      baseQuoteId: null, validUntil: iso(86400000), planSummary: evidence, promisedArrivalAt: null, collectionAccountId: entCtx.A.accountId,
      terms: {
        paymentMode: 'monthly',
        paymentMilestones: [{ code: 'DUE', title: '包月结算', gate: 'due', amount: '1200.00', dueAt: due, terms: evidence }],
        invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '货主自理',
        customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence
      },
      lines: [{ lineId: 'monthly_storage', title: '包月仓储费', demandLineIds: [svcLine1200], routeReferences: [], billingInput: bi1200, contractPricing: { kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence } }]
    });
    const q1200Sub = await service.orders.quotes.submit(userA, entCtx.A.id, q1200.records[0].id, {
      operationId: id(), expectedRevision: q1200.records[0].revision, couponIds: [], evidence
    });
    const q1200Pub = await service.orders.quotes.review(userA, entCtx.A.id, q1200.records[0].id, {
      operationId: id(), expectedRevision: q1200Sub.records[0].revision, decision: 'approve', evidence
    });
    const sh1200Cur = await service.orders.get(customer, 'share', sh1200.id, 'customer');
    await service.orders.quotes.accept(customer, q1200.records[0].id, {
      operationId: id(), expectedRevision: q1200Pub.records[0].revision, expectedShareRevision: sh1200Cur.value.revision, evidence
    });

    const prepFee = await service.settlements.charges.prepare(userA, entCtx.A.id, {
      operationId: id(), source: { kind: 'service', id: order1200Id, lineId: 'monthly_storage' }, evidence
    });
    const fee1200 = (await service.settlements.charges.decide(userA, entCtx.A.id, prepFee.settlement.value.id, {
      operationId: id(), expectedRevision: prepFee.settlement.value.revision, decision: 'confirm', evidence
    })).settlement.value;
    assert.equal(fee1200.amounts.gross, '1200.00');
    assert.equal(fee1200.business.kind, 'service');

    // 4a. MM-A25：1,200 元实收核销 -> 费用冲减 200 元 -> 财务退款核准 -> 退 200 元 -> 净收款 1,000 元且幂等重放不变
    const movSaved = (await service.settlements.money.save(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, kind: 'receipt', amount: '1200.00', counterpartyId: entCtx.A.partyId,
      accountId: entCtx.A.accountId, currency: 'CNY', business: fee1200.business,
      actualPayer: fee1200.buyer.legalName, actualPayee: fee1200.seller.legalName,
      occurredAt: iso(-60000), voucherEvidence: evidence
    })).settlement.value;
    const movConfirmed = (await service.settlements.money.verify(userA, entCtx.A.id, movSaved.id, {
      operationId: id(), expectedRevision: movSaved.revision, decision: 'confirm', bankReference: 'BANK-1200-01', evidence
    })).settlement.value;
    await service.settlements.money.allocate(userA, entCtx.A.id, {
      operationId: id(), movementId: movConfirmed.id, lines: [{ chargeId: fee1200.id, amount: '1200.00' }], evidence
    });
    // 双方确认减免 200.00 元（含税 200.00 = 188.68 + 11.32）
    const adjusted = await service.settlements.charges.adjust(userA, entCtx.A.id, fee1200.id, {
      operationId: id(), expectedRevision: fee1200.revision, kind: 'credit',
      amounts: { net: '188.68', tax: '11.32', gross: '200.00' },
      reason: '仓储提前出库双方确认减免200元', occurredAt: iso(0), evidence,
      basis: { kind: 'counterparty_confirmation', reference: 'CREDIT-CONF-200', confirmedBy: '陈财务', confirmedAt: iso(0) }
    });
    const creditAdjId = adjusted.settlement.adjustment.id;
    const approvalView = await service.refundChangeApprovals.view(userA, entCtx.A.id, movConfirmed.id);
    const choice = approvalView.choices[0];
    assert.ok(choice && choice.creditOptions && choice.creditOptions.length >= 1);
    const creditOpt = choice.creditOptions.find(opt => opt.adjustmentId === creditAdjId);
    assert.ok(creditOpt);
    assert.equal(creditOpt.maximumAmount, '200.00');
    const refundApproval = await service.refundChangeApprovals.confirm(userA, entCtx.A.id, movConfirmed.id, {
      operationId: id(), allocationId: choice.allocationId, decisionReference: 'REF-APPROVAL-200',
      maximumAmount: '200.00', sourceFingerprint: creditOpt.sourceFingerprint,
      reason: '按冲减凭据核准退回200元', evidence, creditAdjustmentId: creditAdjId
    });
    const refundDraft = (await service.settlements.money.saveRefund(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, movementId: movConfirmed.id, accountId: entCtx.A.accountId,
      allocations: [{ allocationId: choice.allocationId, amount: '200.00' }], unallocatedAmount: '0.00',
      reason: '按已核准冲减退还200元', changeSourceId: refundApproval.value.id, evidence
    })).settlement.value;
    const refundSub = (await service.settlements.money.submitRefund(userA, entCtx.A.id, refundDraft.id, {
      operationId: id(), expectedRevision: refundDraft.revision, evidence
    })).settlement.value;
    const refundResultCmd = {
      operationId: id(), expectedRevision: refundSub.revision, result: 'succeeded',
      resultReference: 'REFUND-200-01', resultAt: iso(), evidence
    };
    const refundDone = await service.settlements.money.recordRefundResult(userA, entCtx.A.id, refundSub.id, refundResultCmd);
    assert.equal(refundDone.settlement.value.state, 'succeeded');
    assert.deepEqual(await service.settlements.money.recordRefundResult(userA, entCtx.A.id, refundSub.id, refundResultCmd), refundDone);
    const movDetail = await service.settlements.money.get(userA, entCtx.A.id, movConfirmed.id);
    assert.equal(movDetail.balance.allocatedAmount, '1000.00');
    assert.equal(movDetail.balance.refundedAmount, '200.00');
    assert.equal(movDetail.balance.availableAmount, '0.00');

    // 4b. MM-A10 / A11：在独立服务单 serviceOrderId（折后 540 元）上发起逐行异议（认可 400、争议 140），验证争议冻结蓝票额度与跨企隔离
    const prepStorage = await service.settlements.charges.prepare(userA, entCtx.A.id, {
      operationId: id(), source: { kind: 'service', id: serviceOrderId, lineId: 'storage_line' }, evidence
    });
    const fee540 = (await service.settlements.charges.decide(userA, entCtx.A.id, prepStorage.settlement.value.id, {
      operationId: id(), expectedRevision: prepStorage.settlement.value.revision, decision: 'confirm', evidence
    })).settlement.value;
    assert.equal(fee540.amounts.gross, '540.00');

    const stmt = (await service.settlements.statements.save(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, counterpartyId: entCtx.A.partyId, direction: 'receivable',
      currency: 'CNY', lines: [{ chargeId: fee540.id, amount: '540.00' }], replacesId: null, evidence
    })).settlement.value;
    const stmtSent = (await service.settlements.statements.submit(userA, entCtx.A.id, stmt.id, {
      operationId: id(), expectedRevision: stmt.revision, evidence
    })).settlement.value;
    const disputeViewBefore = await service.statementDisputes.view(customer, entCtx.A.id, stmtSent.id, entCtx.A.partyId);
    const disputeDecided = await service.statementDisputes.decide(customer, entCtx.A.id, stmtSent.id, {
      operationId: id(), expectedRevision: 0, expectedStatementRevision: stmtSent.revision,
      sourceFingerprint: disputeViewBefore.sourceFingerprint, evidence,
      lines: [{ chargeId: fee540.id, acceptedAmount: '400.00', evidence: '对140元仓储天数存异议' }]
    }, entCtx.A.partyId);
    assert.equal(disputeDecided.record.state, 'disputed');
    assert.equal(disputeDecided.record.lines[0].disputedAmount, '140.00');

    const basisPrep = await service.invoices.basis.prepare(userA, entCtx.A.id, fee540.id);
    const partyHeader = (v, taxId) => ({ ...v, taxpayerIdentity: taxId, addressAndPhone: '', bankDetails: '' });
    const invHeader = {
      seller: partyHeader(basisPrep.seller, basisPrep.sellerTaxpayerIdentity),
      buyer: partyHeader(basisPrep.buyer, '一般纳税人'),
      currency: 'CNY', invoiceType: 'digital_special', channel: '本库人工登记', mergeBasis: '独立服务', agencyEvidence: null
    };
    await service.invoices.basis.confirm(userA, entCtx.A.id, {
      operationId: id(), chargeId: fee540.id, expectedChargeRevision: basisPrep.chargeRevision,
      expectedVersion: 0, sourceFingerprint: basisPrep.sourceFingerprint, header: invHeader,
      serviceName: basisPrep.serviceName, unit: basisPrep.unit, quantity: basisPrep.quantity,
      tax: basisPrep.tax, priceBasis: basisPrep.priceBasis, eligible: basisPrep.amounts, evidence
    });

    await assert.rejects(
      service.invoices.basis.prepare(userB, entCtx.B.id, fee540.id),
      error => ['denied', 'not_found'].includes(error.code)
    );

    await assert.rejects(
      service.invoices.requests.save(userA, entCtx.A.id, {
        operationId: id(), expectedRevision: 0, colour: 'blue',
        lines: [{ chargeId: fee540.id, amounts: fee540.amounts, originalAllocationId: null }], evidence
      }),
      error => error.code === 'state_conflict' && /无争议金额/.test(error.message)
    );

    const req400 = (await service.invoices.requests.save(userA, entCtx.A.id, {
      operationId: id(), expectedRevision: 0, colour: 'blue',
      lines: [{ chargeId: fee540.id, amounts: { net: '377.36', tax: '22.64', gross: '400.00' }, originalAllocationId: null }], evidence
    })).invoice.value;
    const req400Sub = (await service.invoices.requests.decide(userA, entCtx.A.id, req400.id, {
      operationId: id(), expectedRevision: req400.revision, decision: 'submit', externalReference: null, evidence
    })).invoice.value;
    const req400App = (await service.invoices.requests.decide(userA, entCtx.A.id, req400Sub.id, {
      operationId: id(), expectedRevision: req400Sub.revision, decision: 'approve', externalReference: null, evidence
    })).invoice.value;
    assert.equal(req400App.state, 'approved');
    const req400Ext = (await service.invoices.requests.decide(userA, entCtx.A.id, req400App.id, {
      operationId: id(), expectedRevision: req400App.revision, decision: 'start_external', externalReference: 'TAX-EXT-400', evidence
    })).invoice.value;
    const sha = 'a'.repeat(64);
    const blueAttachment = { attachmentId: `att-blue-${schema}`, fileName: 'blue-400.pdf', sha256: sha };
    const redAttachment = { attachmentId: `att-red-${schema}`, fileName: 'red-100.pdf', sha256: 'b'.repeat(64) };
    // 未接入文件权限宿主前，登记外部票据必须 fail-closed 拒绝
    await assert.rejects(
      service.invoices.registry.register(userA, entCtx.A.id, {
        operationId: id(), direction: 'outgoing', counterpartyId: entCtx.A.partyId, requestId: req400Ext.id,
        affectedChargeIds: [fee540.id], identityNumber: `263120000001${schema === 'public' ? '1' : '2'}`,
        colour: 'blue', header: invHeader, issuedAt: iso(0),
        lines: [{
          lineId: 'L1', serviceName: basisPrep.serviceName, unit: basisPrep.unit, quantity: basisPrep.quantity,
          tax: basisPrep.tax, amounts: { net: '377.36', tax: '22.64', gross: '400.00' },
          originalDocumentId: null, originalLineId: null
        }],
        amounts: { net: '377.36', tax: '22.64', gross: '400.00' },
        attachments: [blueAttachment],
        evidence
      }),
      error => error.code === 'denied' && /票据文件权限/.test(error.message)
    );
    // 接入企业 A 受控文件校验端口后，完成蓝票登记匹配与红票红冲匹配
    const scopedFiles = new Map([
      [`${entCtx.A.id}:${blueAttachment.attachmentId}`, blueAttachment],
      [`${entCtx.A.id}:${redAttachment.attachmentId}`, redAttachment]
    ]);
    service.financeSources.invoices.attachment = async (_store, _access, enterpriseId, attachmentId) =>
      scopedFiles.get(`${enterpriseId}:${attachmentId}`);
    const blueReg = await service.invoices.registry.register(userA, entCtx.A.id, {
      operationId: id(), direction: 'outgoing', counterpartyId: entCtx.A.partyId, requestId: req400Ext.id,
      affectedChargeIds: [fee540.id], identityNumber: `263120000001${schema === 'public' ? '1' : '2'}`,
      colour: 'blue', header: invHeader, issuedAt: iso(0),
      lines: [{
        lineId: 'L1', serviceName: basisPrep.serviceName, unit: basisPrep.unit, quantity: basisPrep.quantity,
        tax: basisPrep.tax, amounts: { net: '377.36', tax: '22.64', gross: '400.00' },
        originalDocumentId: null, originalLineId: null
      }],
      amounts: { net: '377.36', tax: '22.64', gross: '400.00' },
      attachments: [blueAttachment],
      evidence
    });
    const blueBook = blueReg.invoice.value;
    const blueMatched = await service.invoices.registry.match(userA, entCtx.A.id, blueBook.id, {
      operationId: id(), expectedRevision: blueBook.revision,
      lines: [{ documentLineId: 'L1', chargeId: fee540.id, amounts: { net: '377.36', tax: '22.64', gross: '400.00' }, originalAllocationId: null }],
      discrepancyEvidence: null, evidence
    });
    assert.equal(blueMatched.invoice.value.state, 'matched');
    const blueAllocId = blueMatched.invoice.match.allocations[0].id;
    const blueDetail = await service.invoices.registry.get(userA, entCtx.A.id, blueBook.id);
    assert.equal(blueDetail.automaticIssuing, 'not_connected');
    assert.equal(blueDetail.automaticVerification, 'not_connected');

    // 登记并匹配 100.00 元红字发票（关联原蓝票分配），验证蓝红发票净额链路
    const redAmounts = { net: '94.34', tax: '5.66', gross: '100.00' };
    const redReg = await service.invoices.registry.register(userA, entCtx.A.id, {
      operationId: id(), direction: 'outgoing', counterpartyId: entCtx.A.partyId, requestId: null,
      affectedChargeIds: [fee540.id], identityNumber: `263120000009${schema === 'public' ? '1' : '2'}`,
      colour: 'red', header: invHeader, issuedAt: iso(0),
      lines: [{
        lineId: 'R1', serviceName: basisPrep.serviceName, unit: basisPrep.unit, quantity: basisPrep.quantity,
        tax: basisPrep.tax, amounts: redAmounts,
        originalDocumentId: blueBook.documentId, originalLineId: 'L1'
      }],
      amounts: redAmounts,
      attachments: [redAttachment],
      evidence
    });
    const redBook = redReg.invoice.value;
    const redMatched = await service.invoices.registry.match(userA, entCtx.A.id, redBook.id, {
      operationId: id(), expectedRevision: redBook.revision,
      lines: [{ documentLineId: 'R1', chargeId: fee540.id, amounts: redAmounts, originalAllocationId: blueAllocId }],
      discrepancyEvidence: null, evidence
    });
    assert.equal(redMatched.invoice.value.state, 'matched');

    console.log(JSON.stringify({
      schema,
      couponProration: { storage: lineStorage.discountGross, customs: lineCustoms.discountGross },
      serviceOrderId,
      order1200Id,
      refundNetReceipt: movDetail.balance.allocatedAmount,
      refundedAmount: movDetail.balance.refundedAmount,
      disputeFrozenVerified: true,
      uncontestedApprovedGross: '400.00',
      blueInvoiceMatched: blueMatched.invoice.value.id,
      redInvoiceMatched: redMatched.invoice.value.id
    }));
  } finally {
    await client.$disconnect();
  }
}

test('MM 双 Schema PG17 独立服务、企业券 60/40 分摊、收款退余与账单争议冻结蓝票验证', { timeout: 180000 }, async () => {
  const database = `zelo_pg_mm_fin_tax_${process.pid}`;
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
